from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app import api as api_module
from backend.app.config import get_settings


def test_forgot_password_returns_503_without_smtp(client: TestClient, monkeypatch):
    monkeypatch.setenv("SMTP_USER", "")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "")
    get_settings.cache_clear()

    cfg = client.get("/api/auth/config").json()
    assert cfg["password_reset_enabled"] is False
    resp = client.post("/api/auth/forgot-password", json={"email": "demo.veg@twiggy.dev"})
    assert resp.status_code == 503
    get_settings.cache_clear()


def test_forgot_password_3_step_otp_confirm_and_session_revocation(client: TestClient, monkeypatch):
    monkeypatch.setenv("SMTP_USER", "genietwiggy@gmail.com")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "abcd efgh ijkl mnop")
    monkeypatch.setenv("OTP_RESEND_COOLDOWN_SECONDS", "60")
    monkeypatch.setenv("OTP_MAX_ATTEMPTS", "3")
    get_settings.cache_clear()

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(
        api_module,
        "send_password_reset_email",
        lambda to_email, code, recipient_name="": sent.append((to_email, code)),
    )

    login_old = client.post(
        "/api/auth/login",
        json={"email": "demo.veg@twiggy.dev", "password": "TwiggyDemo123!"},
    )
    assert login_old.status_code == 200
    old_token = login_old.json()["token"]
    assert client.get("/api/profile", headers={"Authorization": f"Bearer {old_token}"}).status_code == 200

    # 1. Anti-enumeration: unknown email returns generic 200 and sends NO email.
    unknown = client.post("/api/auth/forgot-password", json={"email": "nobody.here@gmail.com"})
    assert unknown.status_code == 200
    assert unknown.json()["sent"] is True
    assert len(sent) == 0

    # 2. Registered email sends a 6-digit reset OTP.
    req = client.post("/api/auth/forgot-password", json={"email": "demo.veg@twiggy.dev"})
    assert req.status_code == 200
    assert len(sent) == 1
    code = sent[0][1]
    assert len(code) == 6 and code.isdigit()

    # 3. Resend cooldown enforced (429).
    cd = client.post("/api/auth/forgot-password", json={"email": "demo.veg@twiggy.dev"})
    assert cd.status_code == 429

    # 4. Wrong OTP rejected & decrements remaining attempts.
    wrong = "000000" if code != "000000" else "111111"
    bad = client.post(
        "/api/auth/verify-reset-otp",
        json={"email": "demo.veg@twiggy.dev", "code": wrong},
    )
    assert bad.status_code == 400
    assert "2 attempt(s) left" in bad.json()["detail"]

    # 5. Valid OTP returns single-use reset_token (does NOT log user in).
    ver = client.post(
        "/api/auth/verify-reset-otp",
        json={"email": "demo.veg@twiggy.dev", "code": code},
    )
    assert ver.status_code == 200, ver.text
    ver_data = ver.json()
    assert ver_data["verified"] is True
    assert "token" not in ver_data
    reset_token = ver_data["reset_token"]
    assert reset_token.startswith("rst_")

    # 6. Mismatched confirm_password rejected (400).
    mismatch = client.post(
        "/api/auth/reset-password",
        json={
            "email": "demo.veg@twiggy.dev",
            "reset_token": reset_token,
            "new_password": "NewPassword999!",
            "confirm_password": "DifferentPassword999!",
        },
    )
    assert mismatch.status_code == 400

    # 7. Forged reset_token rejected (400).
    forged = client.post(
        "/api/auth/reset-password",
        json={
            "email": "demo.veg@twiggy.dev",
            "reset_token": "rst_fake_token_1234567890",
            "new_password": "NewPassword999!",
            "confirm_password": "NewPassword999!",
        },
    )
    assert forged.status_code == 400

    # 8. Valid reset_token + matching passwords updates password & revokes old token.
    ok = client.post(
        "/api/auth/reset-password",
        json={
            "email": "demo.veg@twiggy.dev",
            "reset_token": reset_token,
            "new_password": "NewPassword999!",
            "confirm_password": "NewPassword999!",
        },
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["ok"] is True
    assert "token" not in ok.json()

    # Old session token revoked (401); old password fails (401); new password works (200).
    assert client.get("/api/profile", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "demo.veg@twiggy.dev", "password": "TwiggyDemo123!"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "demo.veg@twiggy.dev", "password": "NewPassword999!"},
        ).status_code
        == 200
    )

    # 9. Replay fails (OTP row deleted after reset).
    replay = client.post(
        "/api/auth/reset-password",
        json={
            "email": "demo.veg@twiggy.dev",
            "reset_token": reset_token,
            "new_password": "AnotherPassword1!",
            "confirm_password": "AnotherPassword1!",
        },
    )
    assert replay.status_code == 400

    # Restore demo user password for session-scoped DB hygiene.
    from sqlalchemy import select
    from backend.app.db import SessionLocal
    from backend.app.models import User
    from backend.app.security import hash_password

    db = SessionLocal()
    try:
        u = db.execute(select(User).where(User.email == "demo.veg@twiggy.dev")).scalar_one()
        u.password_hash = hash_password("TwiggyDemo123!")
        db.commit()
    finally:
        db.close()

    monkeypatch.setenv("SMTP_USER", "")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "")
    get_settings.cache_clear()
