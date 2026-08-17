"""
Integration tests (real FastAPI app + real sqlite file, via TestClient) for
progressive AI Mentor hint tracking:

  1. Hint level escalates server-side across repeated asks about the same
     (challenge, question) — 1, 2, 3, 4 — regardless of what hintsUsed the
     client claims, and caps at 4.
  2. Two different challenges (or two different questions within the same
     challenge) escalate independently — asking about one doesn't bump the
     level for the other.
  3. Each ask is persisted to hint_logs and readable by an instructor via
     GET /api/instructor/students/{id}/hints, sorted most-stuck first.
  4. A request with no challengeId (older client) falls back to the
     client-supplied hintsUsed and writes no hint_logs row.
  5. Hint routes are instructor-only; a student can't read another
     student's hint history, and hints_used_total shows up in the main
     /api/instructor/students listing.

Run with: pytest tests/test_hint_tracking.py -v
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


def _ask(token, question, challenge_id=None, question_id=None, hints_used=0):
    body = {"question": question, "hintsUsed": hints_used}
    if challenge_id is not None:
        body["challengeId"] = challenge_id
    if question_id is not None:
        body["questionId"] = question_id
    res = client.post("/api/mentor/ask", json=body, headers=_auth_headers(token))
    assert res.status_code == 200, res.text
    # Parse the SSE stream for the final `responseLevel`.
    level = None
    for line in res.text.split("\n\n"):
        line = line.strip()
        if not line.startswith("data:"):
            continue
        import json

        chunk = json.loads(line[len("data:"):].strip())
        if chunk.get("done"):
            level = chunk.get("responseLevel")
    return level


def test_full_flow():
    instructor = _register("hints-doc@example.com", role="Instructor", name="Dr. House")
    instructor_token = instructor["access_token"]

    student_a = _register("hints-alice@example.com", name="Alice")
    student_b = _register("hints-bob@example.com", name="Bob")
    token_a = student_a["access_token"]
    token_b = student_b["access_token"]
    student_id_a = student_a["user"]["id"]
    student_id_b = student_b["user"]["id"]

    # ── Test 1: escalation is server-side, ignores a lying client ────────
    # Client claims hintsUsed=0 every time; the server must still escalate
    # 1 -> 2 -> 3 -> 4 -> 4 (capped) based on hint_logs, not the client value.
    levels = [_ask(token_a, "help", challenge_id="sql-injection-101", hints_used=0) for _ in range(5)]
    assert levels == [1, 2, 3, 4, 4], f"expected escalating then capped levels, got {levels}"

    # ── Test 2: a different challenge escalates independently ────────────
    other_level = _ask(token_a, "help", challenge_id="xss-basics")
    assert other_level == 1, "a different challenge must start its own count at level 1"

    # A different question within the SAME challenge also starts fresh.
    q_level = _ask(token_a, "help", challenge_id="sql-injection-101", question_id="q2")
    assert q_level == 1, "a different question_id under the same challenge must not share the count"

    # ── Test 3: instructor can see exactly what/how much this student asked ──
    res = client.get(
        f"/api/instructor/students/{student_id_a}/hints", headers=_auth_headers(instructor_token)
    )
    assert res.status_code == 200, res.text
    summaries = res.json()
    by_challenge = {(s["challenge_id"], s["question_id"]): s for s in summaries}

    main = by_challenge[("sql-injection-101", None)]
    assert main["hints_used"] == 5
    assert main["max_hint_level"] == 4

    other = by_challenge[("xss-basics", None)]
    assert other["hints_used"] == 1
    assert other["max_hint_level"] == 1

    q2 = by_challenge[("sql-injection-101", "q2")]
    assert q2["hints_used"] == 1

    # Most-stuck (highest level, then most hints) sorts first.
    assert summaries[0]["challenge_id"] == "sql-injection-101" and summaries[0]["question_id"] is None

    # ── Test 4: old client with no challengeId falls back, logs nothing ──
    level = _ask(token_b, "help", challenge_id=None, hints_used=2)
    assert level == 3, "no challengeId -> falls back to trusting the client's hintsUsed"
    res = client.get(
        f"/api/instructor/students/{student_id_b}/hints", headers=_auth_headers(instructor_token)
    )
    assert res.json() == [], "a request without challengeId must not create a hint_logs row"

    # ── Test 5: access control + aggregate total on the main student list ──
    res = client.get(
        f"/api/instructor/students/{student_id_a}/hints", headers=_auth_headers(token_a)
    )
    assert res.status_code == 403, "students cannot view hint history via the instructor route"

    res = client.get("/api/instructor/students", headers=_auth_headers(instructor_token))
    assert res.status_code == 200
    alice = next(s for s in res.json() if s["email"] == "hints-alice@example.com")
    assert alice["hints_used_total"] == 7, "5 + 1 + 1 hints logged across all of Alice's challenges/questions"

    print("ALL TESTS PASSED")


if __name__ == "__main__":
    test_full_flow()
