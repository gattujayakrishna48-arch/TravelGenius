"""FastAPI entrypoint for Google Maps AI travel planning backend.

Stateless REST service — independent of any database or authentication layer.
Run locally with:
    uvicorn backend.app.main:app --reload --port 8000
"""

from __future__ import annotations

from typing import Literal, Optional

import time
from collections import defaultdict, deque

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.app.config import get_settings
from backend.app.schemas import (
    HealthResponse,
    ItineraryResponse,
    PlacesSearchResponse,
    RefineRequest,
    RouteResponse,
    TravelMode,
    TravelRequest,
)
from backend.app.services.ai_agent import (
    AIServiceError,
    MissingDestinationError,
    generate_itinerary,
    parse_travel_request,
    refine_itinerary,
)
from backend.app.services.maps_service import (
    GoogleMapsService,
    MapsAPIError,
)

settings = get_settings()

app = FastAPI(
    title="Google Maps AI Travel Planner API",
    description=(
        "AI-powered road trip and travel itinerary planning backend combining "
        "Google Gemini (google-genai SDK) with verified Google Maps Places API "
        "(New) and Routes API data."
    ),
    version="1.0.0",
    docs_url="/docs" if settings.expose_docs else None,
    redoc_url="/redoc" if settings.expose_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_RATE_WINDOW_SECONDS = 60.0
_RATE_LIMITS = {
    "/api/travel/plan": 15,
    "/api/travel/refine": 15,
    "/api/travel/places": 30,
    "/api/travel/route": 30,
    "/api/health": 60,
}


@app.middleware("http")
async def security_and_rate_limit_middleware(request: Request, call_next):
    """Apply baseline security headers and simple per-IP API rate limits."""
    path = request.url.path
    limit = _RATE_LIMITS.get(path)
    if limit is not None:
        forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
        client_ip = forwarded or (request.client.host if request.client else "unknown")
        bucket_key = f"{client_ip}:{path}"
        now = time.monotonic()
        cutoff = now - _RATE_WINDOW_SECONDS
        bucket = _RATE_BUCKETS[bucket_key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please wait a moment and try again."},
                headers={"Retry-After": str(int(_RATE_WINDOW_SECONDS))},
            )
        bucket.append(now)

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception):
    """Return a generic error response without stack traces or secret leakage."""
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error."},
    )


@app.get("/api/health", response_model=HealthResponse, tags=["Health"])
def health_check() -> HealthResponse:
    """Report service readiness without exposing keys or internal model names."""
    current = get_settings()
    return HealthResponse(
        ai_available=current.has_gemini_key,
        maps_available=current.has_maps_key,
    )


@app.post("/api/travel/plan", response_model=ItineraryResponse, tags=["Travel"])
def plan_trip(request: TravelRequest) -> ItineraryResponse:
    """Generate a structured day-wise travel itinerary from a natural-language request."""
    current = get_settings()

    try:
        prefs = parse_travel_request(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not prefs.destination:
        raise HTTPException(
            status_code=400,
            detail=(
                "Destination is required. Please include a destination in your request "
                "(for example: 'Tirupati to Bengaluru, 3 days, ₹12,000')."
            ),
        )

    places_bundle = None
    if request.fetch_maps_data:
        maps_service = GoogleMapsService(settings=current)
        places_bundle = maps_service.fetch_travel_context(
            destination=prefs.destination,
            source=prefs.source,
            interests=prefs.interests,
            transportation=prefs.transportation,
        )

    try:
        return generate_itinerary(
            request,
            places_data=places_bundle,
            settings=current,
        )
    except MissingDestinationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@app.post("/api/travel/refine", response_model=ItineraryResponse, tags=["Travel"])
def refine_trip(request: RefineRequest) -> ItineraryResponse:
    """Modify an existing itinerary based on a conversational follow-up message."""
    current = get_settings()
    try:
        return refine_itinerary(
            existing_itinerary=request.existing_itinerary,
            user_message=request.user_message,
            settings=current,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@app.get("/api/travel/places", response_model=PlacesSearchResponse, tags=["Maps"])
def get_places(
    query: str = Query(..., min_length=2, max_length=200, description="Place search text."),
    category: Literal["attraction", "restaurant", "all"] = Query(
        default="attraction",
        description="Filter result type category.",
    ),
    limit: int = Query(default=6, ge=1, le=20),
) -> PlacesSearchResponse:
    """Retrieve verified tourist attractions or restaurants from Google Maps Places API (New)."""
    maps_service = GoogleMapsService(settings=get_settings())
    included_type = "restaurant" if category == "restaurant" else None
    place_category: Literal["attraction", "restaurant", "other"] = (
        "other" if category == "all" else category
    )
    try:
        places = maps_service.search_places(
            text_query=query,
            category=place_category,
            page_size=limit,
            included_type=included_type,
        )
    except MapsAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return PlacesSearchResponse(query=query, category=category, places=places)


@app.get("/api/travel/route", response_model=RouteResponse, tags=["Maps"])
def get_route(
    origin: str = Query(..., min_length=2, max_length=200, description="Starting location."),
    destination: str = Query(..., min_length=2, max_length=200, description="Target location."),
    travel_mode: TravelMode = Query(default="DRIVE"),
    avoid_tolls: bool = Query(default=False),
    avoid_highways: bool = Query(default=False),
) -> RouteResponse:
    """Retrieve verified route distance and estimated duration from Google Maps Routes API."""
    maps_service = GoogleMapsService(settings=get_settings())
    try:
        route = maps_service.compute_route(
            origin=origin,
            destination=destination,
            travel_mode=travel_mode,
            avoid_tolls=avoid_tolls,
            avoid_highways=avoid_highways,
        )
    except MapsAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return RouteResponse(route=route, warnings=list(route.warnings))
