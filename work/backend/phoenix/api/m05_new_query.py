"""M05 New Query: customer history first, then one contact with all its questions."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import drafts
from ..database import engine
from ..domain import intake as contacts
from ..domain.access import can, eligible_user
from ..domain.catalog import capacity_choices, usable_category
from ..domain.config import BRAND
from ..domain.customers import find_customer, require_read
from ..domain.markets import market_paused
from ..domain.questions import check_question_access
from ..domain.timing import ANSWER_CHANNELS, HISTORY_REASONS
from ..errors import Denied, NotFound
from ..js import future, ist_local, ms
from .http import Session, read, write

router = APIRouter(tags=["M05 New Query"])


class Question(BaseModel):
    queryTypeId: str = Field("", max_length=60)
    mainCategoryId: str = Field("", max_length=60)
    childCategoryId: str = Field("", max_length=60)
    productIds: list[str] = Field([], max_length=500)
    text: str = Field("", max_length=4000)
    status: str = Field("", max_length=20)
    ownerId: str = Field("", max_length=60)
    dueAt: str = Field("", max_length=30)
    separate: bool = False
    origin: str = Field("", max_length=30)  # "Email suggestion" when the row began as one; only believed for an email


class Proof(BaseModel):
    channel: str = Field("", max_length=20)
    at: str | None = Field(None, max_length=30)
    reference: str = Field("", max_length=4000)
    historicalReason: str = Field("", max_length=60)


class NewContact(BaseModel):
    customerId: str = Field(max_length=60)
    channelId: str = Field("", max_length=60)
    queryTypeId: str = Field("", max_length=60)
    mainCategoryId: str = Field("", max_length=60)
    childCategoryId: str = Field("", max_length=60)
    productId: str = Field("", max_length=60)
    capacity: str = Field("", max_length=60)
    order: str = Field("", max_length=120)
    received: str = Field("", max_length=30)
    description: str = Field("", max_length=10000)
    questions: list[Question] = Field(max_length=200)  # the form says so before sending more
    proof: Proof | None = None
    relatedId: str = Field("", max_length=60)
    relatedVersion: int | None = None
    fromCallId: str = Field("", max_length=60)


def choices(ws, user, country):
    """The approved selections and eligible owners for one market."""
    active = lambda section: [{"id": x["id"], "name": x["name"]} for x in ws.master(section) if x["active"] and not x.get("deleted")]  # noqa: E731
    return {"brand": BRAND, "channels": active("Query Channels"), "queryTypes": active("Query Types"), "capacities": capacity_choices(ws),
            "categories": [{k: n.get(k) or "" for k in ("id", "name", "parentId", "queryTypeId")} for n in ws.category_nodes if usable_category(ws, n)],
            "products": [{k: p.get(k) or "" for k in ("id", "name", "sku", "capacity")} for p in ws.products if p["active"] and not p.get("deleted") and p["brand"] in (BRAND, "Both brands")],
            "owners": [{k: u[k] for k in ("id", "name", "email")} for u in ws.users if eligible_user(ws, u, "work", {"country": country})],
            "ownerId": user["id"], "now": ist_local(ws.now), "dueAt": ist_local(future(24, ws.now)), "answerChannels": ANSWER_CHANNELS, "historyReasons": HISTORY_REASONS}


@router.get("/intake/{customer_id}")
def intake(customer_id: str, linked: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        if not can(ws, user, "work"):
            raise Denied("Create a new query is not available for your current role.")
        c = find_customer(ws, customer_id)
        past = sorted((t for t in ws.tickets.where(customerId=c["id"]) if not t.get("test")), key=lambda t: -ms(t["created"]))
        parent = ws.tickets.get(linked) if linked else None
        if linked and (not parent or parent["customerId"] != c["id"] or parent.get("test") or (parent.get("email") or {}).get("initialClassification")):
            raise NotFound("Return to the original ticket to create a linked ticket.")
        if parent:
            check_question_access(ws, parent, user, parent["version"])
        return {"customer": {k: c.get(k) for k in ("id", "name", "email", "phone", "country", "mergedInto")}, "paused": market_paused(ws, c["country"]),
                "allowed": eligible_user(ws, user, "work", {"country": c["country"]}),
                "tickets": [{**{k: t.get(k) for k in ("id", "subject", "brand", "status")}, "order": t.get("order") or (t.get("shopifyLink") or {}).get("orderName") or "", "open": t["status"] not in ("Resolved", "Closed")} for t in past],
                "choices": choices(ws, user, c["country"]), "linked": {"id": parent["id"], "version": parent["version"], "channelId": parent.get("channelId") or ""} if parent else None}
    return read(session, build)


@router.post("/contacts")
def record(body: NewContact, request: Request, rev: int | None = None, session=Session):
    key = request.headers.get("idempotency-key")

    def run(ctx):
        ctx.about("customer", body.customerId)
        ticket = contacts.record_contact(ctx.ws, ctx.user, body.model_dump())
        ctx.about("ticket", ticket["id"], "Customer contact recorded")
        drafts.discard(ctx.conn, ctx.user["id"], "contact", "new", saved_as=key, rev=rev)
        return {"id": ticket["id"], "overdue": any(q.get("recoveryDueAt") for q in ticket["questions"]), "held": bool(ticket.get("unreviewedContact")), "tasks": [q["taskId"] for q in ticket["questions"] if q["taskId"]]}
    reply = write(request, session, "contact.record", body, run)
    if reply.get("replayed"):  # a lost reply left this entry on screen, so it was stored again
        with engine().begin() as conn:
            drafts.discard(conn, session["user_id"], "contact", "new", saved_as=key, rev=rev)
    return reply
