"""
Integration tests (real FastAPI app + real sqlite file, via TestClient) for
the email-verification flow added to routers/auth.py:

  1. A freshly registered account cannot log in until verified (403).
  2. Clicking the verification link (GET /verify-email?token=...) marks the
     account verified and redirects to the frontend's /verify-email page;
     login then succeeds. Clicking it again is a no-op, not an error.
  3. An invalid/garbage token verifies nothing and redirects with an error.
  4. POST /resend-verification always returns the same generic message
     whether or not the email exists or is already verified (no account
     enumeration), and a resend doesn't invalidate the original link.
  5. GET /api/auth/me/sessions returns only the caller's own login history.

Run with: pytest tests/test_email_verification.py -v
"""
import os
import sys
import uuid

os.environ["DATABASE_URL"] = f"sqlite:////tmp/cyberpulse_test_{uuid.uuid4().hex}.db"
os.environ["JWT_SECRET"] = "test-secret-not-used-in-prod"

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402

import app.routers.auth as auth_router  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _captured_verification_link():
    """Monkeypatch auth.send_verification_email (imported by name into
    routers/auth.py, so patching the reference there is what actually takes
    effect) to capture the token that would have been emailed, instead of
    calling the real Resend API for the test."""
    captured = {}

    def _fake_send(to_email, to_name, token):
        captured["email"] = to_email
        captured["name"] = to_name
        captured["token"] = token

    auth_router.send_verification_email = _fake_send
    return captured


def _register_unverified(email, name):
    captured = _captured_verification_link()
    res = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": "password123", "role": "Student"},
    )
    assert res.status_code == 201, res.text
    return res.json(), captured


def test_unverified_account_cannot_log_in():
    body, captured = _register_unverified("eve@example.com", "Eve")
    assert body == {
        "message": "Registration successful! Check your inbox to verify your email before logging in.",
        "email": "eve@example.com",
    }
    assert "access_token" not in body, "register must not log the user in directly anymore"
    assert captured.get("token"), "a verification email must be sent"

    res = client.post("/api/auth/login", json={"email": "eve@example.com", "password": "password123"})
    assert res.status_code == 403
    assert "verify" in res.json()["detail"].lower()


def test_clicking_the_verification_link_unlocks_login():
    _, captured = _register_unverified("frank@example.com", "Frank")
    token = captured["token"]

    res = client.get(f"/api/auth/verify-email?token={token}", follow_redirects=False)
    assert res.status_code in (302, 307)
    assert "status=success" in res.headers["location"]

    res = client.post("/api/auth/login", json={"email": "frank@example.com", "password": "password123"})
    assert res.status_code == 200, res.text

    # Clicking the same link again is a no-op, not an error.
    res = client.get(f"/api/auth/verify-email?token={token}", follow_redirects=False)
    assert "status=already_verified" in res.headers["location"]


def test_invalid_token_does_not_verify_anything():
    res = client.get("/api/auth/verify-email?token=not-a-real-token", follow_redirects=False)
    assert "status=error" in res.headers["location"]
    assert "code=invalid_token" in res.headers["location"]


def test_resend_verification_is_generic_and_does_not_leak_existence():
    _, captured = _register_unverified("grace@example.com", "Grace")
    first_token = captured["token"]

    res = client.post("/api/auth/resend-verification", json={"email": "grace@example.com"})
    assert res.status_code == 200
    second_token = captured["token"]
    # Note: `exp` is second-granularity (JWT encodes it as a Unix
    # timestamp), so a resend issued within the same wall-clock second as
    # the original can legitimately produce an identical token string —
    # that's not a bug, both are equally valid. What matters is that
    # resending mints *a* usable token, not that it differs byte-for-byte.
    assert second_token

    # The original link still works — resending doesn't invalidate it.
    res = client.get(f"/api/auth/verify-email?token={first_token}", follow_redirects=False)
    assert "status=success" in res.headers["location"]

    # Nonexistent email -> identical generic response, no error/404, so a
    # caller can't use this endpoint to find out which emails are registered.
    res = client.post("/api/auth/resend-verification", json={"email": "nobody-here@example.com"})
    assert res.status_code == 200
    assert res.json() == {
        "message": "If an account with that email needs verification, a new email has been sent."
    }


def _verified_login_token(email, name):
    _, captured = _register_unverified(email, name)
    client.get(f"/api/auth/verify-email?token={captured['token']}")
    res = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_my_sessions_is_scoped_to_the_caller():
    token_h = _verified_login_token("henry@example.com", "Henry")
    token_i = _verified_login_token("ivy@example.com", "Ivy")

    res_h = client.get("/api/auth/me/sessions", headers={"Authorization": f"Bearer {token_h}"})
    assert res_h.status_code == 200
    sessions_h = res_h.json()
    assert len(sessions_h) == 1, "Henry has logged in exactly once"
    assert all({"id", "login_at", "logout_at", "provider"} <= s.keys() for s in sessions_h)

    res_i = client.get("/api/auth/me/sessions", headers={"Authorization": f"Bearer {token_i}"})
    assert len(res_i.json()) == 1
    assert res_i.json() != sessions_h, "each user must only see their own sessions, never another's"


if __name__ == "__main__":
    test_unverified_account_cannot_log_in()
    test_clicking_the_verification_link_unlocks_login()
    test_invalid_token_does_not_verify_anything()
    test_resend_verification_is_generic_and_does_not_leak_existence()
    test_my_sessions_is_scoped_to_the_caller()
    print("ALL TESTS PASSED")
