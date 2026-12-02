# Mnemos: an LLM agent with a 3-layer memory that consolidates, forgets and can't be poisoned

Mnemo (the orange robot) is a chat agent built on Groq (`gpt-oss-120b`) with three memory layers:

| Layer | Store | Holds | Analogy |
|---|---|---|---|
| **Episodic** | SQLite + FTS5 | every turn, verbatim, with time, source and trust level | hippocampus |
| **Semantic** | Qdrant | atomic facts distilled from episodes, as bi-temporal vectors | neocortex |
| **Procedural** | MongoDB | reusable, versioned skills with a success/failure record | cerebellum / habits |

Storing data in three databases is the easy part. What this project adds is the logic **between** them.

## What makes it different

1. **Sleep-cycle consolidation** (Complementary Learning Systems theory, McClelland 1995). Every 4 turns, or when you press 💤, a background job reads unconsolidated SQLite episodes. An LLM extracts atomic facts into Qdrant and procedures into MongoDB, then a decay pass runs. Memory matures over time instead of piling up.
2. **Bi-temporal facts and contradiction handling** (the Zep/Graphiti idea). Each fact has `valid_from`, `valid_to` and `recorded_at`. When a new fact contradicts an old one ("I moved to Bangalore"), the old fact's validity window is closed (`superseded`), not deleted. So *"Where did I live in February?"* still works.
3. **Forgetting curve and composite retrieval** (Generative Agents, Park et al. 2023):
   `score = 0.55·similarity + 0.20·retention + 0.15·importance + 0.10·reinforcement`, with Ebbinghaus retention `R = e^(−Δt/S)`. Stability `S` doubles on every recall, like spaced repetition. Weak, unimportant memories fade, but a strong cue (cosine ≥ 0.78) can revive them. Facts with importance 7 or more (allergies, names) are pinned.
4. **Thompson-sampled procedures** (Voyager-style skill library). Each skill keeps a Beta(successes+1, failures+1) posterior. 👍/👎 updates it, and when several skills match, the agent picks between them with Thompson sampling.
5. **Provenance and the right to be forgotten.** Every fact links to the SQLite episode IDs it came from. Answers cite `[F:…]` and `[E:…]`; click one to see *why* Mnemo believes it. Deleting an episode cascades: derived facts are dropped, and any fact they had superseded is restored.
6. **Memory-poisoning defence.** Web or tool content is stored as `untrusted` and scanned with **Llama Prompt Guard 2** plus heuristics. Facts derived from it are **quarantined**. In the live context, untrusted text is **spotlighted** (datamarked, Hines et al. 2024), and flagged pages are withheld.
7. **Measured, not claimed.** A LongMemEval-style benchmark with an **ablation table** (`eval/`): no memory, raw-log RAG, naive vector memory, and full Mnemos, across recall / update / temporal / procedure / abstention / poisoning.

## Run it

```bash
cd "/Users/sayujpillai/LLM-AI projects/mnemos"
./run.sh               # starts Qdrant + checks MongoDB + starts the MCP memory server (:8765) + serves http://localhost:8000
```

Needs: Python 3.12, MongoDB (`brew services start mongodb-community`), and a Groq key in `.groq_api_key`. `run.sh` downloads the Qdrant binary if it's missing, so Docker isn't needed. If no Qdrant server is reachable, the code falls back to Qdrant's embedded mode. Embeddings run locally (`bge-small-en-v1.5` via fastembed), so they cost nothing.

Benchmark:

```bash
.venv/bin/python -m eval.benchmark          # writes eval/results.md + results.json (shown in the Benchmark tab)
```

## Profiles and incognito

- **👤 Profiles:** every person gets their own memory (their own SQLite file, Qdrant collection and MongoDB database), so one person's facts never leak into another's chat. If someone introduces themselves with a different name ("I'm Arjun, I'm new"), Mnemo stops and asks *"This memory belongs to Vamshi. Are you Arjun?"* before recalling anything. You can then start a fresh profile or rename the current one.
- **Memory switch:** turning memory off makes Mnemo incognito (it wears sunglasses 😎). It recalls nothing and saves nothing; the conversation lives only in the browser.
- **🐾 button:** Mnemo follows your cursor. Click Mnemo, press Esc, or use "🏠 Send Mnemo home" to dock it again.

## LangChain + LangGraph + MCP (the framework layer)

Each chat turn is a **LangGraph workflow** (`app/graph.py`) whose answering step is a **LangChain agent**. That agent reaches memory only through Mnemo's **MCP memory server** (`app/mcp_server.py`), a separate process speaking the Model Context Protocol.

```
START -> route -> incognito -> END
               -> identity -> (new person?) -> END
                           -> save_user -> recall -> agent -> validate -> save_answer -> maybe_sleep -> END
```

- **LangChain:** `create_agent(ChatGroq(gpt-oss-120b), tools=<MCP tools>)`. The agent decides by itself when to call a memory tool, up to 3 calls per turn (`ToolCallLimitMiddleware`).
- **LangGraph:** the chat turn is a `StateGraph` with two conditional edges (memory on/off, new person?). The sleep cycle is a second graph: `load -> extract -> integrate_facts -> integrate_skills -> decay -> finish`.
- **MCP:** the server exposes 6 tools (`recall_memory`, `search_past_chats`, `find_skill`, `explain_fact`, `list_known_facts`, `current_date`), 1 resource (`memory://facts`) and 1 prompt (`mnemo_persona`). The LangChain agent is the MCP client, connecting with `langchain-mcp-adapters` over streamable HTTP. The profile travels in an `X-Mnemos-Profile` header, never as a tool argument, so the LLM can't read another person's memory.
- **Fallback:** if the MCP server is down, chat still works on the classic in-process engine, and the UI says so.
- **In the UI:** open "used N memories" under any answer to see the LangGraph nodes and the MCP tool calls, marked "workflow" or "agent chose".

### Use Mnemo's memory from Claude Desktop (MCP over stdio)

Add this to Claude Desktop's `claude_desktop_config.json`. Qdrant and MongoDB must be running.

```json
{
  "mcpServers": {
    "mnemos-memory": {
      "command": "/Users/sayujpillai/LLM-AI projects/mnemos/.venv/bin/python",
      "args": ["-m", "app.mcp_server", "--stdio"],
      "cwd": "/Users/sayujpillai/LLM-AI projects/mnemos",
      "env": {"MNEMOS_PROFILE": "default"}
    }
  }
}
```


## Demo script (5 minutes)

The main screen is just the chat with Mnemo. Everything technical sits in the **🧠 Memory** drawer, top right.

1. Tell Mnemo about yourself (the suggestion chips help): name, city, an allergy, and a study-plan format.
2. After 4 messages Mnemo falls asleep 💤 and "+ memory" bubbles fly into the Memory button.
3. Say "I moved to Bangalore…". Open **Memory → Activity** to see `Mumbai → Bangalore` updated, not overwritten.
4. Press **＋ New chat** and ask *"Where did I live before, and where do I live now?"*. Click **🧠 used N memories** under the answer to see what it recalled.
5. Click a `F:…` citation to see *why* Mnemo believes it, and **Forget this message** to delete it along with everything learned from it.
6. Memory drawer → **☣ Poison test**: Mnemo raises a shield and the fake facts get blocked.
7. **⏩ +60 days** twice, then **💤 Sleep**: unimportant memories fade, important ones stay.
8. **Benchmark** tab: the four versions compared.

## The mascot

Mnemo is a hand-built SVG character (`static/mascot.js`). Its mechanics come from two open-source projects:
- [page-mascot](https://github.com/nilbuild/page-mascot) (MIT): head direction from the pointer angle, a dead zone so it settles when you're close, a ~0.5 s poke reaction with squash, `prefers-reduced-motion`, and no tracking on touch devices.
- [oneko.js](https://github.com/adryd325/oneko.js) (MIT): a companion that chases your cursor. Press **🐾** to switch to roam mode, which uses spring physics. Click Mnemo or press Esc to send it home.

On top of that, Mnemo reacts to memory events:
- Drops in and waves when the chat opens, then looks at the input box.
- Watches your caret while you type.
- Rolls its eyes up while recalling.
- Dreams with Zzz during consolidation.
- Sends "+ fact" particles to the memory panel.
- Raises a shield on poisoning.
- Dozes off after 40 s idle and wakes up startled.
- Gets dizzy after 5 pokes.

## Icons and Pip

- Icons come from [Lucide](https://lucide.dev) (ISC license), inlined as an SVG sprite in `static/icons.js`, so there's no icon CDN.
- **Pip**, the cat in the empty chat (`static/buddy.js`), is a second, quieter mascot. Its eyes follow your cursor, it purrs when you hover over it, and it reacts when clicked (5 quick clicks make it dizzy). It never talks or follows you.

## Layout

```
app/
  graph.py          LangGraph chat workflow + LangChain agent (MCP client)
  mcp_server.py     MCP memory server (6 tools, 1 resource, 1 prompt)
  profiles.py       one memory per person, shared by both servers
  agent.py          recall from 3 layers → answer with citations → store → trigger sleep (also the classic engine)
  episodic.py       SQLite + FTS5, dream-log events
  semantic.py       Qdrant, bi-temporal facts, forgetting curve, composite scoring
  procedural.py     MongoDB skills, versioning, Thompson sampling
  consolidation.py  the sleep cycle as a LangGraph (extract → relate → supersede/reinforce/quarantine → decay)
  guard.py          Prompt Guard 2 + heuristics (poisoning)
  server.py         FastAPI API + static UI
static/             orange/white UI + Mnemo mascot
eval/               dataset + ablation benchmark + results
```
