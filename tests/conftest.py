from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.config import get_settings
from backend.app.db import SessionLocal, init_db, reconfigure_database
from backend.app.seed import seed_database


@pytest.fixture(scope="session")
def test_db_url() -> str:
    tmp_dir = tempfile.mkdtemp(prefix="twiggy_test_")
    db_path = Path(tmp_dir) / "test.db"
    return f"sqlite:///{db_path.as_posix()}"


@pytest.fixture()
def client(test_db_url: str):
    os.environ["DATABASE_URL"] = test_db_url
    get_settings.cache_clear()
    settings = get_settings()
    settings.enable_order_simulator = False
    settings.order_sim_step_seconds = 0

    reconfigure_database(test_db_url)
    init_db()
    db = SessionLocal()
    try:
        seed_database(db)
    finally:
        db.close()

    from backend.app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc


def make_eval_token(
    client: TestClient,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
    address: str | None = None,
) -> dict:
    payload: dict = {
        "diet": diet,
        "allergens": allergens or [],
        "city": city,
        "budget": budget,
    }
    if address:
        payload["address"] = address
    resp = client.post("/api/eval/token", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()
