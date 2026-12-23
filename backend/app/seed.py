from __future__ import annotations

import json
import uuid
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.config import get_settings
from backend.app.guardrails import city_coordinates
from backend.app.models import Dish, Restaurant, User
from backend.app.security import hash_password

DEMO_USERS = [
    {
        "id": "demo-user-veg-peanut",
        "email": "demo.veg@twiggy.dev",
        "name": "Aarav Sharma (Veg, No Peanuts)",
        "password": "TwiggyDemo123!",
        "city": "Bengaluru",
        "address": "42 Indiranagar 100 Feet Road, Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "default_budget": 500,
    },
    {
        "id": "demo-user-jain",
        "email": "demo.jain@twiggy.dev",
        "name": "Meera Patel (Jain, Gluten-Free)",
        "password": "TwiggyDemo123!",
        "city": "Mumbai",
        "address": "18 Linking Road, Bandra West, Mumbai",
        "diet": "jain",
        "allergens": ["gluten"],
        "default_budget": 600,
    },
]


def seed_database(db: Session, dataset_dir: str | Path | None = None) -> dict[str, int]:
    """Idempotently load restaurants, dishes (preserving exact IDs), and demo users."""
    root = Path(dataset_dir or get_settings().dataset_dir)
    rest_count = db.execute(select(func.count(Restaurant.id))).scalar_one()
    dish_count = db.execute(select(func.count(Dish.id))).scalar_one()

    inserted_restaurants = 0
    inserted_dishes = 0

    if rest_count == 0:
        with open(root / "restaurants.json", encoding="utf-8") as f:
            restaurants_data = json.load(f)
        for row in restaurants_data:
            db.add(
                Restaurant(
                    id=row["id"],
                    name=row["name"],
                    city=row["city"],
                    cuisine=row["cuisine"],
                    description=row.get("description", ""),
                    lat=float(row["lat"]),
                    lng=float(row["lng"]),
                    rating=float(row["rating"]),
                    open_hours=row.get("open_hours", "10:00-23:00"),
                    is_open=bool(row.get("is_open", True)),
                    price_band=int(row.get("price_band", 2)),
                )
            )
            inserted_restaurants += 1
        db.flush()

    if dish_count == 0:
        with open(root / "dishes.json", encoding="utf-8") as f:
            dishes_data = json.load(f)
        for row in dishes_data:
            db.add(
                Dish(
                    id=row["id"],
                    restaurant_id=row["restaurant_id"],
                    name=row["name"],
                    veg_type=row["veg_type"],
                    jain_friendly=bool(row.get("jain_friendly", False)),
                    spice_level=int(row.get("spice_level", 1)),
                    allergens=list(row.get("allergens", [])),
                    price=int(row["price"]),
                    prep_minutes=int(row.get("prep_minutes", 15)),
                    rating=float(row.get("rating", 4.0)),
                )
            )
            inserted_dishes += 1
        db.flush()

    inserted_users = 0
    for demo in DEMO_USERS:
        existing = db.execute(select(User).where(User.email == demo["email"])).scalar_one_or_none()
        if existing is None:
            city_name, lat, lng = city_coordinates(demo["city"])
            db.add(
                User(
                    id=demo["id"] or str(uuid.uuid4()),
                    email=demo["email"],
                    name=demo["name"],
                    password_hash=hash_password(demo["password"]),
                    city=city_name,
                    address=demo["address"],
                    lat=lat,
                    lng=lng,
                    diet=demo["diet"],
                    allergens=demo["allergens"],
                    default_budget=demo["default_budget"],
                    is_eval_user=False,
                )
            )
            inserted_users += 1

    db.commit()
    return {
        "restaurants_added": inserted_restaurants,
        "dishes_added": inserted_dishes,
        "demo_users_added": inserted_users,
    }
