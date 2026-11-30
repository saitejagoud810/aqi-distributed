"""US EPA AQI for PM2.5 (breakpoints from the 2024 NAAQS update)."""
import math

# (C_low, C_high, I_low, I_high) in ug/m3
_PM25_BREAKPOINTS = [
    (0.0, 9.0, 0, 50),
    (9.1, 35.4, 51, 100),
    (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200),
    (125.5, 225.4, 201, 300),
    (225.5, 325.4, 301, 500),
]

CATEGORIES = [
    (50, "Good", "#3ddc84"),
    (100, "Moderate", "#ffd54a"),
    (150, "Unhealthy for Sensitive Groups", "#ff9f43"),
    (200, "Unhealthy", "#ff5252"),
    (300, "Very Unhealthy", "#b366ff"),
    (500, "Hazardous", "#8e2440"),
]


def pm25_to_aqi(pm25: float) -> int:
    if pm25 is None or pm25 < 0 or math.isnan(pm25):
        raise ValueError(f"invalid PM2.5 value: {pm25}")
    c = math.floor(pm25 * 10) / 10  # EPA truncates to 0.1
    for c_lo, c_hi, i_lo, i_hi in _PM25_BREAKPOINTS:
        if c <= c_hi:
            return round((i_hi - i_lo) / (c_hi - c_lo) * (c - c_lo) + i_lo)
    return 500


def category(aqi: int) -> dict:
    for upper, name, color in CATEGORIES:
        if aqi <= upper:
            return {"name": name, "color": color}
    return {"name": "Hazardous", "color": "#8e2440"}
