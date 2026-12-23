"""Comprehensive unit tests for Google Maps AI travel planning backend.

Covers all required scenarios:
1. Tirupati to Bengaluru, 3 days, ₹12,000.
2. Hyderabad to Goa, 5 days, ₹20,000.
3. Budget-friendly family trip.
4. Adventure-focused road trip.
5. Missing destination.
6. Missing API key (demo fallback).
7. Gemini API failure.
8. User requests itinerary modification (conversational refinement).
Plus Google Maps Places API (New) and Routes API service behavior.

Run with either:
    pytest -v
or:
    python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import json
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx

from backend.app.config import Settings
from backend.app.schemas import (
    ActivityItem,
    BudgetBreakdown,
    BudgetLineItem,
    DayItinerary,
    ItineraryDraft,
    PlacesDataBundle,
    RouteInfo,
    TravelPreferences,
    TravelRequest,
    VerifiedPlace,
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
    format_duration_seconds,
    map_transport_to_travel_mode,
)


def _demo_settings() -> Settings:
    return Settings(
        gemini_api_key=None,
        google_maps_api_key=None,
        gemini_model="gemini-helium",
    )


def _live_settings() -> Settings:
    return Settings(
        gemini_api_key="test-key-not-real",
        google_maps_api_key="test-maps-key-not-real",
        gemini_model="gemini-helium",
    )


def _sample_verified_bundle(source: str = "Tirupati", dest: str = "Bengaluru") -> PlacesDataBundle:
    return PlacesDataBundle(
        destination=dest,
        attractions=[
            VerifiedPlace(
                place_id="place_lalbagh",
                name="Lalbagh Botanical Garden",
                formatted_address="Mavalli, Bengaluru, Karnataka",
                category="attraction",
                rating=4.5,
                user_rating_count=120000,
                google_maps_uri="https://maps.google.com/?cid=123",
            )
        ],
        restaurants=[
            VerifiedPlace(
                place_id="place_mtr",
                name="MTR - Mavalli Tiffin Rooms",
                formatted_address="Lalbagh Road, Bengaluru, Karnataka",
                category="restaurant",
                rating=4.4,
                user_rating_count=45000,
                google_maps_uri="https://maps.google.com/?cid=456",
            )
        ],
        route=RouteInfo(
            origin=source,
            destination=dest,
            travel_mode="DRIVE",
            distance_meters=250400,
            distance_km=250.4,
            duration_seconds=18600,
            duration_text="5 hr 10 min",
            routing_preference="TRAFFIC_AWARE",
        ),
    )


def _fake_draft(
    source: str = "Tirupati",
    dest: str = "Bengaluru",
    days: int = 3,
    budget_inr: int = 12000,
) -> ItineraryDraft:
    return ItineraryDraft(
        trip_title=f"{source} to {dest} Road Trip",
        summary=f"Personalized {days}-day trip from {source} to {dest}.",
        parsed_preferences=TravelPreferences(
            source=source,
            destination=dest,
            duration_days=days,
            budget_inr=budget_inr,
            travelers=2,
            interests=["heritage & history", "local food"],
            transportation="car",
        ),
        days=[
            DayItinerary(
                day_number=1,
                title="Drive & City Icons",
                summary="Scenic drive and classic Bengaluru sightseeing.",
                activities=[
                    ActivityItem(
                        time_slot="Morning",
                        title="Lalbagh Botanical Garden",
                        category="attraction",
                        description="Relaxed stroll through the botanical garden.",
                        estimated_cost_inr=100,
                        verified_place_id="place_lalbagh",
                        source="google_maps_verified",
                    ),
                    ActivityItem(
                        time_slot="Afternoon",
                        title="Hallucinated Cafe Claiming Verified",
                        category="restaurant",
                        description="Should be downgraded to ai_suggestion.",
                        estimated_cost_inr=600,
                        verified_place_id="fake_id_not_in_maps",
                        verified_address="Fake Address 999",
                        verified_rating=4.9,
                        source="google_maps_verified",
                    ),
                ],
                daily_estimated_cost_inr=700,
            )
        ],
        budget_estimate=BudgetBreakdown(
            currency="INR",
            total_estimated_inr=11500,
            per_person_estimated_inr=5750,
            target_budget_inr=budget_inr,
            within_budget=True,
            line_items=[
                BudgetLineItem(
                    category="Fuel & tolls (estimate)",
                    estimated_inr=3500,
                    notes="Estimated highway cost.",
                )
            ],
        ),
        recommended_attractions=["Lalbagh Botanical Garden"],
        recommended_restaurants=["MTR - Mavalli Tiffin Rooms"],
        travel_tips=["Leave early to beat city traffic."],
    )


class TestTravelPlanningScenarios(unittest.TestCase):
    """Test natural-language parsing, planning, fallback, refinement, and errors."""

    def test_tirupati_to_bengaluru_3_days_12000(self) -> None:
        query = "Plan a trip from Tirupati to Bengaluru for 3 days with budget ₹12,000 by car"
        prefs = parse_travel_request(query)
        self.assertEqual(prefs.source, "Tirupati")
        self.assertEqual(prefs.destination, "Bengaluru")
        self.assertEqual(prefs.duration_days, 3)
        self.assertEqual(prefs.budget_inr, 12000)
        self.assertEqual(prefs.transportation, "car")

        bundle = _sample_verified_bundle("Tirupati", "Bengaluru")
        result = generate_itinerary(query, places_data=bundle, settings=_demo_settings())

        self.assertEqual(len(result.days), 3)
        self.assertEqual(result.budget_estimate.currency, "INR")
        self.assertTrue(result.budget_estimate.is_estimate)
        self.assertEqual(result.budget_estimate.target_budget_inr, 12000)
        self.assertIsNotNone(result.verified_route)
        self.assertEqual(result.verified_route.distance_km, 250.4)
        self.assertTrue(result.is_demo_fallback)
        self.assertTrue(any(a.source == "google_maps_verified" for d in result.days for a in d.activities))

    def test_hyderabad_to_goa_5_days_20000(self) -> None:
        query = "Hyderabad to Goa, 5 days, ₹20,000 road trip for beaches and seafood"
        result = generate_itinerary(query, settings=_demo_settings())

        self.assertEqual(result.parsed_preferences.source, "Hyderabad")
        self.assertEqual(result.parsed_preferences.destination, "Goa")
        self.assertEqual(result.parsed_preferences.duration_days, 5)
        self.assertEqual(result.parsed_preferences.budget_inr, 20000)
        self.assertIn("beaches", result.parsed_preferences.interests)
        self.assertEqual(len(result.days), 5)
        self.assertTrue(result.budget_estimate.is_estimate)
        # Never invent verified route distances when Maps API data is absent.
        self.assertIsNone(result.verified_route)

    def test_budget_friendly_family_trip(self) -> None:
        query = "Budget-friendly family trip to Mysore for 3 days under Rs. 15,000 with kids"
        result = generate_itinerary(query, settings=_demo_settings())

        self.assertEqual(result.parsed_preferences.destination, "Mysore")
        self.assertEqual(result.parsed_preferences.trip_style, "budget")
        self.assertIn("family", result.parsed_preferences.interests)
        self.assertEqual(result.parsed_preferences.travelers, 4)
        self.assertEqual(result.budget_estimate.target_budget_inr, 15000)
        self.assertTrue(all(item.is_estimate for item in result.budget_estimate.line_items))

    def test_adventure_focused_road_trip(self) -> None:
        query = "Adventure-focused road trip from Bengaluru to Chikmagalur for 4 days by bike for trekking and camping"
        result = generate_itinerary(query, settings=_demo_settings())

        self.assertEqual(result.parsed_preferences.source, "Bengaluru")
        self.assertEqual(result.parsed_preferences.destination, "Chikmagalur")
        self.assertEqual(result.parsed_preferences.duration_days, 4)
        self.assertEqual(result.parsed_preferences.transportation, "motorcycle")
        self.assertIn("adventure", result.parsed_preferences.interests)
        self.assertTrue(any("footwear" in tip.lower() or "weather" in tip.lower() for tip in result.travel_tips))

    def test_missing_destination_raises_error(self) -> None:
        with self.assertRaises(MissingDestinationError):
            generate_itinerary("Plan a 3-day budget trip with ₹10,000", settings=_demo_settings())

        with self.assertRaises(MissingDestinationError):
            generate_itinerary(TravelRequest(query="Looking for a fun weekend getaway"), settings=_demo_settings())

        with self.assertRaises(MissingDestinationError):
            generate_itinerary("I want to plan a road trip", settings=_demo_settings())

    def test_missing_api_key_uses_demo_fallback(self) -> None:
        result = generate_itinerary(
            "Tirupati to Bengaluru, 3 days, ₹12,000",
            places_data=None,
            settings=_demo_settings(),
        )
        self.assertEqual(result.mode, "demo_fallback")
        self.assertTrue(result.is_demo_fallback)
        self.assertTrue(any("demo mode" in warning.lower() for warning in result.data_warnings))
        self.assertFalse(any("GEMINI_API_KEY" in warning for warning in result.data_warnings))
        self.assertIsNone(result.verified_route)
        self.assertEqual(result.verified_attractions, [])
        self.assertEqual(result.verified_restaurants, [])

    def test_gemini_structured_response_and_hallucination_guard(self) -> None:
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = SimpleNamespace(
            parsed=_fake_draft(),
            text=None,
        )
        bundle = _sample_verified_bundle("Tirupati", "Bengaluru")

        result = generate_itinerary(
            "Tirupati to Bengaluru, 3 days, ₹12,000",
            places_data=bundle,
            settings=_live_settings(),
            genai_client=mock_client,
        )

        self.assertEqual(result.mode, "gemini_ai")
        self.assertFalse(result.is_demo_fallback)
        first_day_activities = result.days[0].activities
        # Real place keeps verified metadata from Maps bundle.
        self.assertEqual(first_day_activities[0].source, "google_maps_verified")
        self.assertEqual(first_day_activities[0].verified_rating, 4.5)
        self.assertEqual(first_day_activities[0].verified_address, "Mavalli, Bengaluru, Karnataka")
        # Fabricated place claim is stripped and downgraded safely.
        self.assertEqual(first_day_activities[1].source, "ai_suggestion")
        self.assertIsNone(first_day_activities[1].verified_place_id)
        self.assertIsNone(first_day_activities[1].verified_address)
        self.assertIsNone(first_day_activities[1].verified_rating)

    def test_gemini_api_failure_raises_clean_service_error(self) -> None:
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = RuntimeError("upstream 503 with key secret")

        with self.assertRaises(AIServiceError) as ctx:
            generate_itinerary(
                "Tirupati to Bengaluru, 3 days, ₹12,000",
                settings=_live_settings(),
                genai_client=mock_client,
            )
        self.assertNotIn("secret", str(ctx.exception).lower())
        self.assertEqual(ctx.exception.status_code, 502)

    def test_refine_itinerary_demo_mode(self) -> None:
        initial = generate_itinerary(
            "Hyderabad to Goa, 4 days, ₹20,000",
            settings=_demo_settings(),
        )
        refined = refine_itinerary(
            initial,
            "Add 1 day, lower budget to ₹16,000, and include vegetarian food",
            settings=_demo_settings(),
        )
        self.assertEqual(refined.parsed_preferences.duration_days, 5)
        self.assertEqual(len(refined.days), 5)
        self.assertEqual(refined.parsed_preferences.budget_inr, 16000)
        self.assertTrue(any("vegetarian" in tip.lower() for tip in refined.travel_tips))
        self.assertIsNotNone(refined.refinement_summary)

    def test_refine_itinerary_with_gemini_mock(self) -> None:
        initial = generate_itinerary(
            "Tirupati to Bengaluru, 3 days, ₹12,000",
            places_data=_sample_verified_bundle(),
            settings=_demo_settings(),
        )
        updated_draft = _fake_draft()
        updated_draft.refinement_summary = "Made Day 1 relaxed and added vegetarian lunch."
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = SimpleNamespace(
            parsed=updated_draft,
            text=None,
        )

        refined = refine_itinerary(
            initial,
            "Make Day 1 more relaxed and keep lunch vegetarian",
            settings=_live_settings(),
            genai_client=mock_client,
        )
        self.assertEqual(refined.mode, "gemini_ai")
        self.assertEqual(refined.refinement_summary, "Made Day 1 relaxed and added vegetarian lunch.")
        self.assertIsNotNone(refined.verified_route)


class TestGoogleMapsService(unittest.TestCase):
    """Test Places API (New) and Routes API request/response handling without live calls."""

    def test_places_text_search_parses_verified_fields_and_headers(self) -> None:
        captured_headers: dict[str, str] = {}

        def handler(request: httpx.Request) -> httpx.Response:
            captured_headers.update(dict(request.headers))
            payload = {
                "places": [
                    {
                        "id": "ChIJ123",
                        "displayName": {"text": "Sri Venkateswara Temple"},
                        "formattedAddress": "Tirumala, Tirupati, Andhra Pradesh",
                        "primaryType": "hindu_temple",
                        "location": {"latitude": 13.6833, "longitude": 79.3472},
                        "rating": 4.9,
                        "userRatingCount": 250000,
                        "googleMapsUri": "https://maps.google.com/?cid=999",
                    }
                ]
            }
            return httpx.Response(200, json=payload)

        client = httpx.Client(transport=httpx.MockTransport(handler))
        service = GoogleMapsService(settings=_live_settings(), http_client=client)
        places = service.search_places("temples in Tirupati", category="attraction")

        self.assertEqual(len(places), 1)
        self.assertEqual(places[0].place_id, "ChIJ123")
        self.assertEqual(places[0].source, "google_maps_verified")
        self.assertEqual(
            captured_headers.get("x-goog-maps-solution-id"),
            "gmp_mcp_codeassist_v1_aistudio",
        )
        self.assertIn("places.displayName", captured_headers.get("x-goog-fieldmask", ""))
        self.assertNotEqual(captured_headers.get("x-goog-fieldmask"), "*")

    def test_routes_api_parses_distance_and_duration(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf-8"))
            self.assertEqual(body["travelMode"], "DRIVE")
            return httpx.Response(
                200,
                json={
                    "routes": [
                        {
                            "distanceMeters": 250400,
                            "duration": "18600s",
                            "polyline": {"encodedPolyline": "abc123"},
                        }
                    ]
                },
            )

        client = httpx.Client(transport=httpx.MockTransport(handler))
        service = GoogleMapsService(settings=_live_settings(), http_client=client)
        route = service.compute_route("Tirupati", "Bengaluru", travel_mode="DRIVE")

        self.assertEqual(route.distance_km, 250.4)
        self.assertEqual(route.duration_seconds, 18600)
        self.assertEqual(route.duration_text, "5 hr 10 min")
        self.assertEqual(route.source, "google_maps_verified")

    def test_maps_429_halts_without_retry(self) -> None:
        call_count = 0

        def handler(_request: httpx.Request) -> httpx.Response:
            nonlocal call_count
            call_count += 1
            return httpx.Response(
                429,
                json={"error": {"status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded"}},
            )

        client = httpx.Client(transport=httpx.MockTransport(handler))
        service = GoogleMapsService(settings=_live_settings(), http_client=client)

        with self.assertRaises(MapsAPIError) as ctx:
            service.search_places("restaurants in Goa", category="restaurant")
        self.assertEqual(call_count, 1)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.error_status, "RESOURCE_EXHAUSTED")

    def test_duration_and_travel_mode_helpers(self) -> None:
        self.assertEqual(format_duration_seconds(3600), "1 hr")
        self.assertEqual(format_duration_seconds(1800), "30 min")
        self.assertEqual(map_transport_to_travel_mode("Royal Enfield bike"), "TWO_WHEELER")
        self.assertEqual(map_transport_to_travel_mode("volvo bus"), "TRANSIT")
        self.assertEqual(map_transport_to_travel_mode("self-drive car"), "DRIVE")


if __name__ == "__main__":
    unittest.main()
