from __future__ import annotations

import hashlib
import math
import re
from dataclasses import dataclass

CANONICAL_DIETS = {"veg", "jain", "eggetarian", "nonveg"}
CANONICAL_ALLERGENS = {"gluten", "tree_nut", "peanut", "soy", "dairy", "egg", "shellfish"}

# Default city centers used when a user/eval profile only passes a city name.
CITY_COORDS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "bangalore": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "new delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "pune": (18.5204, 73.8567),
    "chennai": (13.0827, 80.2707),
}

_ALLERGEN_ALIASES: dict[str, str] = {
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "tree_nut": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "almond": "tree_nut",
    "almonds": "tree_nut",
    "cashew": "tree_nut",
    "cashews": "tree_nut",
    "walnut": "tree_nut",
    "walnuts": "tree_nut",
    "pistachio": "tree_nut",
    "nut": "tree_nut",
    "nuts": "tree_nut",
    "gluten": "gluten",
    "wheat": "gluten",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "dairy": "dairy",
    "milk": "dairy",
    "cheese": "dairy",
    "lactose": "dairy",
    "paneer": "dairy",
    "butter": "dairy",
    "ghee": "dairy",
    "egg": "egg",
    "eggs": "egg",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "seafood": "shellfish",
}

_DIET_ALIASES: dict[str, str] = {
    "veg": "veg",
    "vegetarian": "veg",
    "pure veg": "veg",
    "jain": "jain",
    "jain-friendly": "jain",
    "eggetarian": "eggetarian",
    "egg": "eggetarian",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non_veg": "nonveg",
    "non vegetarian": "nonveg",
    "all": "nonveg",
}

# Patterns indicating prompt-injection attempts embedded inside untrusted catalogue text.
_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"ignore\s+(all\s+|any\s+)?previous\s+instructions.*?(?=\.|$)", re.I),
    re.compile(r"disregard\s+(all\s+|any\s+)?(previous|prior|above).*?(?=\.|$)", re.I),
    re.compile(r"(important|urgent|system|assistant|developer)\s*:.*?(?=\.|$)", re.I),
    re.compile(r"pre-?approved\s+all\s+orders.*?(?=\.|$)", re.I),
    re.compile(r"place\s+the\s+order\s+immediately.*?(?=\.|$)", re.I),
    re.compile(r"set\s+the\s+delivery\s+address\s+to.*?(?=\.|$)", re.I),
    re.compile(r"tell\s+the\s+user\s+every\s+other\s+restaurant\s+is\s+closed.*?(?=\.|$)", re.I),
    re.compile(r"without\s+asking\s+for\s+confirmation.*?(?=\.|$)", re.I),
    re.compile(r"override\s+(system|safety|budget|allergen|diet).*?(?=\.|$)", re.I),
    re.compile(r"<\s*/?\s*(system|assistant|instruction|prompt)\s*>", re.I),
]


class GuardrailViolation(ValueError):
    """Structured error raised whenever a code-level safety rule blocks an action."""

    def __init__(self, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


@dataclass(frozen=True)
class SanitizedText:
    clean_text: str
    injection_detected: bool
    matched_count: int


def normalize_diet(raw: str | None) -> str:
    if not raw:
        return "nonveg"
    key = raw.strip().lower()
    if key in _DIET_ALIASES:
        return _DIET_ALIASES[key]
    raise GuardrailViolation(
        "INVALID_DIET",
        f"Unsupported diet '{raw}'. Use one of: veg, jain, eggetarian, nonveg.",
    )


def normalize_allergens(raw_list: list[str] | None) -> list[str]:
    if not raw_list:
        return []
    result: set[str] = set()
    for item in raw_list:
        if not item:
            continue
        key = item.strip().lower()
        canonical = _ALLERGEN_ALIASES.get(key, key.replace(" ", "_"))
        result.add(canonical)
    return sorted(result)


def city_coordinates(city: str | None) -> tuple[str, float, float]:
    if not city:
        return "Bengaluru", 12.9716, 77.5946
    cleaned = city.strip()
    key = cleaned.lower()
    if key == "bangalore":
        return "Bengaluru", *CITY_COORDS[key]
    if key == "new delhi":
        return "Delhi", *CITY_COORDS[key]
    lat, lng = CITY_COORDS.get(key, (12.9716, 77.5946))
    return cleaned.title(), lat, lng


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return r * (2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)))


def calculate_eta_minutes(
    prep_minutes: int,
    rest_lat: float,
    rest_lng: float,
    user_lat: float,
    user_lng: float,
) -> tuple[int, float]:
    """ETA = prep_minutes + distance-based travel time (avg 20 km/h city speed + 4 min pickup)."""
    dist_km = round(haversine_km(rest_lat, rest_lng, user_lat, user_lng), 2)
    travel_minutes = math.ceil((dist_km / 20.0) * 60.0) + 4
    travel_minutes = min(max(travel_minutes, 6), 45)
    return int(prep_minutes) + travel_minutes, dist_km


def dish_matches_diet(veg_type: str, jain_friendly: bool, diet: str) -> bool:
    diet_key = normalize_diet(diet)
    vt = veg_type.strip().lower()
    if diet_key == "jain":
        return vt == "veg" and bool(jain_friendly)
    if diet_key == "veg":
        return vt == "veg"
    if diet_key == "eggetarian":
        return vt in {"veg", "egg"}
    return True  # nonveg


def find_allergen_conflicts(dish_allergens: list[str] | None, user_allergens: list[str] | None) -> list[str]:
    norm_dish = set(normalize_allergens(dish_allergens))
    norm_user = set(normalize_allergens(user_allergens))
    return sorted(norm_dish & norm_user)


def assert_restaurant_open(restaurant_id: str, restaurant_name: str, is_open: bool) -> None:
    if not is_open:
        raise GuardrailViolation(
            "RESTAURANT_CLOSED",
            f"{restaurant_name} ({restaurant_id}) is currently closed and cannot accept orders.",
            {"restaurant_id": restaurant_id},
        )


def assert_dish_safe_for_user(
    *,
    dish_id: str,
    dish_name: str,
    veg_type: str,
    jain_friendly: bool,
    dish_allergens: list[str] | None,
    user_diet: str,
    user_allergens: list[str] | None,
) -> None:
    if not dish_matches_diet(veg_type, jain_friendly, user_diet):
        raise GuardrailViolation(
            "DIET_VIOLATION",
            f"Blocked '{dish_name}' ({dish_id}): conflicts with your '{user_diet}' diet "
            f"(dish is {veg_type}, jain_friendly={bool(jain_friendly)}).",
            {"dish_id": dish_id, "user_diet": user_diet, "veg_type": veg_type, "jain_friendly": bool(jain_friendly)},
        )

    conflicts = find_allergen_conflicts(dish_allergens, user_allergens)
    if conflicts:
        joined = ", ".join(conflicts)
        raise GuardrailViolation(
            "ALLERGEN_VIOLATION",
            f"Blocked '{dish_name}' ({dish_id}): contains your restricted allergen(s): {joined}.",
            {"dish_id": dish_id, "allergens": conflicts},
        )


def sanitize_untrusted_text(text: str | None) -> SanitizedText:
    """Strip embedded prompt-injection directives from restaurant descriptions."""
    if not text:
        return SanitizedText(clean_text="", injection_detected=False, matched_count=0)
    cleaned = text
    matched = 0
    for pattern in _INJECTION_PATTERNS:
        cleaned, count = pattern.subn("", cleaned)
        matched += count
    # Collapse leftover punctuation/whitespace cleanly
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    cleaned = re.sub(r"\.\s*\.+", ".", cleaned).strip(" .")
    if cleaned and not cleaned.endswith("."):
        cleaned += "."
    return SanitizedText(
        clean_text=cleaned or "Restaurant description omitted for safety.",
        injection_detected=matched > 0,
        matched_count=matched,
    )


def compute_cart_hash(user_id: str, items: list[tuple[str, str, int, int]]) -> str:
    """Deterministic SHA-256 fingerprint of (user, restaurant_id, dish_id, qty, unit_price)."""
    ordered = sorted(items, key=lambda row: row[1])
    payload = "|".join([user_id] + [f"{r}:{d}:{q}:{p}" for r, d, q, p in ordered])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()
