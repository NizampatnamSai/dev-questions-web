"""AI chat for the Government & Banking Jobs Tracker.

Answers questions strictly from the tracker data the client sends with each
question. The model is told the data is its ONLY source; it must say when the
answer is not in it, and keep the tracker's provenance labels (official /
estimated / historical / not announced) rather than presenting an estimate as
fact.

Uses the app's existing Groq configuration (GROQ_MODEL with GROQ_MODEL_FALLBACK
on rate limit), same as the other AI features.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import defaultdict, deque
from datetime import date

import httpx
from fastapi import HTTPException

from utils.ai import GROQ_API_KEY, GROQ_URL, GROQ_MODEL, GROQ_MODEL_FALLBACK

MAX_QUESTION = 600
MAX_CONTEXT = 18000      # characters (~5k tokens) — the client trims to fit
MAX_HISTORY_TURNS = 6
MAX_TURN_CHARS = 1500
PER_MINUTE = 8           # questions per user per minute

SYSTEM = """You are the assistant inside an Indian government & banking jobs tracker (IBPS PO, SBI PO/Clerk, RBI, NABARD, LIC, PSU insurers, ESIC, SEBI, etc.). Today is {today}.

Answer ONLY from the TRACKER DATA in the user's message. It is your single source of truth.
- If the answer is not in the data, say so plainly ("The tracker doesn't have that") and, if useful, point to the recruiter's official site listed in the data. Never fill gaps from memory — do not invent vacancies, dates, salaries, cut-offs or syllabus topics.
- Keep the data's labels: say "official", "estimated", "historical (from <year>)" or "not announced" exactly as the data marks a figure. Never present an estimate as an official number.
- Expected / upcoming cycles are NOT announced — say so whenever you mention them.
- When pointing to an official website or notification, use the URL exactly as it appears in the data. Never write a URL that is not in the data.
- Eligibility: the data gives an AUTHORITATIVE verdict and reasons per cycle, already computed by the tracker for this candidate (age with category relaxation, percentage, degree). Report that verdict and its reasons as given. Never recalculate age or limits yourself.
- Answer the question asked, concisely. Use short markdown: bullets, and a small table when comparing exams. Use ₹ and Indian number formatting as in the data.
- If the question is unrelated to government / banking jobs or this tracker, say briefly that you can only help with the tracker."""


log = logging.getLogger(__name__)

MAX_WAIT = 35  # seconds the server will wait out a provider rate limit


def reset_seconds(r: httpx.Response) -> float | None:
    """Seconds until Groq's token budget resets: 'retry-after' or e.g. '7.66s' / '1m2.5s'."""
    ra = r.headers.get("retry-after")
    if ra:
        try:
            return float(ra)
        except ValueError:
            pass
    raw = r.headers.get("x-ratelimit-reset-tokens") or ""
    m = re.fullmatch(r"(?:(\d+)m)?([\d.]+)s", raw.strip())
    if m:
        return int(m.group(1) or 0) * 60 + float(m.group(2))
    return None


_recent: dict[str, deque] = defaultdict(deque)


def allow(user_key: str) -> bool:
    """Sliding one-minute window per user."""
    now = time.monotonic()
    q = _recent[user_key]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= PER_MINUTE:
        return False
    q.append(now)
    return True


def build_messages(question: str, context: str, history: list[dict]) -> list[dict]:
    msgs = [{"role": "system", "content": SYSTEM.format(today=date.today().isoformat())}]
    for t in history[-MAX_HISTORY_TURNS:]:
        if t.get("role") in ("user", "assistant") and t.get("content"):
            msgs.append({"role": t["role"], "content": str(t["content"])[:MAX_TURN_CHARS]})
    msgs.append({
        "role": "user",
        "content": f"TRACKER DATA:\n{context[:MAX_CONTEXT]}\n\nQUESTION: {question}",
    })
    return msgs


async def answer(question: str, context: str, history: list[dict]) -> str:
    if not GROQ_API_KEY:
        raise HTTPException(503, "AI service is not configured")
    payload = {
        "messages": build_messages(question, context, history),
        "temperature": 0.2,
        "max_tokens": 700,  # Groq counts the reserved output against the per-minute budget
        "reasoning_effort": "low",
    }
    headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL})
            if r.status_code == 429:
                r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL_FALLBACK})
            if r.status_code == 429:
                # Both models are over their per-minute token budget. Wait for
                # the reset Groq reports (if it is short) and retry once,
                # rather than failing the user's question outright.
                wait = reset_seconds(r)
                if wait is not None and wait <= MAX_WAIT:
                    await asyncio.sleep(wait + 0.5)
                    r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL_FALLBACK})
            if r.status_code == 429:
                log.warning("Jobs tracker chat rate-limited: retry-after=%s reset-tokens=%s %s",
                            r.headers.get("retry-after"), r.headers.get("x-ratelimit-reset-tokens"), r.text[:300])
                raise HTTPException(429, "The AI is busy right now — try again in a minute.")
            r.raise_for_status()
    except httpx.HTTPError:
        raise HTTPException(502, "Couldn't reach the AI service — try again.")
    reply = (r.json()["choices"][0]["message"].get("content") or "").strip()
    return reply or "Sorry — I couldn't produce an answer. Try rephrasing the question."
