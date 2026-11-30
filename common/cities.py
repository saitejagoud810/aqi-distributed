"""Monitored locations. One sensor per city; add more here."""

CITIES = {
    "carbondale": {"name": "Carbondale", "state": "IL", "lat": 37.7273, "lon": -89.2168},
    "st_louis": {"name": "St. Louis", "state": "MO", "lat": 38.6270, "lon": -90.1994},
    "chicago": {"name": "Chicago", "state": "IL", "lat": 41.8781, "lon": -87.6298},
}


def sensor_id(city: str) -> str:
    return f"sensor-{city}"
