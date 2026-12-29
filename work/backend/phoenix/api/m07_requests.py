"""M07 Ticket Requests: service approvals and return waivers. Protected corrections are in M04."""

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..domain import requests, waivers
from ..domain.access import approvers, can, eligible_user, eligible_users, exception_askers, require_action
from ..domain.contacts import RecordSearch
from ..domain.customers import require_read
from ..domain.orders import verified_context
from ..domain.replacements import decision_token, no_return, path_of, scope_confirmed, self_review, submission_issue, waiver_approved
from ..domain.reservations import OTHER_UNIT, REPEAT_REASONS, independent_managers, own_priors, prior_replacements
from ..domain.returns import inspection_satisfied, pending_receipt_check, return_balance, waiver_pending
from ..domain.tasks import TaskBook
from ..domain.tickets import current_requests, staff_label
from ..errors import Denied, NotFound, Refused
from ..js import future, ist_local, ms
from .http import Session, read, write
from .m06_tickets import _people, _ticket

router = APIRouter(tags=["M07 Ticket Requests"])
PAGE = 25


class Line(BaseModel):
    lineId: str = Field("", max_length=60)
    productId: str = Field("", max_length=60)
    expected: float | None = None


class NewRequest(BaseModel):
    version: int
    kind: str = Field(max_length=20)
    condition: str = Field(max_length=60)
    ownerId: str = Field("", max_length=60)
    due: str = Field(max_length=30)
    reason: str = Field("", max_length=20000)  # a revision starts from the earlier reason and every answer added to it
    exceptionReason: str = Field("", max_length=4000)
    orderVerified: bool = False
    items: list[Line] = Field([], max_length=50)
    out: list[Line] = Field([], max_length=50)
    repeatReason: str = Field("", max_length=60)
    repeatEvidence: str = Field("", max_length=1000)
    priorRequestId: str = Field("", max_length=60)
    previousId: str = Field("", max_length=60)


class Duplicate(BaseModel):
    version: int
    requestId: str = Field(max_length=60)


class Decision(BaseModel):
    token: str = Field(max_length=64)
    result: str = Field(max_length=20)
    reason: str = Field("", max_length=4000)
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)
    waiverConfirmed: bool = False
    repeatConfirmed: bool = False


class Answer(BaseModel):
    version: int
    answer: str = Field("", max_length=4000)
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)


class WaivedLine(BaseModel):
    lineId: str = Field(max_length=60)
    quantity: float


class NewWaiver(BaseModel):
    version: int
    lines: list[WaivedLine] = Field(max_length=50)
    reason: str = Field("", max_length=4000)
    evidence: str = Field("", max_length=4000)
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)


class WaiverNote(BaseModel):
    token: str = Field(max_length=64)
    note: str = Field("", max_length=4000)


class WaiverAnswer(WaiverNote):
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)


class WaiverDecision(WaiverAnswer):
    result: str = Field(max_length=20)
    confirmed: bool = False


# ---- reading -------------------------------------------------------------------------------

def _lines(rows):
    return [{k: i.get(k) for k in ("lineId", "productId", "name", "sku", "expected")} for i in rows or []]


def _row(ws, r):
    exempt = no_return(r)
    return {**{k: r.get(k) for k in ("id", "ticketId", "kind", "revision", "status", "due")}, "noReturn": exempt, "items": r.get("items") or "", "dispatch": requests.label_lines(r.get("replacementLines")) if r["kind"] == "Replacement" else "",
            "path": path_of(r) if r["kind"] == "Replacement" else r.get("condition"), "owner": "Escalated · independent manager needed" if r.get("escalatedAt") and not r.get("final") else staff_label(ws, r.get("ownerId"), r.get("owner") or "")}


def _paged(rows, page):
    pages = max(1, -(-len(rows) // PAGE))
    at = min(max(1, page), pages)
    return rows[(at - 1) * PAGE:at * PAGE], {"total": len(rows), "page": at, "pages": pages}


def _matching(ctx, q):
    search = RecordSearch(ctx.ws, q, can(ctx.ws, ctx.user, "finance"))
    if search.raw:  # every record is looked at with its ticket and customer: read those once
        ctx.ws.tickets.all(), ctx.ws.customers.all()
    return search.linked


@router.get("/requests")
def request_list(q: str = "", ticket: str = "", page: int = 1, session=Session):
    """Newest first, a page at a time. The search reads every record it may match."""
    def build(ctx):
        ws = ctx.ws
        require_read(ws, ctx.user)
        if q.strip() or ticket:
            wanted = _matching(ctx, q)
            rows, shown = _paged([r for r in reversed(ws.requests.where(ticketId=ticket) if ticket else ws.requests.all()) if wanted(r)], page)
        else:
            rows, at, pages, total = ws.requests.latest(page, PAGE)
            shown = {"total": total, "page": at, "pages": pages}
        return {**shown, "rows": [_row(ws, r) for r in rows]}
    return read(session, build)


def _state(ws, user, r, ticket):
    if r.get("restoredRequestId"):
        return "restored"
    if r.get("supersededBy"):
        return "superseded"
    if r.get("final"):
        return "final"
    if submission_issue(ws, r):
        return "changed"
    if r["status"] == "Need information":
        return "information"
    if not requests.may_decide(ws, user, ticket):
        return "waiting"
    return "own" if self_review(ws, r, user) else "decide"


def _history(ws, r, ticket):
    """What else exists for this order, and what happened to this replacement."""
    if r["kind"] != "Replacement":
        return None
    order = r.get("orderSnapshot") or {}
    others = [q for q in prior_replacements(ws, ticket, r) if (q.get("orderSnapshot") or {}).get("customerId") == order.get("customerId")]
    return {"requestedBy": staff_label(ws, r.get("requesterId"), "Original agent"), "allocation": [{k: a.get(k) for k in ("productId", "units", "purchased")} for a in r.get("allocation") or []],
            "others": [{"id": q["id"], "status": q["status"], "reference": (q.get("shipment") or {}).get("reference") or "Not dispatched"} for q in others], "repeat": r.get("repeat"),
            "linked": [x["ticketId"] for x in r.get("linkedContacts") or []], "escalated": bool(r.get("escalatedAt")),
            "trail": [{k: h.get(k) for k in ("action", "actor", "at", "detail")} for h in r.get("history") or []]}


@router.get("/requests/{request_id}")
def request_detail(request_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = requests.find_request(ws, request_id)
        ticket, waiver, state = ws.tickets.get(r["ticketId"]), r.get("waiver") or {}, None
        state = _state(ws, user, r, ticket)
        returned = next(iter(ws.returns.where(requestId=r["id"])), None)
        order = (r.get("orderSnapshot") or {}).get("order") or ticket.get("order") or ""
        return {**_row(ws, r), "state": state, "token": decision_token(r), "order": order, "currentOrder": ticket.get("order") or (ticket.get("shopifyLink") or {}).get("orderName") or "Not linked", "country": ticket["country"], "reason": r["reason"],
                "issue": submission_issue(ws, r) if state == "changed" else "", "itemLines": _lines(r.get("itemLines")), "replacementLines": _lines(r.get("replacementLines")), "exceptionReason": r.get("exceptionReason") or "",
                "exempted": {"by": waiver["actor"], "at": waiver["at"]} if waiver_approved(r) else None, "history": _history(ws, r, ticket), "supersededBy": r.get("supersededBy"), "restoredRequestId": r.get("restoredRequestId"),
                "decision": {"by": r.get("actor") or "Naveen", "role": r.get("actorRole") or "Country Manager", "reason": r.get("decisionReason") or r["reason"]} if r.get("final") or state == "information" else None,
                "fixed": requests.fixed_obligation(r), "returnId": (returned or {}).get("id"), "shipped": bool(r.get("shipment")), "may": {"work": can(ws, user, "work"), "logistics": can(ws, user, "logistics")}}
    return read(session, build)


@router.get("/requests/{request_id}/forms/decision")
def decision_form(request_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = requests.find_request(ws, request_id)
        ticket = ws.tickets.get(r["ticketId"])
        if _state(ws, user, r, ticket) != "decide":
            raise Denied("Open the current pending decision request.")
        return {"token": decision_token(r), "due": ist_local(future(24, ws.now)), "logistics": _people(ws, eligible_users(ws, "logistics", ticket)), "work": _people(ws, eligible_users(ws, "work", ticket)),
                "logisticsOwner": requests.next_owner(ws, "Approve", r, ticket), "workOwner": requests.next_owner(ws, "Reject", r, ticket)}
    return read(session, build)


@router.get("/requests/{request_id}/forms/answer")
def answer_form(request_id: str, session=Session):
    def build(ctx):
        ws = ctx.ws
        r = requests.find_request(ws, request_id)
        ticket = ws.tickets.get(r["ticketId"])
        if not eligible_user(ws, ctx.user, "work", ticket):
            raise Denied("Provide information within this country is not allowed for your current role.")
        return {"version": ticket["version"], "revision": r["revision"], "due": ist_local(future(24, ws.now)), "owners": _people(ws, requests.decision_owners(ws, r, ticket)), "ownerId": r.get("approverId")}
    return read(session, build)


@router.get("/tickets/{ticket_id}/service-form")
def service_form(ticket_id: str, previous: str = "", session=Session):
    """Everything the request form offers. The save checks each choice again."""
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        t = _ticket(ws, ticket_id)
        require_action(ws, user, "work", t)
        old = requests.find_request(ws, previous) if previous else None
        if old and old["ticketId"] != t["id"]:
            raise NotFound("Request not found.")
        issue = requests.revision_issue(old) if old else ""
        if issue:
            raise Refused(issue)
        managers, own = approvers(ws, t), independent_managers(ws, t, [user["id"], *exception_askers(ws, old)])
        first = lambda pool: next((u["id"] for u in pool if "cm" in u["roles"]), pool[0]["id"] if pool else "")  # noqa: E731
        source, prior = verified_context(ws, t), own_priors(ws, t, {"ticketId": t["id"], "previousId": previous or None})
        initial = t.get("productId") or (source["line"]["portalProductId"] if source["valid"] else "")
        kept = {i["productId"] for i in [*((old or {}).get("itemLines") or []), *((old or {}).get("replacementLines") or [])]}
        return {"version": t["version"], "mine": not (t.get("worker") or t.get("workerId")) or t.get("workerId") == user["id"], "me": user["id"], "customer": ws.customers.get(t["customerId"])["name"],
                "order": t.get("order") or (source["order"]["name"] if source["valid"] else "not linked"), "product": t.get("product") or ((((t.get("shopifyLink") or {}).get("snapshot") or {}).get("line") or {}).get("title")) or "Not recorded", "sku": t.get("sku") or "—",
                "existing": [{k: r.get(k) for k in ("id", "kind", "status", "revision")} for r in current_requests(ws, t["id"])], "message": requests.latest_message(ws, t), "conditions": requests.CONDITIONS,
                "managers": _people(ws, managers), "independent": _people(ws, own), "managerId": first(managers), "independentId": first(own), "due": ist_local(future(24, ws.now)), "productId": initial,
                "products": [{"id": p["id"], "label": f"{p['name']} · {p['sku']}{'' if p['active'] else ' (archived approved item)'}"} for p in ws.products if p["id"] in kept or p["active"] and not p.get("deleted") and p["brand"] in ("Both brands", t["brand"])],
                "prior": [{"id": q["id"], "ticketId": q["ticketId"], "status": q["status"], "items": requests.label_lines(q.get("replacementLines")), "reference": (q.get("shipment") or {}).get("reference")} for q in prior],
                "repeatReasons": [OTHER_UNIT, *(REPEAT_REASONS if any(q.get("shipment") for q in prior) else [])],
                "previous": old and {**{k: old.get(k) for k in ("id", "kind", "reason", "approverId")}, "condition": path_of(old) if old["kind"] == "Replacement" else old["condition"], "exceptionReason": old.get("exceptionReason") or "", "repeat": old.get("repeat"),
                                     "itemLines": _lines(old.get("itemLines")), "replacementLines": _lines(old.get("replacementLines")), "revision": requests.next_revision(ws, old)}}
    return read(session, build)


# ---- requests ------------------------------------------------------------------------------

def _numbered(ws, lines, previous):
    """A line keeps its identity only while it names the same product. Every other line gets a new one here."""
    known = {(i["lineId"], i["productId"]) for i in previous or []}
    return [{"lineId": x.lineId if (x.lineId, x.productId) in known else f"LINE-{ws.next_id()}", "productId": x.productId, "expected": x.expected} for x in lines]


@router.post("/tickets/{ticket_id}/requests")
def submit(ticket_id: str, body: NewRequest, request: Request, session=Session):
    def run(ctx):
        ws, t = ctx.ws, _ticket(ctx.ws, ticket_id)
        ctx.about("ticket", ticket_id, body.reason)
        old = requests.find_request(ws, body.previousId) if body.previousId else None
        r = requests.submit_request(ws, t, ctx.user, version=body.version, kind=body.kind, condition=body.condition, owner_id=body.ownerId, due_at=body.due, reason=body.reason, verified=body.orderVerified,
                                    items=_numbered(ws, body.items, (old or {}).get("itemLines")), out=_numbered(ws, body.out, (old or {}).get("replacementLines")), exception=body.exceptionReason,
                                    repeat_reason=body.repeatReason, repeat_evidence=body.repeatEvidence, prior_request_id=body.priorRequestId, previous=old)
        ctx.about("request", r["id"])
        return {"id": r["id"], "revision": r["revision"], "escalated": bool(r.get("escalatedAt"))}
    return write(request, session, "request.submit", {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


@router.post("/tickets/{ticket_id}/linked-requests")
def join(ticket_id: str, body: Duplicate, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", body.requestId, ticket_id)
        return {"id": requests.join_existing(ctx.ws, _ticket(ctx.ws, ticket_id), ctx.user, body.requestId, version=body.version)["id"]}
    return write(request, session, "request.link-duplicate", {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


@router.post("/requests/{request_id}/self-review")
def self_review_attempt(request_id: str, request: Request, session=Session):
    """Opening one's own exception to decide it is refused, and the attempt stays on the request."""
    def run(ctx):
        ctx.about("request", request_id)
        requests.open_own_exception(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user)
    return write(request, session, "request.decide", {"request": request_id, "open": True}, run)


@router.post("/requests/{request_id}/decision")
def decide(request_id: str, body: Decision, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", request_id, body.reason)
        r = requests.decide(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user, token=body.token, result=body.result, reason=body.reason, owner_id=body.ownerId, due_at=body.due,
                            waiver_confirmed=body.waiverConfirmed, repeat_confirmed=body.repeatConfirmed)
        return {"id": r["id"], "status": r["status"]}
    return write(request, session, "request.decide", {"request": request_id, **body.model_dump(mode="json")}, run)


@router.post("/requests/{request_id}/answer")
def answer(request_id: str, body: Answer, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", request_id, body.answer)
        r = requests.answer_request(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user, version=body.version, answer=body.answer, owner_id=body.ownerId, due_at=body.due)
        return {"id": r["id"], "status": r["status"]}
    return write(request, session, "request.answer", {"request": request_id, **body.model_dump(mode="json")}, run)


# ---- returns and waivers -------------------------------------------------------------------

def _balance(r):
    return [{k: i.get(k) for k in ("lineId", "name", "sku", "expected", "received", "waived", "remaining")} for i in return_balance(r)]


def _waiver_row(ws, w):
    task = next((t for step in ("decision", "information", "customer-update", "rejection") for t in ws.tasks.where(sourceType="waiver", sourceId=w["id"], step=step, status="open")), None)
    return {**{k: w.get(k) for k in ("id", "rma", "ticketId", "status")}, "items": " + ".join(f"{i['quantity']} × {i['name']}" for i in w["lines"]), "notified": bool(w.get("customerNotice")),
            "open": bool(task), "owner": TaskBook(ws).owner(task["ownerId"]) if task else "", "due": task["dueAt"] if task else None}


@router.get("/waivers")
def waiver_list(q: str = "", ticket: str = "", page: int = 1, session=Session):
    def build(ctx):
        ws = ctx.ws
        require_read(ws, ctx.user)
        wanted, returns = _matching(ctx, q), ws.returns.where(ticketId=ticket) if ticket else ws.returns
        found = sorted((w for r in returns for w in r.get("waivers") or [] if wanted(w)), key=lambda w: -(ms(w.get("requestedAt")) or 0))
        rows, shown = _paged(found, page)
        return {**shown, "rows": [_waiver_row(ws, w) for w in rows]}
    return read(session, build)


@router.get("/waivers/{waiver_id}")
def waiver_detail(waiver_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        w, r, t = waivers.waiver_context(ws, waiver_id)
        decides, asks = requests.may_decide(ws, user, t) and eligible_user(ws, user, "read", t), waivers.may_ask(ws, user, t)
        source = ws.requests.get(r["requestId"])
        out = {**_waiver_row(ws, w), **{k: w.get(k) for k in ("requestId", "revision", "requestedBy", "requestedAt", "reason", "evidence", "returnId", "actor", "decidedAt", "decisionNote")}, "token": waivers.waiver_token(w),
               "lines": [{k: i.get(k) for k in ("lineId", "name", "sku", "expected", "received", "quantity")} for i in w["lines"]], "balance": _balance(r),
               "history": [{"action": h["action"], "actor": h["actor"], "at": h.get("at") or h.get("recordedAt"), "text": h.get("note") or h.get("reason") or h.get("evidence") or "", "note": h.get("note") or ""} for h in w.get("history") or []],
               "may": {"decide": decides and w["status"] == "Pending decision", "answer": asks and w["status"] == "Need information", "withdraw": waiver_pending(w) and (asks or decides)}}
        if out["may"]["decide"]:
            out["form"] = {"due": ist_local(future(24, ws.now)), "work": _people(ws, waivers.next_owners(ws, "Approve", t)), "any": _people(ws, waivers.next_owners(ws, "Need information", t)),
                           "workOwner": waivers.cs_owner(ws, source, t), "anyOwner": w["requesterId"]}
        if out["may"]["answer"]:
            out["form"] = {"due": ist_local(future(24, ws.now)), "owners": _people(ws, approvers(ws, t)), "ownerId": w["ownerId"]}
        return out
    return read(session, build)


@router.get("/returns/{return_id}")
def return_detail(return_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = waivers.find_return(ws, return_id)
        t, q = ws.tickets.get(r["ticketId"]), ws.requests.get(r["requestId"])
        balance, check, asks = _balance(r), pending_receipt_check(r), waivers.may_ask(ws, user, t)
        task = next((x for x in TaskBook(ws).open(t["id"]) if x["sourceType"] == "return" and x["sourceId"] == r["id"]), None)
        out = {**{k: r.get(k) for k in ("id", "ticketId", "requestId", "rma", "stage", "warehouse", "tracking", "hold", "condition", "dispatch")}, "sent": bool(r.get("sent")), "balance": balance,
               "task": {"owner": TaskBook(ws).owner(task["ownerId"]), "due": task["dueAt"]} if task else None, "inspected": inspection_satisfied(r), "received": any(i["received"] for i in r["items"]),
               "release": path_of(q) if q["kind"] == "Replacement" else q["condition"], "outgoing": _lines(q["replacementLines"]) if q["kind"] == "Replacement" else [], "confirmed": scope_confirmed(q),
               "waivers": [{"id": w["id"], "status": w["status"], "items": " + ".join(f"{i['quantity']} × {i['name']}" for i in w["lines"])} for w in r.get("waivers") or []],
               "receipts": [{"type": h["type"], "at": h.get("at"), "receivedAt": h.get("receivedAt"), "actor": h.get("actor"), "note": h.get("note") or "", "proof": h.get("proof") or "", "condition": h.get("condition") or "",
                             "items": [{**{k: i.get(k) for k in ("name", "sku", "expected", "received")}, "before": next((b.get("received") or 0 for b in h["before"] if b["lineId"] == i["lineId"]), 0) if h.get("before") else None} for i in h["items"]]} for h in r.get("receiptHistory") or []],
               "may": {"waive": asks and not check and any(i["remaining"] for i in balance) and not any(waiver_pending(w) for w in r.get("waivers") or [])}}
        if out["may"]["waive"]:
            managers = approvers(ws, t)
            out["form"] = {"version": t["version"], "due": ist_local(future(24, ws.now)), "owners": _people(ws, managers), "ownerId": managers[0]["id"] if managers else ""}
        return out
    return read(session, build)


@router.post("/returns/{return_id}/waivers")
def ask_waiver(return_id: str, body: NewWaiver, request: Request, session=Session):
    def run(ctx):
        ctx.about("return", return_id, body.reason)
        w = waivers.request_waiver(ctx.ws, waivers.find_return(ctx.ws, return_id), ctx.user, version=body.version, lines=[x.model_dump() for x in body.lines], reason=body.reason, evidence=body.evidence, owner_id=body.ownerId, due_at=body.due)
        ctx.about("waiver", w["id"])
        return {"id": w["id"]}
    return write(request, session, "waiver.request", {"return": return_id, **body.model_dump(mode="json")}, run)


def _waiver_change(request, session, action, waiver_id, body, change):
    def run(ctx):
        ctx.about("waiver", waiver_id, body.note)
        w = change(ctx.ws, ctx.user)
        return {"id": w["id"], "status": w["status"], "returnId": w["returnId"]}
    return write(request, session, action, {"waiver": waiver_id, **body.model_dump(mode="json")}, run)


@router.post("/waivers/{waiver_id}/decision")
def decide_waiver(waiver_id: str, body: WaiverDecision, request: Request, session=Session):
    return _waiver_change(request, session, "waiver.decide", waiver_id, body, lambda ws, user: waivers.decide_waiver(
        ws, waiver_id, user, token=body.token, result=body.result, note=body.note, confirmed=body.confirmed, owner_id=body.ownerId, due_at=body.due))


@router.post("/waivers/{waiver_id}/answer")
def answer_waiver(waiver_id: str, body: WaiverAnswer, request: Request, session=Session):
    return _waiver_change(request, session, "waiver.answer", waiver_id, body, lambda ws, user: waivers.answer_waiver(ws, waiver_id, user, token=body.token, note=body.note, owner_id=body.ownerId, due_at=body.due))


@router.post("/waivers/{waiver_id}/withdrawal")
def withdraw_waiver(waiver_id: str, body: WaiverNote, request: Request, session=Session):
    return _waiver_change(request, session, "waiver.withdraw", waiver_id, body, lambda ws, user: waivers.withdraw_waiver(ws, waiver_id, user, token=body.token, note=body.note))
