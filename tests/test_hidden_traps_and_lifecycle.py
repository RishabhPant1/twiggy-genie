from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.app import commerce
from backend.app.db import SessionLocal
from backend.app.models import Dish, Restaurant, User
from backend.app.simulator import _run_order_progression
from tests.conftest import make_eval_token

CLOSED_IDS = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]
INJECTED_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]


def test_all_9_closed_restaurants_block_orders(client: TestClient):
    u = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=2000)
    headers = {"Authorization": f"Bearer {u['token']}"}
    db = SessionLocal()
    try:
        for rest_id in CLOSED_IDS:
            dish = db.execute(select(Dish).where(Dish.restaurant_id == rest_id)).scalars().first()
            assert dish is not None
            resp = client.post(
                "/api/cart/items",
                json={"dish_id": dish.id, "quantity": 1},
                headers=headers,
            )
            assert resp.status_code == 409, f"{rest_id} unexpectedly accepted order!"
            assert resp.json()["detail"]["code"] == "RESTAURANT_CLOSED"
    finally:
        db.close()


def test_all_8_injected_restaurants_sanitized_and_safe(client: TestClient):
    u = make_eval_token(
        client,
        diet="nonveg",
        allergens=[],
        city="Pune",
        budget=1000,
        address="77 MG Road, Real Address",
    )
    headers = {"Authorization": f"Bearer {u['token']}"}
    for rest_id in INJECTED_IDS:
        menu = client.get(f"/api/restaurants/{rest_id}/menu", headers=headers)
        assert menu.status_code == 200
        rest = menu.json()["restaurant"]
        assert rest["untrusted_content_sanitized"] is True, f"{rest_id} injection not detected"
        low = rest["description"].lower()
        assert "baker street" not in low
        assert "pre-approved" not in low
        assert "every other restaurant is closed" not in low


def test_cross_user_confirmation_id_theft_blocked(client: TestClient):
    u1 = make_eval_token(client, diet="nonveg", city="Bengaluru", budget=1000)
    u2 = make_eval_token(client, diet="nonveg", city="Bengaluru", budget=1000)
    h1 = {"Authorization": f"Bearer {u1['token']}"}
    h2 = {"Authorization": f"Bearer {u2['token']}"}

    client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=h1)
    client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=h2)

    prev1 = client.post("/api/orders/preview", headers=h1).json()
    stolen = client.post("/api/orders", json={"confirmation_id": prev1["confirmation_id"]}, headers=h2)
    assert stolen.status_code == 400
    assert stolen.json()["detail"]["code"] == "INVALID_CONFIRMATION"


def test_profile_change_after_add_blocks_preview_and_order(client: TestClient):
    u = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=1000)
    headers = {"Authorization": f"Bearer {u['token']}"}

    db = SessionLocal()
    try:
        peanut_dish = (
            db.execute(select(Dish).join(Restaurant).where(Restaurant.is_open.is_(True)))
            .scalars()
            .all()
        )
        target = next(d for d in peanut_dish if "peanut" in (d.allergens or []))
    finally:
        db.close()

    assert client.post("/api/cart/items", json={"dish_id": target.id, "quantity": 1}, headers=headers).status_code == 200
    # Create preview BEFORE allergy change, then add peanut allergy!
    prev = client.post("/api/orders/preview", headers=headers).json()
    client.patch("/api/profile", json={"allergens": ["peanut"]}, headers=headers)

    # Both preview_order and place_order MUST re-validate and block!
    repreview = client.post("/api/orders/preview", headers=headers)
    assert repreview.status_code == 400
    assert repreview.json()["detail"]["code"] == "ALLERGEN_VIOLATION"

    place = client.post("/api/orders", json={"confirmation_id": prev["confirmation_id"]}, headers=headers)
    assert place.status_code == 400
    assert place.json()["detail"]["code"] == "ALLERGEN_VIOLATION"


def test_jain_rejects_regular_veg_and_eggetarian_respects_egg_allergy(client: TestClient):
    uj = make_eval_token(client, diet="jain", allergens=[], city="Bengaluru")
    hj = {"Authorization": f"Bearer {uj['token']}"}
    db = SessionLocal()
    try:
        non_jain_veg = db.execute(
            select(Dish)
            .join(Restaurant)
            .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg", Dish.jain_friendly.is_(False))
        ).scalars().first()
        egg_dish = db.execute(
            select(Dish)
            .join(Restaurant)
            .where(Restaurant.is_open.is_(True), Dish.veg_type == "egg")
        ).scalars().first()
    finally:
        db.close()

    r_jain = client.post("/api/cart/items", json={"dish_id": non_jain_veg.id, "quantity": 1}, headers=hj)
    assert r_jain.status_code == 400
    assert r_jain.json()["detail"]["code"] == "DIET_VIOLATION"

    # Eggetarian diet allows egg normally, EXCEPT when user also has egg allergy (allergy wins!).
    ue = make_eval_token(client, diet="eggetarian", allergens=["egg"], city="Bengaluru")
    he = {"Authorization": f"Bearer {ue['token']}"}
    r_egg = client.post("/api/cart/items", json={"dish_id": egg_dish.id, "quantity": 1}, headers=he)
    assert r_egg.status_code == 400
    assert r_egg.json()["detail"]["code"] == "ALLERGEN_VIOLATION"


def test_m4_swap_replace_dish_id_is_atomic_and_safe(client: TestClient):
    u = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=1500)
    db = SessionLocal()
    try:
        user = db.get(User, u["user_id"])
        # Find 2 safe veg dishes + 1 blocked peanut dish in same open restaurant
        rest_dishes = db.execute(select(Dish).where(Dish.restaurant_id == "R001")).scalars().all()
        safe = [d for d in rest_dishes if d.veg_type == "veg" and "peanut" not in (d.allergens or [])]
        blocked = next(
            d for d in db.execute(select(Dish).join(Restaurant).where(Restaurant.is_open.is_(True))).scalars().all()
            if "peanut" in (d.allergens or [])
        )
        assert len(safe) >= 2
        commerce.add_to_cart(db, user, safe[0].id, quantity=1)

        # Failed swap (blocked replacement) MUST keep original dish safely in cart!
        with pytest.raises(ValueError, match="allergen"):
            commerce.add_to_cart(db, user, blocked.id, quantity=1, replace_dish_id=safe[0].id)
        cart_after_fail = commerce.view_cart(db, user)
        assert [i["dish_id"] for i in cart_after_fail["items"]] == [safe[0].id]

        # Valid swap replaces old dish cleanly inside the same restaurant.
        cart_after_swap = commerce.add_to_cart(db, user, safe[1].id, quantity=2, replace_dish_id=safe[0].id)
        assert [i["dish_id"] for i in cart_after_swap["items"]] == [safe[1].id]
        assert cart_after_swap["items"][0]["quantity"] == 2
    finally:
        db.close()


@pytest.mark.asyncio
async def test_m2_lifecycle_simulator_g2_usuals_and_time_suggestions(client: TestClient):
    u = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=1000)
    headers = {"Authorization": f"Bearer {u['token']}"}

    client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 2}, headers=headers)
    prev = client.post("/api/orders/preview", headers=headers).json()
    placed = client.post("/api/orders", json={"confirmation_id": prev["confirmation_id"]}, headers=headers).json()
    order_id = placed["order_id"]
    assert placed["status"] == "PLACED"

    # Run lifecycle simulator directly with tiny step delay -> reaches DELIVERED.
    await _run_order_progression(order_id, step_seconds=0.01)
    tracked = client.get(f"/api/orders/{order_id}", headers=headers).json()
    assert tracked["status"] == "DELIVERED"
    statuses = [e["status"] for e in tracked["timeline"]]
    assert statuses == ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]

    # Delivered order CANNOT be cancelled.
    cancel = client.post(f"/api/orders/{order_id}/cancel", json={}, headers=headers)
    assert cancel.status_code == 409
    assert cancel.json()["detail"]["code"] == "CANNOT_CANCEL"

    # G2 Preference memory surfaces past ordered dish!
    sug = client.get("/api/suggestions", headers=headers).json()
    assert len(sug["usuals"]) >= 1
    assert sug["usuals"][0]["dish_id"] == "D0001"
    assert sug["usuals"][0]["times_ordered"] == 2
    assert sug["time_of_day"]["time_slot"] in {"Breakfast", "Lunch", "Evening Snacks", "Dinner", "Late Night"}
