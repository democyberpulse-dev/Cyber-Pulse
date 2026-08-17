from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..ai_detection import is_flagged
from ..database import get_db
from ..models import HintLog, LabProgress, Submission, User, UserSession, utcnow
from ..schemas import GithubRepo, HintSummary, InstructorOverview, SessionOut, StudentSummary
from .github import _fetch_repos
from ..security import require_instructor

router = APIRouter(prefix="/api/instructor", tags=["instructor"])

ACTIVE_WINDOW = timedelta(minutes=15)


def _student_rows(db: Session) -> list[User]:
    return db.query(User).filter(User.role == "Student").order_by(User.name).all()


@router.get("/overview", response_model=InstructorOverview)
def overview(_: User = Depends(require_instructor), db: Session = Depends(get_db)):
    students = _student_rows(db)
    subs = db.query(Submission).all()

    # `last_active` now always comes back tz-aware UTC (see models.UTCDateTime),
    # so cutoff must stay tz-aware too — comparing aware vs. naive datetimes
    # raises TypeError.
    cutoff = utcnow() - ACTIVE_WINDOW
    active_now = sum(1 for s in students if s.last_active and s.last_active >= cutoff)
    ai_scores = [s.ai_detection_score for s in subs]

    return InstructorOverview(
        total_students=len(students),
        active_now=active_now,
        avg_ai_detection=round(sum(ai_scores) / len(ai_scores), 1) if ai_scores else 0.0,
        integrity_flags=sum(1 for s in ai_scores if is_flagged(s)),
    )


@router.get("/students", response_model=list[StudentSummary])
def students(_: User = Depends(require_instructor), db: Session = Depends(get_db)):
    result: list[StudentSummary] = []

    for student in _student_rows(db):
        subs = db.query(Submission).filter(Submission.student_id == str(student.id)).all()
        labs_completed = (
            db.query(LabProgress)
            .filter(LabProgress.user_id == student.id, LabProgress.status == "Completed")
            .count()
        )

        percentages = [(s.score / s.total_points) * 100 for s in subs if s.total_points > 0]
        ai_scores = [s.ai_detection_score for s in subs]
        avg_ai = round(sum(ai_scores) / len(ai_scores), 1) if ai_scores else 0.0

        latest_session = (
            db.query(UserSession)
            .filter(UserSession.user_id == student.id)
            .order_by(UserSession.login_at.desc())
            .first()
        )

        hints_used_total = (
            db.query(HintLog).filter(HintLog.user_id == student.id).count()
        )

        result.append(
            StudentSummary(
                id=student.id,
                name=student.name,
                email=student.email,
                github_connected=student.github_connected,
                github_username=student.github_username,
                labs_completed=labs_completed,
                quizzes_taken=len(subs),
                avg_quiz_score=round(sum(percentages) / len(percentages), 1) if percentages else 0.0,
                avg_ai_detection=avg_ai,
                flagged=any(is_flagged(s) for s in ai_scores),
                last_active=student.last_active,
                last_login_at=latest_session.login_at if latest_session else None,
                last_logout_at=latest_session.logout_at if latest_session else None,
                has_open_session=bool(latest_session and latest_session.logout_at is None),
                hints_used_total=hints_used_total,
            )
        )

    return result


@router.get("/students/{student_id}/sessions", response_model=list[SessionOut])
def student_sessions(
    student_id: int, _: User = Depends(require_instructor), db: Session = Depends(get_db)
):
    """Full login/logout history for one student, newest first.

    Instructor-only (enforced by require_instructor above) — a student has
    no route anywhere that returns another user's sessions, and this one
    401s/403s for anyone who isn't an Instructor.
    """
    student = db.get(User, student_id)
    if student is None or student.role != "Student":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student not found")

    rows = (
        db.query(UserSession)
        .filter(UserSession.user_id == student_id)
        .order_by(UserSession.login_at.desc())
        .all()
    )
    return [SessionOut(id=r.id, login_at=r.login_at, logout_at=r.logout_at, provider=r.provider) for r in rows]


@router.get("/students/{student_id}/hints", response_model=list[HintSummary])
def student_hints(
    student_id: int, _: User = Depends(require_instructor), db: Session = Depends(get_db)
):
    """Per (challenge, question) hint usage for one student, most-escalated
    first — lets an instructor see exactly what a student got stuck on and
    how many hints it took, without wading through raw chat transcripts.

    Instructor-only, same as /sessions above. Aggregation happens here in
    Python rather than SQL GROUP BY: the row counts per student are small
    (bounded by MAX_HINTS per challenge on the frontend) and this keeps the
    max/count/first-seen/last-seen logic readable in one place.
    """
    student = db.get(User, student_id)
    if student is None or student.role != "Student":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student not found")

    rows = (
        db.query(HintLog)
        .filter(HintLog.user_id == student_id)
        .order_by(HintLog.asked_at.asc())
        .all()
    )

    grouped: dict[tuple[str, str | None], list[HintLog]] = {}
    for row in rows:
        grouped.setdefault((row.challenge_id, row.question_id), []).append(row)

    summaries = [
        HintSummary(
            challenge_id=challenge_id,
            question_id=question_id,
            hints_used=len(entries),
            max_hint_level=max(e.hint_level for e in entries),
            first_asked_at=entries[0].asked_at,
            last_asked_at=entries[-1].asked_at,
        )
        for (challenge_id, question_id), entries in grouped.items()
    ]
    # Most-stuck (highest level reached, then most hints burned) first.
    summaries.sort(key=lambda s: (s.max_hint_level, s.hints_used), reverse=True)
    return summaries


@router.get("/students/{student_id}/github/repos", response_model=list[GithubRepo])
async def student_github_repos(
    student_id: int, _: User = Depends(require_instructor), db: Session = Depends(get_db)
):
    student = db.get(User, student_id)
    if student is None or student.role != "Student":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student not found")
    if not student.github_connected or not student.github_token:
        raise HTTPException(status.HTTP_409_CONFLICT, "This student hasn't connected GitHub")
    return await _fetch_repos(student.github_token)
