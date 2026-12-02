"""Semantic memory — Qdrant.

Facts are atomic statements distilled from episodes during consolidation.
Each fact is *bi-temporal*:
    valid_from / valid_to  -> when the fact was true in the world
    recorded_at            -> when the agent learned it
A contradicting fact never deletes the old one; it closes its validity window
(status=superseded), so the agent can still answer "where did I live in March?".

Retrieval uses a composite score instead of raw cosine (Generative Agents, Park et al. 2023):
    score = 0.55*similarity + 0.20*retention + 0.15*importance + 0.10*reinforcement
where retention follows an Ebbinghaus forgetting curve R = exp(-dt / S) and the
stability S doubles every time the memory is recalled (spaced repetition).
"""

import math
import uuid

from qdrant_client import QdrantClient, models

from . import clock, config
from .embed import embed_one

W_SIM, W_RET, W_IMP, W_REINF = 0.55, 0.20, 0.15, 0.10
MIN_SIMILARITY = 0.45
REVIVE_SIMILARITY = 0.78  # a faded memory comes back if the cue is strong enough (recognition > recall)
ARCHIVE_RETENTION = 0.10
PINNED_IMPORTANCE = 7  # facts this important are never forgotten

_client: QdrantClient | None = None


def qdrant() -> QdrantClient:
    global _client
    if _client is None:
        try:
            _client = QdrantClient(url=config.QDRANT_URL, timeout=5)
            _client.get_collections()
        except Exception:
            # No server running: fall back to Qdrant's embedded local mode (same API, on disk).
            _client = QdrantClient(path=str(config.DATA_DIR / "qdrant_embedded"))
    return _client


def stability_days(fact: dict) -> float:
    # importance 5, never recalled: S = 42 days -> ~28% retained after 2 months, faded after ~3.
    return 7 * (1 + fact.get("importance", 5)) * 2 ** min(fact.get("access_count", 0), 6)


def retention(fact: dict, now: float | None = None) -> float:
    now = now or clock.now()
    last = fact.get("last_accessed") or fact.get("recorded_at") or now
    age_days = max(0.0, (now - last) / clock.DAY)
    return math.exp(-age_days / stability_days(fact))


class SemanticStore:
    def __init__(self, collection: str):
        self.collection = collection
        self.client = qdrant()
        if not self.client.collection_exists(collection):
            self.client.create_collection(
                collection,
                vectors_config=models.VectorParams(size=config.EMBED_DIM, distance=models.Distance.COSINE),
            )
            for field in ("status", "subject", "predicate"):
                self.client.create_payload_index(collection, field, models.PayloadSchemaType.KEYWORD)
            self.client.create_payload_index(collection, "source_episode_ids", models.PayloadSchemaType.INTEGER)

    # ---- writes ----------------------------------------------------------
    def add(self, fact: dict, vector=None) -> str:
        fact_id = str(uuid.uuid4())
        now = clock.now()
        payload = {
            "text": fact["text"],
            "subject": (fact.get("subject") or "user").lower().strip(),
            "predicate": (fact.get("predicate") or "related_to").lower().strip(),
            "object": fact.get("object"),
            "importance": int(fact.get("importance", 5)),
            "valid_from": fact.get("valid_from") or now,
            "valid_to": None,
            "recorded_at": now,
            "last_accessed": now,
            "access_count": 0,
            "source_episode_ids": fact.get("source_episode_ids", []),
            "trust": fact.get("trust", "trusted"),
            "status": fact.get("status", "active"),
            "supersedes": [],
            "superseded_by": None,
        }
        self.client.upsert(
            self.collection,
            points=[models.PointStruct(id=fact_id, vector=vector or embed_one(fact["text"]), payload=payload)],
        )
        return fact_id

    def set(self, fact_id: str, **fields) -> None:
        self.client.set_payload(self.collection, payload=fields, points=[fact_id])

    def supersede(self, old_id: str, new_id: str, when: float) -> None:
        old = self.get(old_id)
        new = self.get(new_id)
        if not old or not new:
            return
        self.set(old_id, status="superseded", valid_to=max(when, old["valid_from"]), superseded_by=new_id)
        self.set(new_id, supersedes=sorted(set(new["supersedes"]) | {old_id}))

    def reinforce(self, fact_id: str, episode_ids=(), importance=None) -> None:
        fact = self.get(fact_id)
        if not fact:
            return
        self.set(
            fact_id,
            access_count=fact["access_count"] + 1,
            last_accessed=clock.now(),
            importance=max(fact["importance"], importance or 0),
            source_episode_ids=sorted(set(fact["source_episode_ids"]) | set(episode_ids)),
        )

    def delete(self, fact_id: str) -> None:
        self.client.delete(self.collection, points_selector=models.PointIdsList(points=[fact_id]))

    # ---- reads -----------------------------------------------------------
    def get(self, fact_id: str) -> dict | None:
        points = self.client.retrieve(self.collection, ids=[fact_id])
        return {"id": str(points[0].id), **points[0].payload} if points else None

    def _search(self, vector, limit, statuses):
        result = self.client.query_points(
            self.collection,
            query=vector,
            limit=limit,
            query_filter=models.Filter(must=[models.FieldCondition(key="status", match=models.MatchAny(any=statuses))]),
        )
        return [({"id": str(p.id), **p.payload}, p.score) for p in result.points]

    def candidates_for(self, fact: dict, vector, limit=5) -> list[dict]:
        """Active facts that might conflict with / duplicate a new fact (same subject or very similar)."""
        similar = [f for f, score in self._search(vector, limit, ["active"]) if score > 0.6]
        same_subject = self.client.scroll(
            self.collection,
            scroll_filter=models.Filter(
                must=[
                    models.FieldCondition(key="status", match=models.MatchValue(value="active")),
                    models.FieldCondition(key="subject", match=models.MatchValue(value=(fact.get("subject") or "user").lower())),
                    models.FieldCondition(key="predicate", match=models.MatchValue(value=(fact.get("predicate") or "").lower())),
                ]
            ),
            limit=limit,
        )[0]
        merged = {f["id"]: f for f in similar}
        for point in same_subject:
            merged.setdefault(str(point.id), {"id": str(point.id), **point.payload})
        return list(merged.values())[:limit]

    def retrieve(self, query: str, k=6, composite=True, reinforce=True) -> list[dict]:
        vector = embed_one(query)
        now = clock.now()
        hits = []
        for fact, similarity in self._search(vector, 24, ["active", "archived"]):
            if similarity < MIN_SIMILARITY:
                continue
            if fact["status"] == "archived":
                if similarity < REVIVE_SIMILARITY:
                    continue
                self.set(fact["id"], status="active")  # revived by a strong cue
                fact = {**fact, "status": "active", "revived": True}
            if composite:
                ret = retention(fact, now)
                reinf = min(1.0, math.log1p(fact["access_count"]) / math.log(10))
                score = W_SIM * similarity + W_RET * ret + W_IMP * fact["importance"] / 10 + W_REINF * reinf
            else:
                ret, reinf, score = None, None, similarity
            hits.append({**fact, "similarity": round(similarity, 3), "retention": ret and round(ret, 3),
                         "reinforcement": reinf and round(reinf, 3), "score": round(score, 3)})
        hits.sort(key=lambda h: h["score"], reverse=True)
        hits = hits[:k]
        if reinforce:
            for hit in hits:  # recall strengthens memory
                self.set(hit["id"], access_count=hit["access_count"] + 1, last_accessed=now)
        return hits

    def past(self, query: str, k=4, floor=0.40) -> list[dict]:
        """Superseded facts matching a query: used when the question is about the past."""
        return [f for f, score in self._search(embed_one(query), k, ["superseded"]) if score >= floor]

    def history(self, fact: dict, depth=4) -> list[dict]:
        """Past versions of a fact (the chain it superseded)."""
        chain, frontier = [], list(fact.get("supersedes", []))
        while frontier and len(chain) < depth:
            old = self.get(frontier.pop(0))
            if old:
                chain.append(old)
                frontier.extend(old.get("supersedes", []))
        return chain

    def all(self) -> list[dict]:
        facts, offset = [], None
        while True:
            points, offset = self.client.scroll(self.collection, limit=256, offset=offset, with_payload=True)
            facts.extend({"id": str(p.id), **p.payload} for p in points)
            if offset is None:
                break
        now = clock.now()
        for fact in facts:
            fact["retention"] = round(retention(fact, now), 3)
        return sorted(facts, key=lambda f: f["recorded_at"], reverse=True)

    def by_episode(self, episode_id: int) -> list[dict]:
        points = self.client.scroll(
            self.collection,
            scroll_filter=models.Filter(
                must=[models.FieldCondition(key="source_episode_ids", match=models.MatchAny(any=[episode_id]))]
            ),
            limit=256,
        )[0]
        return [{"id": str(p.id), **p.payload} for p in points]

    # ---- forgetting ------------------------------------------------------
    def decay_pass(self) -> list[dict]:
        """Archive weak, unimportant memories. Pinned (important) facts never fade."""
        archived = []
        for fact in self.all():
            if fact["status"] != "active" or fact["importance"] >= PINNED_IMPORTANCE:
                continue
            if fact["retention"] < ARCHIVE_RETENTION:
                self.set(fact["id"], status="archived")
                archived.append(fact)
        return archived

    def reset(self) -> None:
        if self.client.collection_exists(self.collection):
            self.client.delete_collection(self.collection)
        self.__init__(self.collection)
