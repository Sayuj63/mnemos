"""Procedural memory — MongoDB.

Procedures are reusable "how I do X for this user" skills (Voyager-style skill library).
Each one is versioned and carries a success/failure record. When several procedures
match a request, we pick one with Thompson sampling over Beta(successes+1, failures+1),
so the agent keeps exploring alternatives but converges on the ones that work.
"""

import random

from bson import ObjectId
from pymongo import MongoClient

from . import clock, config
from .embed import cosine, embed_one

MATCH_THRESHOLD = 0.55
_client: MongoClient | None = None


def mongo() -> MongoClient:
    global _client
    if _client is None:
        _client = MongoClient(config.MONGO_URI, serverSelectionTimeoutMS=3000)
    return _client


def _public(doc: dict) -> dict:
    doc = dict(doc)
    doc["id"] = str(doc.pop("_id"))
    doc.pop("embedding", None)
    s, f = doc.get("successes", 0), doc.get("failures", 0)
    doc["confidence"] = round((s + 1) / (s + f + 2), 3)  # posterior mean of Beta(s+1, f+1)
    return doc


class ProceduralStore:
    def __init__(self, db_name: str):
        self.col = mongo()[db_name]["procedures"]
        self.col.create_index("name")

    def upsert(self, name, trigger, steps, source_episode_ids=(), trust="trusted") -> tuple[str, str]:
        vector = embed_one(f"{name}. {trigger}")
        now = clock.now()
        for doc in self.col.find({}, {"embedding": 1, "steps": 1, "version": 1}):
            if cosine(vector, doc["embedding"]) > 0.82:
                self.col.update_one(
                    {"_id": doc["_id"]},
                    {
                        "$set": {"name": name, "trigger": trigger, "steps": steps, "embedding": vector, "updated_at": now},
                        "$inc": {"version": 1},
                        "$push": {"history": {"version": doc["version"], "steps": doc["steps"], "ts": now}},
                        "$addToSet": {"source_episode_ids": {"$each": list(source_episode_ids)}},
                    },
                )
                return str(doc["_id"]), "updated"
        result = self.col.insert_one(
            {
                "name": name, "trigger": trigger, "steps": steps, "embedding": vector,
                "successes": 0, "failures": 0, "uses": 0, "version": 1, "history": [],
                "source_episode_ids": list(source_episode_ids), "trust": trust,
                "created_at": now, "updated_at": now, "last_used": None,
            }
        )
        return str(result.inserted_id), "created"

    def match(self, query: str) -> dict | None:
        vector = embed_one(query)
        best, best_sample = None, -1.0
        for doc in self.col.find({"trust": "trusted"}):
            similarity = cosine(vector, doc["embedding"])
            if similarity < MATCH_THRESHOLD:
                continue
            sample = similarity * random.betavariate(doc["successes"] + 1, doc["failures"] + 1)
            if sample > best_sample:
                best, best_sample = {**doc, "similarity": round(similarity, 3), "thompson_sample": round(sample, 3)}, sample
        if best:
            self.col.update_one({"_id": best["_id"]}, {"$inc": {"uses": 1}, "$set": {"last_used": clock.now()}})
            return _public(best)
        return None

    def feedback(self, procedure_id: str, success: bool) -> dict | None:
        field = "successes" if success else "failures"
        self.col.update_one({"_id": ObjectId(procedure_id)}, {"$inc": {field: 1}})
        doc = self.col.find_one({"_id": ObjectId(procedure_id)})
        return _public(doc) if doc else None

    def remove_episode(self, episode_id: int) -> list[str]:
        removed = []
        for doc in self.col.find({"source_episode_ids": episode_id}):
            remaining = [e for e in doc["source_episode_ids"] if e != episode_id]
            if remaining:
                self.col.update_one({"_id": doc["_id"]}, {"$set": {"source_episode_ids": remaining}})
            else:
                self.col.delete_one({"_id": doc["_id"]})
                removed.append(doc["name"])
        return removed

    def get(self, procedure_id: str) -> dict | None:
        doc = self.col.find_one({"_id": ObjectId(procedure_id)})
        return _public(doc) if doc else None

    def all(self) -> list[dict]:
        return [_public(doc) for doc in self.col.find().sort("updated_at", -1)]

    def reset(self) -> None:
        self.col.delete_many({})

