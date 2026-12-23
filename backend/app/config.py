"""Environment-based configuration for the Google Maps AI backend.

All secrets are loaded exclusively from environment variables so API keys
are never hardcoded in source control or returned in API responses.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from dotenv import load_dotenv

load_dotenv()

_PLACEHOLDER_PREFIXES = ("MY_", "YOUR_", "REPLACE_", "CHANGE_ME")


def _clean_secret(value: str | None) -> str | None:
    """Return a usable API key string, or None when empty/placeholder."""
    if not value:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    upper = stripped.upper()
    if any(upper.startswith(prefix) for prefix in _PLACEHOLDER_PREFIXES):
        return None
    return stripped


def _parse_origins(raw: str | None) -> list[str]:
    if not raw:
        return ["http://localhost:3000", "http://localhost:5173"]
    return [
        origin.strip()
        for origin in raw.split(",")
        if origin.strip() and origin.strip() != "*"
    ]


@dataclass(frozen=True)
class Settings:
    """Runtime settings read from environment variables."""

    gemini_api_key: str | None = field(
        default_factory=lambda: _clean_secret(os.getenv("GEMINI_API_KEY"))
    )
    gemini_model: str = field(
        default_factory=lambda: (os.getenv("GEMINI_MODEL") or "gemini-helium").strip()
    )
    google_maps_api_key: str | None = field(
        default_factory=lambda: _clean_secret(os.getenv("GOOGLE_MAPS_API_KEY"))
    )
    maps_solution_id: str = "gmp_mcp_codeassist_v1_aistudio"
    maps_region_code: str = field(
        default_factory=lambda: (os.getenv("GOOGLE_MAPS_REGION_CODE") or "in").strip()
    )
    request_timeout_seconds: float = field(
        default_factory=lambda: float(os.getenv("HTTP_TIMEOUT_SECONDS") or "20.0")
    )
    allowed_origins: list[str] = field(
        default_factory=lambda: _parse_origins(os.getenv("ALLOWED_ORIGINS"))
    )
    expose_docs: bool = field(
        default_factory=lambda: (os.getenv("EXPOSE_DOCS") or "true").strip().lower() != "false"
    )

    @property
    def has_gemini_key(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def has_maps_key(self) -> bool:
        return bool(self.google_maps_api_key)


def get_settings() -> Settings:
    """Create a fresh Settings snapshot from current environment variables."""
    return Settings()
