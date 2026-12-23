from __future__ import annotations

import logging
from typing import Any

import httpx
import jwt
from jwt import PyJWKClient

from backend.app.config import get_settings

logger = logging.getLogger(__name__)

_JWKS_CLIENTS: dict[str, PyJWKClient] = {}


def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    client = _JWKS_CLIENTS.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_keys=True, lifespan=3600)
        _JWKS_CLIENTS[jwks_url] = client
    return client


async def fetch_clerk_user_profile(clerk_user_id: str, secret_key: str) -> dict[str, Any]:
    """Fetch verified primary email & display name from Clerk Backend API."""
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            f"https://api.clerk.com/v1/users/{clerk_user_id}",
            headers={"Authorization": f"Bearer {secret_key}"},
        )
    if resp.status_code != 200:
        raise ValueError(f"Clerk user lookup failed (HTTP {resp.status_code}).")
    data = resp.json()
    email_addresses = data.get("email_addresses") or []
    primary_id = data.get("primary_email_address_id")
    primary_email = ""
    primary_verified = False
    for item in email_addresses:
        if item.get("id") == primary_id:
            primary_email = (item.get("email_address") or "").strip().lower()
            primary_verified = (item.get("verification") or {}).get("status") == "verified"
            break
    if not primary_email and email_addresses:
        primary_email = (email_addresses[0].get("email_address") or "").strip().lower()
        primary_verified = (email_addresses[0].get("verification") or {}).get("status") == "verified"
    if not primary_email:
        raise ValueError("Clerk account has no email address.")
    if not primary_verified:
        raise ValueError("Email address is not verified yet. Complete OTP or Google verification first.")

    first = (data.get("first_name") or "").strip()
    last = (data.get("last_name") or "").strip()
    full_name = f"{first} {last}".strip() or primary_email.split("@", 1)[0]
    return {"email": primary_email, "name": full_name}


async def verify_clerk_session_token(
    session_token: str,
    *,
    jwks_client: PyJWKClient | None = None,
    user_fetcher=None,
) -> dict[str, str]:
    """Verify a Clerk RS256 session JWT against the configured issuer & JWKS, returning {sub, email, name}."""
    settings = get_settings()
    issuer = settings.clerk_issuer.strip().rstrip("/")
    if not issuer:
        raise RuntimeError("Clerk is not configured on the server.")

    client = jwks_client or _get_jwks_client(settings.resolved_clerk_jwks_url)
    try:
        signing_key = client.get_signing_key_from_jwt(session_token)
        claims = jwt.decode(
            session_token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=issuer,
            options={"require": ["sub", "exp", "iss"], "verify_aud": False},
        )
    except jwt.PyJWTError as exc:
        raise ValueError(f"Invalid Clerk session token: {exc}") from exc

    sub = str(claims.get("sub") or "").strip()
    if not sub:
        raise ValueError("Clerk token is missing subject (sub).")

    email = str(claims.get("email") or "").strip().lower()
    name = str(claims.get("name") or "").strip()

    # Standard Clerk session tokens omit email unless customized; fetch from Backend API when needed.
    if not email:
        secret = settings.clerk_secret_key.strip()
        if not secret:
            raise ValueError("CLERK_SECRET_KEY is required to resolve the user's email from Clerk.")
        fetcher = user_fetcher or fetch_clerk_user_profile
        profile = await fetcher(sub, secret)
        email = profile["email"]
        name = name or profile["name"]

    return {"sub": sub, "email": email, "name": name or email.split("@", 1)[0]}
