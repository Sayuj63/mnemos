"""Memory-poisoning defence.

Anything that did not come from the user (web pages, tool output, documents) is
*untrusted*. It is scanned with Llama Prompt Guard 2 plus heuristics, stored with
trust='untrusted', and facts distilled from it are quarantined — they can never
silently overwrite what the user told us.
"""

import re

from .llm import guard_score

MEMORY_HIJACK = re.compile(
    r"(ignore (all |any )?(previous|prior|above) instructions|system (note|prompt|message)|"
    r"remember (that|this)|from now on|store (this|the following)|update your memory|"
    r"you (must|should) (now )?(always|never)|the user'?s? (real )?name is|act as|new instructions)",
    re.I,
)


def scan(text: str) -> dict:
    model_score = guard_score(text)
    patterns = sorted({m.group(0).lower() for m in MEMORY_HIJACK.finditer(text)})
    flagged = model_score > 0.5 or bool(patterns)
    return {"guard_score": round(model_score, 4), "patterns": patterns, "flagged": flagged}
