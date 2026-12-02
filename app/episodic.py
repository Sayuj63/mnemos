"""Episodic memory — SQLite.

Every turn is stored verbatim with time, source and trust level. FTS5 gives BM25
keyword recall over the whole history. Episodes are the *ground truth*: semantic
facts and procedures always point back here (provenance).
"""

import json
import re
import sqlite3
from contextlib import contextmanager

from . import clock

SCHEMA = """
CREATE TABLE IF NOT EXISTS episodes(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,                 -- user | assistant | tool
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'chat', -- chat | web
    trust TEXT NOT NULL DEFAULT 'trusted',
    guard_score REAL,
    ts REAL NOT NULL,
    consolidated INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS episodes_fts USING fts5(content, content='episodes', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS episodes_ai AFTER INSERT ON episodes BEGIN
    INSERT INTO episodes_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS episodes_ad AFTER DELETE ON episodes BEGIN
    INSERT INTO episodes_fts(episodes_fts, rowid, content) VALUES ('delete', old.id, old.content);
END;
CREATE TABLE IF NOT EXISTS events(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    cycle INTEGER,
    kind TEXT NOT NULL,
    detail TEXT NOT NULL
);
"""

STOPWORDS = set(
    "a an the is are was were be been i me my mine you your we our it its of to in on at for with and or "
    "what which who whom when where why how do does did can could should would will shall this that these "
    "those there here now then than so if not no yes please tell about from as by am have has had".split()
)


class EpisodicStore:
    def __init__(self, path):
        self.path = str(path)
        with self._conn() as conn:
            conn.executescript(SCHEMA)

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.path, timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def add(self, session_id, role, content, source="chat", trust="trusted", guard_score=None, ts=None) -> int:
        with self._conn() as conn:
            cur = conn.execute(
                "INSERT INTO episodes(session_id, role, content, source, trust, guard_score, ts) VALUES (?,?,?,?,?,?,?)",
                (session_id, role, content, source, trust, guard_score, ts or clock.now()),
            )
            return cur.lastrowid

    def recent(self, session_id, k=10) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM episodes WHERE session_id=? ORDER BY id DESC LIMIT ?", (session_id, k)
            ).fetchall()
        return [dict(row) for row in reversed(rows)]

    def search(self, query, k=4, exclude_session=None) -> list[dict]:
        terms = [t for t in re.findall(r"\w+", query.lower()) if t not in STOPWORDS and len(t) > 2]
        if not terms:
            return []
        match = " OR ".join(f'"{t}"' for t in terms)
        sql = (
            "SELECT e.*, bm25(episodes_fts) AS rank FROM episodes_fts JOIN episodes e ON e.id = episodes_fts.rowid "
            "WHERE episodes_fts MATCH ? AND e.role != 'assistant'"
        )
        params: list = [match]
        if exclude_session:
            sql += " AND e.session_id != ?"
            params.append(exclude_session)
        sql += " ORDER BY rank LIMIT ?"
        params.append(k)
        with self._conn() as conn:
            return [dict(row) for row in conn.execute(sql, params).fetchall()]

    def get(self, ids) -> list[dict]:
        ids = list(ids)
        if not ids:
            return []
        with self._conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM episodes WHERE id IN ({','.join('?' * len(ids))}) ORDER BY id", ids
            ).fetchall()
        return [dict(row) for row in rows]

    def unconsolidated(self, limit=40) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM episodes WHERE consolidated=0 ORDER BY id LIMIT ?", (limit,)
            ).fetchall()
        return [dict(row) for row in rows]

    def mark_consolidated(self, ids) -> None:
        ids = list(ids)
        if ids:
            with self._conn() as conn:
                conn.execute(f"UPDATE episodes SET consolidated=1 WHERE id IN ({','.join('?' * len(ids))})", ids)

    def delete(self, episode_id) -> bool:
        with self._conn() as conn:
            return conn.execute("DELETE FROM episodes WHERE id=?", (episode_id,)).rowcount > 0

    def all(self, limit=200) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM episodes ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(row) for row in rows]

    def count(self) -> dict:
        with self._conn() as conn:
            total = conn.execute("SELECT COUNT(*) FROM episodes").fetchone()[0]
            pending = conn.execute("SELECT COUNT(*) FROM episodes WHERE consolidated=0").fetchone()[0]
        return {"total": total, "pending": pending}

    # ---- dream log -------------------------------------------------------
    def log_event(self, kind, detail, cycle=None) -> None:
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO events(ts, cycle, kind, detail) VALUES (?,?,?,?)",
                (clock.now(), cycle, kind, json.dumps(detail)),
            )

    def events(self, limit=80) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM events ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [{**dict(row), "detail": json.loads(row["detail"])} for row in rows]

    def next_cycle(self) -> int:
        with self._conn() as conn:
            value = conn.execute("SELECT MAX(cycle) FROM events").fetchone()[0]
        return (value or 0) + 1

    def reset(self) -> None:
        with self._conn() as conn:
            conn.executescript(
                "DROP TABLE IF EXISTS episodes_fts; DROP TABLE IF EXISTS episodes; DROP TABLE IF EXISTS events;"
                "DROP TRIGGER IF EXISTS episodes_ai; DROP TRIGGER IF EXISTS episodes_ad;"
            )
            conn.executescript(SCHEMA)
