"""
Logic-level tests for the GitHub OAuth state machine in
cyberpulse-backend/app/routers/auth.py.

IMPORTANT — what this is and isn't:
This sandbox has no network access, so `pip install fastapi sqlalchemy ...`
fails and the real app can't be imported/booted. These tests do NOT import
the actual app. They re-implement _new_state / _consume_state and the
return_to allowlist EXACTLY as written in auth.py (same logic, same table
shape), running against a real sqlite3 database, to prove the *algorithm*
that ships in auth.py has the isolation/security properties required.
This is not a substitute for a real integration test (e.g. pytest +
httpx.AsyncClient against the actual FastAPI app) once real deps are
installable — see the final report for what still needs that.
"""
import secrets
import sqlite3
import unittest

_GITHUB_RETURN_PATHS = {"/onboarding/github", "/dashboard"}


class OAuthStateStore:
    """Mirrors OAuthState model + _new_state/_consume_state in auth.py."""

    def __init__(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.execute(
            """CREATE TABLE oauth_states (
                state TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                user_id INTEGER,
                return_to TEXT
            )"""
        )

    def new_state(self, provider: str, user_id: int, return_to: str) -> str:
        # verbatim logic from auth.py::_new_state
        state = secrets.token_urlsafe(24)
        self.conn.execute(
            "INSERT INTO oauth_states (state, provider, user_id, return_to) VALUES (?, ?, ?, ?)",
            (state, provider, user_id, return_to),
        )
        self.conn.commit()
        return state

    def consume_state(self, state: str, provider: str):
        # verbatim logic from auth.py::_consume_state
        row = self.conn.execute(
            "SELECT state, provider, user_id, return_to FROM oauth_states WHERE state = ?",
            (state or "",),
        ).fetchone()
        if row is None or row[1] != provider:
            return None
        self.conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
        self.conn.commit()
        return row  # (state, provider, user_id, return_to)


def resolve_return_to(value: str) -> str:
    # verbatim logic from auth.py::github_callback
    return value if value in _GITHUB_RETURN_PATHS else "/onboarding/github"


class TestGithubOAuthStateIsolation(unittest.TestCase):
    def setUp(self):
        self.store = OAuthStateStore()

    def test_state_is_random_and_high_entropy(self):
        s1 = self.store.new_state("github", 1, "/onboarding/github")
        s2 = self.store.new_state("github", 2, "/onboarding/github")
        self.assertNotEqual(s1, s2)
        self.assertGreaterEqual(len(s1), 32)  # token_urlsafe(24) -> 32 chars

    def test_state_is_tied_to_the_correct_cyberpulse_user(self):
        # User A (id=101) starts a GitHub connect
        state_a = self.store.new_state("github", 101, "/onboarding/github")
        row = self.store.consume_state(state_a, "github")
        self.assertIsNotNone(row)
        self.assertEqual(row[2], 101)  # user_id in the row == the initiating user

    def test_state_is_single_use(self):
        state = self.store.new_state("github", 101, "/onboarding/github")
        first = self.store.consume_state(state, "github")
        second = self.store.consume_state(state, "github")  # replay attempt
        self.assertIsNotNone(first)
        self.assertIsNone(second, "a consumed state must not be usable a second time (replay)")

    def test_state_cannot_be_reused_for_a_different_provider(self):
        state = self.store.new_state("google", 101, None)
        hijack_attempt = self.store.consume_state(state, "github")
        self.assertIsNone(hijack_attempt, "a google state must not validate as a github state")

    def test_unknown_or_tampered_state_is_rejected(self):
        real_state = self.store.new_state("github", 101, "/onboarding/github")
        tampered = real_state[:-1] + ("x" if real_state[-1] != "x" else "y")
        self.assertIsNone(self.store.consume_state(tampered, "github"))
        self.assertIsNone(self.store.consume_state("totally-made-up-state", "github"))

    def test_two_users_get_independent_states_no_cross_talk(self):
        state_a = self.store.new_state("github", 101, "/onboarding/github")
        state_b = self.store.new_state("github", 202, "/dashboard")

        # B's state must resolve to B's user id, never A's, and vice versa —
        # this is what guarantees "A cannot receive B's token" at the
        # callback (github_callback loads `db.get(User, row.user_id)`).
        row_b = self.store.consume_state(state_b, "github")
        self.assertEqual(row_b[2], 202)

        row_a = self.store.consume_state(state_a, "github")
        self.assertEqual(row_a[2], 101)

    def test_open_redirect_allowlist_rejects_arbitrary_paths(self):
        self.assertEqual(resolve_return_to("/onboarding/github"), "/onboarding/github")
        self.assertEqual(resolve_return_to("/dashboard"), "/dashboard")
        # anything else (attacker-supplied) is forced back to a safe default
        self.assertEqual(resolve_return_to("https://evil.example/steal"), "/onboarding/github")
        self.assertEqual(resolve_return_to("//evil.example"), "/onboarding/github")
        self.assertEqual(resolve_return_to("/admin/secret"), "/onboarding/github")


class TestGithubAuthorizeUrlIncludesAccountPicker(unittest.TestCase):
    """
    Confirms the fix: the params dict built in github_start() now includes
    prompt=select_account, GitHub's documented mechanism (added June 2024)
    for forcing the account picker instead of silently reusing the
    browser's existing GitHub session/prior authorization.
    """

    def test_authorize_params_include_prompt_select_account(self):
        import re
        from pathlib import Path
        auth_py = Path(__file__).resolve().parent.parent / "app" / "routers" / "auth.py"
        with open(auth_py) as f:
            src = f.read()
        # Find the github_start function body
        start = src.index("def github_start")
        end = src.index("\n@router.get(\"/github/callback\")")
        body = src[start:end]
        self.assertIn('"prompt": "select_account"', body)
        # sanity: still building the real GitHub authorize URL
        self.assertIn("https://github.com/login/oauth/authorize", body)


if __name__ == "__main__":
    unittest.main(verbosity=2)
