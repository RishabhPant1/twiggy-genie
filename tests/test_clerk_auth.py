from __future__ import annotations

import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from backend.app import clerk_auth
from backend.app.config import get_settings


def _generate_rsa_pair():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()
    return private_key, public_key


def test_clerk_returns_503_when_not_configured(client: TestClient, monkeypatch):
    # Override with empty strings so pydantic-settings ignores any real keys in local .env.
    monkeypatch.setenv("CLERK_ISSUER", "")
    monkeypatch.setenv("CLERK_SECRET_KEY", "")
    monkeypatch.setenv("CLERK_JWKS_URL", "")
    monkeypatch.setenv("SMTP_USER", "")
    monkeypatch.setenv("SMTP_APP_PASSWORD", "")
    get_settings.cache_clear()

    cfg = client.get("/api/auth/config").json()
    assert cfg["clerk_enabled"] is False
    assert cfg["direct_signup_enabled"] is True
    assert cfg["demo_login_enabled"] is True

    resp = client.post("/api/auth/clerk", json={"session_token": "x" * 30})
    assert resp.status_code == 503

    # Fallback direct signup still validates email format & blocks fake domains.
    bad_fmt = client.post(
        "/api/auth/signup",
        json={"email": "not-an-email", "password": "Password123!", "name": "Test"},
    )
    assert bad_fmt.status_code == 400
    bad_dom = client.post(
        "/api/auth/signup",
        json={"email": "fake@example.com", "password": "Password123!", "name": "Test"},
    )
    assert bad_dom.status_code == 400


def test_direct_signup_blocked_when_clerk_enabled(client: TestClient, monkeypatch):
    monkeypatch.setenv("CLERK_ISSUER", "https://example-app.clerk.accounts.dev")
    monkeypatch.setenv("CLERK_SECRET_KEY", "sk_test_fake_secret")
    get_settings.cache_clear()

    cfg = client.get("/api/auth/config").json()
    assert cfg["clerk_enabled"] is True
    assert cfg["direct_signup_enabled"] is False

    resp = client.post(
        "/api/auth/signup",
        json={"email": "pantrishabh862@exam.com", "password": "Password123!", "name": "Fake"},
    )
    assert resp.status_code == 403

    monkeypatch.delenv("CLERK_ISSUER", raising=False)
    monkeypatch.delenv("CLERK_SECRET_KEY", raising=False)
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_clerk_rejects_unverified_email_profile(monkeypatch):
    import httpx

    class FakeResp:
        status_code = 200

        def json(self):
            return {
                "primary_email_address_id": "idn_1",
                "email_addresses": [
                    {
                        "id": "idn_1",
                        "email_address": "pantrishabh862@exam.com",
                        "verification": {"status": "unverified"},
                    }
                ],
                "first_name": "Rishabh",
            }

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, *args, **kwargs):
            return FakeResp()

    monkeypatch.setattr(httpx, "AsyncClient", FakeClient)
    with pytest.raises(ValueError, match="not verified"):
        await clerk_auth.fetch_clerk_user_profile("user_unv", "sk_test")


@pytest.mark.asyncio
async def test_clerk_jwt_verification_and_exchange(client: TestClient, monkeypatch):
    issuer = "https://example-app.clerk.accounts.dev"
    monkeypatch.setenv("CLERK_ISSUER", issuer)
    monkeypatch.setenv("CLERK_SECRET_KEY", "sk_test_fake_secret")
    get_settings.cache_clear()

    priv, pub = _generate_rsa_pair()
    other_priv, _ = _generate_rsa_pair()

    class FakeJWKS:
        def get_signing_key_from_jwt(self, _token: str):
            return SimpleNamespace(key=pub)

    async def fake_fetch_user(sub: str, _secret: str):
        assert sub == "user_clerk_123"
        return {"email": "rishi.gmail@gmail.com", "name": "Rishi Kumar"}

    # Patch JWKS lookup & user fetcher so test runs fully offline.
    monkeypatch.setattr(clerk_auth, "_get_jwks_client", lambda _url: FakeJWKS())
    monkeypatch.setattr(clerk_auth, "fetch_clerk_user_profile", fake_fetch_user)

    now = int(time.time())
    valid_jwt = jwt.encode(
        {"sub": "user_clerk_123", "iss": issuer, "exp": now + 300},
        priv,
        algorithm="RS256",
    )
    resp = client.post("/api/auth/clerk", json={"session_token": valid_jwt})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["token"].startswith("twg_")
    assert data["user"]["email"] == "rishi.gmail@gmail.com"
    assert data["user"]["name"] == "Rishi Kumar"

    # Returned Twiggy token works on /api/profile
    me = client.get("/api/profile", headers={"Authorization": f"Bearer {data['token']}"})
    assert me.status_code == 200
    assert me.json()["email"] == "rishi.gmail@gmail.com"

    # Re-login returns same user (no duplicate)
    resp2 = client.post("/api/auth/clerk", json={"session_token": valid_jwt})
    assert resp2.status_code == 200
    assert resp2.json()["user"]["id"] == data["user"]["id"]

    # Wrong signature rejected with 401
    forged = jwt.encode(
        {"sub": "user_clerk_123", "iss": issuer, "exp": now + 300},
        other_priv,
        algorithm="RS256",
    )
    assert client.post("/api/auth/clerk", json={"session_token": forged}).status_code == 401

    # Wrong issuer rejected with 401
    bad_iss = jwt.encode(
        {"sub": "user_clerk_123", "iss": "https://evil.example.com", "exp": now + 300},
        priv,
        algorithm="RS256",
    )
    assert client.post("/api/auth/clerk", json={"session_token": bad_iss}).status_code == 401

    # Cleanup settings cache for subsequent tests
    monkeypatch.delenv("CLERK_ISSUER", raising=False)
    monkeypatch.delenv("CLERK_SECRET_KEY", raising=False)
    get_settings.cache_clear()
