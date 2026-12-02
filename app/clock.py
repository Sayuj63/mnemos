"""A controllable clock so we can demo forgetting (time warp) and replay dated benchmark sessions."""

import time
from datetime import datetime

_offset = 0.0
_fixed: float | None = None

DAY = 86400.0


def now() -> float:
    return _fixed if _fixed is not None else time.time() + _offset


def warp(days: float) -> None:
    global _offset
    _offset += days * DAY


def set_fixed(ts: float | None) -> None:
    global _fixed
    _fixed = ts


def offset_days() -> float:
    return _offset / DAY


def fmt(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d") if ts else None


def parse_date(text: str | None) -> float | None:
    if not text:
        return None
    for pattern in ("%Y-%m-%d", "%Y-%m", "%Y"):
        try:
            return datetime.strptime(str(text)[: len(pattern) + 2].strip(), pattern).timestamp()
        except ValueError:
            continue
    return None
