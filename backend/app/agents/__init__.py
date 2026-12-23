"""Optional Google ADK agent extension point.

The core travel planning service lives in ``backend.app.services.ai_agent``
so the backend stays simple, fast, and reliable with zero ADK dependency.
Multi-agent orchestration (e.g., separate Route, Food, and Budget sub-agents
built with Google ADK) can be added here later without changing the FastAPI
contract or Pydantic response schemas.
"""
