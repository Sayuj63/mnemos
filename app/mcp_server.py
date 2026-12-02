"""Mnemos memory as an MCP server.

MCP (Model Context Protocol) is an open standard for giving AI apps tools and data.
This process is the *server*: it exposes Mnemo's three memory layers as MCP tools.
Any MCP *client* can use them: our LangChain agent (over HTTP), or Claude Desktop /
Claude Code (over stdio).

    python -m app.mcp_server            # streamable HTTP on http://127.0.0.1:8765/mcp
    python -m app.mcp_server --stdio    # stdio, for desktop MCP clients

Whose memory? Over HTTP the client sends an `X-Mnemos-Profile` header; over stdio the
`MNEMOS_PROFILE` environment variable decides. The LLM never chooses the profile, so it
can't read another person's memory.
"""

import os
import sys

from mcp.server.fastmcp import Context, FastMCP

from . import clock
from .agent import _trace_public
from .profiles import agent_for

MCP_PORT = int(os.getenv("MNEMOS_MCP_PORT", "8765"))

mcp = FastMCP(
    "mnemos-memory",
    instructions=(
        "Long-term memory of the Mnemos chatbot. Facts live in Qdrant (with a timeline of past versions), "
        "every past message in SQLite, and the user's preferred ways of doing tasks in MongoDB. "
        "Use these tools to look up what the user told you in earlier chats."
    ),
    host="127.0.0.1",
    port=MCP_PORT,
)


def _profile(ctx: Context | None) -> str:
    try:
        request = ctx.request_context.request if ctx else None
    except (AttributeError, LookupError, ValueError):
        request = None
    if request is not None and request.headers.get("x-mnemos-profile"):
        return request.headers["x-mnemos-profile"]
    return os.getenv("MNEMOS_PROFILE", "default")


def _agent(ctx: Context | None):
    try:
        return agent_for(_profile(ctx))
    except KeyError:
        raise ValueError(f"Unknown memory profile '{_profile(ctx)}'") from None


def _public_episode(e: dict) -> dict:
    return {"id": e["id"], "date": clock.fmt(e["ts"]), "ts": e["ts"], "role": e["role"],
            "trust": e["trust"], "content": e["content"][:600]}


@mcp.tool()
def recall_memory(query: str, ctx: Context, exclude_session: str = "") -> dict:
    """Search the user's long-term memory for anything relevant to `query`: current facts, older versions
    of those facts (with dates), snippets from earlier chats, and a matching skill. Returns a ready-to-read
    MEMORY block with citation tags like [F:ab12] plus the structured items."""
    agent = _agent(ctx)
    trace = agent.recall(exclude_session or "-", query)
    return {"memory": agent._memory_block(trace), "trace": _trace_public(trace)}


@mcp.tool()
def search_past_chats(query: str, ctx: Context) -> list[dict]:
    """Keyword search (BM25) over every earlier message the user wrote. Best for exact words: names,
    places, dates, numbers. Cite results as [E:<id>]."""
    return [_public_episode(e) for e in _agent(ctx).epi.search(query, k=5)]


@mcp.tool()
def find_skill(request: str, ctx: Context) -> dict | None:
    """Find how this user wants a kind of task done (e.g. the format they like for study plans).
    Returns the skill's steps, or null if none matches. Cite as [P:<last 4 chars of id>]."""
    agent = _agent(ctx)
    return agent.proc.match(request) if agent.proc is not None else None


@mcp.tool()
def explain_fact(fact_id: str, ctx: Context) -> dict:
    """Provenance for a fact: the original messages it was learned from, its older versions, and
    what replaced it. `fact_id` is the 4-character code from a [F:xxxx] tag."""
    result = _agent(ctx).why(fact_id)
    if not result:
        return {"error": f"no fact {fact_id}"}
    fact = result["fact"]
    return {
        "fact": {"id": fact["id"], "text": fact["text"], "status": fact["status"],
                 "valid_from": clock.fmt(fact["valid_from"]), "valid_to": clock.fmt(fact["valid_to"])},
        "learned_from": [_public_episode(e) for e in result["sources"]],
        "older_versions": [{"id": h["id"], "text": h["text"], "valid_from": clock.fmt(h["valid_from"]),
                            "valid_to": clock.fmt(h["valid_to"])} for h in result["history"]],
        "replaced_by": result["superseded_by"]["text"] if result["superseded_by"] else None,
    }


@mcp.tool()
def list_known_facts(ctx: Context) -> list[str]:
    """Everything Mnemo currently believes about the user, one fact per line."""
    agent = _agent(ctx)
    facts = agent.sem.all() if agent.sem is not None else []
    return [f"[F:{f['id'][:4]}] {f['text']}" for f in facts if f["status"] == "active"]


@mcp.tool()
def current_date() -> str:
    """Today's date according to Mnemo's clock (it can be fast-forwarded for demos)."""
    return clock.fmt(clock.now())


@mcp.resource("memory://facts")
def facts_resource() -> str:
    """All current facts for the profile in MNEMOS_PROFILE (read-only resource)."""
    agent = agent_for(os.getenv("MNEMOS_PROFILE", "default"))
    return "\n".join(f["text"] for f in agent.sem.all() if f["status"] == "active")


@mcp.prompt()
def mnemo_persona() -> str:
    """A system prompt that makes any LLM behave like Mnemo when using these tools."""
    return ("You are Mnemo, a friendly assistant with long-term memory. Before answering anything about "
            "the user, call recall_memory. Cite memories with their tags and never invent personal details.")


if __name__ == "__main__":
    mcp.run(transport="stdio" if "--stdio" in sys.argv else "streamable-http")
