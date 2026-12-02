"""Local embeddings (no API cost): bge-small via fastembed / ONNX."""

import math
import threading

from fastembed import TextEmbedding

from . import config

_model: TextEmbedding | None = None
_lock = threading.Lock()


def _get() -> TextEmbedding:
    global _model
    with _lock:
        if _model is None:
            _model = TextEmbedding(config.EMBED_MODEL, cache_dir=str(config.DATA_DIR / "models"))
    return _model


def embed(texts: list[str]) -> list[list[float]]:
    return [vector.tolist() for vector in _get().embed(texts)]


def embed_one(text: str) -> list[float]:
    return embed([text])[0]


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norm if norm else 0.0
