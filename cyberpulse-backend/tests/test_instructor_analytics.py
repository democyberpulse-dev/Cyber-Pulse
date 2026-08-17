"""
Integration tests (real FastAPI app + real sqlite file, via TestClient) for
the instructor analytics features added on top of the existing app:

  1. Per-question timing is stored per submission and readable by instructors.
  2. Per-question averages are computed server-side and exclude invalid (-1)
     entries.
  3. Student A cannot see Student B's submissions/timing, and no student
     route exposes another student's session history.
  4. Login creates a session row; explicit logout closes it with a real
     timestamp; sessions accumulate (aren't overwritten) across logins.
  5. Existing functionality (register/login/quiz CRUD/submit) still works.

Run with: pytest tests/test_instructor_analytics.py -v
"""
import os
import sys
import uuid

os.environ["DATABASE_URL"] = f"sqlite:////tmp/cyberpulse_test_{uuid.uuid4().hex}.db"
os.environ["JWT_SECRET"] = "test-secret-not-used-in-prod"

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402

init_db()
client = TestClient(app)


def _register(email, role="Student", name="Test User"):
    """Register + return the same AuthResponse shape callers used to get
    directly from /register. Registration no longer logs the user in on its
    own (see routers/auth.py::register) — new accounts start unverified and
    must click an emailed link before /login will succeed. Tests have no
    real inbox to click, so this bypasses email delivery by flipping
    is_verified straight in the DB, then logs in for real to get a token."""
    res = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": "password123", "role": role},
    )
    assert res.status_code == 201, res.text

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email.lower().strip()).first()
        user.is_verified = True
        db.commit()
    finally:
        db.close()

    login_res = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert login_res.status_code == 200, login_res.text
    return login_res.json()


def _auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def test_full_flow():
    # ── Setup: one instructor, two students ────────────────────────────
    instructor = _register("doc@example.com", role="Instructor", name="Dr. House")
    instructor_token = instructor["access_token"]

    student_a = _register("alice@example.com", name="Alice")
    student_b = _register("bob@example.com", name="Bob")
    token_a = student_a["access_token"]
    token_b = student_b["access_token"]

    # ── Instructor creates + publishes a 2-question quiz ────────────────
    quiz_payload = {
        "id": "quiz-1",
        "title": "Network Basics",
        "description": "",
        "published": True,
        "time_limit": None,
        "questions": [
            {"id": "q1", "text": "What is a firewall?", "type": "mcq",
             "options": ["A", "B", "C", "D"], "correctAnswer": 0, "points": 5},
            {"id": "q2", "text": "TCP vs UDP?", "type": "mcq",
             "options": ["A", "B", "C", "D"], "correctAnswer": 1, "points": 5},
        ],
    }
    res = client.post("/api/quizzes", json=quiz_payload, headers=_auth_headers(instructor_token))
    assert res.status_code == 200, res.text

    # ── Student A submits with per-question timing ──────────────────────
    res = client.post(
        "/api/quizzes/quiz-1/submit",
        json={"answers": [0, 1], "time_spent_seconds": 90, "question_times": [30, 60]},
        headers=_auth_headers(token_a),
    )
    assert res.status_code == 200, res.text
    sub_a = res.json()
    assert sub_a["question_times"] == [30, 60], "submission should echo back stored per-question times"

    # ── Student B submits with one unanswered (untimed) question ────────
    res = client.post(
        "/api/quizzes/quiz-1/submit",
        json={"answers": [0, None], "time_spent_seconds": 40, "question_times": [40, -1]},
        headers=_auth_headers(token_b),
    )
    assert res.status_code == 200, res.text
    sub_b = res.json()
    assert sub_b["question_times"] == [40, -1]

    # ── Test 1/2: instructor sees average per question, excluding -1 ────
    res = client.get("/api/quizzes/quiz-1/question-stats", headers=_auth_headers(instructor_token))
    assert res.status_code == 200, res.text
    stats = res.json()
    assert len(stats) == 2
    # Q1: both students answered -> avg of 30 and 40 = 35, count 2
    assert stats[0]["question_id"] == "q1"
    assert stats[0]["avg_seconds"] == 35.0
    assert stats[0]["attempt_count"] == 2
    # Q2: only Alice has valid data (Bob's -1 must be excluded) -> avg 60, count 1
    assert stats[1]["question_id"] == "q2"
    assert stats[1]["avg_seconds"] == 60.0
    assert stats[1]["attempt_count"] == 1

    # ── Test 3: instructor sees each student's individual per-question time ──
    res = client.get("/api/quizzes/quiz-1/submissions", headers=_auth_headers(instructor_token))
    assert res.status_code == 200
    subs_by_email = {s["student_email"]: s for s in res.json()}
    assert subs_by_email["alice@example.com"]["question_times"] == [30, 60]
    assert subs_by_email["bob@example.com"]["question_times"] == [40, -1]

    # ── Test: Student A cannot see Student B's timing/session data ──────
    # No student-facing endpoint returns other submissions or another
    # user's session history: /submissions and /question-stats are
    # instructor-only, and /instructor/students/{id}/sessions is too.
    res = client.get("/api/quizzes/quiz-1/submissions", headers=_auth_headers(token_a))
    assert res.status_code == 403
    res = client.get("/api/quizzes/quiz-1/question-stats", headers=_auth_headers(token_a))
    assert res.status_code == 403
    res = client.get(
        f"/api/instructor/students/{student_b['user']['id']}/sessions",
        headers=_auth_headers(token_a),
    )
    assert res.status_code == 403
    # Each student can still fetch only their OWN submission.
    res = client.get("/api/quizzes/quiz-1/my-submission", headers=_auth_headers(token_a))
    assert res.status_code == 200
    assert res.json()["student_email"] == "alice@example.com"

    # ── Test 4: login/logout session tracking ────────────────────────────
    student_id_a = student_a["user"]["id"]

    # One session already exists from the login inside the `_register`
    # helper above (registration itself no longer starts a session — see
    # routers/auth.py::register). Log in twice more.
    res = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "password123"})
    assert res.status_code == 200
    token_a_2 = res.json()["access_token"]

    res = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "password123"})
    assert res.status_code == 200
    token_a_3 = res.json()["access_token"]

    res = client.get(
        f"/api/instructor/students/{student_id_a}/sessions", headers=_auth_headers(instructor_token)
    )
    assert res.status_code == 200
    sessions = res.json()
    assert len(sessions) == 3, "each login must create its own row, not overwrite the last"
    assert all(s["logout_at"] is None for s in sessions), "no explicit logout yet -> all still open"

    # Explicitly log out session #3 (token_a_3) -> only that row gets a logout_at.
    res = client.post("/api/auth/logout", headers=_auth_headers(token_a_3))
    assert res.status_code == 200

    res = client.get(
        f"/api/instructor/students/{student_id_a}/sessions", headers=_auth_headers(instructor_token)
    )
    sessions = res.json()
    closed = [s for s in sessions if s["logout_at"] is not None]
    open_sessions = [s for s in sessions if s["logout_at"] is None]
    assert len(closed) == 1, "exactly the logged-out session should be closed"
    assert len(open_sessions) == 2, "the other two sessions remain open/unknown, not falsely closed"

    # Instructor's student list shows the latest session's login/logout.
    # The session we just logged out of (token_a_3) was the most recent
    # login, so the summary's "latest session" should now show it closed.
    res = client.get("/api/instructor/students", headers=_auth_headers(instructor_token))
    assert res.status_code == 200
    alice_summary = next(s for s in res.json() if s["email"] == "alice@example.com")
    assert alice_summary["last_login_at"] is not None
    assert alice_summary["last_logout_at"] is not None
    assert alice_summary["has_open_session"] is False

    # ── Test: students cannot reach instructor-only session/summary routes ──
    res = client.get("/api/instructor/students", headers=_auth_headers(token_a))
    assert res.status_code == 403
    res = client.get("/api/instructor/overview", headers=_auth_headers(token_a))
    assert res.status_code == 403

    # ── Test: existing functionality preserved ───────────────────────────
    res = client.get("/api/auth/me", headers=_auth_headers(token_a_2))
    assert res.status_code == 200
    assert res.json()["email"] == "alice@example.com"

    res = client.get("/api/quizzes", headers=_auth_headers(instructor_token))
    assert res.status_code == 200
    assert len(res.json()) == 1

    print("ALL TESTS PASSED")


if __name__ == "__main__":
    test_full_flow()
