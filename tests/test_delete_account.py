from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import make_eval_token


def test_delete_profile_deletes_user_and_blocks_demo(client: TestClient):
    # 1. Fresh user can delete their own account and old token immediately fails with 401.
    u = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    headers = {"Authorization": f"Bearer {u['token']}"}

    assert client.get("/api/profile", headers=headers).status_code == 200
    client.post("/api/cart/items", json={"dish_id": "D0001", "quantity": 1}, headers=headers)
    client.post("/api/orders/preview", headers=headers)

    deleted = client.delete("/api/profile", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["ok"] is True

    assert client.get("/api/profile", headers=headers).status_code == 401

    # 2. Shared demo account MUST be protected from deletion (403).
    demo_login = client.post(
        "/api/auth/login",
        json={"email": "demo.veg@twiggy.dev", "password": "TwiggyDemo123!"},
    )
    assert demo_login.status_code == 200
    dh = {"Authorization": f"Bearer {demo_login.json()['token']}"}
    blocked = client.delete("/api/profile", headers=dh)
    assert blocked.status_code == 403
