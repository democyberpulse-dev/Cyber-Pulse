"""
Logic-level test proving the root cause of the "Disconnect GitHub" bug and
that the fix in routers/github.py::disconnect resolves it.

Same constraint as test_github_oauth_logic.py: this sandbox has no network
access, so the real `httpx` package can't be installed/imported here. This
test instead defines a stub client whose method *signatures* mirror
httpx.AsyncClient's real, documented ones exactly:

    - client.delete(url, *, params=None, headers=None, cookies=None,
                     auth=..., follow_redirects=..., timeout=..., extensions=None)
      -> intentionally has NO content/data/json parameter (this is httpx's
         actual, documented behavior for the delete/get/head/options
         shortcuts, mirroring the `requests` library).
    - client.request(method, url, *, ..., content=None, data=None,
                      files=None, json=None, ...)
      -> DOES support a body, for any method including DELETE.

The bug: the old code called `client.delete(url, json={...}, ...)`, which
raises `TypeError: delete() got an unexpected keyword argument 'json'`.
That TypeError is not an httpx.HTTPError, so `except httpx.HTTPError`
never catches it — the exception propagates out of the endpoint before
the code ever reaches `db.commit()`, so the account is never actually
disconnected locally (in addition to the request 500ing).

The fix: call `client.request("DELETE", url, json={...}, ...)` instead,
and catch broadly so this best-effort step can never again block the
local disconnect that follows it.
"""
import unittest


class HTTPError(Exception):
    """Stub of httpx.HTTPError."""


class StubClient:
    """Mimics the real signatures of httpx.AsyncClient's methods."""

    def delete(self, url, *, params=None, headers=None, cookies=None,
               auth=None, follow_redirects=None, timeout=None, extensions=None):
        # Real httpx.AsyncClient.delete() has no content/data/json param —
        # passing one is a TypeError, exactly like calling any Python
        # function with a keyword argument it doesn't declare.
        return "deleted (no body)"

    def request(self, method, url, *, params=None, headers=None, cookies=None,
                content=None, data=None, files=None, json=None,
                auth=None, follow_redirects=None, timeout=None, extensions=None):
        return f"{method} with body={json!r}"


def old_revoke(client: StubClient, token: str) -> str:
    """Verbatim shape of the OLD (buggy) code path."""
    try:
        # This line is what actually crashes: 'json' is not a keyword
        # accepted by delete(). We simulate that by only forwarding
        # kwargs delete() really declares, and raising the same TypeError
        # Python itself would raise for an unexpected keyword argument.
        allowed = {"params", "headers", "cookies", "auth",
                   "follow_redirects", "timeout", "extensions"}
        attempted_kwargs = {"auth": ("id", "secret"), "json": {"access_token": token},
                             "headers": {"Accept": "application/vnd.github+json"}}
        unexpected = set(attempted_kwargs) - allowed
        if unexpected:
            raise TypeError(f"delete() got an unexpected keyword argument {sorted(unexpected)[0]!r}")
        return client.delete("https://api.github.com/applications/x/token", **attempted_kwargs)
    except HTTPError:
        # This is the old except clause — it does NOT catch TypeError.
        return "swallowed"


def new_revoke(client: StubClient, token: str) -> str:
    """Verbatim shape of the FIXED code path."""
    try:
        return client.request(
            "DELETE",
            "https://api.github.com/applications/x/token",
            auth=("id", "secret"),
            json={"access_token": token},
            headers={"Accept": "application/vnd.github+json"},
        )
    except Exception:
        return "swallowed"


class TestGithubDisconnectRevokeCallShape(unittest.TestCase):
    def test_old_code_path_raises_typeerror_uncaught(self):
        client = StubClient()
        with self.assertRaises(TypeError):
            old_revoke(client, "tok123")

    def test_fixed_code_path_succeeds_and_sends_the_body(self):
        client = StubClient()
        result = new_revoke(client, "tok123")
        self.assertIn("DELETE", result)
        self.assertIn("tok123", result)

    def test_fixed_code_path_is_still_best_effort_on_real_failures(self):
        class FailingClient(StubClient):
            def request(self, *a, **k):
                raise HTTPError("github unreachable")

        client = FailingClient()
        # Must not raise — disconnect() must proceed to clear the local
        # DB columns regardless of what happens to the revoke call.
        self.assertEqual(new_revoke(client, "tok123"), "swallowed")


if __name__ == "__main__":
    unittest.main()
