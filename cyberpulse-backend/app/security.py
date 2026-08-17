from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models import User, utcnow

bearer_scheme = HTTPBearer(auto_error=False)

# bcrypt only looks at the first 72 bytes of the input, and raises if given
# more than that, so we truncate manually rather than relying on passlib
# (which has version-detection issues with bcrypt>=4.1).
_MAX_PASSWORD_BYTES = 72


def hash_password(raw: str) -> str:
    pw_bytes = raw.encode("utf-8")[:_MAX_PASSWORD_BYTES]
    return bcrypt.hashpw(pw_bytes, bcrypt.gensalt()).decode("utf-8")


def verify_password(raw: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    try:
        pw_bytes = raw.encode("utf-8")[:_MAX_PASSWORD_BYTES]
        return bcrypt.checkpw(pw_bytes, hashed.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(user_id: int, session_id: int | None = None) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {"sub": str(user_id), "exp": expire}
    # `sid` (UserSession.id) is optional and additive: tokens minted before
    # this feature (or by the GitHub-connect flow, which reuses an existing
    # token rather than issuing a new one) simply omit it. Only logout uses
    # it, to close the correct session row — see auth.py::logout.
    if session_id is not None:
        payload["sid"] = session_id
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_token(token: str) -> int | None:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        return int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        return None


def decode_session_id(token: str) -> int | None:
    """Extract the `sid` claim (UserSession.id) from a token, if present."""
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        sid = payload.get("sid")
        return int(sid) if sid is not None else None
    except (JWTError, KeyError, ValueError):
        return None


# A separate token type (not create_access_token/decode_token) so a leaked
# verification link can never be replayed as a login session — it carries
# a `purpose` claim that access tokens never have, and vice versa.
def create_email_verification_token(user_id: int) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=settings.email_verification_expire_hours)
    payload = {"sub": str(user_id), "exp": expire, "purpose": "verify_email"}
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_email_verification_token(token: str) -> int | None:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        if payload.get("purpose") != "verify_email":
            return None
        return int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        return None


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")

    user_id = decode_token(creds.credentials)
    if user_id is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")

    user.last_active = utcnow()
    db.commit()
    return user


def require_instructor(user: User = Depends(get_current_user)) -> User:
    if user.role != "Instructor":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Instructor role required")
    return user
