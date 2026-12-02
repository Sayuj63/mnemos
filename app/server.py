"""FastAPI server: chat + memory inspection API + the web UI.

Every person gets their own *profile* = their own memory (SQLite file, Qdrant collection,
MongoDB database), so one person's facts never leak into another person's chat.
"""

import json
import logging
import secrets
import threading
import time
from collections import defaultdict, deque

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import clock, profiles
from .agent import MnemosAgent
from .config import (GLOBAL_PER_DAY, MAX_MESSAGE_CHARS, MAX_PROFILES_PER_BROWSER, MAX_PROFILES_TOTAL,
                     PUBLIC_DEMO, RATE_PER_5MIN, RATE_PER_DAY, ROOT)
from .graph import run_turn

app = FastAPI(title="Mnemos")
STATIC = ROOT / "static"
RESULTS = ROOT / "eval" / "results.json"
log = logging.getLogger("mnemos")


# ---- public demo: per-browser isolation + rate limits ---------------------------------
# Locally (MNEMOS_PUBLIC unset) none of this applies and the app behaves exactly as before.
OWNER_COOKIE = "mnemos_owner"


@app.middleware("http")
async def owner_cookie(request: Request, call_next):
    """Give every browser a random, unguessable owner id. Its profiles belong to it alone."""
    owner = request.cookies.get(OWNER_COOKIE)
    fresh = not owner or len(owner) < 20
    request.state.owner = secrets.token_urlsafe(18) if fresh else owner
    response = await call_next(request)
    if PUBLIC_DEMO and fresh:
        response.set_cookie(OWNER_COOKIE, request.state.owner, max_age=365 * 86400,
                            httponly=True, secure=True, samesite="lax")
    return response


def client_ip(request: Request) -> str:
    # Fly's proxy puts the real visitor IP in Fly-Client-IP.
    return (request.headers.get("fly-client-ip")
            or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "?"))


_hits: dict[str, deque] = defaultdict(deque)
_global_hits: deque = deque()
_rate_lock = threading.Lock()


def rate_limit(request: Request) -> None:
    """Sliding-window limit on requests that spend Groq tokens (chat, ingest, sleep)."""
    if not PUBLIC_DEMO:
        return
    now, ip = time.time(), client_ip(request)
    with _rate_lock:
        hits = _hits[ip]
        while hits and hits[0] < now - 86400:
            hits.popleft()
        while _global_hits and _global_hits[0] < now - 86400:
            _global_hits.popleft()
        if len(_global_hits) >= GLOBAL_PER_DAY:
            raise HTTPException(429, "The public demo has used today's LLM budget. Please try again tomorrow.")
        if sum(t > now - 300 for t in hits) >= RATE_PER_5MIN:
            raise HTTPException(429, f"Slow down a little: at most {RATE_PER_5MIN} messages per 5 minutes on the demo.")
        if len(hits) >= RATE_PER_DAY:
            raise HTTPException(429, f"Daily demo limit reached ({RATE_PER_DAY} messages). Run Mnemos locally for more.")
        hits.append(now)
        _global_hits.append(now)


def my_profiles(request: Request) -> list[dict]:
    everyone = profiles.load_profiles()
    if not PUBLIC_DEMO:
        return everyone
    mine = [p for p in everyone if p.get("owner") == request.state.owner]
    if not mine:  # first visit: a fresh, empty memory for this browser
        if len(everyone) >= MAX_PROFILES_TOTAL:
            raise HTTPException(503, "The public demo is full right now. Please run Mnemos locally.")
        mine = [profiles.add_profile(None, owner=request.state.owner)]
    return mine


# ---- profiles (one memory per person, see profiles.py) -------------------------
def agent_for(profile_id: str, request: Request | None = None) -> MnemosAgent:
    if PUBLIC_DEMO:  # a browser may only touch its own profiles
        owned = request is not None and any(
            p["id"] == profile_id and p.get("owner") == request.state.owner for p in profiles.load_profiles())
        if not owned:
            raise HTTPException(404, "unknown profile")
    try:
        return profiles.agent_for(profile_id)
    except KeyError:
        raise HTTPException(404, "unknown profile") from None


def profile_view(p: dict) -> dict:
    name = p["name"] or profiles.agent_for(p["id"]).known_name() or "Me"
    return {"id": p["id"], "name": name}


# ---- request bodies ---------------------------------------------------------
class ChatIn(BaseModel):
    profile: str = "default"
    session_id: str
    message: str
    use_memory: bool = True
    skip_identity: bool = False
    history: list[dict] = []


class ProfileIn(BaseModel):
    name: str | None = None


class IngestIn(BaseModel):
    profile: str = "default"
    session_id: str
    text: str


class FeedbackIn(BaseModel):
    profile: str = "default"
    procedure_id: str
    success: bool


class WarpIn(BaseModel):
    days: float


# ---- endpoints ----------------------------------------------------------------
@app.get("/api/config")
def api_config():
    return {"public_demo": PUBLIC_DEMO, "max_message_chars": MAX_MESSAGE_CHARS}


@app.get("/api/profiles")
def api_profiles(request: Request):
    return [profile_view(p) for p in my_profiles(request)]


@app.post("/api/profiles")
def api_new_profile(body: ProfileIn, request: Request):
    owner = None
    if PUBLIC_DEMO:
        owner = request.state.owner
        if len(my_profiles(request)) >= MAX_PROFILES_PER_BROWSER:
            raise HTTPException(429, f"The demo allows {MAX_PROFILES_PER_BROWSER} people per browser.")
    return profile_view(profiles.add_profile((body.name or "").strip()[:40] or None, owner=owner))


@app.post("/api/chat")
async def api_chat(body: ChatIn, request: Request):
    """A chat turn runs as a LangGraph workflow (graph.py) whose agent uses memory tools over MCP.
    If the MCP memory server is unreachable, fall back to the classic in-process engine."""
    message = body.message.strip()
    if not message:
        raise HTTPException(400, "empty message")
    if PUBLIC_DEMO:
        if len(message) > MAX_MESSAGE_CHARS:
            raise HTTPException(413, f"Messages are limited to {MAX_MESSAGE_CHARS} characters on the demo.")
        body.history = [{"role": str(h.get("role", ""))[:10], "content": str(h.get("content", ""))[:2000]}
                        for h in body.history[-20:]]
    if body.use_memory:
        agent_for(body.profile, request)  # 404 for an unknown (or someone else's) profile
    rate_limit(request)
    try:
        return await run_turn(profile=body.profile, session_id=body.session_id, message=message,
                              use_memory=body.use_memory, skip_identity=body.skip_identity, history=body.history)
    except Exception as err:  # noqa: BLE001 - keep the demo alive, but say what happened
        log.exception("LangGraph engine failed, using the classic engine")
        return await run_in_threadpool(classic_turn, body, message, f"classic (LangGraph error: {type(err).__name__})")


def classic_turn(body: ChatIn, message: str, engine: str) -> dict:
    if not body.use_memory:
        return {**MnemosAgent.chat_incognito(body.history, message), "engine": engine}
    agent = profiles.agent_for(body.profile)  # ownership already checked in api_chat
    if not body.skip_identity:
        check = agent.identity_check(message)
        if check:  # nothing is stored or recalled until we know who this is
            return {"identity_check": check}
    return {**agent.chat(body.session_id, message), "engine": engine}


@app.post("/api/ingest")
def api_ingest(body: IngestIn, request: Request):
    agent = agent_for(body.profile, request)
    if PUBLIC_DEMO and len(body.text) > 4 * MAX_MESSAGE_CHARS:
        raise HTTPException(413, f"Pages are limited to {4 * MAX_MESSAGE_CHARS} characters on the demo.")
    rate_limit(request)
    return agent.ingest_untrusted(body.session_id, body.text)


@app.post("/api/sleep")
def api_sleep(request: Request, profile: str = "default"):
    agent = agent_for(profile, request)
    rate_limit(request)
    return agent.sleep()


@app.post("/api/warp")
def api_warp(body: WarpIn):
    if PUBLIC_DEMO:  # the clock is shared by every visitor, so time travel stays a local-only demo
        raise HTTPException(403, "Time travel (+60 days) is turned off on the public demo. Run Mnemos locally to try it.")
    clock.warp(body.days)
    return {"date": clock.fmt(clock.now()), "offset_days": clock.offset_days()}


@app.get("/api/memory")
def api_memory(request: Request, profile: str = "default"):
    return agent_for(profile, request).snapshot()


@app.get("/api/why/{fact_ref}")
def api_why(fact_ref: str, request: Request, profile: str = "default"):
    result = agent_for(profile, request).why(fact_ref)
    if not result:
        raise HTTPException(404, "fact not found")
    return result


@app.get("/api/episode/{episode_id}")
def api_episode(episode_id: int, request: Request, profile: str = "default"):
    found = agent_for(profile, request).epi.get([episode_id])
    if not found:
        raise HTTPException(404, "episode not found")
    return found[0]


@app.delete("/api/episode/{episode_id}")
def api_forget(episode_id: int, request: Request, profile: str = "default"):
    return agent_for(profile, request).forget_episode(episode_id)


@app.post("/api/feedback")
def api_feedback(body: FeedbackIn, request: Request):
    agent = agent_for(body.profile, request)
    if agent.proc is None:
        raise HTTPException(400, "procedural memory disabled")
    return agent.proc.feedback(body.procedure_id, body.success)


@app.post("/api/reset")
def api_reset(request: Request, profile: str = "default"):
    agent_for(profile, request).reset()
    return {"ok": True}


@app.get("/api/benchmark")
def api_benchmark():
    if not RESULTS.is_file():
        return {"available": False}
    return {"available": True, **json.loads(RESULTS.read_text())}


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")
