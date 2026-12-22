#!/usr/bin/env python3
"""
Fetch live weather observations from the USU Environmental Observatory (QANR)
JSON chart API (campusweather1.uwrl.usu.edu) and write ./data/usu-weather.json.

This JSON file serves as a static fallback for the dashboard; the browser also
fetches the live CORS-enabled USU chart endpoints directly.
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import requests

USU_API_BASE = "https://campusweather1.uwrl.usu.edu/Charts/Get-HC-main.php"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "data" / "usu-weather.json"
REQUEST_TIMEOUT = 20
HEADERS = {
    "User-Agent": "CacheCowSnowPlows-WeatherBot/1.0 (+https://github.com/cacheplows-alt/Web)"
}
COMPASS = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
]


def fetch_chart(chart_id: int) -> dict[str, Any]:
    resp = requests.get(
        USU_API_BASE,
        params={"chart": chart_id, "units": "US"},
        headers=HEADERS,
        timeout=REQUEST_TIMEOUT,
    )
    resp.raise_for_status()
    return resp.json()


def latest_point(chart_json: dict[str, Any], name_substring: str) -> tuple[Optional[int], Optional[float]]:
    needle = name_substring.lower()
    for series in chart_json.get("series", []):
        if needle in str(series.get("name", "")).lower():
            data = series.get("data") or []
            for item in reversed(data):
                if isinstance(item, (list, tuple)) and len(item) >= 2 and item[1] is not None:
                    return int(item[0]), float(item[1])
    return None, None


def deg_to_compass(deg: Optional[float]) -> Optional[str]:
    if deg is None:
        return None
    return COMPASS[round(deg / 22.5) % 16]


def relative_humidity_pct(temp_f: Optional[float], dew_f: Optional[float]) -> Optional[int]:
    if temp_f is None or dew_f is None:
        return None
    t_c = (temp_f - 32.0) * 5.0 / 9.0
    d_c = (dew_f - 32.0) * 5.0 / 9.0
    a, b = 17.625, 243.04
    rh = 100.0 * math.exp((a * d_c) / (b + d_c) - (a * t_c) / (b + t_c))
    return max(0, min(100, round(rh)))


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
        "source_url": "https://qanr.usu.edu/weather/",
        "surface_source_url": "https://qanr.usu.edu/weather/graphical-data/surface-temperature",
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
    }

    notes: list[str] = []
    updated_live = False

    try:
        air_chart = fetch_chart(61)
        ts_ms, air_temp = latest_point(air_chart, "campus")
        if air_temp is not None:
            payload["air_temp_f"] = round(air_temp, 1)
            updated_live = True
            if ts_ms:
                payload["last_updated"] = datetime.fromtimestamp(
                    ts_ms / 1000, tz=timezone.utc
                ).astimezone().isoformat(timespec="seconds")
    except Exception as exc:
        notes.append(f"Air chart fetch failed: {exc}")

    try:
        surf_chart = fetch_chart(121)
        _, ir_west = latest_point(surf_chart, "ir west")
        _, ir_east = latest_point(surf_chart, "ir east")
        _, wind_speed = latest_point(surf_chart, "wind speed")
        surf_vals = [v for v in (ir_west, ir_east) if v is not None]
        if surf_vals:
            payload["surface_temp_f"] = round(sum(surf_vals) / len(surf_vals), 1)
            updated_live = True
        if wind_speed is not None:
            payload["wind_speed_mph"] = round(wind_speed, 1)
    except Exception as exc:
        notes.append(f"Surface chart fetch failed: {exc}")

    try:
        dp_chart = fetch_chart(49)
        _, temp_val = latest_point(dp_chart, "temperature")
        _, dew_val = latest_point(dp_chart, "dewpoint")
        if dew_val is not None:
            payload["dew_point_f"] = round(dew_val, 1)
        rh = relative_humidity_pct(payload["air_temp_f"] or temp_val, dew_val)
        if rh is not None:
            payload["relative_humidity_pct"] = rh
    except Exception as exc:
        notes.append(f"Dewpoint chart fetch failed: {exc}")

    try:
        wd_chart = fetch_chart(136)
        _, wind_deg = latest_point(wd_chart, "campus")
        if wind_deg is not None:
            payload["wind_direction"] = deg_to_compass(wind_deg)
    except Exception as exc:
        notes.append(f"Wind direction chart fetch failed: {exc}")

    payload["notes"] = (
        "Live data fetched from USU Highcharts API."
        if updated_live and not notes
        else " ".join(notes) or "Retained previous values."
    )

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {OUTPUT_PATH} at {payload['last_updated']}")


if __name__ == "__main__":
    main()
