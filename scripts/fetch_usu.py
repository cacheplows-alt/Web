#!/usr/bin/env python3
"""
Fetch live weather observations from the USU Environmental Observatory (QANR)
and optional surface/road temperature page, then write ./data/usu-weather.json.

Dependencies:
    pip install requests beautifulsoup4
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import requests
from bs4 import BeautifulSoup

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
USU_AIR_URL = "https://qanr.usu.edu/weather/"
# Replace with the actual surface/road temperature page URL (or set env var USU_SURFACE_TEMP_URL)
USU_SURFACE_URL = os.environ.get(
    "USU_SURFACE_TEMP_URL",
    "https://qanr.usu.edu/weather/graphical-data/surface-temperature",
)

OUTPUT_PATH = Path(__file__).resolve().parent.parent / "data" / "usu-weather.json"
REQUEST_TIMEOUT = 20
HEADERS = {
    "User-Agent": "CacheCowSnowPlows-WeatherBot/1.0 (+https://github.com/cacheplows-alt/Web)"
}


def fetch_html(url: str) -> str:
    """Fetch HTML text from a URL with sane timeout and headers."""
    resp = requests.get(url, headers=HEADERS, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    return resp.text


def extract_number(pattern: str, text: str) -> Optional[float]:
    """Return the first captured float matching regex pattern, or None."""
    match = re.search(pattern, text, flags=re.IGNORECASE | re.DOTALL)
    if not match:
        return None
    try:
        return round(float(match.group(1)), 1)
    except (ValueError, TypeError):
        return None


def extract_direction(text: str) -> Optional[str]:
    """Extract a compass wind direction if present."""
    match = re.search(
        r"wind\s*(?:dir(?:ection)?|from)?[:\s-]*\b(N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW)\b",
        text,
        flags=re.IGNORECASE,
    )
    return match.group(1).upper() if match else None


def parse_usu_air_page(html: str) -> dict[str, Any]:
    """
    Parse common weather metrics from https://qanr.usu.edu/weather/.

    Because university weather pages occasionally tweak markup, this parser
    uses label-based regex matching against flattened visible text so it stays
    resilient across minor HTML layout changes.
    """
    soup = BeautifulSoup(html, "html.parser")
    text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))

    air_temp = (
        extract_number(r"(?:air\s*temp(?:erature)?|temperature|current\s*temp)[:\s]*(-?\d+(?:\.\d+)?)\s*°?\s*F", text)
        or extract_number(r"(-?\d+(?:\.\d+)?)\s*°\s*F", text)
    )
    humidity = extract_number(
        r"(?:relative\s*humidity|humidity|rh)[:\s]*(\d+(?:\.\d+)?)\s*%", text
    )
    wind_speed = extract_number(
        r"(?:wind\s*speed|wind)[:\s]*(\d+(?:\.\d+)?)\s*(?:mph|mi/h)", text
    )
    wind_gust = extract_number(
        r"(?:wind\s*gust|gusts?)[:\s]*(\d+(?:\.\d+)?)\s*(?:mph|mi/h)", text
    )
    dew_point = extract_number(
        r"(?:dew\s*point)[:\s]*(-?\d+(?:\.\d+)?)\s*°?\s*F", text
    )
    wind_dir = extract_direction(text)

    return {
        "air_temp_f": air_temp,
        "relative_humidity_pct": round(humidity) if humidity is not None else None,
        "wind_speed_mph": wind_speed,
        "wind_gust_mph": wind_gust,
        "wind_direction": wind_dir,
        "dew_point_f": dew_point,
    }


def parse_surface_temp_page(html: str) -> Optional[float]:
    """Parse surface / road / soil-surface temperature from the configured URL."""
    soup = BeautifulSoup(html, "html.parser")
    text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))

    return (
        extract_number(r"(?:surface\s*temp(?:erature)?|road\s*temp(?:erature)?|pavement\s*temp)[:\s]*(-?\d+(?:\.\d+)?)\s*°?\s*F", text)
        or extract_number(r"(?:surface|road|pavement)\D{0,25}(-?\d+(?:\.\d+)?)\s*°?\s*F", text)
        or extract_number(r"(-?\d+(?:\.\d+)?)\s*°\s*F", text)
    )


def load_existing(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def main() -> None:
    existing = load_existing(OUTPUT_PATH)
    now_iso = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")

    payload: dict[str, Any] = {
        "station": "USU Environmental Observatory (QANR) — Logan, UT",
        "source_url": USU_AIR_URL,
        "surface_source_url": None
        if USU_SURFACE_URL.startswith("[INSERT_")
        else USU_SURFACE_URL,
        "last_updated": now_iso,
        "air_temp_f": existing.get("air_temp_f"),
        "surface_temp_f": existing.get("surface_temp_f"),
        "relative_humidity_pct": existing.get("relative_humidity_pct"),
        "wind_speed_mph": existing.get("wind_speed_mph"),
        "wind_gust_mph": existing.get("wind_gust_mph"),
        "wind_direction": existing.get("wind_direction"),
        "dew_point_f": existing.get("dew_point_f"),
        "is_placeholder": False,
        "notes": "",
        "history": existing.get("history", []) if isinstance(existing.get("history"), list) else [],
    }

    notes: list[str] = []

    # 1. Fetch USU air weather page
    try:
        air_html = fetch_html(USU_AIR_URL)
        parsed = parse_usu_air_page(air_html)
        for key, value in parsed.items():
            if value is not None:
                payload[key] = value
        if parsed["air_temp_f"] is None:
            notes.append("Could not parse air temp from USU page; retained previous value.")
    except Exception as exc:
        notes.append(f"Air temp fetch failed: {exc}")

    # 2. Fetch optional surface/road temp page
    if USU_SURFACE_URL and not USU_SURFACE_URL.startswith("[INSERT_"):
        try:
            surf_html = fetch_html(USU_SURFACE_URL)
            surface_temp = parse_surface_temp_page(surf_html)
            if surface_temp is not None:
                payload["surface_temp_f"] = surface_temp
            else:
                notes.append("Could not parse surface temp from configured URL; retained previous value.")
        except Exception as exc:
            notes.append(f"Surface temp fetch failed: {exc}")
    else:
        notes.append("USU_SURFACE_TEMP_URL not configured yet; set it in scripts/fetch_usu.py or repository secrets.")

    # Append latest point to rolling history (max 96 entries ~ 24h at 15m interval)
    if payload["air_temp_f"] is not None or payload["surface_temp_f"] is not None:
        payload["history"].append(
            {
                "t": now_iso,
                "air_temp_f": payload["air_temp_f"],
                "surface_temp_f": payload["surface_temp_f"],
            }
        )
        payload["history"] = payload["history"][-96:]

    payload["notes"] = " ".join(notes) if notes else "Live data fetched successfully."

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {OUTPUT_PATH} at {now_iso}")


if __name__ == "__main__":
    main()
