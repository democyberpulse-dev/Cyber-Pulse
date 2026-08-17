"""Real GitHub portfolio data for the connected account.

This is the piece the frontend (src/lib/api.ts `githubApi`) actually calls
once a user has linked their GitHub account via /api/auth/github. Every
endpoint here uses the user's own stored OAuth token to call the live
GitHub REST API — none of this is mock/placeholder data.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

import httpx

from ..config import settings
from ..database import get_db
from ..models import User
from ..schemas import GithubCommit, GithubContributor, GithubRepo, GithubRepoActivity, GithubStatus, UserOut
from ..security import get_current_user

router = APIRouter(prefix="/api/github", tags=["github"])

GITHUB_API = "https://api.github.com"


def _headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}


def _require_token(user: User) -> str:
    if not user.github_connected or not user.github_token:
        raise HTTPException(status.HTTP_409_CONFLICT, "GitHub account is not connected")
    return user.github_token


@router.get("/status", response_model=GithubStatus)
def status_(user: User = Depends(get_current_user)):
    if not user.github_connected or not user.github_username:
        return GithubStatus(connected=False)
    return GithubStatus(
        connected=True,
        username=user.github_username,
        avatar_url=f"https://github.com/{user.github_username}.png",
        html_url=f"https://github.com/{user.github_username}",
    )


async def _fetch_repos(token: str) -> list[GithubRepo]:
    async with httpx.AsyncClient(timeout=15) as client:
        res = await client.get(
            f"{GITHUB_API}/user/repos",
            headers=_headers(token),
            params={"sort": "updated", "per_page": 50, "affiliation": "owner,collaborator"},
        )
    if res.status_code == 401:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "GitHub access token is no longer valid; reconnect your account")
    if res.status_code == 403:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "GitHub API rate limit reached; try again shortly")
    if res.status_code != 200:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "GitHub API request failed")

    return [
        GithubRepo(
            name=r["name"],
            full_name=r["full_name"],
            description=r.get("description"),
            html_url=r["html_url"],
            language=r.get("language"),
            stargazers_count=r.get("stargazers_count", 0),
            forks_count=r.get("forks_count", 0),
            open_issues_count=r.get("open_issues_count", 0),
            default_branch=r.get("default_branch", "main"),
            private=r.get("private", False),
            fork=r.get("fork", False),
            archived=r.get("archived", False),
            updated_at=r.get("updated_at"),
            pushed_at=r.get("pushed_at"),
            created_at=r.get("created_at"),
        )
        for r in res.json()
    ]


@router.get("/repos", response_model=list[GithubRepo])
async def repos(user: User = Depends(get_current_user)):
    token = _require_token(user)
    return await _fetch_repos(token)


@router.get("/repos/{owner}/{repo}/activity", response_model=GithubRepoActivity)
async def repo_activity(owner: str, repo: str, user: User = Depends(get_current_user)):
    token = _require_token(user)
    headers = _headers(token)

    async with httpx.AsyncClient(timeout=15) as client:
        commits_res = await client.get(
            f"{GITHUB_API}/repos/{owner}/{repo}/commits",
            headers=headers,
            params={"per_page": 20},
        )
        if commits_res.status_code == 401:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "GitHub access token is no longer valid; reconnect your account")
        if commits_res.status_code == 403:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "GitHub API rate limit reached; try again shortly")
        if commits_res.status_code == 404:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Repository not found or not accessible")
        if commits_res.status_code != 200:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "GitHub API request failed")

        commits = [
            GithubCommit(
                sha=c["sha"],
                message=(c.get("commit", {}).get("message") or "").split("\n")[0][:200],
                author=(c.get("commit", {}).get("author") or {}).get("name")
                or (c.get("author") or {}).get("login"),
                date=(c.get("commit", {}).get("author") or {}).get("date"),
                url=c["html_url"],
            )
            for c in commits_res.json()
        ]

        # Contributor stats can return 202 while GitHub computes them in the
        # background for large/new repos — surface that instead of erroring.
        contributors_res = await client.get(
            f"{GITHUB_API}/repos/{owner}/{repo}/contributors", headers=headers, params={"per_page": 10}
        )
        contributors_pending = contributors_res.status_code == 202
        contributors = []
        if contributors_res.status_code == 200:
            contributors = [
                GithubContributor(
                    login=c["login"],
                    avatar_url=c.get("avatar_url"),
                    contributions=c.get("contributions", 0),
                    html_url=c.get("html_url"),
                )
                for c in contributors_res.json()
            ]

    return GithubRepoActivity(commits=commits, contributors=contributors, contributors_pending=contributors_pending)


@router.post("/disconnect", response_model=UserOut)
async def disconnect(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Best-effort revoke on GitHub's side first, while we still have the
    # token in hand. Previously this endpoint only cleared the local DB
    # columns — the token itself stayed valid on GitHub after "disconnect",
    # so anyone who had captured it earlier (e.g. from a DB backup/log)
    # could keep using it even though the app showed the account as
    # disconnected. GitHub's revoke endpoint requires HTTP Basic auth with
    # the OAuth app's own client_id/client_secret (not the user's token).
    if user.github_token and settings.github_client_id and settings.github_client_secret:
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                # NOTE: httpx's `client.delete()` shortcut does NOT accept a
                # request body (no `json`/`content`/`data` kwarg — this is
                # intentional upstream, mirroring `requests`). Passing
                # `json=` to `.delete()` raises a TypeError, which is *not*
                # an httpx.HTTPError, so it wasn't caught below and blew up
                # this whole endpoint before the DB was ever updated —
                # meaning the account never actually got disconnected
                # locally either. `client.request("DELETE", ...)` is the
                # form that supports a body.
                await client.request(
                    "DELETE",
                    f"{GITHUB_API}/applications/{settings.github_client_id}/token",
                    auth=(settings.github_client_id, settings.github_client_secret),
                    json={"access_token": user.github_token},
                    headers={"Accept": "application/vnd.github+json"},
                )
        except Exception:
            # Revocation is best-effort — GitHub being unreachable (or any
            # other failure on this call) must never block the user from
            # disconnecting locally. Caught broadly (not just
            # httpx.HTTPError) so a bug here can never again prevent the
            # local disconnect below from running.
            pass

    user.github_connected = False
    user.github_username = None
    user.github_token = None
    db.commit()
    db.refresh(user)
    return user
