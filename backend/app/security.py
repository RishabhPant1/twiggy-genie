from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.config import get_settings
from backend.app.db import get_db
from backend.app.models import AuthToken, User


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except ValueError:
        return False


def hash_token(raw_token: str) -> str:
    pepper = get_settings().token_pepper
    return hashlib.sha256(f"{pepper}:{raw_token}".encode("utf-8")).hexdigest()


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def issue_token(db: Session, user: User, label: str = "session", ttl_days: int = 30) -> str:
    raw = f"twg_{secrets.token_urlsafe(32)}"
    token_row = AuthToken(
        id=str(uuid.uuid4()),
        user_id=user.id,
        token_hash=hash_token(raw),
        label=label,
        expires_at=datetime.now(timezone.utc) + timedelta(days=ttl_days),
    )
    db.add(token_row)
    db.commit()
    return raw


def revoke_token(db: Session, raw_token: str) -> None:
    digest = hash_token(raw_token)
    row = db.execute(select(AuthToken).where(AuthToken.token_hash == digest)).scalar_one_or_none()
    if row and row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()


def authenticate_bearer_token(db: Session, raw_token: str | None) -> User | None:
    if not raw_token:
        return None
    digest = hash_token(raw_token.strip())
    token_row = db.execute(
        select(AuthToken).where(AuthToken.token_hash == digest)
    ).scalar_one_or_none()
    if not token_row or token_row.revoked_at is not None:
        return None
    if ensure_utc(token_row.expires_at) <= datetime.now(timezone.utc):
        return None
    return db.get(User, token_row.user_id)


def extract_bearer_from_header(header_value: str | None) -> str | None:
    if not header_value:
        return None
    parts = header_value.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw = extract_bearer_from_header(request.headers.get("authorization"))
    user = authenticate_bearer_token(db, raw)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user
