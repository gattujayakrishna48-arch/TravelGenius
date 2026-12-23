# Google Maps AI — Travel Planning & Road Trip Backend

An intelligent, modular **Python + FastAPI** backend for road-trip and travel itinerary planning powered by the **Google Gemini API (`google-genai` SDK)** and grounded with verified data from the **Google Maps Places API (New)** and **Routes API**.

This service is completely independent of database and authentication layers so it can plug cleanly into any frontend or larger project.

---

## Key Features

- **Natural-language trip parsing**: Extracts source, destination, trip duration, INR budget, traveler count, interests, trip style, and transportation preferences.
- **Structured AI itineraries (Pydantic v2)**: Generates day-wise schedules, attractions, restaurants, travel tips, and itemized INR expense estimates.
- **Verified Google Maps grounding**: Uses Places API (New) Text Search and Routes API (`computeRoutes`) with explicit field masks (`X-Goog-FieldMask`) and strict separation between verified Maps records and AI-generated suggestions.
- **Zero fabricated facts**: Opening hours, ratings, addresses, live traffic, and route distances are never invented. All budget and activity expenses are explicitly marked as INR estimates.
- **Conversational refinement**: Modify existing itineraries with follow-up requests via `refine_itinerary` / `POST /api/travel/refine`.
- **Transparent demo fallback**: Works immediately without a `GEMINI_API_KEY` (clearly flagged with `mode: "demo_fallback"` and `is_demo_fallback: true`).
- **Graceful error handling**: Clean HTTP errors for missing destinations (`400`), Maps API rejections/quotas (`400/403/429`, halted with no automatic retries), and Gemini API failures (`502`).

---

## Project Structure

```text
backend/
└── app/
    ├── config.py                  # Environment variable loading
    ├── schemas.py                 # Pydantic v2 request/response schemas
    ├── main.py                    # FastAPI app & REST endpoints
    ├── services/
    │   ├── ai_agent.py            # Gemini AI engine (generate & refine)
    │   └── maps_service.py        # Places API (New) & Routes API client
    └── agents/                    # Optional Google ADK extension point
tests/
└── test_ai_agent.py               # Unit tests for all required scenarios
.env.example                       # Environment variable template
requirements.txt                   # Python dependencies
```

---

## Installation

1. Create and activate a virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate   # On Windows: .venv\Scripts\activate
```

2. Install dependencies:

```bash
pip install -r requirements.txt
```

---

## Configuration

Copy `.env.example` to `.env` and fill in your API keys (never commit `.env` to Git):

```bash
cp .env.example .env
```

Environment variables:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional (demo fallback if unset) | Server-side key for Google Gemini API (`google-genai` SDK). |
| `GEMINI_MODEL` | Optional (default: `gemini-helium`) | Gemini model name to use for itinerary generation and refinement. |
| `GOOGLE_MAPS_API_KEY` | Optional (required for live Maps endpoints) | Google Cloud API key with **Places API (New)** and **Routes API** enabled. |
| `ALLOWED_ORIGINS` | Optional | Comma-separated CORS origins allowed to call FastAPI. |

> **Cost & Security Notice:** Usage of Google Maps Platform APIs may incur costs against your Google Cloud billing account. Restrict your API keys to only the required APIs and trusted environments via [API Key Restrictions](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys?utm_campaign=gmp_mcp_codeassist_v1_aistudio). Use of Google Maps data is subject to the [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio).

---

## Running the Backend

Start FastAPI with Uvicorn:

```bash
uvicorn backend.app.main:app --reload --port 8000
```

Interactive OpenAPI docs will be available at:
- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`

---

## API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service readiness and configuration flags (never exposes keys). |
| `POST` | `/api/travel/plan` | Generate a structured day-wise itinerary from a natural-language request. |
| `POST` | `/api/travel/refine` | Modify an existing itinerary based on a follow-up message. |
| `GET` | `/api/travel/places` | Search verified attractions or restaurants via Places API (New). |
| `GET` | `/api/travel/route` | Compute verified distance and duration via Routes API. |

### Example: Generate Itinerary

```bash
curl -X POST http://localhost:8000/api/travel/plan \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Tirupati to Bengaluru, 3 days, ₹12,000 road trip by car",
    "fetch_maps_data": true
  }'
```

### Example: Refine Itinerary

```bash
curl -X POST http://localhost:8000/api/travel/refine \
  -H "Content-Type: application/json" \
  -d '{
    "existing_itinerary": { "...": "paste response from /api/travel/plan" },
    "user_message": "Make Day 2 more relaxed and include vegetarian lunch spots"
  }'
```

### Example: Places & Route Endpoints

```bash
curl "http://localhost:8000/api/travel/places?query=attractions%20in%20Bengaluru&category=attraction&limit=5"
curl "http://localhost:8000/api/travel/route?origin=Tirupati&destination=Bengaluru&travel_mode=DRIVE"
```

---

## Running Tests

Run with `pytest` (recommended) or Python's built-in `unittest`:

```bash
pytest -v
```

```bash
python3 -m unittest discover -s tests -v
```

Covered scenarios:
- Tirupati to Bengaluru, 3 days, ₹12,000
- Hyderabad to Goa, 5 days, ₹20,000
- Budget-friendly family trip
- Adventure-focused road trip
- Missing destination validation
- Missing API key (demo fallback)
- Gemini API failure handling
- Hallucination guardrail on verified Maps fields
- Conversational itinerary refinement (demo & mocked Gemini)
- Google Maps Places API (New) and Routes API header/response/429 handling
