"""M04 Customers: directory, history, protected corrections, reviewed merges, global search."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..domain import corrections as protected
from ..domain import customers as directory
from ..domain.access import can
from ..domain.admin import admin_log
from ..domain.contacts import RecordSearch, contact_matches
from ..domain.service import assert_service_worker
from ..domain.tickets import staff_label, ticket_row
from ..errors import Denied, NotFound, Refused
from ..js import trim
from .http import Session, read, write

router = APIRouter(tags=["M04 Customers"])


class NewCustomer(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field("", max_length=254)
    phone: str = Field("", max_length=40)
    country: str = Field(max_length=60)
    differentPerson: bool = False


class Correction(BaseModel):
    field: str = Field(max_length=20)
    customerId: str = Field(max_length=60)
    ticketId: str | None = Field(None, max_length=60)
    otherId: str | None = Field(None, max_length=60)
    after: str = Field("", max_length=254)
    source: str = Field(max_length=80)
    reason: str = Field(max_length=2000)
    baseVersion: int
    survivorConfirmed: bool = False


class Decision(BaseModel):
    result: str = Field(max_length=10)
    note: str = Field(max_length=2000)
    stage: str = Field(max_length=40)
    reviewedById: str = Field(max_length=60)


def _reader(ctx):
    directory.require_read(ctx.ws, ctx.user)
    return ctx.ws


def _person(c):
    return {k: c.get(k) for k in ("id", "name", "email", "phone", "country", "mergedInto", "version")}


@router.get("/customers")
def customers(q: str = "", session=Session):
    def build(ctx):
        ws = _reader(ctx)
        look = RecordSearch(ws, q, show_financial=can(ws, ctx.user, "finance"))
        counts, primary = {}, {c["id"]: c.get("mergedInto") or c["id"] for c in ws.customers}
        for t in ws.tickets:
            if not t.get("test"):
                counts[primary[t["customerId"]]] = counts.get(primary[t["customerId"]], 0) + 1
        return {"rows": [{**_person(c), "history": counts.get(primary[c["id"]], 0)} for c in ws.customers if look.customer(c)],
                "mayAdd": can(ws, ctx.user, "work"), "mayImport": can(ws, ctx.user, "importPreview"), "countries": directory.country_choices(ws),
                "pausedMarkets": directory.paused_markets(ws)}
    return read(session, build)


@router.get("/customers/match")
def match(value: str = "", code: str = "auto", session=Session):
    def build(ctx):
        ws = _reader(ctx)
        found = contact_matches(ws, value[:300], code if code in ("44", "33", "1") else "auto")
        return {**{k: v for k, v in found.items() if k != "matches"}, "countries": directory.country_choices(ws), "pausedMarkets": directory.paused_markets(ws),
                "matches": [{**_person(c), "history": sum(not t.get("test") for t in ws.tickets.where(customerId=c["id"]))} for c in found["matches"]]}
    return read(session, build)


@router.get("/customers/import")
def import_preview(session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "importPreview"):
            raise Denied("History import is not available for your current role.")
        return {"rows": directory.IMPORT_ROWS, "published": bool(ctx.ws.tickets.get("LEGACY-901")), "mayPublish": can(ctx.ws, ctx.user, "importPublish")}
    return read(session, build)


@router.post("/customers/import")
def publish_import(request: Request, session=Session):
    def run(ctx):
        ctx.about("import", "DEMO-BATCH-1")
        return {"imported": bool(directory.publish_sample_import(ctx.ws, ctx.user))}
    return write(request, session, "import.publish", {}, run)


@router.post("/customers")
def add(body: NewCustomer, request: Request, session=Session):
    def run(ctx):
        ctx.about("customer", "(new)")
        customer = directory.add_customer(ctx.ws, ctx.user, body.model_dump())
        ctx.about("customer", customer["id"])
        return {"id": customer["id"]}
    return write(request, session, "customer.add", body, run)


@router.get("/customers/{customer_id}")
def customer(customer_id: str, session=Session):
    def build(ctx):
        ws, user = _reader(ctx), ctx.user
        c = directory.find_customer(ws, customer_id)
        money, may_merge = can(ws, user, "finance"), can(ws, user, "merge")
        return {**_person(c), "aliases": c.get("aliases") or [], "provisional": bool(c.get("provisional")), **({"financialReference": c.get("financialReference")} if money else {}),
                "linked": [{"id": x["id"], "name": x["name"], "version": x["version"]} for x in ws.customers.where(mergedInto=c["id"])],
                "tickets": [ticket_row(ws, t) for t in protected.merged_history(ws, c["id"])],
                "waiting": [{"id": r["id"], "field": protected.NAMES[r["field"]], "status": r["status"]} for r in ws.corrections.where(customerId=c["id"]) if r["status"] in protected.WAITING],
                "mayCorrect": can(ws, user, "work"), "mayMerge": may_merge}
    return read(session, build)


@router.get("/customers/{customer_id}/duplicates")
def duplicates(customer_id: str, session=Session):
    return read(session, lambda ctx: {"rows": [_person(c) for c in directory.possible_duplicates(ctx.ws, ctx.user, customer_id)]})


@router.post("/customers/{customer_id}/keep-separate")
def keep_separate(customer_id: str, request: Request, session=Session):
    def run(ctx):
        ctx.about("customer", customer_id)
        directory.keep_separate(ctx.ws, ctx.user, customer_id)
        return {"id": customer_id}
    return write(request, session, "customer.keep-separate", {"id": customer_id}, run)


# Protected corrections ---------------------------------------------------------------------

def _shown(ws, user, r):
    """Refund identity values go to reviewers and Finance. A requester sees only the value they proposed."""
    closed = r["field"] == "financial" and not (can(ws, user, "finance") or can(ws, user, "correction"))
    hide = lambda v, own=False: "Restricted to reviewers" if closed and not own and v else v  # noqa: E731
    return {**{k: r.get(k) for k in ("id", "field", "customerId", "otherId", "ticketId", "reason", "source", "plan", "status", "requestedBy", "requestedById", "createdAt", "needsFinance", "ownerId", "actor", "decidedAt", "note")},
            "name": protected.NAMES[r["field"]], "customer": ws.customers.get(r["customerId"])["name"], "before": hide(r["before"]), "after": hide(r["after"], r["requestedById"] == user["id"]),
            "waiting": r["status"] in protected.WAITING}


@router.get("/corrections")
def corrections(q: str = "", session=Session):
    def build(ctx):
        ws = _reader(ctx)
        look = RecordSearch(ws, q, show_financial=can(ws, ctx.user, "finance"))
        return {"rows": [{**_shown(ws, ctx.user, r), "reviewers": [u["name"] for u in protected.reviewers(ws, r)] if r["status"] in protected.WAITING else []}
                         for r in ws.corrections if look.linked(r)]}
    return read(session, build)


@router.get("/corrections/{correction_id}")
def correction(correction_id: str, session=Session):
    def build(ctx):
        ws = _reader(ctx)
        r = ws.corrections.get(correction_id)
        if not r:
            raise NotFound("Correction not found.")
        able = protected.reviewers(ws, r) if r["status"] in protected.WAITING else []
        return {**_shown(ws, ctx.user, r), "reviewers": [u["name"] for u in able], "mayDecide": any(u["id"] == ctx.user["id"] for u in able), "own": r["requestedById"] == ctx.user["id"],
                "history": [{k: h.get(k) for k in ("at", "actor", "action", "note")} for h in r["history"]]}
    return read(session, build)


@router.post("/corrections")
def request_correction(body: Correction, request: Request, session=Session):
    def run(ctx):
        ctx.about("customer", body.customerId)
        values = {**body.model_dump(), "ticketId": body.ticketId or None}  # a blank ticket is no ticket
        if body.field in protected.MERGES:
            if not body.survivorConfirmed:
                raise Refused("Verify the records and transfer plan first.")
            if body.source not in protected.MERGE_EVIDENCE:
                raise Refused("Choose the evidence source from the list.")
            values["plan"] = protected.MERGE_PLAN if body.field == "merge" else protected.UNDO_PLAN
        elif trim(body.source) not in protected.SOURCES:
            raise Refused("Choose the evidence source from the list.")
        else:
            values["otherId"] = None  # only a merge concerns a second customer
        if body.ticketId and (ticket := ctx.ws.tickets.get(body.ticketId)):
            assert_service_worker(ctx.ws, ticket, ctx.user, body.baseVersion)
        r = protected.request_correction(ctx.ws, ctx.user, values)
        ctx.about("correction", r["id"], r["reason"])
        return {"id": r["id"], "referred": bool(r["ownerId"])}
    return write(request, session, "correction.request", body, run)


@router.post("/corrections/{correction_id}/decision")
def decide(correction_id: str, body: Decision, request: Request, session=Session):
    def run(ctx):
        ctx.about("correction", correction_id, body.note)
        r = protected.review_correction(ctx.ws, ctx.user, correction_id, body.model_dump())
        admin_log(ctx.ws, ctx.user, f"{r['id']} · {r['status']}")
        return {"id": r["id"], "status": r["status"]}
    return write(request, session, "correction.decide", {"id": correction_id, **body.model_dump()}, run)


@router.get("/search")
def search(q: str = "", session=Session):
    def build(ctx):
        ws = _reader(ctx)
        if len(trim(q)) < 2:
            return {"customers": [], "tickets": []}
        look = RecordSearch(ws, q, show_financial=can(ws, ctx.user, "finance"))
        tickets = [t for t in ws.tickets if not t.get("test") and look.ticket(t)][:6]
        people = []
        for c in ws.customers:
            if look.customer(c):
                people.append({k: c.get(k) for k in ("id", "name", "email")})
            if len(people) == 6:
                break
        return {"customers": people, "tickets": [{k: v for k, v in ticket_row(ws, t).items() if k in ("id", "subject", "customer", "order")} for t in tickets]}
    return read(session, build)
