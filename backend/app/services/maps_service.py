"""Google Maps Platform REST client for Places API (New) and Routes API.

Important compliance & reliability notes:
- Uses Places API (New) Text Search (``places.googleapis.com/v1/places:searchText``)
  and Routes API (``routes.googleapis.com/directions/v2:computeRoutes``) instead
  of legacy Places/Directions endpoints.
- Always sends an explicit ``X-Goog-FieldMask`` (never ``*``) to minimize cost
  and payload size.
- Halts immediately on HTTP 400, 403, or 429 without automatic retries.
- Never invents opening hours, ratings, live traffic, or route distances.
- API keys are read strictly from environment settings and never logged.
"""

from __future__ import annotations

import logging
from typing import Literal, Optional
from urllib.parse import urlparse

import httpx

from backend.app.config import Settings, get_settings
from backend.app.schemas import (
    Coordinates,
    PlacesDataBundle,
    RouteInfo,
    TravelMode,
    VerifiedPlace,
)

logger = logging.getLogger(__name__)

PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
ROUTES_COMPUTE_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"

PLACES_FIELD_MASK = (
    "places.id,"
    "places.displayName,"
    "places.formattedAddress,"
    "places.primaryType,"
    "places.location,"
    "places.rating,"
    "places.userRatingCount,"
    "places.priceLevel,"
    "places.regularOpeningHours.weekdayDescriptions,"
    "places.googleMapsUri"
)

ROUTES_FIELD_MASK = (
    "routes.distanceMeters,"
    "routes.duration,"
    "routes.polyline.encodedPolyline,"
    "routes.warnings"
)

# HTTP statuses that must never be retried automatically.
_NON_RETRYABLE_STATUSES = frozenset({400, 403, 429})

_TRANSPORT_TO_TRAVEL_MODE: dict[str, TravelMode] = {
    "car": "DRIVE",
    "suv": "DRIVE",
    "drive": "DRIVE",
    "driving": "DRIVE",
    "cab": "DRIVE",
    "taxi": "DRIVE",
    "road trip": "DRIVE",
    "bike": "TWO_WHEELER",
    "motorcycle": "TWO_WHEELER",
    "scooter": "TWO_WHEELER",
    "two wheeler": "TWO_WHEELER",
    "two-wheeler": "TWO_WHEELER",
    "bus": "TRANSIT",
    "train": "TRANSIT",
    "transit": "TRANSIT",
    "public transport": "TRANSIT",
    "walk": "WALK",
    "walking": "WALK",
    "bicycle": "BICYCLE",
    "cycle": "BICYCLE",
}


class MapsAPIError(RuntimeError):
    """Raised when Google Maps Platform API calls fail or are misconfigured."""

    def __init__(
        self,
        message: str,
        status_code: int = 502,
        error_status: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_status = error_status


def map_transport_to_travel_mode(transportation: Optional[str]) -> TravelMode:
    """Normalize free-text transportation preference into a Routes API travelMode."""
    if not transportation:
        return "DRIVE"
    lowered = transportation.strip().lower()
    for keyword, mode in _TRANSPORT_TO_TRAVEL_MODE.items():
        if keyword in lowered:
            return mode
    return "DRIVE"


def format_duration_seconds(total_seconds: int) -> str:
    """Format seconds into a readable duration string (e.g., '5 hr 12 min')."""
    if total_seconds <= 0:
        return "0 min"
    minutes = round(total_seconds / 60)
    hours, rem_minutes = divmod(minutes, 60)
    if hours and rem_minutes:
        return f"{hours} hr {rem_minutes} min"
    if hours:
        return f"{hours} hr"
    return f"{max(rem_minutes, 1)} min"


def _parse_duration_field(raw_duration: Optional[str]) -> int:
    """Convert Routes API duration string like '18540s' into integer seconds."""
    if not raw_duration:
        return 0
    cleaned = raw_duration.strip().rstrip("s")
    try:
        return max(0, int(round(float(cleaned))))
    except ValueError:
        return 0


def _extract_error_details(response: httpx.Response) -> tuple[str, Optional[str]]:
    """Extract a safe error message and status from a Google Maps error response."""
    try:
        payload = response.json()
    except ValueError:
        payload = {}

    error_obj = payload.get("error") if isinstance(payload, dict) else None
    if isinstance(error_obj, dict):
        message = str(error_obj.get("message") or f"HTTP {response.status_code}")
        status = error_obj.get("status")
        return message, str(status) if status else None
    return f"Google Maps API returned HTTP {response.status_code}.", None


_ALLOWED_MAPS_HOSTS = frozenset(
    {"maps.google.com", "www.google.com", "google.com", "maps.app.goo.gl", "goo.gl"}
)


def _sanitize_google_maps_url(raw: object) -> Optional[str]:
    """Allow only HTTPS URLs pointing to trusted Google Maps domains."""
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        parsed = urlparse(raw.strip())
    except ValueError:
        return None
    if parsed.scheme != "https":
        return None
    host = (parsed.hostname or "").lower()
    if host not in _ALLOWED_MAPS_HOSTS:
        return None
    if host in ("www.google.com", "google.com") and not parsed.path.startswith("/maps"):
        return None
    return raw.strip()


def _safe_maps_error_message(status_code: int) -> str:
    """Return a clean user-facing error without echoing raw upstream payloads."""
    if status_code == 429:
        return "Mapping service quota reached. Please try again later."
    if status_code == 403:
        return "Mapping service rejected the request due to permissions or billing restrictions."
    if status_code == 400:
        return "Invalid Google Maps request parameters."
    return "Unable to reach Google Maps Platform right now."


class GoogleMapsService:
    """Client wrapper for Google Maps Places API (New) and Routes API."""

    def __init__(
        self,
        settings: Optional[Settings] = None,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        self.settings = settings or get_settings()
        self._http_client = http_client

    def _headers(self, field_mask: str) -> dict[str, str]:
        if not self.settings.google_maps_api_key:
            raise MapsAPIError(
                "Live mapping service is not available in this environment.",
                status_code=503,
                error_status="MISSING_API_KEY",
            )
        return {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.settings.google_maps_api_key,
            "X-Goog-FieldMask": field_mask,
            "X-Goog-Maps-Solution-ID": self.settings.maps_solution_id,
        }

    def _post_json(
        self,
        url: str,
        body: dict,
        field_mask: str,
    ) -> dict:
        """Send a single POST request with zero automatic retry on 400/403/429."""
        headers = self._headers(field_mask)
        try:
            if self._http_client is not None:
                response = self._http_client.post(
                    url,
                    json=body,
                    headers=headers,
                    timeout=self.settings.request_timeout_seconds,
                )
            else:
                with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                    response = client.post(url, json=body, headers=headers)
        except httpx.TimeoutException as exc:
            logger.warning("Google Maps API request timed out: %s", url)
            raise MapsAPIError(
                "Google Maps API request timed out. Please try again.",
                status_code=504,
                error_status="TIMEOUT",
            ) from exc
        except httpx.HTTPError as exc:
            logger.warning("Google Maps API network error: %s", exc.__class__.__name__)
            raise MapsAPIError(
                "Unable to reach Google Maps Platform APIs right now.",
                status_code=502,
                error_status="NETWORK_ERROR",
            ) from exc

        if response.status_code in _NON_RETRYABLE_STATUSES:
            _message, error_status = _extract_error_details(response)
            logger.warning(
                "Google Maps API rejected request (%s / %s); halting without retry.",
                response.status_code,
                error_status,
            )
            raise MapsAPIError(
                _safe_maps_error_message(response.status_code),
                status_code=response.status_code,
                error_status=error_status,
            )

        if response.status_code >= 400:
            _message, error_status = _extract_error_details(response)
            raise MapsAPIError(
                _safe_maps_error_message(response.status_code),
                status_code=502,
                error_status=error_status,
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise MapsAPIError(
                "Google Maps API returned an invalid JSON payload.",
                status_code=502,
                error_status="INVALID_JSON",
            ) from exc

        if not isinstance(data, dict):
            raise MapsAPIError(
                "Google Maps API returned an unexpected response format.",
                status_code=502,
                error_status="INVALID_PAYLOAD",
            )
        return data

    def search_places(
        self,
        text_query: str,
        category: Literal["attraction", "restaurant", "other"] = "other",
        page_size: int = 8,
        included_type: Optional[str] = None,
    ) -> list[VerifiedPlace]:
        """Fetch real places via Places API (New) Text Search.

        Returns only fields actually supplied by Google Maps.
        """
        cleaned_query = text_query.strip()
        if not cleaned_query:
            raise MapsAPIError("Place search query cannot be empty.", status_code=400)

        body: dict = {
            "textQuery": cleaned_query,
            "pageSize": max(1, min(page_size, 20)),
            "languageCode": "en",
            "regionCode": self.settings.maps_region_code,
        }
        if included_type:
            body["includedType"] = included_type

        data = self._post_json(
            PLACES_TEXT_SEARCH_URL,
            body=body,
            field_mask=PLACES_FIELD_MASK,
        )

        raw_places = data.get("places") or []
        results: list[VerifiedPlace] = []
        seen_ids: set[str] = set()

        for item in raw_places:
            if not isinstance(item, dict):
                continue
            place_id = str(item.get("id") or "").strip()
            display_name_obj = item.get("displayName") or {}
            name = str(display_name_obj.get("text") or "").strip()
            if not place_id or not name or place_id in seen_ids:
                continue
            seen_ids.add(place_id)

            loc_raw = item.get("location")
            location: Optional[Coordinates] = None
            if (
                isinstance(loc_raw, dict)
                and loc_raw.get("latitude") is not None
                and loc_raw.get("longitude") is not None
            ):
                location = Coordinates(
                    latitude=float(loc_raw["latitude"]),
                    longitude=float(loc_raw["longitude"]),
                )

            hours_obj = item.get("regularOpeningHours")
            weekday_hours: Optional[list[str]] = None
            if isinstance(hours_obj, dict):
                descriptions = hours_obj.get("weekdayDescriptions")
                if isinstance(descriptions, list) and descriptions:
                    weekday_hours = [str(line) for line in descriptions]

            rating = item.get("rating")
            rating_count = item.get("userRatingCount")

            results.append(
                VerifiedPlace(
                    place_id=place_id,
                    name=name,
                    formatted_address=item.get("formattedAddress"),
                    primary_type=item.get("primaryType"),
                    category=category,
                    location=location,
                    rating=float(rating) if rating is not None else None,
                    user_rating_count=int(rating_count) if rating_count is not None else None,
                    price_level=item.get("priceLevel"),
                    opening_hours=weekday_hours,
                    google_maps_uri=_sanitize_google_maps_url(item.get("googleMapsUri")),
                )
            )
        return results

    def compute_route(
        self,
        origin: str,
        destination: str,
        travel_mode: TravelMode = "DRIVE",
        avoid_tolls: bool = False,
        avoid_highways: bool = False,
    ) -> RouteInfo:
        """Compute verified distance and duration using Google Maps Routes API."""
        cleaned_origin = origin.strip()
        cleaned_destination = destination.strip()
        if not cleaned_origin or not cleaned_destination:
            raise MapsAPIError(
                "Both origin and destination are required to compute a route.",
                status_code=400,
            )

        body: dict = {
            "origin": {"address": cleaned_origin},
            "destination": {"address": cleaned_destination},
            "travelMode": travel_mode,
            "languageCode": "en-US",
            "units": "METRIC",
            "regionCode": self.settings.maps_region_code,
        }

        routing_preference: Optional[str] = None
        if travel_mode in ("DRIVE", "TWO_WHEELER"):
            routing_preference = "TRAFFIC_AWARE"
            body["routingPreference"] = routing_preference
            body["routeModifiers"] = {
                "avoidTolls": avoid_tolls,
                "avoidHighways": avoid_highways,
                "avoidFerries": False,
            }

        data = self._post_json(
            ROUTES_COMPUTE_URL,
            body=body,
            field_mask=ROUTES_FIELD_MASK,
        )

        routes = data.get("routes") or []
        if not routes:
            raise MapsAPIError(
                f"No route found from '{cleaned_origin}' to '{cleaned_destination}'.",
                status_code=404,
                error_status="ZERO_RESULTS",
            )

        primary = routes[0]
        distance_meters = int(primary.get("distanceMeters") or 0)
        duration_seconds = _parse_duration_field(primary.get("duration"))
        polyline_obj = primary.get("polyline") or {}
        encoded_polyline = polyline_obj.get("encodedPolyline")
        warnings = [str(w) for w in (primary.get("warnings") or [])]

        return RouteInfo(
            origin=cleaned_origin,
            destination=cleaned_destination,
            travel_mode=travel_mode,
            distance_meters=distance_meters,
            distance_km=round(distance_meters / 1000.0, 2),
            duration_seconds=duration_seconds,
            duration_text=format_duration_seconds(duration_seconds),
            encoded_polyline=encoded_polyline,
            routing_preference=routing_preference,
            warnings=warnings,
        )

    def fetch_travel_context(
        self,
        destination: str,
        source: Optional[str] = None,
        interests: Optional[list[str]] = None,
        transportation: Optional[str] = None,
        page_size: int = 6,
    ) -> PlacesDataBundle:
        """Fetch attractions, restaurants, and route info for itinerary grounding.

        Gracefully degrades partial failures into ``warnings`` instead of
        fabricating unverified Google Maps data.
        """
        warnings: list[str] = []
        attractions: list[VerifiedPlace] = []
        restaurants: list[VerifiedPlace] = []
        route: Optional[RouteInfo] = None

        if not self.settings.has_maps_key:
            warnings.append(
                "Live map lookup is currently unavailable; verified places, ratings, "
                "opening hours, and route distances are not included."
            )
            return PlacesDataBundle(destination=destination, warnings=warnings)

        interest_hint = ""
        if interests:
            top = ", ".join(interests[:2])
            interest_hint = f" {top}"

        try:
            attractions = self.search_places(
                text_query=f"top tourist attractions{interest_hint} in {destination}",
                category="attraction",
                page_size=page_size,
            )
        except MapsAPIError as exc:
            warnings.append(f"Attractions lookup failed: {exc}")

        try:
            restaurants = self.search_places(
                text_query=f"popular local restaurants in {destination}",
                category="restaurant",
                page_size=page_size,
                included_type="restaurant",
            )
        except MapsAPIError as exc:
            warnings.append(f"Restaurants lookup failed: {exc}")

        if source:
            travel_mode = map_transport_to_travel_mode(transportation)
            try:
                route = self.compute_route(
                    origin=source,
                    destination=destination,
                    travel_mode=travel_mode,
                )
            except MapsAPIError as exc:
                warnings.append(f"Route lookup failed: {exc}")

        return PlacesDataBundle(
            destination=destination,
            attractions=attractions,
            restaurants=restaurants,
            route=route,
            warnings=warnings,
        )
