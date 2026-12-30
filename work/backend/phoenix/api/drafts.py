"""Unsaved work of the signed-in person. There is no way to name another account's draft."""
import json

from fastapi import APIRouter
from pydantic import BaseModel

from .. import drafts
from ..database import engine
from ..domain.access import can
from ..domain.ai_drafts import draft_of
from ..errors import Conflict, NotFound, Refused
from .http import Session, read

router = APIRouter(tags=["Private drafts"])
KINDS = {"contact": {"new"}}  # what may be kept, so nobody can fill the table with invented names. An update belongs to a real ticket.


class Draft(BaseModel):
    body: dict


def _known(session, kind, ref):
    if ref in KINDS.get(kind, ()):
        return
    if kind in ("ticket", "reply") and read(session, lambda ctx: can(ctx.ws, ctx.user, "read") and ctx.ws.tickets.get(ref) is not None):
        return
    if kind == "call" and read(session, lambda ctx: can(ctx.ws, ctx.user, "work") and ctx.ws.calls.get(ref) is not None):
        return
    if kind == "ai-draft" and read(session, lambda ctx: bool(draft_of(ctx.ws, ctx.user, ref))):
        return
    raise NotFound("Draft not found.")


@router.get("/drafts/{kind}/{ref}")
def load(kind: str, ref: str, session=Session):
    _known(session, kind, ref)
    with engine().begin() as conn:
        return drafts.settle(conn, session["user_id"], kind, ref) or {"body": None}


@router.put("/drafts/{kind}/{ref}")
def keep(kind: str, ref: str, draft: Draft, session=Session):
    _known(session, kind, ref)
    if len(json.dumps(draft.body, ensure_ascii=False)) > drafts.LIMIT:
        raise Refused("This draft is too long to keep. Shorten the details before leaving this screen.")
    with engine().begin() as conn:
        drafts.keep(conn, session["user_id"], kind, ref, draft.body)
        # Asked after the store: whoever changes what the box belongs to waits for this row, or is already seen here.
        if kind == "reply" and str(draft.body.get("origin") or "") != drafts.origin(conn, session["user_id"], ref):
            if not drafts.leftover(conn, session["user_id"], kind, ref, draft.body):
                raise Conflict("This reply box was changed in another window, so these words are no longer saved. Copy them before you open the conversation again.")
    return {"kept": True}


@router.delete("/drafts/{kind}/{ref}")
def discard(kind: str, ref: str, saved: str | None = None, rev: int | None = None, session=Session):
    _known(session, kind, ref)
    with engine().begin() as conn:
        drafts.discard(conn, session["user_id"], kind, ref, saved_as=saved, rev=rev)
    return {"kept": False}
