"""
Storage for the General Awareness (Current Affairs) module.

Everything GA-related — PDF metadata, extracted text chunks, extracted images,
highlights, bookmarks, saved AI answers, and the original PDF/image bytes
(GridFS) — lives in one database handle, `ga_db()`.

Original PDFs are large (a monthly CA compilation is often 10-40 MB), so like
Notes this module can run on its own MongoDB deployment: set GA_MONGO_URL (and
optionally GA_MONGO_DB) to a separate free cluster and the main database's
storage quota is untouched. Unset, it falls back to the main database — same
code, same collections.

Files are never public. They are served only through /api/ga endpoints that
check ownership; <img>/<a download> tags (which cannot send an Authorization
header) carry a short-lived, scope-limited media token instead — see
`create_media_token`. That token deliberately has no "id" claim, so it can
never be replayed as a login token against deps.current_user.
"""
import os
from datetime import datetime, timedelta, timezone

from jose import JWTError, jwt
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorGridFSBucket

from auth_utils import SECRET, ALGO
from db_mongo import mdb

GA_MONGO_URL = os.getenv("GA_MONGO_URL", "")
GA_DB_NAME = os.getenv("GA_MONGO_DB", "devquiz_ga")

MEDIA_TOKEN_SCOPE = "ga-media"
MEDIA_TOKEN_MINUTES = 120

_ga_client: AsyncIOMotorClient | None = None


def ga_db():
    global _ga_client
    if GA_MONGO_URL:
        if _ga_client is None:
            _ga_client = AsyncIOMotorClient(GA_MONGO_URL, tz_aware=True)
        return _ga_client[GA_DB_NAME]
    return mdb()


def col_ga_pdfs():        return ga_db()["ga_pdfs"]
def col_ga_chunks():      return ga_db()["ga_chunks"]
def col_ga_pages():       return ga_db()["ga_pages"]
def col_ga_records():     return ga_db()["ga_records"]
def col_ga_images():      return ga_db()["ga_images"]
def col_ga_highlights():  return ga_db()["ga_highlights"]
def col_ga_bookmarks():   return ga_db()["ga_bookmarks"]
def col_ga_ai_saved():    return ga_db()["ga_ai_saved"]


def ga_bucket() -> AsyncIOMotorGridFSBucket:
    return AsyncIOMotorGridFSBucket(ga_db(), bucket_name="ga_files")


async def ensure_ga_indexes():
    db = ga_db()
    await db["ga_pdfs"].create_index([("userId", 1), ("year", -1), ("month", -1), ("startDate", -1)])
    await db["ga_pdfs"].create_index([("userId", 1), ("source", 1), ("type", 1), ("startDate", 1), ("endDate", 1)])
    await db["ga_pdfs"].create_index([("userId", 1), ("sha256", 1)])
    # Compound text index: every query is scoped by userId (equality), which a
    # text-index prefix requires. Retrieval for the AI assistant and full-text
    # search both run on this.
    await db["ga_chunks"].create_index(
        [("userId", 1), ("text", "text"), ("heading", "text")],
        weights={"heading": 3, "text": 1},
        name="ga_chunks_text",
        default_language="english",
    )
    await db["ga_chunks"].create_index([("pdfId", 1), ("page", 1), ("seq", 1)])
    await db["ga_pages"].create_index([("pdfId", 1), ("page", 1)], unique=True)
    await db["ga_records"].create_index([("pdfId", 1), ("page", 1), ("seq", 1)], unique=True)
    await db["ga_records"].create_index([("userId", 1), ("year", -1), ("month", -1), ("category", 1)])
    await db["ga_records"].create_index([("userId", 1), ("title", "text"), ("searchText", "text")],
                                        weights={"title": 3, "searchText": 1}, name="ga_records_text",
                                        default_language="english")
    await db["ga_images"].create_index([("pdfId", 1), ("page", 1)])
    await db["ga_highlights"].create_index([("userId", 1), ("createdAt", -1)])
    await db["ga_highlights"].create_index([("pdfId", 1), ("page", 1)])
    await db["ga_bookmarks"].create_index([("userId", 1), ("pdfId", 1), ("page", 1)], unique=True)
    await db["ga_ai_saved"].create_index([("userId", 1), ("createdAt", -1)])
    if GA_MONGO_URL:
        print(f"✅ General Awareness using separate MongoDB ({GA_DB_NAME}).")


def create_media_token(user_id: str) -> tuple[str, datetime]:
    exp = datetime.now(timezone.utc) + timedelta(minutes=MEDIA_TOKEN_MINUTES)
    token = jwt.encode({"uid": str(user_id), "scope": MEDIA_TOKEN_SCOPE, "exp": exp}, SECRET, algorithm=ALGO)
    return token, exp


def decode_media_token(token: str) -> str | None:
    """Returns the user id, or None for a bad/expired/wrong-scope token."""
    try:
        payload = jwt.decode(token, SECRET, algorithms=[ALGO])
    except JWTError:
        return None
    if payload.get("scope") != MEDIA_TOKEN_SCOPE or not payload.get("uid"):
        return None
    return str(payload["uid"])
