"""Settings and per-agent memory configuration (also used for ablations)."""

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("MNEMOS_DATA_DIR", ROOT / "data"))   # on Fly.io this is the mounted volume
DATA_DIR.mkdir(parents=True, exist_ok=True)
MODEL_DIR = Path(os.getenv("MNEMOS_MODEL_DIR", DATA_DIR / "models"))  # baked into the Docker image at build time

# Public demo mode (the Fly.io deployment): per-browser memory isolation, rate limits, length caps.
PUBLIC_DEMO = os.getenv("MNEMOS_PUBLIC", "0") == "1"
MAX_MESSAGE_CHARS = int(os.getenv("MNEMOS_MAX_MESSAGE_CHARS", "1000"))
RATE_PER_5MIN = int(os.getenv("MNEMOS_RATE_PER_5MIN", "15"))   # LLM-spending requests per IP
RATE_PER_DAY = int(os.getenv("MNEMOS_RATE_PER_DAY", "100"))
GLOBAL_PER_DAY = int(os.getenv("MNEMOS_GLOBAL_PER_DAY", "1500"))  # protects the Groq quota as a whole
MAX_PROFILES_PER_BROWSER = 3
MAX_PROFILES_TOTAL = int(os.getenv("MNEMOS_MAX_PROFILES", "500"))
KEY_FILE = ROOT / ".groq_api_key"

MAIN_MODEL = os.getenv("MNEMOS_MODEL", "openai/gpt-oss-120b")
FAST_MODEL = os.getenv("MNEMOS_FAST_MODEL", "openai/gpt-oss-20b")
GUARD_MODEL = os.getenv("MNEMOS_GUARD_MODEL", "meta-llama/llama-prompt-guard-2-86m")

QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
EMBED_MODEL = "BAAI/bge-small-en-v1.5"
EMBED_DIM = 384


def groq_key() -> str:
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key and KEY_FILE.is_file():
        key = KEY_FILE.read_text(encoding="utf-8").strip()
    if not key:
        raise RuntimeError("Set GROQ_API_KEY or create .groq_api_key in the project folder.")
    return key


@dataclass
class MemoryConfig:
    """Every switch here is one row of the ablation table in eval/benchmark.py."""

    namespace: str = "default"
    use_episodic: bool = True          # SQLite raw log + FTS5 recall
    use_semantic: bool = True          # Qdrant facts (filled by consolidation)
    use_procedural: bool = True        # MongoDB skills
    temporal_resolution: bool = True   # bi-temporal facts + contradiction handling
    composite_scoring: bool = True     # similarity + recency decay + importance + reinforcement
    trust_gate: bool = True            # quarantine facts that come from untrusted sources
    consolidate_every: int = 4         # user turns between automatic "sleep" cycles

    @property
    def sqlite_path(self) -> Path:
        return DATA_DIR / f"episodic_{self.namespace}.db"

    @property
    def qdrant_collection(self) -> str:
        return f"mnemos_{self.namespace}_facts"

    @property
    def mongo_db(self) -> str:
        return f"mnemos_{self.namespace}"
