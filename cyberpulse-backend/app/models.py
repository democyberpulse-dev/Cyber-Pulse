from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UTCDateTime(TypeDecorator):
    """DateTime column that always round-trips as timezone-aware UTC.

    Root cause this fixes: SQLite has no real timezone-aware column type,
    so a plain SQLAlchemy `DateTime` silently stores whatever wall-clock
    numbers a datetime has and drops its tzinfo — `utcnow()` (tz-aware UTC)
    went in, but a *naive* datetime came back out on every read. Pydantic
    then serialized that naive value with no offset/'Z' suffix (e.g.
    "2026-08-17T07:38:10"), and a browser's `new Date(...)` treats an
    offset-less ISO string as *local* time — so the exact same wall-clock
    number that was UTC got silently reinterpreted as Jordan time (or
    whatever the viewer's device clock is set to), throwing every
    timestamp off by the local UTC offset (currently a 3-hour discrepancy
    for Asia/Amman) in both the absolute "My Activity" times and the
    "Xm/Xh ago" relative ones (which depend on the same parse).

    This type stores naive-UTC on disk (unchanged on-disk format — no data
    migration needed, since every row was always written by `utcnow()` and
    is therefore already a true UTC instant) but always hands back (and
    accepts) a tz-aware `datetime` in `timezone.utc`. Pydantic then emits a
    correct explicit UTC offset for every timestamp the API returns, so
    the frontend can convert it to any timezone unambiguously.
    """

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            # Already-naive input is only ever produced by this codebase's
            # own utcnow()-based defaults, so it's UTC by construction.
            return value
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    def process_result_value(self, value: datetime | None, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    hashed_password: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(20), default="Student", nullable=False)

    university: Mapped[str | None] = mapped_column(String(160), nullable=True)
    study_plan: Mapped[str | None] = mapped_column(String(160), nullable=True)
    major: Mapped[str | None] = mapped_column(String(160), nullable=True)

    github_connected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    github_username: Mapped[str | None] = mapped_column(String(120), nullable=True)
    github_token: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Email verification. Nullable rather than a plain `default=False`
    # because _sync_missing_columns() (see database.py) always adds new
    # columns as nullable, so every account that existed before this
    # feature shipped gets NULL here, not False, on an already-running
    # install. NULL is intentionally treated as "verified" everywhere it's
    # checked (routers/auth.py::login) — there is no way to retroactively
    # know whether a pre-existing account's email was ever confirmed, and
    # locking out every existing user would be a much worse outcome than
    # not re-verifying them. Only NEW rows created by /register explicitly
    # set this to False; Google OAuth sign-ins set it to True (Google
    # already confirmed the email — see profile["email_verified"] check).
    is_verified: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=None)

    onboarding_completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    picture: Mapped[str | None] = mapped_column(String(512), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(32), nullable=True)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    last_active: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    quizzes = relationship("Quiz", back_populates="author", cascade="all, delete-orphan")
    submissions = relationship("Submission", back_populates="student", cascade="all, delete-orphan")
    progress = relationship("LabProgress", back_populates="user", cascade="all, delete-orphan")
    sessions = relationship("UserSession", back_populates="user", cascade="all, delete-orphan")
    hint_logs = relationship("HintLog", back_populates="user", cascade="all, delete-orphan")


class Quiz(Base):
    __tablename__ = "quizzes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    author_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    published: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    time_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    questions: Mapped[list] = mapped_column(JSON, default=list, nullable=False)

    author = relationship("User", back_populates="quizzes")
    submissions = relationship("Submission", back_populates="quiz", cascade="all, delete-orphan")


class Submission(Base):
    __tablename__ = "submissions"
    __table_args__ = (UniqueConstraint("quiz_id", "student_id", name="uq_submission_quiz_student"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    quiz_id: Mapped[str] = mapped_column(ForeignKey("quizzes.id", ondelete="CASCADE"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    student_db_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    answers: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    submitted_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    score: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    time_spent_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ai_detection_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    question_times: Mapped[list] = mapped_column(JSON, default=list, nullable=False)

    quiz = relationship("Quiz", back_populates="submissions")
    student = relationship("User", back_populates="submissions")


class LabProgress(Base):
    __tablename__ = "lab_progress"
    __table_args__ = (UniqueConstraint("user_id", "lab_id", name="uq_progress_user_lab"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    lab_id: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="Not Started", nullable=False)
    answered_task_ids: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    earned_points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    user = relationship("User", back_populates="progress")


class UserSession(Base):
    """One row per sign-in (password login, register, or Google OAuth).

    login_at is set the moment the session is created. logout_at is set ONLY
    when the client hits POST /api/auth/logout with the JWT that was issued
    for this session (see security.create_access_token's `sid` claim) — it
    is never guessed or backfilled. A row with logout_at IS NULL means the
    session ended some other way (browser closed, token expired, still
    active) and that is intentionally left unknown rather than invented.
    Rows are never overwritten — every login creates a new row, preserving
    full history per user.
    """

    __tablename__ = "user_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    login_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    logout_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    provider: Mapped[str] = mapped_column(String(32), default="password", nullable=False)

    user = relationship("User", back_populates="sessions")


class HintLog(Base):
    """One row per AI Mentor hint the student actually received.

    `challenge_id` is whatever content unit the mentor was opened for — today
    that's always a lab challenge id (see ai-mentor-chat.tsx), but the column
    isn't named after that one caller: `question_id` is left nullable so the
    same table can log a specific quiz question's id if the mentor is ever
    wired into quiz-taking too, without a schema change.

    `hint_level` is the level *served* for this specific ask (1-4, see
    mentor.py::level_for) — recorded as history, not just a running counter,
    so an instructor can see the escalation path (e.g. 1 -> 1 -> 2 -> 4) and
    not just the final level reached.
    """

    __tablename__ = "hint_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    challenge_id: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    question_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    hint_level: Mapped[int] = mapped_column(Integer, nullable=False)
    asked_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)

    user = relationship("User", back_populates="hint_logs")


class OAuthState(Base):
    __tablename__ = "oauth_states"

    state: Mapped[str] = mapped_column(String(64), primary_key=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    return_to: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
