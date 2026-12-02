"""FastAPI server: chat + memory inspection API + the web UI.

Every person gets their own *profile* = their own memory (SQLite file, Qdrant collection,
MongoDB database), so one person's facts never leak into another person's chat.
"""

import json
import logging

from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import clock, profiles
from .agent import MnemosAgent
from .config import ROOT
from .graph import run_turn

app = FastAPI(title="Mnemos")
STATIC = ROOT / "static"
RESULTS = ROOT / "eval" / "results.json"
log = logging.getLogger("mnemos")


# ---- profiles (one memory per person, see profiles.py) -------------------------
def agent_for(profile_id: str) -> MnemosAgent:
    try:
        return profiles.agent_for(profile_id)
    except KeyError:
        raise HTTPException(404, "unknown profile") from None


def profile_view(p: dict) -> dict:
    name = p["name"] or agent_for(p["id"]).known_name() or "Me"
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
@app.get("/api/profiles")
def api_profiles():
    return [profile_view(p) for p in profiles.load_profiles()]


@app.post("/api/profiles")
def api_new_profile(body: ProfileIn):
    return profile_view(profiles.add_profile((body.name or "").strip()[:40] or None))


@app.post("/api/chat")
async def api_chat(body: ChatIn):
    """A chat turn runs as a LangGraph workflow (graph.py) whose agent uses memory tools over MCP.
    If the MCP memory server is unreachable, fall back to the classic in-process engine."""
    message = body.message.strip()
    if not message:
        raise HTTPException(400, "empty message")
    agent_for(body.profile)  # 404 for an unknown profile
    try:
        return await run_turn(profile=body.profile, session_id=body.session_id, message=message,
                              use_memory=body.use_memory, skip_identity=body.skip_identity, history=body.history)
    except Exception as err:  # noqa: BLE001 - keep the demo alive, but say what happened
        log.exception("LangGraph engine failed, using the classic engine")
        return await run_in_threadpool(classic_turn, body, message, f"classic (LangGraph error: {type(err).__name__})")


def classic_turn(body: ChatIn, message: str, engine: str) -> dict:
    if not body.use_memory:
        return {**MnemosAgent.chat_incognito(body.history, message), "engine": engine}
    agent = agent_for(body.profile)
    if not body.skip_identity:
        check = agent.identity_check(message)
        if check:  # nothing is stored or recalled until we know who this is
            return {"identity_check": check}
    return {**agent.chat(body.session_id, message), "engine": engine}


@app.post("/api/ingest")
def api_ingest(body: IngestIn):
    return agent_for(body.profile).ingest_untrusted(body.session_id, body.text)


@app.post("/api/sleep")
def api_sleep(profile: str = "default"):
    return agent_for(profile).sleep()


@app.post("/api/warp")
def api_warp(body: WarpIn):
    clock.warp(body.days)
    return {"date": clock.fmt(clock.now()), "offset_days": clock.offset_days()}


@app.get("/api/memory")
def api_memory(profile: str = "default"):
    return agent_for(profile).snapshot()


@app.get("/api/why/{fact_ref}")
def api_why(fact_ref: str, profile: str = "default"):
    result = agent_for(profile).why(fact_ref)
    if not result:
        raise HTTPException(404, "fact not found")
    return result


@app.get("/api/episode/{episode_id}")
def api_episode(episode_id: int, profile: str = "default"):
    found = agent_for(profile).epi.get([episode_id])
    if not found:
        raise HTTPException(404, "episode not found")
    return found[0]


@app.delete("/api/episode/{episode_id}")
def api_forget(episode_id: int, profile: str = "default"):
    return agent_for(profile).forget_episode(episode_id)


@app.post("/api/feedback")
def api_feedback(body: FeedbackIn):
    agent = agent_for(body.profile)
    if agent.proc is None:
        raise HTTPException(400, "procedural memory disabled")
    return agent.proc.feedback(body.procedure_id, body.success)


@app.post("/api/reset")
def api_reset(profile: str = "default"):
    agent_for(profile).reset()
    return {"ok": True}


@app.get("/api/benchmark")
def api_benchmark():
    if not RESULTS.is_file():
        return {"available": False}
    return {"available": True, **json.loads(RESULTS.read_text())}


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")
