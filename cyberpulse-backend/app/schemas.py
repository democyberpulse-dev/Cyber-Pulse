from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

Role = Literal["Student", "Instructor"]


# ── Auth ──────────────────────────────────────────────────────────────────
class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    role: Role = "Student"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    role: Role
    university: str | None = None
    study_plan: str | None = None
    major: str | None = None
    github_connected: bool = False
    github_username: str | None = None
    onboarding_completed: bool = False
    picture: str | None = None
    provider: str | None = None


class UserUpdate(BaseModel):
    name: str | None = None
    role: Role | None = None
    university: str | None = None
    study_plan: str | None = None
    major: str | None = None
    onboarding_completed: bool | None = None
    picture: str | None = None


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# Returned by /register instead of AuthResponse: registration no longer logs
# the user in directly — they must click the verification link emailed to
# them first (see routers/auth.py::register and ::verify_email).
class RegisterResponse(BaseModel):
    message: str
    email: EmailStr


class ResendVerificationRequest(BaseModel):
    email: EmailStr


# ── Quizzes ───────────────────────────────────────────────────────────────
class QuizQuestion(BaseModel):
    id: str
    text: str
    type: Literal["mcq", "truefalse"]
    options: list[str] = []
    correctAnswer: int = 0
    points: int = 1


class QuizIn(BaseModel):
    id: str
    title: str
    description: str | None = None
    published: bool = False
    time_limit: int | None = None
    questions: list[QuizQuestion] = []


class QuizOut(BaseModel):
    id: str
    title: str
    description: str | None
    created_by: str
    created_at: datetime
    published: bool
    time_limit: int | None
    questions: list[QuizQuestion]


class SubmitRequest(BaseModel):
    answers: list[int | None] = []
    time_spent_seconds: int = 0
    # Per-question seconds, same index/order as the quiz's `questions` list
    # (mirrors how `answers` is already positional). -1 at an index means
    # "no timing data for this question" (e.g. never interacted with) and
    # must be excluded from any average — not treated as 0 seconds.
    question_times: list[int] = []


class SubmissionOut(BaseModel):
    id: str
    quiz_id: str
    student_id: str
    student_name: str | None = None
    student_email: str | None = None
    answers: list[int | None]
    submitted_at: datetime
    score: int
    total_points: int
    time_spent_seconds: int
    ai_detection_score: float
    question_times: list[int] = []


class QuestionTimeStat(BaseModel):
    question_id: str
    question_text: str
    avg_seconds: float | None = None  # null when no valid attempts yet
    attempt_count: int


# ── Progress / dashboard ──────────────────────────────────────────────────
class ProgressIn(BaseModel):
    status: Literal["Not Started", "In Progress", "Completed"] = "In Progress"
    answered_task_ids: list[str] = []
    # NOTE: labs (and their correct answers/point values) exist only in the
    # frontend's static data/labs.ts — there is no backend Lab/Task model to
    # validate this payload against, so the server cannot verify a submitted
    # score is actually earned (unlike quizzes, where submit_quiz always
    # recomputes score server-side). `ge=0` is a minimal sanity bound only;
    # it does not close the gap. A real fix means moving lab/task
    # definitions and answer-checking server-side, mirroring how quizzes
    # already work.
    earned_points: int = Field(default=0, ge=0)
    completed_at: datetime | None = None


class ProgressOut(BaseModel):
    lab_id: str
    status: str
    answered_task_ids: list[str]
    earned_points: int
    completed_at: datetime | None


class DashboardStats(BaseModel):
    labs_completed: int
    labs_in_progress: int
    total_points: int
    quizzes_taken: int
    average_quiz_score: float


# ── Mentor ────────────────────────────────────────────────────────────────
class MentorRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    # Client-reported hint count. Kept only as a fallback for requests that
    # don't send challengeId (older frontend builds) — whenever challengeId
    # IS present, the server derives the real count from hint_logs instead of
    # trusting this value (see mentor.py::ask). A client-only counter reset
    # on every page refresh / could be tampered with, which is exactly the
    # gap that made per-question hint tracking impossible for instructors.
    hintsUsed: int = 0
    # Optional lab context the frontend already has on hand (see
    # ai-mentor-chat.tsx). Previously declared nowhere in this schema, so
    # FastAPI silently dropped them and the mentor never knew which lab the
    # student was asking about — every reply was generic.
    challengeTitle: str | None = None
    challengeCategory: str | None = None
    difficulty: str | None = None
    # Identifies *what* the student is stuck on, for persistence into
    # hint_logs. challengeId is the lab id (matches `challenge.id` already
    # available in ai-mentor-chat.tsx). questionId is optional and only
    # meaningful if the mentor is ever opened for one specific quiz question
    # rather than a whole lab.
    challengeId: str | None = None
    questionId: str | None = None


# ── GitHub portfolio ────────────────────────────────────────────────────────
class GithubStatus(BaseModel):
    connected: bool
    username: str | None = None
    avatar_url: str | None = None
    html_url: str | None = None


class GithubRepo(BaseModel):
    name: str
    full_name: str
    description: str | None = None
    html_url: str
    language: str | None = None
    stargazers_count: int = 0
    forks_count: int = 0
    open_issues_count: int = 0
    default_branch: str = "main"
    private: bool = False
    fork: bool = False
    archived: bool = False
    updated_at: str | None = None
    pushed_at: str | None = None
    created_at: str | None = None


class GithubCommit(BaseModel):
    sha: str
    message: str
    author: str | None = None
    date: str | None = None
    url: str


class GithubContributor(BaseModel):
    login: str
    avatar_url: str | None = None
    contributions: int = 0
    html_url: str | None = None


class GithubRepoActivity(BaseModel):
    commits: list[GithubCommit]
    contributors: list[GithubContributor]
    contributors_pending: bool = False


# ── Instructor analytics ──────────────────────────────────────────────────
class InstructorOverview(BaseModel):
    total_students: int
    active_now: int
    avg_ai_detection: float
    integrity_flags: int


class StudentSummary(BaseModel):
    id: int
    name: str
    email: str
    github_connected: bool
    github_username: str | None
    labs_completed: int
    quizzes_taken: int
    avg_quiz_score: float
    avg_ai_detection: float
    flagged: bool
    last_active: datetime | None
    last_login_at: datetime | None = None
    # None means either "never logged out" (still-open session) or "no
    # session recorded" — the dashboard distinguishes these, see
    # last_login_at/has_open_session.
    last_logout_at: datetime | None = None
    has_open_session: bool = False
    hints_used_total: int = 0


class SessionOut(BaseModel):
    id: int
    login_at: datetime
    logout_at: datetime | None
    provider: str


# ── AI Mentor hint tracking ─────────────────────────────────────────────────
class HintLogOut(BaseModel):
    id: int
    challenge_id: str
    question_id: str | None
    hint_level: int
    asked_at: datetime


class HintSummary(BaseModel):
    """One row per (challenge, question) a student has asked the mentor
    about — the escalation reached and total hints spent there. Sorted by
    the instructor endpoint so the most-stuck items surface first."""

    challenge_id: str
    question_id: str | None
    hints_used: int
    max_hint_level: int
    first_asked_at: datetime
    last_asked_at: datetime
