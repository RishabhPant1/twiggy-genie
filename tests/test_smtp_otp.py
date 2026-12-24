from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app import api as api_module
from backend.app.config import get_settings


def test_smtp_otp_signup_full_flow_and_protections(client: TestClient, monkeypatch):
    monkeypatch.setenv("SMTP_USER", "genietwiggy@gmail.com")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "abcd efgh ijkl mnop")
    monkeypatch.setenv("OTP_RESEND_COOLDOWN_SECONDS", "60")
    monkeypatch.setenv("OTP_MAX_ATTEMPTS", "3")
    get_settings.cache_clear()

    # Auth config exposes SMTP OTP mode cleanly
    cfg = client.get("/api/auth/config").json()
    assert cfg["smtp_otp_enabled"] is True
    assert cfg["smtp_from_email"] == "genietwiggy@gmail.com"
    assert cfg["direct_signup_enabled"] is False

    # Direct unverified signup is blocked with 403
    assert (
        client.post(
            "/api/auth/signup",
            json={"email": "bypass@gmail.com", "password": "Password123!", "name": "Bypass"},
        ).status_code
        == 403
    )

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(api_module, "validate_email_address", lambda raw, check_dns=True: (True, raw.strip().lower(), ""))
    monkeypatch.setattr(api_module, "send_otp_email", lambda to_email, code, recipient_name="": sent.append((to_email, code)))

    # 1. Request OTP -> sends 6-digit code, NO user created yet
    r1 = client.post(
        "/api/auth/signup/request-otp",
        json={
            "email": "real.user@gmail.com",
            "password": "StrongPassword123!",
            "name": "Real User",
            "city": "Pune",
            "address": "10 FC Road, Pune",
            "diet": "jain",
            "allergens": ["peanut"],
            "default_budget": 450,
        },
    )
    assert r1.status_code == 200, r1.text
    assert r1.json()["from_email"] == "genietwiggy@gmail.com"
    assert len(sent) == 1
    code = sent[0][1]
    assert len(code) == 6 and code.isdigit()

    # 2. Cannot log in before verifying OTP
    assert (
        client.post("/api/auth/login", json={"email": "real.user@gmail.com", "password": "StrongPassword123!"}).status_code
        == 401
    )

    # 3. Resend cooldown enforced (429)
    r_cd = client.post(
        "/api/auth/signup/request-otp",
        json={
            "email": "real.user@gmail.com",
            "password": "StrongPassword123!",
            "name": "Real User",
        },
    )
    assert r_cd.status_code == 429

    # 4. Wrong OTP rejected
    wrong = "000000" if code != "000000" else "111111"
    bad = client.post("/api/auth/signup/verify-otp", json={"email": "real.user@gmail.com", "code": wrong})
    assert bad.status_code == 400
    assert "2 attempt(s) left" in bad.json()["detail"]

    # 5. Correct OTP creates verified user & returns Twiggy Bearer token
    ok = client.post("/api/auth/signup/verify-otp", json={"email": "real.user@gmail.com", "code": code})
    assert ok.status_code == 201, ok.text
    data = ok.json()
    assert data["token"].startswith("twg_")
    assert data["user"]["email"] == "real.user@gmail.com"
    assert data["user"]["diet"] == "jain"
    assert data["user"]["city"] == "Pune"

    # 6. Replay fails (OTP row deleted after verification)
    replay = client.post("/api/auth/signup/verify-otp", json={"email": "real.user@gmail.com", "code": code})
    assert replay.status_code == 400

    # 7. Now normal login works!
    login = client.post("/api/auth/login", json={"email": "real.user@gmail.com", "password": "StrongPassword123!"})
    assert login.status_code == 200

    monkeypatch.setenv("SMTP_USER", "")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "")
    get_settings.cache_clear()
