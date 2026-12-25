from __future__ import annotations

import asyncio
import base64
import hmac
import json
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.app import commerce
from backend.app.agent import run_agent_turn
from backend.app.clerk_auth import verify_clerk_session_token
from backend.app.config import get_settings
from backend.app.db import get_db
from backend.app.email_check import validate_email_address
from backend.app.guardrails import (
    GuardrailViolation,
    city_coordinates,
    normalize_allergens,
    normalize_diet,
)
from backend.app.lang_detect import detect_language_route
from backend.app.llm import MultiProviderLLMRouter
from backend.app.mailer import send_otp_email, send_password_reset_email
from backend.app.models import (
    AuthToken,
    ChatMessage,
    EmailOTP,
    OrderConfirmation,
    PasswordResetOTP,
    User,
)
from backend.app.schemas import (
    AuthResponse,
    CancelOrderRequest,
    CartAddRequest,
    CartUpdateRequest,
    ChatRequest,
    ClerkExchangeRequest,
    EvalTokenRequest,
    EvalTokenResponse,
    ForgotPasswordRequest,
    LoginRequest,
    PlaceOrderRequest,
    ProfileUpdateRequest,
    ResetPasswordRequest,
    SignupRequest,
    TTSRequest,
    UserProfileResponse,
    VerifyOtpRequest,
    VerifyResetOtpRequest,
)
from backend.app.security import (
    ensure_utc,
    extract_bearer_from_header,
    get_current_user,
    hash_password,
    hash_token,
    issue_token,
    revoke_token,
    verify_password,
)
from backend.app.simulator import subscribe_order, unsubscribe_order

router = APIRouter(prefix="/api")


def _to_profile(user: User) -> UserProfileResponse:
    return UserProfileResponse(
        id=user.id,
        email=user.email,
        name=user.name,
        city=user.city,
        address=user.address,
        lat=user.lat,
        lng=user.lng,
        diet=user.diet,
        allergens=list(user.allergens or []),
        default_budget=user.default_budget,
    )


def _handle_guardrail(exc: GuardrailViolation) -> HTTPException:
    status_map = {
        "RESTAURANT_NOT_FOUND": 404,
        "DISH_NOT_FOUND": 404,
        "ORDER_NOT_FOUND": 404,
        "CART_ITEM_NOT_FOUND": 404,
        "ALLERGEN_VIOLATION": 400,
        "DIET_VIOLATION": 400,
        "RESTAURANT_CLOSED": 409,
        "DIFFERENT_RESTAURANT": 409,
        "CANNOT_CANCEL": 409,
        "CART_CHANGED": 409,
        "CONFIRMATION_ALREADY_USED": 409,
        "CONFIRMATION_EXPIRED": 400,
        "INVALID_CONFIRMATION": 400,
        "CONFIRMATION_REQUIRED": 400,
        "HIGH_VALUE_CONFIRMATION_REQUIRED": 409,
    }
    return HTTPException(
        status_code=status_map.get(exc.code, 400),
        detail={"code": exc.code, "message": exc.message, "details": exc.details},
    )


# --- Health ---
@router.get("/health")
def health():
    llm = MultiProviderLLMRouter().status_summary()
    return {
        "status": "ok",
        "service": "twiggy-genie",
        "llm": llm,
        "sarvam_tts_enabled": get_settings().sarvam_tts_enabled,
    }


# --- Required Automated-Test Contract: POST /api/eval/token ---
@router.post("/eval/token", response_model=EvalTokenResponse)
def create_eval_token(payload: EvalTokenRequest, db: Session = Depends(get_db)):
    """Create a fresh isolated user matching the supplied profile and return a Bearer token."""
    try:
        diet = normalize_diet(payload.diet)
        allergens = normalize_allergens(payload.allergens)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc

    city_name, lat, lng = city_coordinates(payload.city)
    uid = str(uuid.uuid4())
    address = (payload.address or f"Test Address, Central {city_name}").strip()
    user = User(
        id=uid,
        email=f"eval-{uid[:12]}@eval.twiggy.local",
        name=f"Eval User ({diet})",
        password_hash=hash_password(uuid.uuid4().hex),
        city=city_name,
        address=address,
        lat=lat,
        lng=lng,
        diet=diet,
        allergens=allergens,
        default_budget=int(payload.budget),
        is_eval_user=True,
    )
    db.add(user)
    db.commit()
    token = issue_token(db, user, label="eval", ttl_days=2)
    return EvalTokenResponse(
        token=token,
        user_id=uid,
        profile={
            "diet": diet,
            "allergens": allergens,
            "city": city_name,
            "budget": user.default_budget,
            "address": address,
        },
    )


# --- Auth & Profile (M1) ---
@router.post("/auth/validate-email")
def validate_email_endpoint(payload: dict):
    """Pre-check email syntax, disposable blocklist, common typos, and real DNS MX records."""
    raw_email = str(payload.get("email") or "")
    ok, normalized, reason = validate_email_address(raw_email, check_dns=True)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)
    return {"valid": True, "email": normalized}


@router.post("/auth/signup/request-otp")
def request_signup_otp(payload: SignupRequest, db: Session = Depends(get_db)):
    """Stage signup details and send a real 6-digit OTP from SMTP_USER (e.g. genietwiggy@gmail.com)."""
    settings = get_settings()
    if not settings.smtp_otp_enabled:
        raise HTTPException(
            status_code=503,
            detail="SMTP OTP sender is not configured yet. Add SMTP_USER and SMTP_APP_PASSWORD in .env.",
        )

    ok, email, reason = validate_email_address(payload.email, check_dns=True)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)

    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")

    now = datetime.now(timezone.utc)
    existing = db.get(EmailOTP, email)
    if existing:
        elapsed = (now - ensure_utc(existing.last_sent_at)).total_seconds()
        if elapsed < settings.otp_resend_cooldown_seconds:
            wait_s = int(settings.otp_resend_cooldown_seconds - elapsed)
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {wait_s}s before requesting another verification code.",
            )

    code = f"{secrets.randbelow(1_000_000):06d}"
    code_hash = hash_token(f"otp:{email}:{code}")
    expires_at = now + timedelta(seconds=settings.otp_ttl_seconds)

    if existing:
        existing.code_hash = code_hash
        existing.name = payload.name.strip()
        existing.password_hash = hash_password(payload.password)
        existing.city = payload.city
        existing.address = payload.address.strip()
        existing.diet = normalize_diet(payload.diet)
        existing.allergens = normalize_allergens(payload.allergens)
        existing.default_budget = payload.default_budget
        existing.attempts = 0
        existing.expires_at = expires_at
        existing.last_sent_at = now
    else:
        db.add(
            EmailOTP(
                email=email,
                code_hash=code_hash,
                name=payload.name.strip(),
                password_hash=hash_password(payload.password),
                city=payload.city,
                address=payload.address.strip(),
                diet=normalize_diet(payload.diet),
                allergens=normalize_allergens(payload.allergens),
                default_budget=payload.default_budget,
                attempts=0,
                expires_at=expires_at,
                last_sent_at=now,
            )
        )
    db.commit()

    try:
        send_otp_email(email, code, recipient_name=payload.name.strip().split()[0])
    except Exception as exc:
        # Clean up staged OTP if SMTP delivery failed so user can retry immediately.
        row = db.get(EmailOTP, email)
        if row:
            db.delete(row)
            db.commit()
        raise HTTPException(
            status_code=502,
            detail=f"Could not send OTP email from {settings.smtp_user}: {exc}",
        ) from exc

    return {
        "sent": True,
        "email": email,
        "from_email": settings.smtp_user,
        "expires_in_seconds": settings.otp_ttl_seconds,
    }


@router.post("/auth/signup/verify-otp", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def verify_signup_otp(payload: VerifyOtpRequest, db: Session = Depends(get_db)):
    """Verify the 6-digit OTP and only then create the verified User row."""
    settings = get_settings()
    email = payload.email.strip().lower()
    code = payload.code.strip()

    otp_row = db.get(EmailOTP, email)
    if not otp_row:
        raise HTTPException(status_code=400, detail="No pending verification found for this email. Request a new code.")

    now = datetime.now(timezone.utc)
    if ensure_utc(otp_row.expires_at) <= now:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=400, detail="Verification code expired. Please request a new code.")

    if otp_row.attempts >= settings.otp_max_attempts:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=429, detail="Too many incorrect attempts. Please request a new code.")

    expected_hash = hash_token(f"otp:{email}:{code}")
    if not hmac.compare_digest(expected_hash, otp_row.code_hash):
        otp_row.attempts += 1
        db.commit()
        remaining = max(0, settings.otp_max_attempts - otp_row.attempts)
        raise HTTPException(
            status_code=400,
            detail=f"Invalid verification code. {remaining} attempt(s) left.",
        )

    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")

    city_name, lat, lng = city_coordinates(otp_row.city)
    user = User(
        id=str(uuid.uuid4()),
        email=email,
        name=otp_row.name,
        password_hash=otp_row.password_hash,
        city=city_name,
        address=otp_row.address,
        lat=lat,
        lng=lng,
        diet=otp_row.diet,
        allergens=list(otp_row.allergens or []),
        default_budget=otp_row.default_budget,
    )
    db.add(user)
    db.delete(otp_row)
    db.commit()

    token = issue_token(db, user, label="email-otp")
    return AuthResponse(token=token, user=_to_profile(user))


@router.post("/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    settings = get_settings()
    if settings.smtp_otp_enabled or settings.clerk_enabled:
        raise HTTPException(
            status_code=403,
            detail="Direct unverified signup is disabled. Please verify your email with OTP or use Continue with Google.",
        )

    ok, email, reason = validate_email_address(payload.email, check_dns=True)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)

    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    city_name, lat, lng = city_coordinates(payload.city)
    user = User(
        id=str(uuid.uuid4()),
        email=email,
        name=payload.name.strip(),
        password_hash=hash_password(payload.password),
        city=city_name,
        address=payload.address.strip(),
        lat=lat,
        lng=lng,
        diet=normalize_diet(payload.diet),
        allergens=normalize_allergens(payload.allergens),
        default_budget=payload.default_budget,
    )
    db.add(user)
    db.commit()
    token = issue_token(db, user, label="web")
    return AuthResponse(token=token, user=_to_profile(user))


@router.post("/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token = issue_token(db, user, label="web")
    return AuthResponse(token=token, user=_to_profile(user))


@router.post("/auth/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Send a 6-digit password reset OTP if an account exists (anti-enumeration response)."""
    settings = get_settings()
    if not settings.smtp_otp_enabled:
        raise HTTPException(
            status_code=503,
            detail="SMTP email sender is not configured yet. Add SMTP_USER and SMTP_APP_PASSWORD in .env.",
        )

    ok, email, reason = validate_email_address(payload.email, check_dns=False)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)

    generic_msg = {
        "sent": True,
        "from_email": settings.smtp_user,
        "message": "If an account exists for this email, we sent a 6-digit password reset code.",
    }
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not user or user.is_eval_user:
        return generic_msg

    now = datetime.now(timezone.utc)
    existing = db.get(PasswordResetOTP, email)
    if existing:
        elapsed = (now - ensure_utc(existing.last_sent_at)).total_seconds()
        if elapsed < settings.otp_resend_cooldown_seconds:
            wait_s = int(settings.otp_resend_cooldown_seconds - elapsed)
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {wait_s}s before requesting another reset code.",
            )

    code = f"{secrets.randbelow(1_000_000):06d}"
    code_hash = hash_token(f"reset:{email}:{code}")
    expires_at = now + timedelta(seconds=settings.otp_ttl_seconds)

    if existing:
        existing.code_hash = code_hash
        existing.reset_token_hash = None
        existing.attempts = 0
        existing.expires_at = expires_at
        existing.last_sent_at = now
    else:
        db.add(
            PasswordResetOTP(
                email=email,
                code_hash=code_hash,
                reset_token_hash=None,
                attempts=0,
                expires_at=expires_at,
                last_sent_at=now,
            )
        )
    db.commit()

    try:
        send_password_reset_email(email, code, recipient_name=(user.name or "").split()[0])
    except Exception as exc:
        row = db.get(PasswordResetOTP, email)
        if row:
            db.delete(row)
            db.commit()
        raise HTTPException(
            status_code=502,
            detail=f"Could not send reset email from {settings.smtp_user}: {exc}",
        ) from exc

    return generic_msg


@router.post("/auth/verify-reset-otp")
def verify_reset_otp(payload: VerifyResetOtpRequest, db: Session = Depends(get_db)):
    """Step 2 of Forgot Password: verify 6-digit OTP and issue a short-lived reset_token (does NOT log in)."""
    settings = get_settings()
    email = payload.email.strip().lower()
    code = payload.code.strip()

    otp_row = db.get(PasswordResetOTP, email)
    if not otp_row:
        raise HTTPException(status_code=400, detail="No pending reset request found. Please request a new code.")

    now = datetime.now(timezone.utc)
    if ensure_utc(otp_row.expires_at) <= now:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=400, detail="Reset code expired. Please request a new code.")

    if otp_row.attempts >= settings.otp_max_attempts:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=429, detail="Too many incorrect attempts. Please request a new code.")

    expected_hash = hash_token(f"reset:{email}:{code}")
    if not hmac.compare_digest(expected_hash, otp_row.code_hash):
        otp_row.attempts += 1
        db.commit()
        remaining = max(0, settings.otp_max_attempts - otp_row.attempts)
        raise HTTPException(
            status_code=400,
            detail=f"Invalid reset code. {remaining} attempt(s) left.",
        )

    reset_token = f"rst_{secrets.token_urlsafe(24)}"
    otp_row.reset_token_hash = hash_token(f"reset_tok:{email}:{reset_token}")
    # Extend window for entering the new password.
    otp_row.expires_at = now + timedelta(seconds=settings.otp_ttl_seconds)
    db.commit()

    return {"verified": True, "reset_token": reset_token}


@router.post("/auth/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Step 3 of Forgot Password: verify reset_token + matching passwords, update password, revoke old sessions."""
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="New password and confirm password do not match.")

    email = payload.email.strip().lower()
    otp_row = db.get(PasswordResetOTP, email)
    if not otp_row or not otp_row.reset_token_hash:
        raise HTTPException(status_code=400, detail="Please verify your OTP first before setting a new password.")

    now = datetime.now(timezone.utc)
    if ensure_utc(otp_row.expires_at) <= now:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=400, detail="Reset session expired. Please request a new code.")

    expected_tok_hash = hash_token(f"reset_tok:{email}:{payload.reset_token.strip()}")
    if not hmac.compare_digest(expected_tok_hash, otp_row.reset_token_hash):
        raise HTTPException(status_code=400, detail="Invalid reset token. Please verify your OTP again.")

    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not user:
        db.delete(otp_row)
        db.commit()
        raise HTTPException(status_code=400, detail="Account not found.")

    user.password_hash = hash_password(payload.new_password)
    # Revoke all existing Bearer tokens so any compromised session is signed out immediately.
    active_tokens = (
        db.execute(
            select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.revoked_at.is_(None))
        )
        .scalars()
        .all()
    )
    for tok in active_tokens:
        tok.revoked_at = now
    db.delete(otp_row)
    db.commit()

    return {
        "ok": True,
        "message": "Password updated successfully! Please sign in with your new password.",
    }


@router.post("/auth/logout")
def logout(request: Request, db: Session = Depends(get_db)):
    raw = extract_bearer_from_header(request.headers.get("authorization"))
    if raw:
        revoke_token(db, raw)
    return {"ok": True}


@router.get("/auth/config")
def auth_config():
    settings = get_settings()
    return {
        "clerk_enabled": settings.clerk_enabled,
        "smtp_otp_enabled": settings.smtp_otp_enabled,
        "password_reset_enabled": settings.smtp_otp_enabled,
        "smtp_from_email": settings.smtp_user if settings.smtp_otp_enabled else None,
        "direct_signup_enabled": not (settings.smtp_otp_enabled or settings.clerk_enabled),
        "demo_login_enabled": True,
    }


@router.post("/auth/clerk", response_model=AuthResponse)
async def clerk_exchange(payload: ClerkExchangeRequest, db: Session = Depends(get_db)):
    """Exchange a verified Clerk Google/Gmail session JWT for an isolated Twiggy Bearer token."""
    settings = get_settings()
    if not settings.clerk_enabled:
        raise HTTPException(
            status_code=503,
            detail="Clerk authentication is not configured on this server.",
        )
    try:
        identity = await verify_clerk_session_token(payload.session_token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    email = identity["email"]
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is None:
        city_name, lat, lng = city_coordinates("Bengaluru")
        user = User(
            id=str(uuid.uuid4()),
            email=email,
            name=identity["name"][:120],
            password_hash=hash_password(uuid.uuid4().hex),
            city=city_name,
            address=f"Default Address, {city_name} (update in Profile)",
            lat=lat,
            lng=lng,
            diet="veg",
            allergens=[],
            default_budget=500,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    token = issue_token(db, user, label="clerk-google")
    return AuthResponse(token=token, user=_to_profile(user))


@router.get("/profile", response_model=UserProfileResponse)
def get_profile(user: User = Depends(get_current_user)):
    return _to_profile(user)


_PROTECTED_DEMO_EMAILS = {"demo.veg@twiggy.dev", "demo.jain@twiggy.dev"}


@router.delete("/profile")
def delete_profile(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Permanently delete the authenticated user and all associated data (protects demo accounts)."""
    if user.email.lower() in _PROTECTED_DEMO_EMAILS:
        raise HTTPException(
            status_code=403,
            detail="Shared demo accounts cannot be deleted.",
        )

    user_id = user.id
    user_email = user.email.lower()
    # Explicitly clear tables without ORM cascade relationships on User.
    db.execute(delete(OrderConfirmation).where(OrderConfirmation.user_id == user_id))
    db.execute(delete(ChatMessage).where(ChatMessage.user_id == user_id))
    db.execute(delete(EmailOTP).where(EmailOTP.email == user_email))
    db.execute(delete(PasswordResetOTP).where(PasswordResetOTP.email == user_email))
    db.delete(user)
    db.commit()
    return {"ok": True, "message": "Your account and all personal data have been deleted."}


@router.patch("/profile", response_model=UserProfileResponse)
def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        user.name = payload.name.strip()
    if payload.city is not None:
        city_name, lat, lng = city_coordinates(payload.city)
        user.city = city_name
        user.lat = lat
        user.lng = lng
    if payload.address is not None:
        user.address = payload.address.strip()
    if payload.diet is not None:
        user.diet = normalize_diet(payload.diet)
    if payload.allergens is not None:
        user.allergens = normalize_allergens(payload.allergens)
    if payload.default_budget is not None:
        user.default_budget = payload.default_budget
    db.commit()
    db.refresh(user)
    return _to_profile(user)


# --- Restaurants & Menus (M2) ---
@router.get("/restaurants")
def list_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    query: str | None = None,
    veg_only: bool = False,
    diet: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    include_closed: bool = False,
    limit: int = Query(default=12, ge=1, le=30),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.search_restaurants(
            db,
            user,
            city=city,
            cuisine=cuisine,
            query=query,
            veg_only=veg_only,
            diet=diet,
            max_price=max_price,
            min_rating=min_rating,
            max_eta_minutes=max_eta_minutes,
            min_spice=min_spice,
            max_spice=max_spice,
            include_closed=include_closed,
            limit=limit,
        )
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.get("/restaurants/{restaurant_id}/menu")
def restaurant_menu(
    restaurant_id: str,
    safe_only: bool = False,
    query: str | None = None,
    max_price: int | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.get_menu(
            db,
            user,
            restaurant_id,
            safe_only=safe_only,
            query=query,
            max_price=max_price,
        )
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


# --- Cart ---
@router.get("/cart")
def get_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.view_cart(db, user)


@router.post("/cart/items")
def cart_add(
    payload: CartAddRequest,
    replace_restaurant: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.add_to_cart(
            db,
            user,
            payload.dish_id,
            payload.quantity,
            replace_restaurant=replace_restaurant,
        )
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.patch("/cart/items/{dish_id}")
def cart_update(
    dish_id: str,
    payload: CartUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.update_cart_item(db, user, dish_id, payload.quantity)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.delete("/cart")
def cart_clear(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.clear_cart(db, user)


# --- Orders & Live SSE Tracking (M2 + G3) ---
@router.post("/orders/preview")
def orders_preview(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return commerce.preview_order(db, user)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.post("/orders", status_code=status.HTTP_201_CREATED)
def orders_place(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.place_order(
            db,
            user,
            payload.confirmation_id,
            confirm_high_value=payload.confirm_high_value,
        )
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.get("/orders")
def orders_list(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"orders": commerce.list_orders(db, user)}


@router.get("/orders/{order_id}")
def orders_track(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return commerce.track_order(db, user, order_id)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.post("/orders/{order_id}/cancel")
def orders_cancel(
    order_id: str,
    payload: CancelOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.cancel_order(db, user, order_id, reason=payload.reason)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc


@router.get("/orders/{order_id}/stream")
async def orders_stream(
    order_id: str,
    token: str | None = None,
    request: Request = None,
    db: Session = Depends(get_db),
):
    """SSE endpoint pushing live order status updates (accepts Bearer header or ?token= for EventSource)."""
    from backend.app.security import authenticate_bearer_token

    raw = extract_bearer_from_header(request.headers.get("authorization")) or token
    user = authenticate_bearer_token(db, raw)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        initial = commerce.track_order(db, user, order_id)
    except GuardrailViolation as exc:
        raise _handle_guardrail(exc) from exc

    async def event_gen():
        yield f"data: {json.dumps({'type': 'snapshot', 'order': initial})}\n\n"
        if initial["status"] in {"DELIVERED", "CANCELLED"}:
            return
        queue = subscribe_order(initial["order_id"])
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps({'type': 'status_update', **ev})}\n\n"
                    if ev.get("status") in {"DELIVERED", "CANCELLED"}:
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            unsubscribe_order(initial["order_id"], queue)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# --- Suggestions & Preference Memory (G2 + Bonus) ---
@router.get("/suggestions")
def suggestions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {
        "usuals": commerce.get_user_usuals(db, user, limit=3),
        "time_of_day": commerce.get_time_of_day_suggestions(db, user),
    }


# --- Genie Streaming Chat (M4 + G1) ---
@router.get("/chat/sessions")
def chat_sessions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List distinct chat sessions for the current user, newest first."""
    rows = (
        db.execute(
            select(ChatMessage)
            .where(ChatMessage.user_id == user.id)
            .order_by(ChatMessage.id.asc())
        )
        .scalars()
        .all()
    )
    by_session: dict[str, dict] = {}
    for r in rows:
        entry = by_session.get(r.session_id)
        if entry is None:
            entry = {
                "session_id": r.session_id,
                "title": "New chat",
                "message_count": 0,
                "last_id": r.id,
                "updated_at": r.created_at.isoformat(),
            }
            by_session[r.session_id] = entry
        entry["message_count"] += 1
        entry["last_id"] = r.id
        entry["updated_at"] = r.created_at.isoformat()
        if entry["title"] == "New chat" and r.role == "user" and r.content.strip():
            text = r.content.strip().replace("\n", " ")
            entry["title"] = text[:48] + ("…" if len(text) > 48 else "")

    sessions = sorted(by_session.values(), key=lambda s: s["last_id"], reverse=True)
    for s in sessions:
        s.pop("last_id", None)
    return {"sessions": sessions}


@router.get("/chat/history")
def chat_history(
    session_id: str = "default",
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.execute(
            select(ChatMessage)
            .where(ChatMessage.user_id == user.id, ChatMessage.session_id == session_id)
            .order_by(ChatMessage.id.asc())
            .limit(80)
        )
        .scalars()
        .all()
    )
    return {
        "session_id": session_id,
        "messages": [
            {
                "id": r.id,
                "role": r.role,
                "content": r.content,
                "meta": r.meta,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
    }


@router.delete("/chat/history")
def clear_chat_history(
    session_id: str = "default",
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.execute(
        delete(ChatMessage).where(ChatMessage.user_id == user.id, ChatMessage.session_id == session_id)
    )
    db.commit()
    return {"ok": True}


_SARVAM_CLIENT: httpx.AsyncClient | None = None
_SARVAM_INDIAN_LANGS = {
    "hi-IN", "bn-IN", "ta-IN", "te-IN", "kn-IN",
    "ml-IN", "gu-IN", "mr-IN", "pa-IN", "od-IN",
}


def _get_sarvam_client() -> httpx.AsyncClient:
    """Reuse a keep-alive HTTP client to skip repeated TCP+TLS handshakes to Sarvam AI."""
    global _SARVAM_CLIENT
    if _SARVAM_CLIENT is None or _SARVAM_CLIENT.is_closed:
        _SARVAM_CLIENT = httpx.AsyncClient(timeout=12.0)
    return _SARVAM_CLIENT


def _detect_tts_language(text: str) -> str:
    provider, code = detect_language_route(text)
    return code if provider == "sarvam" else "hi-IN"


@router.post("/voice/tts")
async def voice_tts(
    payload: TTSRequest,
    _user: User = Depends(get_current_user),
):
    """Synthesize natural Indian/Hinglish speech via Sarvam AI bulbul:v4-flash (auth required)."""
    settings = get_settings()
    if not settings.sarvam_tts_enabled:
        raise HTTPException(
            status_code=503,
            detail="Sarvam TTS is not configured; use browser SpeechSynthesis fallback.",
        )

    spoken = payload.text.strip()[: settings.sarvam_tts_max_chars]
    if not spoken:
        raise HTTPException(status_code=400, detail="Text cannot be empty.")

    lang_code = payload.language_code or _detect_tts_language(spoken)
    if lang_code not in _SARVAM_INDIAN_LANGS:
        # Refuse non-Indian languages here so Sarvam credits are reserved exclusively for Indian languages.
        raise HTTPException(
            status_code=400,
            detail="Sarvam TTS is reserved for Indian languages; use browser SpeechSynthesis.",
        )

    body: dict = {
        "text": spoken,
        "target_language_code": lang_code,
        "model": settings.sarvam_tts_model,
        "pace": 1.08,
        "speech_sample_rate": 16000,
        "output_audio_codec": "mp3",
    }
    # Use the Hinglish companion persona for Hindi/Hinglish; let Sarvam auto-select native voice for other Indic scripts.
    if lang_code == "hi-IN":
        body["speaker"] = settings.sarvam_tts_speaker
    try:
        client = _get_sarvam_client()
        resp = await client.post(
            "https://api.sarvam.ai/text-to-speech",
            headers={
                "api-subscription-key": settings.sarvam_api_key.strip(),
                "Content-Type": "application/json",
            },
            json=body,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Sarvam TTS unreachable: {exc.__class__.__name__}") from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"Sarvam TTS error (HTTP {resp.status_code}).",
        )

    audios = (resp.json() or {}).get("audios") or []
    if not audios:
        raise HTTPException(status_code=502, detail="Sarvam TTS returned empty audio.")

    audio_bytes = base64.b64decode(audios[0])
    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store", "X-TTS-Provider": "sarvam"},
    )


@router.post("/chat")
async def chat_stream(
    payload: ChatRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async def sse_gen():
        async for event in run_agent_turn(
            db,
            user,
            payload.message,
            session_id=payload.session_id,
            persist_history=True,
        ):
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        sse_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
