"""AI travel planning engine powered by Google Gemini (google-genai SDK).

Responsibilities:
- Parse natural-language travel requests into structured preferences.
- Ground prompts with verified Google Maps Places & Routes data when supplied.
- Generate structured Pydantic itineraries with INR cost estimates.
- Support conversational itinerary refinement via ``refine_itinerary``.
- Provide a transparent demo fallback when ``GEMINI_API_KEY`` is missing.
- Never invent verified opening hours, live traffic, or route distances.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Optional

from pydantic import ValidationError

from backend.app.config import Settings, get_settings
from backend.app.schemas import (
    ActivityItem,
    BudgetBreakdown,
    BudgetLineItem,
    DayItinerary,
    ItineraryDraft,
    ItineraryResponse,
    PlacesDataBundle,
    TravelPreferences,
    TravelRequest,
    VerifiedPlace,
)

logger = logging.getLogger(__name__)

_SYSTEM_INSTRUCTION = """You are an expert Indian road-trip and travel planning assistant for Google Maps AI.

Strict truthfulness and safety rules:
1. Only cite place addresses, ratings, opening hours, place IDs, or Google Maps URIs if they appear verbatim inside the VERIFIED_GOOGLE_MAPS_DATA block provided in the prompt. Never invent them.
2. Never invent live traffic conditions, verified opening hours, or exact verified route distances. If no verified route data is provided, state that route distance and travel time should be checked on Google Maps.
3. Label every cost and budget figure as an estimate in INR. Set is_estimate=true and is_cost_estimate=true on all cost objects.
4. Respect the user's source, destination, duration_days, budget_inr, travelers, interests, trip_style, and transportation preferences.
5. Make each day realistic, balanced, and beginner-friendly with practical travel tips.
6. Return valid JSON matching the requested schema.
7. For any activity that matches a verified Google Maps place, set source='google_maps_verified' and copy its verified_place_id, verified_address, verified_rating, and google_maps_uri. For all other suggestions, set source='ai_suggestion' and leave verified_* fields null.
"""

_REFINE_SYSTEM_INSTRUCTION = """You are updating an existing travel itinerary based on the user's follow-up request.

Rules:
1. Preserve verified Google Maps facts exactly as given; never invent ratings, opening hours, addresses, traffic, or route distances.
2. Update the relevant days, activities, interests, transportation, tips, and INR cost estimates cleanly to reflect the user's message.
3. Keep all costs marked as estimates in INR (is_estimate=true, is_cost_estimate=true).
4. Write a concise refinement_summary describing what changed.
5. Return valid JSON matching the requested schema.
"""

_INTEREST_KEYWORDS: dict[str, tuple[str, ...]] = {
    "adventure": ("adventure", "trek", "trekking", "hiking", "rafting", "camping", "thrill", "off-road", "water sports"),
    "nature": ("nature", "waterfall", "hills", "hill station", "scenic", "viewpoint", "forest", "lake", "sunrise", "sunset"),
    "beaches": ("beach", "beaches", "coast", "coastal", "sea", "sunset"),
    "temples & spiritual": ("temple", "temples", "spiritual", "pilgrimage", "darshan", "shrine", "church", "mosque"),
    "heritage & history": ("heritage", "history", "historical", "fort", "palace", "museum", "monument", "architecture"),
    "local food": ("food", "foodie", "street food", "cuisine", "restaurant", "cafe", "dining", "biryani", "seafood"),
    "vegetarian food": ("veg", "vegetarian", "pure veg"),
    "family": ("family", "kids", "children", "parents", "elders"),
    "shopping": ("shopping", "market", "bazaar", "souvenir"),
    "wildlife": ("wildlife", "safari", "national park", "bird"),
    "nightlife": ("nightlife", "club", "pub", "party"),
    "photography": ("photo", "photography", "instagram"),
    "relaxation": ("relax", "relaxed", "chill", "leisure", "spa", "peaceful"),
}

_TRANSPORT_KEYWORDS: dict[str, tuple[str, ...]] = {
    "motorcycle": ("motorcycle", "motorbike", "bike", "royal enfield", "two-wheeler", "two wheeler"),
    "car": ("car", "self-drive", "self drive", "suv", "hatchback", "sedan", "road trip", "drive"),
    "cab": ("cab", "taxi", "chauffeur"),
    "train": ("train", "rail", "irctc"),
    "bus": ("bus", "volvo", "sleeper bus"),
    "flight": ("flight", "fly", "air"),
}

_STYLE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "budget": ("budget", "budget-friendly", "cheap", "low cost", "economical", "affordable", "backpack"),
    "family": ("family", "kids", "parents", "elders"),
    "adventure": ("adventure", "thrill", "trek", "camping", "biker", "off-road"),
    "luxury": ("luxury", "premium", "resort", "5-star", "five star"),
    "spiritual": ("temple", "pilgrimage", "spiritual", "darshan"),
    "relaxed": ("relax", "relaxed", "slow", "leisure", "chill"),
    "romantic": ("honeymoon", "couple", "romantic"),
}

_INVALID_LOCATION_TOKENS = frozenset({
    "budget",
    "family",
    "adventure",
    "cheap",
    "days",
    "day",
    "trip",
    "road",
    "tour",
    "vacation",
    "holiday",
    "getaway",
    "explore",
    "plan",
    "go",
    "travel",
    "take",
    "make",
    "want",
    "need",
    "like",
    "would",
    "looking",
    "help",
    "i",
    "we",
    "me",
    "us",
    "my",
    "a",
    "an",
    "the",
    "something",
    "somewhere",
    "anywhere",
    "inr",
    "rs",
})

_NON_PLACE_VERB_PREFIXES = (
    "plan ",
    "book ",
    "take ",
    "make ",
    "go ",
    "have ",
    "find ",
    "create ",
    "build ",
    "do ",
    "see ",
    "want",
    "need",
    "like",
    "would",
    "looking",
    "help",
)


class MissingDestinationError(ValueError):
    """Raised when a travel request does not specify a destination."""


class AIServiceError(RuntimeError):
    """Raised when the Gemini API call fails or returns unusable output."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _clean_location_phrase(raw: Optional[str]) -> Optional[str]:
    """Trim trailing clauses and reject non-place filler words."""
    if not raw:
        return None
    cleaned = re.split(
        r"\b(?:for|with|in|under|within|on|by|during|around|budget|rs\.?|inr|₹|\d+\s*day|\d+\s*night)\b",
        raw,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0]
    cleaned = cleaned.strip(" ,.;:-?!\t\n\"'")
    cleaned = re.sub(r"^(?:the|a|an)\s+", "", cleaned, flags=re.IGNORECASE)
    if not cleaned or len(cleaned) < 2:
        return None
    words = [w.lower() for w in re.findall(r"[A-Za-z]+", cleaned)]
    if not words or all(w in _INVALID_LOCATION_TOKENS for w in words):
        return None
    lowered = cleaned.lower()
    if any(lowered.startswith(prefix) for prefix in _NON_PLACE_VERB_PREFIXES):
        return None
    # Preserve user casing for proper nouns; title-case all-lowercase strings.
    return cleaned.title() if cleaned.islower() else cleaned


def _extract_source_and_destination(query: str) -> tuple[Optional[str], Optional[str]]:
    """Extract source and destination phrases from natural-language text."""
    # Pattern 1: "from <source> to <destination>"
    match = re.search(
        r"\bfrom\s+([A-Za-z][A-Za-z\s\-]{1,40}?)\s+to\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bin\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)",
        query,
        flags=re.IGNORECASE,
    )
    if match:
        return _clean_location_phrase(match.group(1)), _clean_location_phrase(match.group(2))

    # Pattern 2: "<source> to <destination>" (e.g. "Tirupati to Bengaluru, 3 days")
    match = re.search(
        r"(?:^|[:,.]\s*|plan\s+(?:a\s+)?(?:road\s+)?trip\s+)([A-Za-z][A-Za-z\s\-]{1,35}?)\s+to\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bin\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)",
        query,
        flags=re.IGNORECASE,
    )
    if match:
        src_candidate = re.sub(
            r"^(?:a\s+|an\s+|my\s+)?(?:budget[\-\s]*friendly\s+|family\s+|adventure\s+)?(?:road\s+trip|trip|drive|journey|itinerary)\s+",
            "",
            match.group(1).strip(),
            flags=re.IGNORECASE,
        )
        source = _clean_location_phrase(src_candidate)
        dest = _clean_location_phrase(match.group(2))
        if source and dest:
            return source, dest

    # Pattern 3: "trip to <destination>" / "visit <destination>" / "explore <destination>"
    match = re.search(
        r"\b(?:trip\s+to|travel\s+to|going\s+to|visit|explore|vacation\s+in|holiday\s+in|itinerary\s+for)\s+([A-Za-z][A-Za-z\s\-]{1,45}?)(?=[,;.\n]|$|\bfor\b|\bwith\b|\bunder\b|\bby\b|\bon\b|\b\d+\s*days?\b|₹|\brs\b|\binr\b)",
        query,
        flags=re.IGNORECASE,
    )
    if match:
        return None, _clean_location_phrase(match.group(1))

    return None, None


def _extract_duration_days(query: str) -> Optional[int]:
    """Parse trip duration in days from phrases like '5 days', '3-day', 'weekend'."""
    match = re.search(r"\b(\d{1,2})\s*[\-\s]*(?:days?|d)\b", query, flags=re.IGNORECASE)
    if match:
        days = int(match.group(1))
        return max(1, min(days, 30))
    nights_match = re.search(r"\b(\d{1,2})\s*[\-\s]*nights?\b", query, flags=re.IGNORECASE)
    if nights_match:
        return max(1, min(int(nights_match.group(1)) + 1, 30))
    lowered = query.lower()
    if "long weekend" in lowered:
        return 3
    if "weekend" in lowered:
        return 2
    if "one week" in lowered or "a week" in lowered or "1 week" in lowered:
        return 7
    return None


def _extract_budget_inr(query: str) -> Optional[int]:
    """Parse INR budgets like '₹12,000', 'Rs 20000', 'INR 15k', 'budget of 18,000'."""
    patterns = [
        r"(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand)?",
        r"([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:inr|rupees?|rs\.?)",
        r"(?:budget|under|within|around)\s*(?:of|is|:)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?",
    ]
    for pattern in patterns:
        match = re.search(pattern, query, flags=re.IGNORECASE)
        if not match:
            continue
        raw_num = match.group(1).replace(",", "")
        try:
            value = float(raw_num)
        except ValueError:
            continue
        suffix = (match.group(2) or "").lower()
        if suffix in ("k", "thousand"):
            value *= 1000
        if value >= 500:
            return int(round(value))
    return None


def _extract_travelers(query: str) -> Optional[int]:
    """Estimate number of travelers from natural language."""
    match = re.search(
        r"\b(?:for|family\s+of|group\s+of)\s+(\d{1,2})\b(?!\s*(?:days?|nights?|k|₹|rs|inr))",
        query,
        flags=re.IGNORECASE,
    )
    if match:
        return max(1, min(int(match.group(1)), 20))
    match_people = re.search(
        r"\b(\d{1,2})\s*(?:people|persons|travelers|travellers|adults|friends|members)\b",
        query,
        flags=re.IGNORECASE,
    )
    if match_people:
        return max(1, min(int(match_people.group(1)), 20))
    lowered = query.lower()
    if "solo" in lowered or "alone" in lowered:
        return 1
    if "couple" in lowered or "honeymoon" in lowered:
        return 2
    if "family" in lowered:
        return 4
    return None


def _extract_keywords(query: str, mapping: dict[str, tuple[str, ...]]) -> list[str]:
    lowered = query.lower()
    found: list[str] = []
    for label, terms in mapping.items():
        if any(term in lowered for term in terms):
            found.append(label)
    return found


def parse_travel_request(travel_request: TravelRequest | dict[str, Any] | str) -> TravelPreferences:
    """Parse natural-language input plus optional overrides into TravelPreferences."""
    if isinstance(travel_request, str):
        req = TravelRequest(query=travel_request)
    elif isinstance(travel_request, dict):
        req = TravelRequest.model_validate(travel_request)
    else:
        req = travel_request

    parsed_source, parsed_dest = _extract_source_and_destination(req.query)
    parsed_days = _extract_duration_days(req.query)
    parsed_budget = _extract_budget_inr(req.query)
    parsed_travelers = _extract_travelers(req.query)
    parsed_interests = _extract_keywords(req.query, _INTEREST_KEYWORDS)
    parsed_transports = _extract_keywords(req.query, _TRANSPORT_KEYWORDS)
    parsed_styles = _extract_keywords(req.query, _STYLE_KEYWORDS)

    source = _clean_location_phrase(req.source) if req.source else parsed_source
    destination = _clean_location_phrase(req.destination) if req.destination else parsed_dest

    merged_interests = list(dict.fromkeys([*req.interests, *parsed_interests]))
    transportation = req.transportation or (parsed_transports[0] if parsed_transports else "car")
    trip_style = parsed_styles[0] if parsed_styles else None

    return TravelPreferences(
        source=source,
        destination=destination,
        duration_days=req.duration_days or parsed_days or 3,
        budget_inr=req.budget_inr or parsed_budget,
        travelers=req.travelers or parsed_travelers or 1,
        interests=merged_interests,
        transportation=transportation,
        trip_style=trip_style,
    )


def _normalize_places_bundle(
    destination: str,
    places_data: PlacesDataBundle | dict[str, Any] | None,
) -> PlacesDataBundle:
    """Accept PlacesDataBundle, dict, or None and return a normalized bundle."""
    if places_data is None:
        return PlacesDataBundle(destination=destination)
    if isinstance(places_data, PlacesDataBundle):
        return places_data
    return PlacesDataBundle.model_validate(places_data)


def _build_places_context_json(bundle: PlacesDataBundle) -> str:
    """Serialize verified Google Maps data into a clean grounding block."""
    payload = {
        "destination": bundle.destination,
        "verified_attractions": [
            {
                "place_id": p.place_id,
                "name": p.name,
                "formatted_address": p.formatted_address,
                "rating": p.rating,
                "user_rating_count": p.user_rating_count,
                "price_level": p.price_level,
                "opening_hours": p.opening_hours,
                "google_maps_uri": p.google_maps_uri,
            }
            for p in bundle.attractions
        ],
        "verified_restaurants": [
            {
                "place_id": p.place_id,
                "name": p.name,
                "formatted_address": p.formatted_address,
                "rating": p.rating,
                "user_rating_count": p.user_rating_count,
                "price_level": p.price_level,
                "opening_hours": p.opening_hours,
                "google_maps_uri": p.google_maps_uri,
            }
            for p in bundle.restaurants
        ],
        "verified_route": (
            {
                "origin": bundle.route.origin,
                "destination": bundle.route.destination,
                "travel_mode": bundle.route.travel_mode,
                "distance_km": bundle.route.distance_km,
                "duration_text": bundle.route.duration_text,
            }
            if bundle.route
            else None
        ),
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _build_generation_prompt(
    original_query: str,
    prefs: TravelPreferences,
    bundle: PlacesDataBundle,
) -> str:
    return (
        f"User travel request: {original_query}\n\n"
        f"Parsed preferences:\n{prefs.model_dump_json(indent=2)}\n\n"
        f"VERIFIED_GOOGLE_MAPS_DATA (treat as the ONLY verified source of place details and route distance/duration):\n"
        f"{_build_places_context_json(bundle)}\n\n"
        f"Create a personalized {prefs.duration_days}-day itinerary for {prefs.destination}"
        + (f" starting from {prefs.source}" if prefs.source else "")
        + ". Include estimated INR expenses per activity, per day, and in budget_estimate "
        "(all labeled as estimates). Provide practical travel_tips tailored to the user's interests "
        "and transportation mode."
    )


def _match_verified_places(
    draft: ItineraryDraft,
    bundle: PlacesDataBundle,
) -> None:
    """Re-verify activity place attribution strictly against Google Maps records.

    Prevents an LLM from hallucinating a verified_place_id, address, or rating.
    """
    verified_by_id: dict[str, VerifiedPlace] = {}
    verified_by_name: dict[str, VerifiedPlace] = {}
    for place in (*bundle.attractions, *bundle.restaurants):
        verified_by_id[place.place_id] = place
        verified_by_name[place.name.strip().lower()] = place

    for day in draft.days:
        for activity in day.activities:
            matched: Optional[VerifiedPlace] = None
            if activity.verified_place_id and activity.verified_place_id in verified_by_id:
                matched = verified_by_id[activity.verified_place_id]
            else:
                title_lower = activity.title.strip().lower()
                for place_name, place in verified_by_name.items():
                    if place_name in title_lower or title_lower in place_name:
                        matched = place
                        break

            if matched is not None:
                activity.verified_place_id = matched.place_id
                activity.verified_address = matched.formatted_address
                activity.verified_rating = matched.rating
                activity.google_maps_uri = matched.google_maps_uri
                activity.source = "google_maps_verified"
            else:
                activity.verified_place_id = None
                activity.verified_address = None
                activity.verified_rating = None
                activity.google_maps_uri = None
                if activity.source == "google_maps_verified":
                    activity.source = "ai_suggestion"


def _compute_budget_breakdown(
    prefs: TravelPreferences,
    days: list[DayItinerary],
) -> BudgetBreakdown:
    """Build an estimated INR budget breakdown aligned with target budget."""
    target = prefs.budget_inr
    num_days = max(1, prefs.duration_days)
    travelers = max(1, prefs.travelers)

    if target is not None:
        total = target
    else:
        per_day_base = 3500 if prefs.trip_style == "budget" else 5000
        if prefs.trip_style == "luxury":
            per_day_base = 12000
        total = per_day_base * num_days * max(1, travelers // 2 if travelers >= 3 else travelers)

    # Split budget across common road-trip expense categories.
    fuel_ratio = 0.25 if prefs.transportation in ("car", "cab", "motorcycle") else 0.20
    stay_ratio = 0.35
    food_ratio = 0.22
    activity_ratio = 0.12
    misc_ratio = 0.06

    fuel = round(total * fuel_ratio, -1)
    stay = round(total * stay_ratio, -1)
    food = round(total * food_ratio, -1)
    activities = round(total * activity_ratio, -1)
    misc = max(0, int(total - (fuel + stay + food + activities)))

    actual_total = int(fuel + stay + food + activities + misc)

    # Keep per-day estimated costs consistent with the summary estimate.
    if days:
        daily_share = round(actual_total / len(days))
        for day in days:
            day.daily_estimated_cost_inr = int(daily_share)
            day.is_cost_estimate = True

    transport_label = (
        "Fuel, tolls & parking (estimate)"
        if prefs.transportation in ("car", "motorcycle")
        else f"Transport ({prefs.transportation}) (estimate)"
    )

    line_items = [
        BudgetLineItem(
            category=transport_label,
            estimated_inr=int(fuel),
            notes="Approximate travel expense; check live fuel rates and highway tolls before departure.",
            is_estimate=True,
        ),
        BudgetLineItem(
            category="Accommodation (estimate)",
            estimated_inr=int(stay),
            notes=f"Estimated stay for {max(1, num_days - 1)} night(s) for {travelers} traveler(s).",
            is_estimate=True,
        ),
        BudgetLineItem(
            category="Food & dining (estimate)",
            estimated_inr=int(food),
            notes="Estimated meals, tea/coffee stops, and local snacks.",
            is_estimate=True,
        ),
        BudgetLineItem(
            category="Attractions & activities (estimate)",
            estimated_inr=int(activities),
            notes="Estimated entry tickets, local permits, or activity fees.",
            is_estimate=True,
        ),
        BudgetLineItem(
            category="Buffer & miscellaneous (estimate)",
            estimated_inr=int(misc),
            notes="Recommended contingency reserve for unexpected stops.",
            is_estimate=True,
        ),
    ]

    return BudgetBreakdown(
        currency="INR",
        total_estimated_inr=actual_total,
        per_person_estimated_inr=round(actual_total / travelers),
        target_budget_inr=target,
        within_budget=(actual_total <= target) if target is not None else None,
        line_items=line_items,
        is_estimate=True,
    )


def _activity_from_place(
    time_slot: str,
    place: VerifiedPlace,
    description: str,
    estimated_cost_inr: int,
) -> ActivityItem:
    return ActivityItem(
        time_slot=time_slot,
        title=place.name,
        category="restaurant" if place.category == "restaurant" else "attraction",
        description=description,
        estimated_cost_inr=estimated_cost_inr,
        is_cost_estimate=True,
        verified_place_id=place.place_id,
        verified_address=place.formatted_address,
        verified_rating=place.rating,
        google_maps_uri=place.google_maps_uri,
        source="google_maps_verified",
    )


def _build_demo_itinerary(
    prefs: TravelPreferences,
    bundle: PlacesDataBundle,
    reason: str,
) -> ItineraryResponse:
    """Create a transparent, structured demo fallback itinerary without fabricated facts."""
    destination = prefs.destination or "Destination"
    source = prefs.source
    days: list[DayItinerary] = []

    attractions_pool = list(bundle.attractions)
    restaurants_pool = list(bundle.restaurants)
    attr_idx = 0
    rest_idx = 0

    route_note = (
        f"Verified Google Maps route: {bundle.route.distance_km} km "
        f"(estimated {bundle.route.duration_text} via {bundle.route.travel_mode})."
        if bundle.route
        else "Exact route distance, live traffic, and travel time are not available in demo mode — check Google Maps before departure."
    )

    interest_phrase = (
        ", ".join(prefs.interests[:3]) if prefs.interests else "sightseeing and local food"
    )

    for day_num in range(1, prefs.duration_days + 1):
        activities: list[ActivityItem] = []

        if day_num == 1 and source:
            activities.append(
                ActivityItem(
                    time_slot="Morning",
                    title=f"Depart {source} toward {destination} by {prefs.transportation}",
                    category="travel",
                    description=f"Start early for a smoother drive from {source} to {destination}. {route_note}",
                    estimated_cost_inr=0,
                    is_cost_estimate=True,
                    source="demo_fallback",
                )
            )
        elif attr_idx < len(attractions_pool):
            place = attractions_pool[attr_idx]
            attr_idx += 1
            activities.append(
                _activity_from_place(
                    time_slot="Morning",
                    place=place,
                    description=f"Explore {place.name} (verify current opening hours on Google Maps before visiting).",
                    estimated_cost_inr=300,
                )
            )
        else:
            activities.append(
                ActivityItem(
                    time_slot="Morning",
                    title=f"Morning {interest_phrase} exploration in {destination}",
                    category="attraction",
                    description=(
                        f"Discover top-rated spots in {destination} matching your interest in {interest_phrase}. "
                        "Enable Google Maps Places lookup to populate verified place names, addresses, and ratings."
                    ),
                    estimated_cost_inr=350,
                    is_cost_estimate=True,
                    source="demo_fallback",
                )
            )

        if rest_idx < len(restaurants_pool):
            rest = restaurants_pool[rest_idx]
            rest_idx += 1
            activities.append(
                _activity_from_place(
                    time_slot="Afternoon",
                    place=rest,
                    description=f"Stop for lunch at {rest.name}. Check live timings and menu preferences on Google Maps.",
                    estimated_cost_inr=450,
                )
            )
        else:
            activities.append(
                ActivityItem(
                    time_slot="Afternoon",
                    title=f"Local lunch stop in {destination}",
                    category="restaurant",
                    description=(
                        "Sample regional cuisine at a well-reviewed restaurant near your route. "
                        "(Demo suggestion — enable Google Maps Places API for verified restaurant listings.)"
                    ),
                    estimated_cost_inr=450,
                    is_cost_estimate=True,
                    source="demo_fallback",
                )
            )

        if day_num == prefs.duration_days and source:
            activities.append(
                ActivityItem(
                    time_slot="Evening",
                    title=f"Return journey from {destination} to {source}",
                    category="travel",
                    description="Wrap up souvenir stops and plan rest breaks along the highway back home.",
                    estimated_cost_inr=0,
                    is_cost_estimate=True,
                    source="demo_fallback",
                )
            )
        elif attr_idx < len(attractions_pool):
            place = attractions_pool[attr_idx]
            attr_idx += 1
            activities.append(
                _activity_from_place(
                    time_slot="Evening",
                    place=place,
                    description=f"Spend the late afternoon/evening at {place.name}.",
                    estimated_cost_inr=250,
                )
            )
        else:
            activities.append(
                ActivityItem(
                    time_slot="Evening",
                    title=f"Sunset viewpoint & relaxed evening walk in {destination}",
                    category="activity",
                    description=(
                        "Unwind at a scenic spot or lively local market in the evening. "
                        "(Verify crowd levels and closing hours locally.)"
                    ),
                    estimated_cost_inr=300,
                    is_cost_estimate=True,
                    source="demo_fallback",
                )
            )

        day_title = (
            f"Travel from {source} to {destination}"
            if day_num == 1 and source
            else (
                f"Final Highlights & Return to {source}"
                if day_num == prefs.duration_days and source
                else f"Day {day_num} in {destination}"
            )
        )

        days.append(
            DayItinerary(
                day_number=day_num,
                title=day_title,
                summary=f"Demo plan balancing {interest_phrase} at a comfortable pace.",
                activities=activities,
                daily_estimated_cost_inr=0,
                is_cost_estimate=True,
                overnight_stay_suggestion=(
                    f"Budget-friendly hotel or homestay near central {destination} (estimate)."
                    if day_num < prefs.duration_days
                    else None
                ),
            )
        )

    budget_estimate = _compute_budget_breakdown(prefs, days)

    rec_attractions = [p.name for p in bundle.attractions] or [
        f"Top heritage or scenic landmarks in {destination} (demo suggestion — configure Places API for verified listings)"
    ]
    rec_restaurants = [p.name for p in bundle.restaurants] or [
        f"Well-rated regional eateries in {destination} (demo suggestion — configure Places API for verified listings)"
    ]

    tips = [
        "Verify attraction opening hours, entry rules, and live traffic on Google Maps before setting out.",
        "Keep a small emergency cash buffer alongside UPI/card options for highway tolls and smaller eateries.",
        "Book stays in advance during weekends, holidays, and peak travel seasons to stay within your estimated INR budget.",
    ]
    if prefs.trip_style == "family":
        tips.append("Schedule afternoon rest breaks and confirm kid/senior accessibility for each stop.")
    if prefs.trip_style == "adventure" or "adventure" in prefs.interests:
        tips.append("Carry sturdy footwear, hydration, and check weather advisories before outdoor activities.")
    if prefs.transportation in ("car", "motorcycle"):
        tips.append("Inspect tyres, brakes, and fuel levels before starting your highway leg.")

    warnings = list(bundle.warnings)
    warnings.insert(0, reason)

    title_prefix = f"{source} to {destination}" if source else destination
    return ItineraryResponse(
        trip_title=f"{title_prefix} — {prefs.duration_days}-Day Demo Trip Plan",
        summary=(
            f"Demo-mode {prefs.duration_days}-day itinerary for {title_prefix} "
            f"tailored for {prefs.travelers} traveler(s) focusing on {interest_phrase} "
            f"by {prefs.transportation}."
        ),
        parsed_preferences=prefs,
        days=days,
        budget_estimate=budget_estimate,
        recommended_attractions=rec_attractions,
        recommended_restaurants=rec_restaurants,
        travel_tips=tips,
        verified_attractions=bundle.attractions,
        verified_restaurants=bundle.restaurants,
        verified_route=bundle.route,
        mode="demo_fallback",
        is_demo_fallback=True,
        data_warnings=warnings,
    )


def _call_gemini_structured(
    prompt: str,
    system_instruction: str,
    settings: Settings,
    genai_client: Any = None,
) -> ItineraryDraft:
    """Call Gemini via google-genai SDK and validate structured Pydantic output."""
    if genai_client is None:
        try:
            from google import genai
        except ImportError as exc:
            raise AIServiceError(
                "The 'google-genai' Python package is not installed. Run: pip install -r requirements.txt",
                status_code=500,
            ) from exc
        genai_client = genai.Client(api_key=settings.gemini_api_key)

    try:
        from google.genai import types

        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
            response_schema=ItineraryDraft,
        )
    except ImportError:
        config = {
            "system_instruction": system_instruction,
            "response_mime_type": "application/json",
            "response_schema": ItineraryDraft,
        }

    try:
        response = genai_client.models.generate_content(
            model=settings.gemini_model,
            contents=prompt,
            config=config,
        )
    except Exception as exc:
        # Never leak raw SDK details that might echo headers or secrets.
        logger.warning("Gemini API call failed: %s", exc.__class__.__name__)
        raise AIServiceError(
            "Unable to generate itinerary from Gemini API right now. Please try again shortly.",
            status_code=502,
        ) from exc

    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, ItineraryDraft):
        return parsed
    if isinstance(parsed, dict):
        try:
            return ItineraryDraft.model_validate(parsed)
        except ValidationError as exc:
            raise AIServiceError(
                "Gemini API returned structured output that did not match the itinerary schema.",
                status_code=502,
            ) from exc

    raw_text = getattr(response, "text", None)
    if not raw_text or not str(raw_text).strip():
        raise AIServiceError("Gemini API returned an empty response.", status_code=502)

    try:
        return ItineraryDraft.model_validate_json(str(raw_text))
    except ValidationError as exc:
        raise AIServiceError(
            "Gemini API returned invalid JSON for the itinerary response.",
            status_code=502,
        ) from exc


def generate_itinerary(
    travel_request: TravelRequest | dict[str, Any] | str,
    places_data: PlacesDataBundle | dict[str, Any] | None = None,
    *,
    settings: Optional[Settings] = None,
    genai_client: Any = None,
) -> ItineraryResponse:
    """Generate a personalized, structured day-wise travel itinerary.

    Args:
        travel_request: Natural-language query string, dict, or ``TravelRequest``.
        places_data: Optional verified Google Maps Places/Routes bundle.
        settings: Optional settings override (useful for testing).
        genai_client: Optional pre-configured Gemini client (useful for testing).

    Raises:
        MissingDestinationError: When no destination can be determined.
        AIServiceError: When ``GEMINI_API_KEY`` is configured and Gemini fails.
    """
    active_settings = settings or get_settings()
    query_text = (
        travel_request
        if isinstance(travel_request, str)
        else (
            travel_request.get("query", "")
            if isinstance(travel_request, dict)
            else travel_request.query
        )
    )
    prefs = parse_travel_request(travel_request)

    if not prefs.destination:
        raise MissingDestinationError(
            "Destination is required. Please specify where you want to travel "
            "(for example: 'Tirupati to Bengaluru, 3 days, ₹12,000')."
        )

    bundle = _normalize_places_bundle(prefs.destination, places_data)

    # Demo fallback strictly when GEMINI_API_KEY is missing (Rule 4).
    if not active_settings.has_gemini_key and genai_client is None:
        return _build_demo_itinerary(
            prefs=prefs,
            bundle=bundle,
            reason=(
                "Demo mode is active because live AI planning is currently unavailable."
            ),
        )

    prompt = _build_generation_prompt(query_text, prefs, bundle)
    draft = _call_gemini_structured(
        prompt=prompt,
        system_instruction=_SYSTEM_INSTRUCTION,
        settings=active_settings,
        genai_client=genai_client,
    )

    _match_verified_places(draft, bundle)

    # Always preserve authoritative parsed preferences and estimate disclaimers.
    draft.budget_estimate.is_estimate = True
    draft.budget_estimate.currency = "INR"
    if prefs.budget_inr is not None and draft.budget_estimate.target_budget_inr is None:
        draft.budget_estimate.target_budget_inr = prefs.budget_inr
        draft.budget_estimate.within_budget = (
            draft.budget_estimate.total_estimated_inr <= prefs.budget_inr
        )

    return ItineraryResponse(
        trip_title=draft.trip_title,
        summary=draft.summary,
        parsed_preferences=prefs,
        days=draft.days,
        budget_estimate=draft.budget_estimate,
        recommended_attractions=draft.recommended_attractions,
        recommended_restaurants=draft.recommended_restaurants,
        travel_tips=draft.travel_tips,
        verified_attractions=bundle.attractions,
        verified_restaurants=bundle.restaurants,
        verified_route=bundle.route,
        mode="gemini_ai",
        is_demo_fallback=False,
        data_warnings=list(bundle.warnings),
        refinement_summary=draft.refinement_summary,
    )


def _refine_demo_itinerary(
    existing: ItineraryResponse,
    user_message: str,
    reason: str,
) -> ItineraryResponse:
    """Apply simple deterministic refinements in demo mode when no Gemini key is set."""
    updated = existing.model_copy(deep=True)
    msg_lower = user_message.lower()
    changes: list[str] = []

    new_budget = _extract_budget_inr(user_message)
    if new_budget is not None:
        updated.parsed_preferences.budget_inr = new_budget
        updated.budget_estimate = _compute_budget_breakdown(
            updated.parsed_preferences,
            updated.days,
        )
        changes.append(f"updated estimated INR budget target to ₹{new_budget:,}")
    elif any(word in msg_lower for word in ("cheaper", "lower budget", "reduce budget", "save money")):
        current = updated.budget_estimate.total_estimated_inr
        reduced = max(1000, int(round(current * 0.8, -2)))
        updated.parsed_preferences.budget_inr = reduced
        updated.budget_estimate = _compute_budget_breakdown(
            updated.parsed_preferences,
            updated.days,
        )
        changes.append(f"lowered estimated INR budget target to ₹{reduced:,}")

    new_days = _extract_duration_days(user_message)
    if "add a day" in msg_lower or "add 1 day" in msg_lower or "extra day" in msg_lower:
        new_days = min(30, updated.parsed_preferences.duration_days + 1)

    if new_days is not None and new_days != len(updated.days):
        if new_days > len(updated.days):
            for day_num in range(len(updated.days) + 1, new_days + 1):
                updated.days.append(
                    DayItinerary(
                        day_number=day_num,
                        title=f"Added Day {day_num} in {updated.parsed_preferences.destination}",
                        summary="Extra flexible day added per your request (demo mode).",
                        activities=[
                            ActivityItem(
                                time_slot="Morning",
                                title=f"Additional sightseeing in {updated.parsed_preferences.destination}",
                                category="attraction",
                                description="Flexible slot for extra attractions, hidden gems, or rest.",
                                estimated_cost_inr=300,
                                is_cost_estimate=True,
                                source="demo_fallback",
                            ),
                            ActivityItem(
                                time_slot="Evening",
                                title="Relaxed dinner & local market walk",
                                category="restaurant",
                                description="Unwind and sample local dishes (verify timings locally).",
                                estimated_cost_inr=450,
                                is_cost_estimate=True,
                                source="demo_fallback",
                            ),
                        ],
                        daily_estimated_cost_inr=750,
                        is_cost_estimate=True,
                    )
                )
        else:
            updated.days = updated.days[:new_days]
        updated.parsed_preferences.duration_days = new_days
        updated.budget_estimate = _compute_budget_breakdown(
            updated.parsed_preferences,
            updated.days,
        )
        changes.append(f"adjusted itinerary duration to {new_days} day(s)")

    new_interests = _extract_keywords(user_message, _INTEREST_KEYWORDS)
    for interest in new_interests:
        if interest not in updated.parsed_preferences.interests:
            updated.parsed_preferences.interests.append(interest)
            changes.append(f"added interest '{interest}'")

    new_transports = _extract_keywords(user_message, _TRANSPORT_KEYWORDS)
    if new_transports:
        updated.parsed_preferences.transportation = new_transports[0]
        changes.append(f"switched transportation preference to {new_transports[0]}")

    if "vegetarian" in msg_lower or "pure veg" in msg_lower or "veg only" in msg_lower:
        updated.travel_tips.append("Prioritize pure-vegetarian restaurants and check Google Maps reviews before dining.")
        changes.append("highlighted vegetarian dining preferences")

    if not changes:
        updated.travel_tips.append(f"Refinement note: {user_message}")
        changes.append("recorded your requested preference in travel tips")

    updated.mode = "demo_fallback"
    updated.is_demo_fallback = True
    updated.refinement_summary = f"Demo refinement applied: {'; '.join(changes)}."
    if reason not in updated.data_warnings:
        updated.data_warnings.append(reason)
    return updated


def refine_itinerary(
    existing_itinerary: ItineraryResponse | dict[str, Any],
    user_message: str,
    *,
    settings: Optional[Settings] = None,
    genai_client: Any = None,
) -> ItineraryResponse:
    """Conversationally refine an existing itinerary based on a user message.

    Args:
        existing_itinerary: Previous ``ItineraryResponse`` or equivalent dict.
        user_message: Requested change (e.g., 'Make it more relaxed and vegetarian').
        settings: Optional settings override (useful for testing).
        genai_client: Optional pre-configured Gemini client (useful for testing).
    """
    cleaned_message = (user_message or "").strip()
    if len(cleaned_message) < 2:
        raise ValueError("Please describe how you would like to update the itinerary.")

    existing = (
        existing_itinerary
        if isinstance(existing_itinerary, ItineraryResponse)
        else ItineraryResponse.model_validate(existing_itinerary)
    )
    active_settings = settings or get_settings()

    if not active_settings.has_gemini_key and genai_client is None:
        return _refine_demo_itinerary(
            existing=existing,
            user_message=cleaned_message,
            reason=(
                "Demo refinement mode is active because live AI planning is currently unavailable."
            ),
        )

    bundle = PlacesDataBundle(
        destination=existing.parsed_preferences.destination or "",
        attractions=existing.verified_attractions,
        restaurants=existing.verified_restaurants,
        route=existing.verified_route,
        warnings=existing.data_warnings,
    )

    prompt = (
        f"Existing itinerary JSON:\n{existing.model_dump_json(indent=2)}\n\n"
        f"VERIFIED_GOOGLE_MAPS_DATA (do not modify or invent):\n"
        f"{_build_places_context_json(bundle)}\n\n"
        f"User modification request: {cleaned_message}\n\n"
        "Return the complete updated itinerary JSON with a clear refinement_summary."
    )

    draft = _call_gemini_structured(
        prompt=prompt,
        system_instruction=_REFINE_SYSTEM_INSTRUCTION,
        settings=active_settings,
        genai_client=genai_client,
    )

    _match_verified_places(draft, bundle)
    draft.budget_estimate.is_estimate = True
    draft.budget_estimate.currency = "INR"

    return ItineraryResponse(
        trip_title=draft.trip_title,
        summary=draft.summary,
        parsed_preferences=draft.parsed_preferences,
        days=draft.days,
        budget_estimate=draft.budget_estimate,
        recommended_attractions=draft.recommended_attractions,
        recommended_restaurants=draft.recommended_restaurants,
        travel_tips=draft.travel_tips,
        verified_attractions=bundle.attractions,
        verified_restaurants=bundle.restaurants,
        verified_route=bundle.route,
        mode="gemini_ai",
        is_demo_fallback=False,
        data_warnings=list(bundle.warnings),
        refinement_summary=draft.refinement_summary or f"Updated based on: {cleaned_message}",
    )
