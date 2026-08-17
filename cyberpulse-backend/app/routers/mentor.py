"""AI Mentor — Socratic, progressive hints streamed over SSE.

The frontend POSTs { question, hintsUsed, challengeTitle?, challengeCategory?,
difficulty? } and reads `data: {json}\n\n` chunks shaped
{ content, done, responseLevel }.

`responseLevel` grows with `hintsUsed` so the mentor nudges first and only
reveals concrete steps after the student has genuinely tried:
  1 = conceptual nudge   2 = guided direction
  3 = concrete steps     4 = worked walkthrough

Requires authentication: this endpoint calls a paid third-party API, so it
must not be reachable by anonymous callers, and requests are rate-limited
per user as a defense against runaway/abusive loops.
"""

import asyncio
import json
import time
from collections import defaultdict, deque

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models import HintLog, User, utcnow
from ..schemas import MentorRequest
from ..security import get_current_user

router = APIRouter(prefix="/api/mentor", tags=["mentor"])

LEVEL_INSTRUCTIONS = {
    1: "Reply with ONE short Socratic question plus a concept to review. Never give commands or answers.",
    2: "Point at the right tool/technique and why it fits. Still no full command or answer.",
    3: "Give concrete step-by-step guidance with example syntax, but leave the final value for the student to find.",
    4: "Give a full worked walkthrough, explaining every step and the security reasoning behind it.",
}

SYSTEM_PROMPT = (
    "You are CyberPulse Mentor, a cybersecurity lab tutor for university students. "
    "You teach defensively and ethically: never help with attacks outside the sandboxed lab. "
    "Be concise, practical and encouraging. Use short paragraphs and code blocks where useful."
)

FALLBACK = {
    1: (
        "Let's think it through first. What exactly is the lab asking you to prove, and "
        "which piece of evidence would prove it?\n\nReview the concept behind this task, "
        "then look again at the output you already have — the answer is usually hiding there."
    ),
    2: (
        "You're on the right track. Focus on the tool built for this job: enumerate first, "
        "then verify. Ask yourself which service or header would reveal the information, "
        "and check its documentation flags before running anything."
    ),
    3: (
        "Here's a concrete path:\n\n1. Enumerate the target and note open services.\n"
        "2. Pick the tool matching the service (e.g. `nmap -sV -p- <target>` for ports).\n"
        "3. Inspect the response carefully — versions, headers, error messages.\n"
        "4. Map what you found to the task question and extract the value.\n\n"
        "Run step 1 and tell me what you see."
    ),
    4: (
        "Full walkthrough:\n\n1. **Recon** — scan the target and record every service and "
        "version.\n2. **Analyse** — for each service, ask what it exposes and which "
        "misconfiguration is common.\n3. **Verify** — reproduce the finding once so you know "
        "it's real, not noise.\n4. **Document** — write the evidence in the answer box the way "
        "you would in a real report.\n\nThe reasoning matters more than the flag: an examiner "
        "wants to see why the finding is a risk and how you would remediate it."
    ),
}

# ── Rate limiting ────────────────────────────────────────────────────────
# Simple in-memory sliding window, keyed by user id. This is intentionally
# lightweight (no Redis/DB dependency) and is a mitigation, not a hard
# guarantee — it resets on process restart and doesn't share state across
# multiple worker processes. It exists because the endpoint calls a paid
# third-party API and was previously reachable with no limit at all.
_RATE_LIMIT_WINDOW_SECONDS = 60.0
_RATE_LIMIT_MAX_REQUESTS = 12
_request_log: dict[int, deque] = defaultdict(deque)


def _enforce_rate_limit(user_id: int) -> None:
    now = time.monotonic()
    log = _request_log[user_id]
    while log and now - log[0] > _RATE_LIMIT_WINDOW_SECONDS:
        log.popleft()
    if len(log) >= _RATE_LIMIT_MAX_REQUESTS:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many mentor requests. Please wait a moment before asking again.",
        )
    log.append(now)


def level_for(hints_used: int) -> int:
    return max(1, min(4, hints_used + 1))


def sse(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def _context_note(payload: MentorRequest) -> str:
    """Builds a short, human-readable line describing which lab the student
    is asking about, from the optional context fields the frontend sends.
    Returns "" when no context was provided, so both prompt-building and
    the fallback text degrade gracefully."""
    if not payload.challengeTitle:
        return ""
    label = payload.challengeTitle
    extras = [p for p in (payload.challengeCategory, payload.difficulty) if p]
    if extras:
        label += f" ({', '.join(extras)})"
    return f'The student is currently working on the lab "{label}".'


async def stream_fallback(level: int, context_note: str = ""):
    text = f"{context_note}\n\n{FALLBACK[level]}" if context_note else FALLBACK[level]
    for word in text.split(" "):
        yield sse({"content": word + " ", "done": False, "responseLevel": level})
        await asyncio.sleep(0.015)
    yield sse({"content": "", "done": True, "responseLevel": level})


async def stream_llm(question: str, level: int, context_note: str = ""):
    system_content = f"{SYSTEM_PROMPT}\n\n{LEVEL_INSTRUCTIONS[level]}"
    if context_note:
        # Kept as a plain descriptive sentence, not phrased as an
        # instruction, so it reads as context rather than something a
        # crafted `question` could pretend to override.
        system_content += f"\n\nContext: {context_note}"

    body = {
        "model": settings.openai_model,
        "stream": True,
        "temperature": 0.4,
        "messages": [
            {"role": "system", "content": system_content},
            {"role": "user", "content": question},
        ],
    }
    headers = {"Authorization": f"Bearer {settings.openai_api_key}"}

    try:
        async with httpx.AsyncClient(timeout=60) as client:
            async with client.stream(
                "POST", f"{settings.openai_base_url}/chat/completions", json=body, headers=headers
            ) as res:
                if res.status_code != 200:
                    async for chunk in stream_fallback(level, context_note):
                        yield chunk
                    return

                async for line in res.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        delta = json.loads(data)["choices"][0]["delta"].get("content")
                    except (KeyError, IndexError, json.JSONDecodeError):
                        continue
                    if delta:
                        yield sse({"content": delta, "done": False, "responseLevel": level})
    except httpx.HTTPError:
        async for chunk in stream_fallback(level, context_note):
            yield chunk
        return

    yield sse({"content": "", "done": True, "responseLevel": level})


def _prior_hint_count(db: Session, user_id: int, challenge_id: str, question_id: str | None) -> int:
    """How many hints this student has already been served for this exact
    (challenge, question) — the server-side source of truth for escalation,
    independent of whatever `hintsUsed` the client happens to send."""
    return (
        db.query(HintLog)
        .filter(
            HintLog.user_id == user_id,
            HintLog.challenge_id == challenge_id,
            HintLog.question_id == question_id,
        )
        .count()
    )


def _log_hint(db: Session, user_id: int, challenge_id: str, question_id: str | None, level: int) -> None:
    db.add(
        HintLog(
            user_id=user_id,
            challenge_id=challenge_id,
            question_id=question_id,
            hint_level=level,
            asked_at=utcnow(),
        )
    )
    db.commit()


@router.post("/ask")
async def ask(
    payload: MentorRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _enforce_rate_limit(user.id)

    # challengeId identifies *what* the student is stuck on. When it's
    # present we track and escalate hints server-side (persisted, so an
    # instructor can see it and a page refresh / new device can't reset the
    # count back to 1). Older clients that don't send it yet fall back to
    # trusting their own hintsUsed, unchanged from before — no hint_logs row
    # is written in that case since there's nothing to key it by.
    if payload.challengeId:
        hints_used = _prior_hint_count(db, user.id, payload.challengeId, payload.questionId)
    else:
        hints_used = payload.hintsUsed

    level = level_for(hints_used)
    context_note = _context_note(payload)
    generator = (
        stream_llm(payload.question, level, context_note)
        if settings.openai_api_key
        else stream_fallback(level, context_note)
    )

    if payload.challengeId:
        _log_hint(db, user.id, payload.challengeId, payload.questionId, level)

    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
