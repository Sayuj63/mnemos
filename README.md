# Mnemos: a LangGraph Web UI Chat with long-term memory

**Assignment:** LangGraph Web UI Chat (B.Tech CSE, ITM Skills University) · **Author:** Sayuj Pillai

- **Code:** https://github.com/Sayuj63/mnemos
- **Live demo:** not online yet. The Fly.io deployment is fully prepared (`Dockerfile`, `fly.toml`, `deploy/start.sh`) but Fly refused to create the app until a payment card is added to the account. After adding one, run the 4 commands in [Deploy to Fly.io](#deploy-to-flyio) and put the URL here (it will be `https://mnemos-langgraph-chat.fly.dev`).

Mnemos is a chat app in the browser where **every message runs through a LangGraph `StateGraph`**. The graph decides whether to use memory, checks who is talking, saves the message, recalls memories, lets a LangChain agent answer (it can call memory tools over MCP), checks the citations, saves the answer and, every 4 turns, starts a second LangGraph that "sleeps" on the chat and turns it into long-term facts. Mnemo (the orange robot) remembers you across chats.

![Mnemos chat: in a new chat, Mnemo remembers the peanut allergy told in an earlier chat](docs/screenshot.png)

*Screenshot: in chat 1 the user said "I'm Riya, I study CSE in Pune and I'm allergic to peanuts". After a sleep cycle, a **new chat** asks for an exam-night snack, and Mnemo recalls the allergy from long-term memory. (Taken on a local run in public-demo mode, because the Fly deployment is waiting on billing.)*

## The LangGraph chat turn (`app/graph.py`)

One chat turn = one call to `chat_graph.ainvoke(state)`. The diagram matches `build_graph()` exactly: 8 nodes, 2 conditional edges.

```mermaid
flowchart LR
    START([START]) -->|use_memory = false| incognito
    START -->|use_memory = true| identity
    incognito --> END1([END])
    identity -->|identity_check found a different person| END2([END])
    identity -->|same person / no name given| save_user
    save_user --> recall --> agent --> validate --> save_answer --> maybe_sleep --> END3([END])
```

| Node | What it does |
|---|---|
| `incognito` | Memory off: answer from the browser-side history only. Nothing is read or saved. |
| `identity` | If the message introduces a *different* person ("I'm Arjun, I'm new"), stop and ask before touching this profile's memory. |
| `save_user` | Store the user message verbatim in SQLite (episodic memory). |
| `recall` | Call the MCP tool `recall_memory`: facts (Qdrant), past messages (SQLite FTS5), a matching skill (MongoDB). |
| `agent` | A LangChain agent (`create_agent` + `ChatGroq(gpt-oss-120b)`) answers. It may call up to 3 more MCP memory tools by itself. |
| `validate` | Remove any citation tag (`[F:..]`, `[E:..]`, `[P:..]`) that wasn't really recalled. |
| `save_answer` | Store the answer in SQLite. |
| `maybe_sleep` | Every 4 user turns, run the sleep graph in a background thread. |

**State** is a `TypedDict` (`TurnState`): profile, session id, message, memory switch, the recall trace, the answer, and so on. Two fields have **reducers** (`Annotated[list, operator.add]`): `steps` and `tool_calls`. Each node returns only the keys it changed, and LangGraph appends to these two lists instead of overwriting, so at the end we know the exact path the turn took and every tool call.

## The LangGraph sleep cycle (`app/consolidation.py`)

```mermaid
flowchart LR
    START([START]) --> load
    load -->|no new episodes| finish
    load -->|new episodes| extract
    extract --> integrate_facts --> integrate_skills --> decay --> finish --> END([END])
```

`load` reads unconsolidated SQLite episodes, `extract` asks the LLM for atomic facts and procedures, `integrate_facts` writes facts into Qdrant (duplicate → reinforce, contradiction → supersede, untrusted → quarantine), `integrate_skills` writes procedures into MongoDB, `decay` applies the forgetting curve, and `finish` marks the episodes as consolidated.

## How the web UI talks to the graph

```mermaid
sequenceDiagram
    participant B as Browser (static/app.js)
    participant W as FastAPI (app/server.py :8000)
    participant G as LangGraph chat_graph
    participant M as MCP memory server (:8765)
    participant L as Groq gpt-oss-120b
    B->>W: POST /api/chat {profile, session_id, message, use_memory}
    W->>G: run_turn() -> chat_graph.ainvoke(state)
    G->>M: recall_memory (recall node)
    G->>L: LangChain agent (agent node)
    L-->>G: optional tool calls -> M
    G-->>W: final state (answer, trace, steps, tool_calls)
    W-->>B: JSON reply
    B->>W: GET /api/memory every 2.5 s (facts, skills, sleep activity)
```

- **No token streaming:** the browser sends one `POST /api/chat` and gets one JSON reply when the graph finishes. While it waits, Mnemo shows a "thinking" animation. Live updates (new facts, the sleep cycle) come from polling `GET /api/memory`.
- The reply includes `steps` (the node path, e.g. `identity → save_user → recall → agent → validate → save_answer → maybe_sleep`) and `tool_calls`. Click **"used N memories"** under an answer to see them, each tool call marked "workflow" or "agent chose".
- **Fallback:** if the graph fails (for example the MCP server is down), the server answers with the older in-process engine and the reply says `engine: classic (...)`.
- Other endpoints: `GET/POST /api/profiles`, `POST /api/sleep` (runs the sleep graph now), `GET /api/why/{fact}`, `DELETE /api/episode/{id}` (forget), `POST /api/ingest` (poison test), `POST /api/feedback`, `POST /api/reset`, `GET /api/benchmark`, `GET /healthz`.

**Persistence:** the graphs are compiled without a LangGraph checkpointer. Memory lives in the three databases instead (SQLite, Qdrant, MongoDB), keyed by profile and session id, so a turn is stateless for LangGraph and every turn rebuilds its context from the stores. This is a deliberate choice: the "memory" of this app is the subject of the project, so it is stored and inspected explicitly instead of hidden inside checkpoint blobs.

## Tech stack

| Part | Technology |
|---|---|
| Workflow | **LangGraph** `StateGraph` (chat turn + sleep cycle) |
| Agent | **LangChain** `create_agent`, `ChatGroq`, `ToolCallLimitMiddleware` |
| Tools | **MCP** server (FastMCP) + `langchain-mcp-adapters` client over streamable HTTP |
| LLMs | Groq: `gpt-oss-120b` (answers), `gpt-oss-20b` (extraction/judging), `llama-prompt-guard-2-86m` (injection scoring) |
| Memory | SQLite + FTS5 (episodic), Qdrant (semantic), MongoDB (procedural) |
| Embeddings | `bge-small-en-v1.5` via fastembed (local ONNX, free) |
| Web | FastAPI + uvicorn, plain HTML/CSS/JS UI with an SVG mascot |
| Hosting | Fly.io (Docker), one machine, Singapore region |

## Run it locally

```bash
cd mnemos
echo "gsk_your_key" > .groq_api_key     # gitignored, never committed
./run.sh               # starts Qdrant + checks MongoDB + starts the MCP memory server (:8765) + serves http://localhost:8000
```

Needs: Python 3.12, MongoDB (`brew services start mongodb-community`), and a Groq key. `run.sh` downloads the Qdrant binary if it's missing, so Docker isn't needed. If no Qdrant server is reachable, the code falls back to Qdrant's embedded mode. Embeddings run locally, so they cost nothing.

Benchmark:

```bash
.venv/bin/python -m eval.benchmark          # writes eval/results.md + results.json (shown in the Benchmark tab)
```

## Deploy to Fly.io

```bash
fly apps create mnemos-langgraph-chat
fly volumes create mnemos_data --region sin --size 1 -a mnemos-langgraph-chat -y
fly secrets set GROQ_API_KEY="$(cat .groq_api_key)" -a mnemos-langgraph-chat --stage
fly deploy --remote-only --ha=false
```

What runs in production (one `shared-cpu-1x` machine, 1 GB RAM + 512 MB swap, region `sin` because Fly has no Mumbai region):

- `deploy/start.sh` is a tiny supervisor: it starts **MongoDB** (`mongod`, data on the volume, 256 MB cache), the **Qdrant server** (data on the volume), the **MCP memory server** on 127.0.0.1:8765, then the **web UI** on :8000. If any process dies, the machine exits and Fly restarts it.
- Why the Qdrant *server* and not embedded mode: two processes (web UI and MCP server) open the same memory, and Qdrant's embedded mode locks its folder to one process. So production uses the real Qdrant server, the same way `run.sh` does locally.
- MongoDB runs inside the container, so no external database account is needed. Both databases and the SQLite files live on the 1 GB Fly volume mounted at `/data`.
- The embedding model is downloaded at build time into the image (`/opt/models`), so the first chat doesn't wait for it.
- `auto_stop_machines = "stop"` with `min_machines_running = 0`: the machine stops when nobody is using it and starts on the next visit (the first request after a stop takes ~15-30 s).
- Your local memory (`data/`) is never copied into the image (`.dockerignore`), so the public copy starts empty.

### Public-demo safety (`MNEMOS_PUBLIC=1`, set in the Dockerfile)

- **Private memory per browser:** each browser gets a random, http-only cookie (`mnemos_owner`). Profiles are tagged with that owner, `/api/profiles` lists only your own, and every memory endpoint returns 404 for a profile that isn't yours. A first-time visitor gets a fresh, empty profile. Max 3 people per browser.
- **Rate limit per IP** (using Fly's `Fly-Client-IP` header) on everything that spends Groq tokens: 15 requests per 5 minutes, 100 per day, plus a global cap of 1,500 per day.
- **Length caps:** 1,000 characters per message, 4,000 for the poison-test page, last 20 incognito messages.
- **Time travel (+60 days) is off** on the public demo, because the clock is shared by all visitors.
- Locally (without `MNEMOS_PUBLIC`) none of this applies and the app behaves as before.

## Three memory layers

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

## Profiles and incognito

- **👤 Profiles:** every person gets their own memory (their own SQLite file, Qdrant collection and MongoDB database), so one person's facts never leak into another's chat. If someone introduces themselves with a different name ("I'm Arjun, I'm new"), Mnemo stops and asks *"This memory belongs to Vamshi. Are you Arjun?"* before recalling anything. You can then start a fresh profile or rename the current one.
- **Memory switch:** turning memory off makes Mnemo incognito (it wears sunglasses 😎). It recalls nothing and saves nothing; the conversation lives only in the browser.
- **🐾 button:** Mnemo follows your cursor. Click Mnemo, press Esc, or use "🏠 Send Mnemo home" to dock it again.

## The MCP memory server (`app/mcp_server.py`)

The LangChain agent reaches memory only through Mnemo's **MCP memory server**, a separate process speaking the Model Context Protocol.

- The server exposes 6 tools (`recall_memory`, `search_past_chats`, `find_skill`, `explain_fact`, `list_known_facts`, `current_date`), 1 resource (`memory://facts`) and 1 prompt (`mnemo_persona`).
- The agent is the MCP client, connecting with `langchain-mcp-adapters` over streamable HTTP.
- The profile travels in an `X-Mnemos-Profile` header set by our code, never as a tool argument, so the LLM can't read another person's memory.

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
7. **⏩ +60 days** twice (local only; turned off on the public demo), then **💤 Sleep**: unimportant memories fade, important ones stay.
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
deploy/start.sh     process supervisor for Fly.io (mongod + qdrant + MCP server + web UI)
Dockerfile, fly.toml  the Fly.io deployment
docs/screenshot.png
eval/               dataset + ablation benchmark + results
```
