"""Pydantic v2 schemas for travel planning requests, Maps data, and itineraries.

Every response clearly separates verified Google Maps Platform data from
AI-generated suggestions and marks all cost calculations as INR estimates.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

DataSource = Literal[
    "google_maps_verified",
    "ai_suggestion",
    "demo_fallback",
]

TravelMode = Literal["DRIVE", "TWO_WHEELER", "TRANSIT", "WALK", "BICYCLE"]


class Coordinates(BaseModel):
    """Geographic latitude/longitude pair."""

    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)


class VerifiedPlace(BaseModel):
    """Place record returned by Google Maps Places API (New).

    Optional fields such as rating, user_rating_count, price_level, and
    opening_hours are only populated when explicitly provided by Google Maps.
    """

    place_id: str = Field(..., description="Google Maps Place ID.")
    name: str = Field(..., description="Official display name from Google Maps.")
    formatted_address: Optional[str] = None
    primary_type: Optional[str] = None
    category: Literal["attraction", "restaurant", "other"] = "other"
    location: Optional[Coordinates] = None
    rating: Optional[float] = Field(default=None, ge=0.0, le=5.0)
    user_rating_count: Optional[int] = Field(default=None, ge=0)
    price_level: Optional[str] = None
    opening_hours: Optional[list[str]] = Field(
        default=None,
        description="Weekday opening hours only when returned by Google Maps.",
    )
    google_maps_uri: Optional[str] = None
    source: Literal["google_maps_verified"] = "google_maps_verified"


class RouteInfo(BaseModel):
    """Verified route metrics returned by Google Maps Routes API."""

    origin: str
    destination: str
    travel_mode: TravelMode = "DRIVE"
    distance_meters: int = Field(..., ge=0)
    distance_km: float = Field(..., ge=0.0)
    duration_seconds: int = Field(..., ge=0)
    duration_text: str
    encoded_polyline: Optional[str] = None
    routing_preference: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)
    source: Literal["google_maps_verified"] = "google_maps_verified"


class PlacesDataBundle(BaseModel):
    """Verified Google Maps data passed into the AI travel planning engine."""

    destination: str
    attractions: list[VerifiedPlace] = Field(default_factory=list)
    restaurants: list[VerifiedPlace] = Field(default_factory=list)
    route: Optional[RouteInfo] = None
    warnings: list[str] = Field(default_factory=list)


class TravelPreferences(BaseModel):
    """Parsed or explicitly provided trip parameters."""

    source: Optional[str] = Field(
        default=None, description="Starting city or location."
    )
    destination: Optional[str] = Field(
        default=None, description="Target city, region, or road-trip destination."
    )
    duration_days: int = Field(
        default=3, ge=1, le=30, description="Total trip length in days."
    )
    budget_inr: Optional[int] = Field(
        default=None, gt=0, description="Approximate total budget in INR."
    )
    travelers: int = Field(default=1, ge=1, le=20)
    interests: list[str] = Field(default_factory=list)
    transportation: str = Field(
        default="car", description="Preferred mode (car, bike, bus, train, flight, etc.)."
    )
    trip_style: Optional[str] = Field(
        default=None, description="e.g., budget, family, adventure, relaxed, spiritual."
    )


class TravelRequest(BaseModel):
    """Request payload for POST /api/travel/plan."""

    query: str = Field(
        ...,
        min_length=3,
        max_length=1500,
        description="Natural-language travel request.",
    )
    source: Optional[str] = Field(
        default=None, max_length=150, description="Optional explicit origin override."
    )
    destination: Optional[str] = Field(
        default=None,
        max_length=150,
        description="Optional explicit destination override.",
    )
    duration_days: Optional[int] = Field(default=None, ge=1, le=30)
    budget_inr: Optional[int] = Field(default=None, gt=0, le=50_000_000)
    travelers: Optional[int] = Field(default=None, ge=1, le=20)
    interests: list[str] = Field(default_factory=list)
    transportation: Optional[str] = Field(default=None, max_length=80)
    fetch_maps_data: bool = Field(
        default=True,
        description="Whether the backend should enrich with Google Maps Places/Routes.",
    )

    @field_validator("query")
    @classmethod
    def _strip_query(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Please provide a travel request describing your trip.")
        return cleaned


class ActivityItem(BaseModel):
    """A single scheduled stop or activity within a day."""

    time_slot: str = Field(
        ..., description="Suggested part of day (e.g., Morning, Afternoon, Evening)."
    )
    title: str
    category: Literal[
        "attraction", "restaurant", "travel", "accommodation", "activity", "rest"
    ] = "activity"
    description: str
    estimated_cost_inr: int = Field(default=0, ge=0)
    is_cost_estimate: bool = True
    verified_place_id: Optional[str] = Field(
        default=None,
        description="Set only when matched to a Google Maps Places API result.",
    )
    verified_address: Optional[str] = Field(
        default=None,
        description="Copied directly from Google Maps when available; never invented.",
    )
    verified_rating: Optional[float] = Field(default=None, ge=0.0, le=5.0)
    google_maps_uri: Optional[str] = None
    source: DataSource = "ai_suggestion"
    notes: Optional[str] = None


class DayItinerary(BaseModel):
    """Day-wise itinerary breakdown."""

    day_number: int = Field(..., ge=1)
    title: str
    summary: str
    activities: list[ActivityItem] = Field(default_factory=list)
    daily_estimated_cost_inr: int = Field(default=0, ge=0)
    is_cost_estimate: bool = True
    overnight_stay_suggestion: Optional[str] = None


class BudgetLineItem(BaseModel):
    """Single expense category in INR (always labeled as an estimate)."""

    category: str
    estimated_inr: int = Field(..., ge=0)
    notes: str
    is_estimate: bool = True


class BudgetBreakdown(BaseModel):
    """Estimated INR expense breakdown for the entire trip."""

    currency: Literal["INR"] = "INR"
    total_estimated_inr: int = Field(..., ge=0)
    per_person_estimated_inr: int = Field(..., ge=0)
    target_budget_inr: Optional[int] = Field(default=None, ge=0)
    within_budget: Optional[bool] = None
    line_items: list[BudgetLineItem] = Field(default_factory=list)
    is_estimate: bool = True
    estimate_disclaimer: str = (
        "All costs are approximate estimates in INR and may vary by season, "
        "fuel prices, availability, and personal choices."
    )


class ItineraryDraft(BaseModel):
    """Structured schema passed to Gemini response_schema for itinerary generation.

    Verified route metrics and raw Google Maps place lists are attached
    separately by the backend so the LLM cannot overwrite verified Maps facts.
    """

    trip_title: str
    summary: str
    parsed_preferences: TravelPreferences
    days: list[DayItinerary]
    budget_estimate: BudgetBreakdown
    recommended_attractions: list[str] = Field(default_factory=list)
    recommended_restaurants: list[str] = Field(default_factory=list)
    travel_tips: list[str] = Field(default_factory=list)
    refinement_summary: Optional[str] = None


class ItineraryResponse(BaseModel):
    """Final API response combining verified Google Maps data and AI planning."""

    trip_title: str
    summary: str
    parsed_preferences: TravelPreferences
    days: list[DayItinerary]
    budget_estimate: BudgetBreakdown
    recommended_attractions: list[str] = Field(default_factory=list)
    recommended_restaurants: list[str] = Field(default_factory=list)
    travel_tips: list[str] = Field(default_factory=list)
    verified_attractions: list[VerifiedPlace] = Field(default_factory=list)
    verified_restaurants: list[VerifiedPlace] = Field(default_factory=list)
    verified_route: Optional[RouteInfo] = None
    mode: Literal["gemini_ai", "demo_fallback"] = "gemini_ai"
    is_demo_fallback: bool = False
    data_attribution_notice: str = (
        "Verified place names, addresses, ratings, and route metrics come strictly "
        "from Google Maps Platform APIs when available. Itinerary descriptions, "
        "schedules, tips, and INR expenses are AI-generated suggestions/estimates."
    )
    data_warnings: list[str] = Field(default_factory=list)
    refinement_summary: Optional[str] = None


class RefineRequest(BaseModel):
    """Request payload for POST /api/travel/refine."""

    existing_itinerary: ItineraryResponse
    user_message: str = Field(
        ...,
        min_length=2,
        max_length=1000,
        description="Requested modification to the itinerary.",
    )

    @field_validator("user_message")
    @classmethod
    def _strip_message(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please describe how you would like to update the itinerary.")
        return cleaned


class PlacesSearchResponse(BaseModel):
    """Response payload for GET /api/travel/places."""

    query: str
    category: Literal["attraction", "restaurant", "all"]
    places: list[VerifiedPlace] = Field(default_factory=list)
    source: Literal["google_maps_verified"] = "google_maps_verified"
    warnings: list[str] = Field(default_factory=list)


class RouteResponse(BaseModel):
    """Response payload for GET /api/travel/route."""

    route: RouteInfo
    warnings: list[str] = Field(default_factory=list)


class HealthResponse(BaseModel):
    """Simple readiness response without exposing secrets or internal model names."""

    status: Literal["ok"] = "ok"
    ai_available: bool
    maps_available: bool
