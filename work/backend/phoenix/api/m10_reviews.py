"""M10 Review requests: optional invitations after a case is closed, the customer's own preference, and provider checks."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..domain import invitations
from ..domain.access import can, terminal
from ..domain.config import STORE, STORE_BY_COUNTRY
from ..domain.contacts import RecordSearch
from ..domain.customers import require_read
from ..domain.tasks import TaskBook
from ..errors import Conflict, NotFound
from .http import Session, read, write

router = APIRouter(tags=["M10 Review requests"])
PAGE, TICKETS, NOTE = 50, 25, 2000
SAMPLE = "V7-RESOLVED"


class Invitation(BaseModel):
    version: int
    storeId: str = Field(max_length=10)
    type: str = Field(max_length=20)
    language: str = Field(max_length=20)


class Preference(BaseModel):
    version: int
    customerVersion: int
    storeId: str = Field(max_length=10)
    optOut: bool
    reason: str = Field(max_length=NOTE)


class Step(BaseModel):
    """`status` is what the person saw. Someone else's result in between is shown first, never built on by accident."""
    status: str = Field(max_length=60)


class Result(Step):
    result: str = Field(max_length=20)
    occurredAt: str = Field("", max_length=40)


class StopCheck(BaseModel):
    taskId: str = Field(max_length=60)
    ownerId: str = Field(max_length=60)
    outcome: str = Field(max_length=60)
    evidence: str = Field(max_length=NOTE)
    confirmed: bool = False


def _store(store_id):
    return STORE[store_id]["name"] if store_id in STORE else ""


def _find(ws, review_id):
    review = ws.reviews.get(review_id)
    if not review:
        raise NotFound("The review invitation was not found.")
    return review


def _ticket(ws, ticket_id):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("The ticket was not found.")
    return ticket


def _hold(ws, review):
    """What holds a waiting invitation at this moment, whether or not the clock has written it down yet."""
    return invitations.live_hold(ws, review)


def _check(ws, review):
    """The provider check behind an opt-out, with its present owner and deadline."""
    check = review.get("stopCheck")
    if not check:
        return None
    task = ws.tasks.get(check["taskId"])
    return {**{k: check.get(k) or "" for k in ("status", "taskId", "outcome", "evidence", "closedAt")}, "owner": TaskBook(ws).owner(task["ownerId"] if task else check["ownerId"]),
            "dueAt": task["dueAt"] if task else check["dueAt"], "again": bool(review.get("previousStopChecks"))}


def _summary(ws, reviews):
    waiting = sum(r["status"] == invitations.QUEUED and bool(_hold(ws, r)) for r in reviews)
    reasons = {}
    for r in reviews:
        if r["status"] == "Skipped":
            reasons[r.get("reviewHold") or ""] = reasons.get(r.get("reviewHold") or "", 0) + 1
    return {"checks": sum(invitations.stop_pending(r) for r in reviews), "holds": waiting, "skipped": sum(reasons.values()), "reasons": [{"reason": k, "count": n} for k, n in reasons.items()]}


@router.get("/reviews")
def reviews(q: str = "", page: int = 1, session=Session):
    """Every invitation, newest first, and the closed tickets one could be prepared for."""
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        every = list(reversed(ws.reviews.all()))
        pages = max(1, -(-len(every) // PAGE))
        at = min(max(1, page), pages)
        look = RecordSearch(ws, q, show_financial=can(ws, user, "finance"))
        closed = [t for t in ws.tickets if terminal(t) and not t.get("test") and look.ticket(t)][:TICKETS]
        fits = [(t, invitations.eligibility(ws, t, user)) for t in closed]
        return {"summary": _summary(ws, every), "page": at, "pages": pages, "total": len(every), "sample": SAMPLE if ws.tickets.get(SAMPLE) else "",
                "rows": [{**{k: r[k] for k in ("id", "ticketId", "type", "status")}, "channel": r.get("channel") or "Local request", "store": _store(r["storeId"]), "hold": _hold(ws, r) if r["status"] in (invitations.QUEUED, "Skipped") else "",
                          "check": _check(ws, r) if invitations.stop_pending(r) else None, "vendorCheck": bool(r.get("vendorCheckRequired"))} for r in every[(at - 1) * PAGE:at * PAGE]],
                "tickets": [{**{k: t[k] for k in ("id", "subject", "status")}, "customer": (ws.customers.get(t["customerId"]) or {}).get("name") or "", "eligible": e["eligible"], "reason": e["reason"]} for t, e in fits]}
    return read(session, build)


@router.get("/tickets/{ticket_id}/review-request")
def request_form(ticket_id: str, type: str = "store", language: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        t = _ticket(ws, ticket_id)
        found, customer = invitations.eligibility(ws, t, user, type), ws.customers.get(t["customerId"]) or {}
        store = STORE.get(found.get("storeId") or t.get("storeId")) or STORE_BY_COUNTRY.get(t["country"])
        link, text = t.get("shopifyLink") or {}, invitations.wording(t, type, language)
        people = invitations.same_customer(ws, customer["id"]) if customer else []
        return {"id": t["id"], "version": t["version"], "status": t["status"], "type": type, "customer": customer.get("name") or "", "email": customer.get("email") or "", "store": store["name"] if store else "", "storeId": store["id"] if store else "",
                "optedOut": bool(store and customer) and invitations.customer_opted_out(ws, customer["id"], store["id"]), "eligible": found["eligible"], "reason": found["reason"], "existingId": found.get("existingId") or "",
                "checks": [r["id"] for p in people for r in ws.reviews.where(customerId=p) if invitations.stop_pending(r) and invitations.may_ask(ws, user, ws.tickets.get(r["ticketId"]))],
                "wording": {k: text[k] for k in ("subject", "body", "language", "templateId", "templateVersion", "sender")}, "languages": invitations.LANGUAGES, "mayEdit": invitations.may_ask(ws, user, t),
                "order": link.get("orderName") or link.get("orderId") or "", "product": ((link.get("snapshot") or {}).get("line") or {}).get("title") or link.get("handle") or ""}
    return read(session, build)


@router.post("/tickets/{ticket_id}/review-request")
def queue(ticket_id: str, body: Invitation, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", ticket_id, "Review invitation prepared")
        review = invitations.queue(ctx.ws, ticket_id, ctx.user, version=body.version, store_id=body.storeId, kind=body.type, language=body.language)
        return {"id": review["id"], "status": review["status"]}
    return write(request, session, "review.queue", {"id": ticket_id, **body.model_dump()}, run)


@router.get("/tickets/{ticket_id}/review-preference")
def preference_form(ticket_id: str, session=Session):
    def build(ctx):
        ws = ctx.ws
        t = _ticket(ws, ticket_id)
        own = invitations.preference_customer(ws, t, ctx.user)
        customer = invitations.kept_record(ws, own["id"])
        store, asked = STORE_BY_COUNTRY.get(t["country"]), invitations.wishes(ws, customer["id"])
        name = lambda i: _store(i) or "All Phoenix stores"  # noqa: E731
        # What was asked before two records were joined still counts, so it is shown here too.
        history = sorted((h for p in invitations.same_customer(ws, customer["id"]) for h in (ws.customers.get(p) or {}).get("reviewPreferenceHistory") or []), key=lambda h: h["at"])
        return {"id": t["id"], "customer": own["name"], "email": own.get("email") or "", "version": customer.get("reviewPreferenceVersion") or 0, "customerVersion": customer.get("version") or 0,
                "optedOut": bool(store) and invitations.opted_out(asked, store["id"]), "storeOnly": bool(store) and not asked["reviewOptOut"] and store["id"] in asked["reviewOptOutStores"],
                "store": {"id": store["id"], "name": store["name"]} if store else None,
                "history": [{"at": h["at"], "actor": h["actor"], "reason": h["reason"], "scope": name(h["storeId"]), "optedOut": invitations.opted_out(h["after"], h["storeId"])} for h in reversed(history[-3:])]}
    return read(session, build)


@router.post("/tickets/{ticket_id}/review-preference")
def preference(ticket_id: str, body: Preference, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", ticket_id, "Review preference recorded")
        customer = invitations.record_preference(ctx.ws, ticket_id, ctx.user, version=body.version, customer_version=body.customerVersion, opt_out=body.optOut, reason=body.reason, store_id=body.storeId)
        return {"id": customer["id"], "version": customer["reviewPreferenceVersion"]}
    return write(request, session, "review.preference", {"id": ticket_id, **body.model_dump()}, run)


@router.get("/reviews/{review_id}")
def review(review_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = _find(ws, review_id)
        t, status, hold = ws.tickets.get(r["ticketId"]), r["status"], _hold(ws, r)
        edit, task = invitations.may_ask(ws, user, t), ws.tasks.get((r.get("stopCheck") or {}).get("taskId"))
        held = status == invitations.QUEUED and bool(hold)
        may = {"preference": edit, "stop": edit and invitations.stop_pending(r) and bool(task) and task["status"] == "open" and invitations.may_check(user, task), "skip": edit and held,
               "result": edit and (status == invitations.UNKNOWN or status == invitations.QUEUED and not held), "cancel": edit and status in invitations.UNSENT}
        return {**{k: r.get(k) or "" for k in ("id", "ticketId", "type", "status", "email", "language", "templateId", "templateVersion", "sender", "subject", "body", "sendBy", "providerResultAt")}, "store": _store(r["storeId"]), "hold": hold, "check": _check(ws, r),
                "vendorCheck": bool(r.get("vendorCheckRequired")), "linkSetup": bool(r.get("linkSetupRequired")), "may": may, "history": [{"at": h["at"], "status": h["status"], "text": h["text"], "actor": h["actor"]} for h in r["history"]]}
    return read(session, build)


def _step(request, session, review_id, name, label, body, act):
    def run(ctx):
        ctx.about("review", review_id, label)
        r = _find(ctx.ws, review_id)
        if r["status"] != body.status:
            raise Conflict("This invitation changed. Review its current state first.")
        done = act(ctx)
        return {"id": done["id"], "status": done["status"]}
    return write(request, session, name, {"id": review_id, **body.model_dump()}, run)


@router.post("/reviews/{review_id}/result")
def result(review_id: str, body: Result, request: Request, session=Session):
    return _step(request, session, review_id, "review.result", "Review submission result", body, lambda ctx: invitations.record_result(ctx.ws, review_id, ctx.user, body.result, occurred_at=body.occurredAt))


@router.post("/reviews/{review_id}/cancel")
def cancel(review_id: str, body: Step, request: Request, session=Session):
    return _step(request, session, review_id, "review.cancel", "Local invitation cancelled", body, lambda ctx: invitations.cancel(ctx.ws, review_id, ctx.user))


@router.post("/reviews/{review_id}/skip")
def skip(review_id: str, body: Step, request: Request, session=Session):
    return _step(request, session, review_id, "review.skip", "Held invitation skipped", body, lambda ctx: invitations.skip(ctx.ws, review_id, ctx.user))


@router.get("/reviews/{review_id}/stop-check")
def stop_form(review_id: str, session=Session):
    def build(ctx):
        ws = ctx.ws
        r, task = invitations.open_stop_check(ws, review_id, ctx.user)
        return {"id": r["id"], "email": r["email"], "store": _store(r["storeId"]), "type": r["type"], "taskId": task["id"], "ownerId": task["ownerId"], "outcomes": invitations.STOP_RESULTS}
    return read(session, build)


@router.post("/reviews/{review_id}/stop-check")
def stop_check(review_id: str, body: StopCheck, request: Request, session=Session):
    def run(ctx):
        ctx.about("review", review_id, "Provider opt-out check")
        check = invitations.record_stop_check(ctx.ws, review_id, ctx.user, task_id=body.taskId, owner_id=body.ownerId, outcome=body.outcome, evidence=body.evidence, confirmed=body.confirmed)
        return {"id": review_id, "status": check["status"]}
    return write(request, session, "review.stop", {"id": review_id, **body.model_dump()}, run)
