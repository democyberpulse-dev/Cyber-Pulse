from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .database import init_db
from .routers import auth, github, instructor, mentor, progress, quizzes

app = FastAPI(
    title="CyberPulse API",
    version="1.0.0",
    description="Backend for the CyberPulse cybersecurity learning platform.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.get("/api/health", tags=["meta"])
def health() -> dict:
    # `database` is deliberately non-sensitive: for sqlite it's just a local
    # file path (no credentials are ever embedded in a sqlite URL), and for
    # any other backend we show only the dialect, never the full connection
    # string (which could contain a username/password). This lets you hit
    # /api/health from two different running processes (or before/after a
    # restart) and confirm they resolve to the exact same database file --
    # the fastest way to catch a "frontend/backend talking to different DBs"
    # split-brain without grepping server logs.
    db_url = settings.database_url
    if db_url.startswith("sqlite:///"):
        database = db_url[len("sqlite:///"):]
    else:
        database = db_url.split("://", 1)[0] + " (non-sqlite)"
    return {
        "status": "ok",
        "service": "cyberpulse-api",
        "database": database,
        "frontend_url": settings.frontend_url,
        "backend_url": settings.backend_url,
        # Exact GitHub OAuth callback URL this process will send to GitHub —
        # compare this verbatim against your GitHub OAuth App's
        # "Authorization callback URL" setting. Presence-only, never values:
        # lets you confirm GITHUB_CLIENT_ID/SECRET were actually loaded from
        # .env without ever printing the secret itself.
        "github_oauth_callback_url": f"{settings.backend_url}/api/auth/github/callback",
        "github_oauth_configured": bool(settings.github_client_id and settings.github_client_secret),
    }


app.include_router(auth.router)
app.include_router(quizzes.router)
app.include_router(progress.router)
app.include_router(mentor.router)
app.include_router(instructor.router)
app.include_router(github.router)
