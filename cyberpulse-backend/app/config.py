from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# cyberpulse-backend/ — the directory containing requirements.txt, .env, etc.
BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        extra="ignore",
    )

    database_url: str = f"sqlite:///{BASE_DIR / 'cyberpulse.db'}"
    jwt_secret: str = "dev-secret-change-me"

    # ── Anchor a relative sqlite:// URL to BASE_DIR ──────────────────────
    @field_validator("database_url")
    @classmethod
    def _anchor_relative_sqlite_path(cls, v: str) -> str:
        prefix = "sqlite:///"
        if not v.startswith(prefix):
            return v

        path_part = v[len(prefix):]

        if path_part.startswith("/"):
            return v

        clean = path_part[2:] if path_part.startswith("./") else path_part

        return f"{prefix}{(BASE_DIR / clean).resolve()}"

    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7

    frontend_url: str = "http://localhost:5173"
    backend_url: str = "http://localhost:8000"

    google_client_id: str = ""
    google_client_secret: str = ""

    github_client_id: str = ""
    github_client_secret: str = ""

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"

    # ── Email verification via Brevo SMTP ───────────────────────────────
    smtp_host: str = "smtp-relay.brevo.com"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "democyberpulse@gmail.com"

    email_verification_expire_hours: int = 24

    @property
    def cors_origins(self) -> list[str]:
        origins = {
            self.frontend_url,
            "http://localhost:5173",
            "http://localhost:3000",
        }
        return [o for o in origins if o]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()