"""Profiles: one memory per person. Shared by the web server and the MCP memory server."""

import json
import re
import threading
import uuid

from .agent import MnemosAgent
from .config import DATA_DIR, MemoryConfig

PROFILES = DATA_DIR / "profiles.json"
_agents: dict[str, MnemosAgent] = {}
_lock = threading.Lock()


def load_profiles() -> list[dict]:
    if PROFILES.is_file():
        return json.loads(PROFILES.read_text())
    profiles = [{"id": "default", "name": None}]  # the original memory (namespace "default")
    PROFILES.write_text(json.dumps(profiles, indent=2))
    return profiles


def add_profile(name: str | None) -> dict:
    slug = re.sub(r"[^a-z0-9]+", "", (name or "user").lower())[:12] or "user"
    profile = {"id": f"u_{slug}_{uuid.uuid4().hex[:4]}", "name": name}
    PROFILES.write_text(json.dumps(load_profiles() + [profile], indent=2))
    return profile


def agent_for(profile_id: str) -> MnemosAgent:
    """The agent (and its three stores) for one profile. Raises KeyError for an unknown profile."""
    if profile_id not in {p["id"] for p in load_profiles()}:
        raise KeyError(profile_id)
    with _lock:
        if profile_id not in _agents:
            _agents[profile_id] = MnemosAgent(MemoryConfig(namespace=profile_id))
        return _agents[profile_id]
