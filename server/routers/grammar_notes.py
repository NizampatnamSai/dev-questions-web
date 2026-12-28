"""English Rules notes — pasted reading notes on the Grammar Words page.

The client keeps every note on the device first (so the notes can be read and
edited offline and without signing in) and calls POST /sync whenever it is
signed in and online. Sync is last-write-wins per note:

* The client sends every note it holds, including deletions (tombstones), each
  with its own client-generated `id` and `updatedAt` (epoch milliseconds, set
  by the device that made the change).
* For each one, the server keeps whichever copy has the newer `updatedAt`.
* The server answers with every note the user has, so the device ends up with
  edits made on the user's other devices.

Tombstones are kept for TOMBSTONE_DAYS so a deletion reaches the user's other
devices, then pruned.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from db_mongo import mdb
from deps import current_user

router = APIRouter()

MAX_NOTES = 500
MAX_TITLE = 200
MAX_TEXT = 200_000
MAX_HIGHLIGHTS = 3000
TOMBSTONE_DAYS = 60
COLORS = {"yellow", "green", "pink", "blue"}


def col_grammar_notes():
    return mdb()["grammar_notes"]



class HighlightIn(BaseModel):
    start: int = Field(ge=0)
    end: int = Field(ge=0)
    color: str = "yellow"

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return v if v in COLORS else "yellow"


class NoteIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    title: str = Field(default="", max_length=MAX_TITLE)
    text: str = Field(default="", max_length=MAX_TEXT)
    highlights: list[HighlightIn] = Field(default_factory=list, max_length=MAX_HIGHLIGHTS)
    createdAt: int = Field(default=0, ge=0)
    updatedAt: int = Field(ge=0)
    deleted: bool = False


class SyncBody(BaseModel):
    notes: list[NoteIn] = Field(default_factory=list, max_length=MAX_NOTES * 2)


def _out(doc: dict) -> dict:
    return {
        "id": doc["clientId"],
        "title": doc.get("title", ""),
        "text": doc.get("text", ""),
        "highlights": doc.get("highlights", []),
        "createdAt": doc.get("createdAt", 0),
        "updatedAt": doc.get("updatedAt", 0),
        "deleted": bool(doc.get("deleted")),
    }


@router.post("/sync")
async def sync(body: SyncBody, user=Depends(current_user)):
    col = col_grammar_notes()
    uid = user["id"]

    live = await col.count_documents({"userId": uid, "deleted": {"$ne": True}})
    for n in body.notes:
        existing = await col.find_one({"userId": uid, "clientId": n.id}, {"updatedAt": 1, "deleted": 1})
        if existing and existing.get("updatedAt", 0) >= n.updatedAt:
            continue  # the server already has this change or a newer one
        is_new_live = not n.deleted and (not existing or existing.get("deleted"))
        if is_new_live and live >= MAX_NOTES:
            raise HTTPException(400, f"You can keep up to {MAX_NOTES} notes — delete some first.")
        text = "" if n.deleted else n.text
        highlights = [] if n.deleted else [
            h.model_dump() for h in n.highlights if h.end > h.start and h.end <= len(text)
        ]
        await col.update_one(
            {"userId": uid, "clientId": n.id},
            {"$set": {
                "title": "" if n.deleted else n.title.strip(),
                "text": text,
                "highlights": highlights,
                "createdAt": n.createdAt or n.updatedAt,
                "updatedAt": n.updatedAt,
                "deleted": n.deleted,
                "syncedAt": datetime.now(timezone.utc),
            }},
            upsert=True,
        )
        if is_new_live:
            live += 1
        elif n.deleted and existing and not existing.get("deleted"):
            live -= 1

    cutoff_ms = int((datetime.now(timezone.utc) - timedelta(days=TOMBSTONE_DAYS)).timestamp() * 1000)
    await col.delete_many({"userId": uid, "deleted": True, "updatedAt": {"$lt": cutoff_ms}})

    docs = await col.find({"userId": uid}).sort("updatedAt", -1).to_list(MAX_NOTES * 2)
    return {"notes": [_out(d) for d in docs]}
