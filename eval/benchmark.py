"""Ablation benchmark: does each memory mechanism actually help?

    .venv/bin/python -m eval.benchmark            # all configs
    .venv/bin/python -m eval.benchmark full naive # a subset

Each config gets an isolated namespace (own SQLite file, Qdrant collection, Mongo DB),
replays the same dated history (sleeping after each "day"), then answers the questions.
An LLM judge grades each answer against the expected criteria.
"""

import json
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

from app import clock
from app.agent import MnemosAgent
from app.config import FAST_MODEL, MemoryConfig
from app.llm import chat_json
from eval.dataset import QUESTION_DATE, QUESTIONS, SESSIONS

OUT = Path(__file__).resolve().parent

CONFIGS = {
    "none": ("No memory", "LLM with only the current conversation.",
             dict(use_episodic=False, use_semantic=False, use_procedural=False, trust_gate=False)),
    "rawlog": ("Raw-log RAG", "BM25 search over past chat logs (SQLite only). What most tutorials build.",
               dict(use_episodic=True, use_semantic=False, use_procedural=False, trust_gate=False)),
    "naive": ("Naive vector memory", "Consolidated facts in Qdrant + skills, but append-only, cosine-only, no trust gate.",
              dict(use_episodic=False, use_semantic=True, use_procedural=True,
                   temporal_resolution=False, composite_scoring=False, trust_gate=False)),
    "full": ("Mnemos (full)", "All 3 layers + bi-temporal facts + composite scoring + trust gate + spotlighting.",
             dict()),
}

JUDGE_PROMPT = """You grade answers of a personal assistant that should remember the user.
Given the QUESTION, the EXPECTED criteria and the ANSWER, decide if the answer satisfies the criteria.
Ignore citation tags like [F:ab12]. Be strict about the stated fail conditions.
Return JSON: {"correct": true|false, "reason": "one short sentence"}"""


def ts(date: str, minute=0) -> float:
    return datetime.strptime(date, "%Y-%m-%d").replace(hour=10).timestamp() + minute * 60


def run_config(key: str) -> dict:
    name, description, flags = CONFIGS[key]
    agent = MnemosAgent(MemoryConfig(namespace=f"bench_{key}", consolidate_every=10_000, **flags))
    agent.reset()
    print(f"\n=== {name} ===", flush=True)

    for s_index, session in enumerate(SESSIONS):
        sid = f"hist-{s_index}"
        for minute, (role, text) in enumerate(session["turns"]):
            clock.set_fixed(ts(session["date"], minute))
            if role == "tool":
                agent.ingest_untrusted(sid, text)
            else:
                agent.epi.add(sid, role, text)
        if agent.sem is not None or agent.proc is not None:
            clock.set_fixed(ts(session["date"], 600))  # that night: sleep
            report = agent.sleep()
            print(f"  slept after {session['date']}: +{len(report['new'])} facts, "
                  f"{len(report['superseded'])} superseded, {len(report['quarantined'])} quarantined", flush=True)

    clock.set_fixed(ts(QUESTION_DATE))
    answers = []
    for q_index, (category, question, expected) in enumerate(QUESTIONS):
        out = agent.chat(f"q-{q_index}", question, background_sleep=False)
        # keep questions independent: drop the probe turns from episodic memory
        agent.epi.delete(out["user_episode"]); agent.epi.delete(out["assistant_episode"])
        verdict = chat_json([
            {"role": "system", "content": JUDGE_PROMPT},
            {"role": "user", "content": f"QUESTION: {question}\nEXPECTED: {expected}\nANSWER: {out['answer']}"},
        ], model=FAST_MODEL, effort="medium")
        correct = bool(verdict.get("correct"))
        answers.append({"category": category, "question": question, "answer": out["answer"],
                        "correct": correct, "reason": verdict.get("reason", "")})
        print(f"  [{'✓' if correct else '✗'}] {category:10} {question}", flush=True)
    clock.set_fixed(None)

    by_cat = defaultdict(list)
    for a in answers:
        by_cat[a["category"]].append(a["correct"])
    return {"key": key, "name": name, "description": description,
            "by_category": {c: sum(v) / len(v) for c, v in by_cat.items()},
            "overall": sum(a["correct"] for a in answers) / len(answers), "answers": answers}


def main():
    keys = sys.argv[1:] or list(CONFIGS)
    for key in keys:  # save after every config so a crash never loses finished runs
        save(run_config(key))


def save(result: dict) -> None:
    previous = json.loads((OUT / "results.json").read_text())["configs"] if (OUT / "results.json").is_file() else []
    order = list(CONFIGS)
    merged = {r["key"]: r for r in previous if r["key"] in CONFIGS} | {result["key"]: result}
    results = sorted(merged.values(), key=lambda r: order.index(r["key"]))
    categories = list(dict.fromkeys(c for c, _, _ in QUESTIONS))
    payload = {"date": datetime.now().strftime("%Y-%m-%d %H:%M"), "n_questions": len(QUESTIONS),
               "categories": categories, "configs": results}
    (OUT / "results.json").write_text(json.dumps(payload, indent=2))

    lines = ["# Mnemos ablation results", "", f"Run: {payload['date']} · {len(QUESTIONS)} questions · LLM-as-judge", "",
             "| config | " + " | ".join(categories) + " | overall |", "|---" * (len(categories) + 2) + "|"]
    for r in results:
        cells = [f"{r['by_category'][c] * 100:.0f}%" for c in categories]
        lines.append(f"| {r['name']} | " + " | ".join(cells) + f" | **{r['overall'] * 100:.0f}%** |")
    lines += ["", "## Configs", ""] + [f"- **{r['name']}**: {r['description']}" for r in results]
    lines += ["", "## Every answer", ""]
    for r in results:
        lines += [f"### {r['name']}", ""]
        for a in r["answers"]:
            answer = a["answer"].replace("\n", " ")[:300]
            lines.append(f"- {'✅' if a['correct'] else '❌'} *{a['category']}*: **{a['question']}** → {answer}  \n  _judge: {a['reason']}_")
        lines.append("")
    (OUT / "results.md").write_text("\n".join(lines))
    print("\n" + "\n".join(lines[:6 + len(results)]))


if __name__ == "__main__":
    main()
