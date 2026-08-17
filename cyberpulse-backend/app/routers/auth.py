import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from fastapi.security import HTTPAuthorizationCredentials

from ..config import settings
from ..database import get_db
from ..emailer import send_verification_email
from ..models import OAuthState, User, UserSession, utcnow
from ..schemas import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    RegisterResponse,
    ResendVerificationRequest,
    SessionOut,
    UserOut,
    UserUpdate,
)
from ..security import (
    bearer_scheme,
    create_access_token,
    create_email_verification_token,
    decode_email_verification_token,
    decode_session_id,
    decode_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _start_session(db: Session, user: User, provider: str) -> UserSession:
    """Create a new UserSession row for a sign-in. Never overwrites a prior
    session — every login gets its own row, so session history accumulates
    rather than getting clobbered (see UserSession docstring)."""
    session_row = UserSession(user_id=user.id, login_at=utcnow(), provider=provider)
    db.add(session_row)
    db.commit()
    db.refresh(session_row)
    return session_row


def _auth_response(user: User, session_row: UserSession) -> AuthResponse:
    token = create_access_token(user.id, session_id=session_row.id)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


# ── Email + password ──────────────────────────────────────────────────────
@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")

    user = User(
        name=payload.name.strip(),
        email=email,
        hashed_password=hash_password(payload.password),
        role=payload.role,
        provider="password",
        is_verified=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    # No session/token is started here — the account can't log in until the
    # verification link below is clicked (see ::login's is_verified check).
    token = create_email_verification_token(user.id)
    send_verification_email(user.email, user.name, token)

    return RegisterResponse(
        message="Registration successful! Check your inbox to verify your email before logging in.",
        email=user.email,
    )


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")

    # `is_verified is False` (not `not user.is_verified`) is deliberate: NULL
    # means "existed before this feature shipped" and must still be allowed
    # to log in (see User.is_verified docstring in models.py) — only an
    # explicit False (freshly registered, unconfirmed) is blocked here.
    if user.is_verified is False:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Please verify your email before logging in.")

    user.last_active = utcnow()
    db.commit()
    db.refresh(user)
    session_row = _start_session(db, user, provider="password")
    return _auth_response(user, session_row)


@router.get("/verify-email")
def verify_email(token: str, db: Session = Depends(get_db)):
    user_id = decode_email_verification_token(token)
    user = db.get(User, user_id) if user_id is not None else None
    if user is None:
        return _fe("/verify-email", status="error", code="invalid_token")
    if user.is_verified:
        return _fe("/verify-email", status="already_verified")

    user.is_verified = True
    db.commit()
    return _fe("/verify-email", status="success")


@router.post("/resend-verification")
def resend_verification(payload: ResendVerificationRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    # Always the same generic response whether or not the account exists or
    # is already verified — avoids leaking which emails are registered.
    if user is not None and user.is_verified is False:
        token = create_email_verification_token(user.id)
        send_verification_email(user.email, user.name, token)
    return {"message": "If an account with that email needs verification, a new email has been sent."}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


@router.patch("/me", response_model=UserOut)
def update_me(
    updates: UserUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # `role` is intentionally never settable through this endpoint. It's
    # part of UserUpdate for schema convenience, but role is a privilege
    # boundary: applying it here would let any authenticated Student PATCH
    # {"role": "Instructor"} and self-promote to full instructor access
    # (student PII, GitHub tokens of other students, quiz grading, etc).
    # Role is only ever set at registration time (see /register).
    for field, value in updates.model_dump(exclude_unset=True, exclude={"role"}).items():
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return user


@router.get("/me/sessions", response_model=list[SessionOut])
def my_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A student's own login/logout history, newest first — the self-service
    counterpart to GET /api/instructor/students/{id}/sessions, which only an
    Instructor can call for someone else. Same underlying UserSession rows,
    just scoped to the caller instead of an arbitrary student_id."""
    rows = (
        db.query(UserSession)
        .filter(UserSession.user_id == user.id)
        .order_by(UserSession.login_at.desc())
        .all()
    )
    return [SessionOut(id=r.id, login_at=r.login_at, logout_at=r.logout_at, provider=r.provider) for r in rows]


@router.post("/logout")
def logout(
    user: User = Depends(get_current_user),
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    # JWTs are otherwise stateless; the client drops the token regardless.
    # The one thing we do here is close out the session row this specific
    # token belongs to (via the `sid` claim), so the instructor dashboard
    # can show a real logout time for an *explicit* logout — never a guess
    # for tokens that just expire or tabs that get closed.
    session_id = decode_session_id(creds.credentials) if creds else None
    if session_id is not None:
        session_row = db.get(UserSession, session_id)
        if session_row is not None and session_row.user_id == user.id and session_row.logout_at is None:
            session_row.logout_at = utcnow()
            db.commit()
    return {"success": True}


# ── OAuth helpers ─────────────────────────────────────────────────────────
def _new_state(db: Session, provider: str, user_id: int | None = None, return_to: str | None = None) -> str:
    state = secrets.token_urlsafe(24)
    db.add(OAuthState(state=state, provider=provider, user_id=user_id, return_to=return_to))
    db.commit()
    return state


def _consume_state(db: Session, state: str, provider: str) -> OAuthState | None:
    row = db.get(OAuthState, state or "")
    if row is None or row.provider != provider:
        return None
    db.delete(row)
    db.commit()
    return row


# Only these frontend paths may be used as a GitHub-connect return target —
# an unvalidated return_to would let an attacker redirect a signed-in user's
# browser to an arbitrary URL after the OAuth round-trip (open redirect).
_GITHUB_RETURN_PATHS = {"/onboarding/github", "/dashboard"}


def _github_redirect(path: str, **params) -> RedirectResponse:
    # Mirrors _fe() but keeps the query-param names (github_status /
    # github_error / github_login) that the frontend's GitHub pages read.
    return _fe(path, **params)


def _fe(path: str, **params) -> RedirectResponse:
    url = f"{settings.frontend_url}{path}"
    if params:
        url = f"{url}?{urlencode(params)}"
    return RedirectResponse(url)


# ── Google sign-in ────────────────────────────────────────────────────────
@router.get("/google")
def google_start(db: Session = Depends(get_db)):
    if not settings.google_client_id or not settings.google_client_secret:
        return _fe("/auth-callback", error="config")

    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": f"{settings.backend_url}/api/auth/google/callback",
        "response_type": "code",
        "scope": "openid email profile",
        "state": _new_state(db, "google"),
        "prompt": "select_account",
    }
    return RedirectResponse(f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}")


@router.get("/google/callback")
async def google_callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    if error:
        return _fe("/auth-callback", error="access_denied")
    if not _consume_state(db, state or "", "google"):
        return _fe("/auth-callback", error="state_mismatch")
    if not code:
        return _fe("/auth-callback", error="no_code")

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            token_res = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": settings.google_client_id,
                    "client_secret": settings.google_client_secret,
                    "redirect_uri": f"{settings.backend_url}/api/auth/google/callback",
                    "grant_type": "authorization_code",
                },
            )
            if token_res.status_code != 200:
                return _fe("/auth-callback", error="invalid_token")

            access_token = token_res.json().get("access_token")
            if not access_token:
                return _fe("/auth-callback", error="no_id_token")

            profile_res = await client.get(
                "https://www.googleapis.com/oauth2/v3/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if profile_res.status_code != 200:
                return _fe("/auth-callback", error="invalid_token")
            profile = profile_res.json()
    except httpx.HTTPError:
        return _fe("/auth-callback", error="server_error")

    if not profile.get("email_verified", False):
        return _fe("/auth-callback", error="email_not_verified")

    email = (profile.get("email") or "").lower()
    if not email:
        return _fe("/auth-callback", error="invalid_token")

    user = db.query(User).filter(User.email == email).first()
    if user is None:
        user = User(
            name=profile.get("name") or email.split("@")[0],
            email=email,
            role="Student",
            provider="google",
            picture=profile.get("picture"),
            # Google already confirmed this address (checked above via
            # profile["email_verified"]) — no separate CyberPulse
            # verification email needed for accounts created this way.
            is_verified=True,
        )
        db.add(user)
    else:
        user.picture = profile.get("picture") or user.picture
        user.provider = user.provider or "google"
        # Successfully completing Google's OAuth flow for this email proves
        # ownership just as much as clicking our own verification link
        # would, so an existing-but-unverified password account gets
        # unblocked the moment its owner signs in with Google.
        user.is_verified = True

    user.last_active = utcnow()
    db.commit()
    db.refresh(user)
    session_row = _start_session(db, user, provider="google")

    return _fe("/auth-callback", token=create_access_token(user.id, session_id=session_row.id))


# ── GitHub portfolio connect ──────────────────────────────────────────────
@router.get("/github")
def github_start(
    token: str = Query(...),
    return_to: str = Query("/onboarding/github"),
    db: Session = Depends(get_db),
):
    if return_to not in _GITHUB_RETURN_PATHS:
        return_to = "/onboarding/github"

    user_id = decode_token(token)
    if user_id is None:
        return _github_redirect(return_to, github_error="invalid_token")
    if not settings.github_client_id or not settings.github_client_secret:
        return _github_redirect(return_to, github_error="config")

    params = {
        "client_id": settings.github_client_id,
        "redirect_uri": f"{settings.backend_url}/api/auth/github/callback",
        "scope": "read:user public_repo",
        "state": _new_state(db, "github", user_id, return_to=return_to),
        # Forces GitHub's account picker to appear on every connect attempt
        # instead of silently reusing whichever GitHub account is already
        # logged into this browser (or was previously authorized for this
        # OAuth app) — the officially supported `prompt` parameter GitHub
        # added for exactly this multi-account scenario. See:
        # https://github.blog/changelog/2024-06-07-account-picker-updates-for-oauth-and-github-app-sign-in/
        "prompt": "select_account",
    }
    return RedirectResponse(f"https://github.com/login/oauth/authorize?{urlencode(params)}")


@router.get("/github/callback")
async def github_callback(
    code: str | None = None,
    state: str | None = None,
    db: Session = Depends(get_db),
):
    row = _consume_state(db, state or "", "github")
    if row is None:
        return _github_redirect("/onboarding/github", github_error="state_mismatch")

    return_to = row.return_to if row.return_to in _GITHUB_RETURN_PATHS else "/onboarding/github"

    if not code:
        return _github_redirect(return_to, github_error="no_code")

    user = db.get(User, row.user_id) if row.user_id else None
    if user is None:
        return _github_redirect(return_to, github_error="invalid_token")

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            token_res = await client.post(
                "https://github.com/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": settings.github_client_id,
                    "client_secret": settings.github_client_secret,
                    "code": code,
                    "redirect_uri": f"{settings.backend_url}/api/auth/github/callback",
                },
            )
            gh_token = token_res.json().get("access_token") if token_res.status_code == 200 else None
            if not gh_token:
                return _github_redirect(return_to, github_error="invalid_token")

            profile_res = await client.get(
                "https://api.github.com/user",
                headers={"Authorization": f"Bearer {gh_token}", "Accept": "application/vnd.github+json"},
            )
            if profile_res.status_code == 403:
                return _github_redirect(return_to, github_error="rate_limited")
            if profile_res.status_code != 200:
                return _github_redirect(return_to, github_error="invalid_token")
            profile = profile_res.json()
    except httpx.HTTPError:
        return _github_redirect(return_to, github_error="server_error")

    user.github_connected = True
    user.github_username = profile.get("login")
    user.github_token = gh_token
    db.commit()

    return _github_redirect(return_to, github_status="success", github_login=profile.get("login") or "")


# Note: GitHub disconnect lives in routers/github.py (/api/github/disconnect),
# alongside the rest of the real GitHub API integration — not here.
