"""M09 Logistics, money side: refund authorisations, external results, disputes and Finance's payment checks.

Everyone who may read tickets sees amounts, decisions and progress, as on the approved screens. The
provider's payment reference and the evidence behind Finance's own checks go only to people who
work with that payment: Finance, dispute staff and the managers who decide it.
"""

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..domain import disputes, finance_desk, refunds, verification
from ..domain.access import approvers, can, eligible_user, eligible_users, manager_may_decide, preferred_owner, same_person, terminal
from ..domain.contacts import RecordSearch
from ..domain.customers import require_read
from ..domain.finance import refund_balance, refund_order_balance, refund_order_context, refund_scope_issue
from ..domain.payments import order_of, purchase_conflict
from ..domain.refunds import EVIDENCE, SHOPIFY, WAITING
from ..domain.returns import inspection_satisfied
from ..domain.revisions import same_service
from ..domain.tasks import TaskBook
from ..domain.tickets import current_requests, staff_label
from ..domain.triage import may_verify, open_payment_reviews
from ..errors import Denied, NotFound, Refused
from ..js import future, ist_local, ms, pick
from .http import Session, read, write
from .m06_tickets import _people, _ticket
from .m07_requests import PAGE, _paged

router = APIRouter(tags=["M09 Logistics: refunds and disputes"])
TEXT, CHOICES = 4000, 50
CURRENCY = {"United Kingdom": "GBP", "France": "EUR"}
CURRENCIES = ["GBP", "USD", "EUR", "CAD", "INR"]
WITHHELD = "Kept with Finance"


class Allocation(BaseModel):
    ticketVersion: int
    checkedOrder: bool = False
    requestId: str = Field("", max_length=60)
    goods: float
    shipping: float
    reason: str = Field("", max_length=TEXT)
    evidence: str = Field("", max_length=TEXT)
    approverId: str = Field("", max_length=60)
    route: str = Field("Standard", max_length=40)
    lineId: str = Field("", max_length=60)
    quantity: int | None = None
    basis: str = Field("", max_length=40)
    dueBy: str = Field("", max_length=30)
    routeProof: str = Field("", max_length=TEXT)


class NewRefund(Allocation):
    currency: str = Field("", max_length=10)
    ledgerId: str = Field("", max_length=60)
    ledgerVersion: int | None = None


class Revision(Allocation):
    version: int


class RefundDecision(BaseModel):
    token: str = Field(max_length=64)
    decision: str = Field("", max_length=20)
    note: str = Field("", max_length=TEXT)
    checkedBalance: bool = False
    earlyApproved: bool = False


class RefundNote(BaseModel):
    version: int
    note: str = Field("", max_length=TEXT)


class Source(BaseModel):
    version: int
    goods: float
    shipping: float
    proof: str = Field("", max_length=TEXT)


class Result(BaseModel):
    version: int
    result: str = Field("", max_length=30)
    reference: str = Field("", max_length=200)
    proof: str = Field("", max_length=TEXT)
    occurredAt: str = Field("", max_length=30)
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)


class Attempt(Result):
    amount: float


class Later(Result):
    conflictChecked: bool = False


class Credit(BaseModel):
    version: int
    disputeId: str = Field("", max_length=60)
    amount: float
    proof: str = Field("", max_length=TEXT)


class NewDispute(BaseModel):
    provider: str = Field("", max_length=40)
    kind: str = Field("", max_length=30)
    externalReference: str = Field("", max_length=200)
    providerDeadline: str = Field("", max_length=30)
    ownerId: str = Field("", max_length=60)
    nextCheck: str = Field("", max_length=30)
    proof: str = Field("", max_length=1000)
    notes: str = Field("", max_length=TEXT)


class DisputeUpdate(BaseModel):
    version: int
    result: str = Field("", max_length=40)
    proof: str = Field("", max_length=1000)
    notes: str = Field("", max_length=TEXT)
    nextCheck: str = Field("", max_length=30)
    occurredAt: str = Field("", max_length=30)
    eventId: str = Field("", max_length=200)
    allowRevision: bool = False
    settlement: str = Field("", max_length=30)
    bankCredit: float | None = None
    currency: str = Field("", max_length=10)
    capturedAmount: float | None = None
    externalReference: str = Field("", max_length=200)


class Verification(BaseModel):
    version: int
    ticketVersion: int
    result: str = Field("", max_length=40)
    proof: str = Field("", max_length=250)
    confirmed: bool = False
    amount: float | None = None
    currency: str = Field("", max_length=10)
    paymentReference: str = Field("", max_length=150)
    disputeId: str = Field("", max_length=60)
    provider: str = Field("", max_length=40)
    externalReference: str = Field("", max_length=200)
    providerDeadline: str = Field("", max_length=30)
    nextCheck: str = Field("", max_length=30)


# ---- who sees which evidence ----------------------------------------------------------------

def _money(ws, user, ticket):
    """Works with this payment: Finance, dispute staff, or a manager who decides for this market."""
    return bool(ticket) and (can(ws, user, "finance") or can(ws, user, "dispute") or manager_may_decide(user, ticket))


_SOURCE = ("proposedBalance", "authorization")


def _shown_refund(ws, user, r):
    """The record as this person may read it. Finance's receipt evidence can name the payment itself."""
    if _money(ws, user, ws.tickets.get(r["ticketId"])):
        return r
    bare = lambda x: {k: v for k, v in x.items() if k not in _SOURCE} if isinstance(x, dict) else x  # noqa: E731
    before = lambda x: {**bare(x), **({"before": bare(x["before"])} if "before" in x else {})}  # noqa: E731
    out = bare(r)
    if r.get("amendment"):
        out["amendment"] = before(r["amendment"])
    out["history"] = [{**{k: v for k, v in h.items() if k != "balance"}, "evidence": WITHHELD} if h.get("balance") else {**before(h), **({"proposal": pick(h["proposal"], ("revision", "reason", "evidence"))} if h.get("proposal") else {})}
                      for h in r.get("history") or []]
    return out


def _shown_dispute(ws, user, d):
    if _money(ws, user, ws.tickets.get(d["ticketId"])):
        return d
    words = disputes.private_words(ws, d)
    # Notes and proof that name the payment are withheld wherever they were repeated. Every entry also holds copies of the evidence before and after it.
    clean = lambda x: {**{k: v for k, v in x.items() if k not in ("before", "after")}, **{k: WITHHELD for k in ("notes", "proof", "eventId") if disputes.repeats_private(x.get(k), words)}}  # noqa: E731
    out = {k: v for k, v in clean(d).items() if k not in ("paymentReference", "providerPaymentId")}
    if any(disputes.repeats_private(x, words) for x in d.get("submissionIds") or []):
        out["submissionIds"] = []
    return {**out, "history": [clean(h) for h in d.get("history") or []]}


def _listing(ctx, collection, q, page, shown, row):
    """Newest first. The search looks only at what this person may read."""
    ws, user = ctx.ws, ctx.user
    require_read(ws, user)
    if q.strip():
        ws.tickets.all(), ws.customers.all()
        search = RecordSearch(ws, q, can(ws, user, "finance"))
        rows, about = _paged([r for r in reversed(collection.all()) if search.linked(shown(ws, user, r))], page)
    else:
        rows, at, pages, total = collection.latest(page, PAGE)
        about = {"total": total, "page": at, "pages": pages}
    return {**about, "rows": [row(ws, r) for r in rows]}


def _choices(ctx, q, may):
    """Open tickets this person may choose, newest first. Typing narrows them to any customer, ticket or order."""
    ws, found = ctx.ws, []
    require_read(ws, ctx.user)
    search = RecordSearch(ws, q, can(ws, ctx.user, "finance"))
    for t in reversed(ws.tickets.all()):
        if not t.get("test") and not terminal(t) and may(t) and search.ticket(t):
            if len(found) == CHOICES:
                return {"rows": found, "more": True}
            found.append({"id": t["id"], "label": f"{t['id']} · {ws.customers.get(t['customerId'])['name']} · {refund_order_context(ws, t)['order'] or order_of(t) or 'Order not linked'}"})
    return {"rows": found, "more": False}


# ---- refunds: reading -----------------------------------------------------------------------

def _find(ws, refund_id):
    r = ws.refunds.get(refund_id)
    if not r:
        raise NotFound("Refund not found.")
    return r


def _refund_row(ws, r):
    balance, note = refund_balance(r), ""
    if any(a.get("awaitingVerification") for a in r.get("attempts") or []):
        note = "Evidence awaiting verification"
    elif r["status"] == "Pending decision" and not refunds.refund_limit(ws, r):
        note = "Finance proof needed"
    elif r["status"] == "Approved" and balance["available"] and refunds.payment_hold(ws, r):
        note = "Payment on hold"
    return {**{k: r.get(k) for k in ("id", "ticketId", "order", "status", "currency")}, "revision": r.get("revision") or 1, "note": note, **balance}


@router.get("/refunds")
def refund_list(q: str = "", page: int = 1, session=Session):
    return read(session, lambda ctx: _listing(ctx, ctx.ws.refunds, q, page, _shown_refund, _refund_row))


def _panel(ws, r, money, limit):
    """What the original payment allows, and the first reason money may not move."""
    source, release = (limit or {}).get("source"), r.get("release") or {}
    standard = release.get("type") == "Standard"
    hold = refunds.payment_hold(ws, r) if (r["status"] == "Approved" or r["status"] == "Pending decision" and source and standard) and refund_balance(r)["available"] else ""
    order, lines = ws.orders.get(source["orderId"]) if source and source.get("orderId") else None, []
    for i in release.get("lines") or []:
        line = next((x for x in (order or {}).get("lines") or [] if x["id"] == i.get("lineId")), None)
        most = next((x["amount"] for x in (source or {}).get("lineLimits") or [] if x["lineId"] == i.get("lineId")), None)
        if line and most is not None:
            lines.append({"title": line["title"], "quantity": i["quantity"], "bought": line["quantity"], "ceiling": refunds.cents(most) * i["quantity"] // line["quantity"] / 100})
    evidence = source and source["source"] == EVIDENCE
    return {"requestedBy": staff_label(ws, r.get("requesterId"), r.get("requesterId") or ""), "country": r.get("country") or ws.tickets.get(r["ticketId"])["country"],
            "release": {"type": release.get("type") or "Standard", **{k: release.get(k) for k in ("quantity", "item", "basis", "routeProof", "dueBy")}}, "lines": lines, "hold": hold or (limit or {}).get("issue") or "",
            "source": source and {**{k: source.get(k) for k in ("source", "goods", "shipping")}, "remaining": limit["remaining"], "others": limit["otherAuthorisations"], "actor": source.get("actor") if evidence else None,
                                  "proof": (source.get("proof") if money else WITHHELD) if evidence else None}}


def _attempt_row(a):
    return {**{k: a.get(k) for k in ("id", "amount", "result", "occurredAt", "recordedAt", "creditDisputeId")}, "reference": a.get("reference") or "", "proof": a.get("proof") or "", "waiting": bool(a.get("awaitingVerification")),
            "open": a["result"] in WAITING, "evidence": [{k: e.get(k) for k in ("occurredAt", "actor", "reportedResult", "proof")} for e in a.get("reconciliationEvidence") or []]}


def _trail(h):
    proposal = h.get("proposal")
    return {"action": h.get("action") or "Imported event", "actor": h.get("actor") or "Earlier actor unavailable", "at": h.get("at"), "note": h.get("note") or h.get("proof") or h.get("evidence") or "", "outcome": h.get("decision") or h.get("result") or "",
            "proposal": {k: proposal.get(k) for k in ("revision", "reason", "evidence")} if proposal else None, "cap": {"before": h.get("before"), "after": h["cap"]} if "cap" in h else None, "scope": h.get("scope")}


def _refund_flags(ws, r, user, ticket, limit, issue):
    """The actions the approved screen offers. Each save checks its own again."""
    active, finance, work = not terminal(ticket), eligible_user(ws, user, "finance", ticket), eligible_user(ws, user, "work", ticket)
    order, waiting = refund_order_balance(ws, r), any(not x.get("final") for x in ws.refunds.where(ledgerId=r["ledgerId"]))
    pending, approved = r["status"] == "Pending decision", r["status"] == "Approved" and not order["reserved"] and not waiting
    payable = approved and finance and refund_balance(r)["available"] > 0 and not issue
    flags = {"source": pending and finance and not same_person(ws, user["id"], r.get("approverId")) and ((limit or {}).get("source") or {}).get("source") != SHOPIFY,
             "decide": pending and manager_may_decide(user, ticket) and not same_person(ws, user["id"], r.get("requesterId")), "answer": r["status"] == "Need information" and (finance or work),
             "credit": payable and bool(refunds.open_bank_credits(ws, r)), "attempt": payable and not refunds.payment_hold(ws, r), "revise": approved and (finance or work), "result": finance}
    return {k: bool(v and active) for k, v in flags.items()}


@router.get("/refunds/{refund_id}")
def refund_detail(refund_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = _find(ws, refund_id)
        t, seen, issue, limit = ws.tickets.get(r["ticketId"]), _shown_refund(ws, user, r), refund_scope_issue(ws, r), refunds.refund_limit(ws, r)
        ledger, decided = ws.refund_ledgers.get(r["ledgerId"]) or {}, r.get("authorization") or {}
        balance = refund_balance(r)
        members = ws.refunds.where(ledgerId=r["ledgerId"])
        return {**{k: r.get(k) for k in ("id", "ticketId", "order", "brand", "currency", "goods", "shipping", "status", "requestId", "requestRevision", "ledgerId")}, "revision": r.get("revision") or 1, "balance": balance,
                "ledger": refund_order_balance(ws, r), "panel": _panel(ws, r, _money(ws, user, t), limit), "reason": r.get("reason") or decided.get("note") or "Imported sample", "evidence": r.get("evidence") or "",
                "decision": "Awaiting manager decision" if r["status"] == "Pending decision" else r.get("decisionNote") or decided.get("note") or "Awaiting manager decision", "issue": issue, "closed": terminal(t),
                "allocations": [{**{k: x.get(k) for k in ("id", "ticketId", "requestId", "requestRevision", "status", "currency")}, **refund_balance(x)} for x in members],
                "attempts": [_attempt_row(a) for a in r.get("attempts") or []], "history": [_trail(h) for h in [*(seen.get("history") or []), *(ledger.get("history") or [])]],
                "may": _refund_flags(ws, r, user, t, limit, issue), "reverify": bool(r.get("sourceHistoryIncomplete") and not limit and balance["available"] > 0)}
    return read(session, build)


# ---- refunds: asking ------------------------------------------------------------------------

def _may_ask(ws, user, ticket):
    return eligible_user(ws, user, "work", ticket) or eligible_user(ws, user, "finance", ticket)


@router.get("/refund-tickets")
def refund_tickets(q: str = "", session=Session):
    return read(session, lambda ctx: _choices(ctx, q, lambda t: _may_ask(ctx.ws, ctx.user, t) and refund_order_context(ctx.ws, t)["order"]))


def _scope_choice(ws, q):
    """One approved request a refund can follow, with the routes and inspected goods it offers."""
    returned = next(iter(ws.returns.where(requestId=q["id"])), None)
    routes = refunds.ROUTES if q["kind"] == "Return" else (refunds.ROUTES[0], refunds.ROUTES[3]) if q["kind"] == "Cancellation" or q.get("itemLines") else ()
    return {"id": q["id"], "kind": q["kind"], "label": f"{q['kind']} · {q['id']} · Revision {q['revision']}", "routes": routes,
            "received": [{k: i.get(k) for k in ("lineId", "name", "received")} for i in returned["items"] if i["received"]] if returned and inspection_satisfied(returned) else []}


@router.get("/tickets/{ticket_id}/refund-form")
def refund_form(ticket_id: str, previous: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        t, old = _ticket(ws, ticket_id), _find(ws, previous) if previous else None
        if not _may_ask(ws, user, t):
            raise Denied("CS or Finance permission within this ticket market is required.")
        if terminal(t):
            raise Refused("Reopen the ticket before recording a new finance action.")
        if old and old["ticketId"] != t["id"]:
            raise NotFound("Refund not found.")
        context, known = refund_order_context(ws, t), refunds.find_order_refund(ws, t)
        issue = "Reverify the Shopify order link before requesting a refund." if context["issue"] else purchase_conflict(ws, t)
        if issue or not old and not context["order"]:
            raise Refused(issue or "Link and verify the customer order before requesting a refund.")
        taken = {i for x in ws.refunds.where(ticketId=t["id"]) if x is not old and x["status"] != "Rejected" and ws.requests.get(x.get("requestId")) for i in same_service(ws, ws.requests.get(x["requestId"]))}
        offered = [q for q in current_requests(ws, t["id"]) if q.get("final") and q["status"] == "Approved" and q["id"] not in taken]
        if not old and known and not offered:
            same = next((x for x in ws.refunds.where(ledgerId=known["ledgerId"]) if x["ticketId"] == t["id"] and x["status"] != "Rejected"), None)
            if same:
                return {"open": same["id"]}
        shared = old or known
        ledger = refund_order_balance(ws, shared) if shared else None
        managers = [u for u in approvers(ws, t) if not same_person(ws, u["id"], user["id"])]
        finance = eligible_user(ws, user, "finance", t)
        return {"open": None, "ticketVersion": t["version"], "mine": finance or not (t.get("worker") or t.get("workerId")) or t.get("workerId") == user["id"], "customer": ws.customers.get(t["customerId"])["name"], "brand": t["brand"], "order": context["order"],
                "currency": (shared or {}).get("currency") or context["currency"] or CURRENCY.get(t["country"], "USD"), "currencyFixed": bool(shared or context["verified"]), "verified": context["verified"], "currencies": CURRENCIES,
                "ledger": ledger and {"id": shared["ledgerId"], **ledger}, "linkRequired": bool(old and old.get("requestId") or known and not old), "requests": [_scope_choice(ws, q) for q in offered], "bases": refunds.BASES,
                "managers": _people(ws, managers), "managerId": next((u["id"] for u in managers if "cm" in u["roles"]), managers[0]["id"] if managers else ""),
                "previous": old and {**{k: old.get(k) for k in ("id", "goods", "shipping", "requestId")}, "version": old.get("version") or 1, "route": (old.get("release") or {}).get("type") or "Standard", "total": refund_balance(old)["total"]}}
    return read(session, build)


def _asked(body):
    return {"ticket_version": body.ticketVersion, "checked_order": body.checkedOrder, "request_id": body.requestId, "goods": body.goods, "shipping": body.shipping, "reason": body.reason, "evidence": body.evidence, "approver_id": body.approverId,
            **{k: getattr(body, k) for k in ("route", "lineId", "quantity", "basis", "dueBy", "routeProof")}}


@router.post("/tickets/{ticket_id}/refunds")
def ask(ticket_id: str, body: NewRefund, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", _ticket(ctx.ws, ticket_id)["id"], body.reason)
        r = finance_desk.submit_request(ctx.ws, ctx.user, ticket_id, currency=body.currency, ledger_id=body.ledgerId, ledger_version=body.ledgerVersion, **_asked(body))
        ctx.about("refund", r["id"])
        return {"id": r["id"], "status": r["status"]}
    return write(request, session, "refund.request", {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


def _change(request, session, action, refund_id, body, reason, change):
    def run(ctx):
        ctx.about("refund", refund_id, reason)
        r = _find(ctx.ws, refund_id)
        change(ctx.ws, r, ctx.user)
        return {"id": r["id"], "status": r["status"]}
    return write(request, session, action, {"refund": refund_id, **body.model_dump(mode="json")}, run)


@router.post("/refunds/{refund_id}/revisions")
def revise(refund_id: str, body: Revision, request: Request, session=Session):
    return _change(request, session, "refund.revise", refund_id, body, body.reason, lambda ws, r, user: finance_desk.submit_revision(ws, r, user, version=body.version, **_asked(body)))


@router.post("/refunds/{refund_id}/decision")
def decide(refund_id: str, body: RefundDecision, request: Request, session=Session):
    return _change(request, session, "refund.decide", refund_id, body, body.note, lambda ws, r, user: finance_desk.decide(
        ws, r, user, token=body.token, decision=body.decision, note=body.note, checked_balance=body.checkedBalance, early_approved=body.earlyApproved))


@router.post("/refunds/{refund_id}/answer")
def answer(refund_id: str, body: RefundNote, request: Request, session=Session):
    return _change(request, session, "refund.answer", refund_id, body, body.note, lambda ws, r, user: finance_desk.answer(ws, r, user, version=body.version, note=body.note))


@router.post("/refunds/{refund_id}/payment-source")
def source(refund_id: str, body: Source, request: Request, session=Session):
    return _change(request, session, "refund.source", refund_id, body, "", lambda ws, r, user: finance_desk.record_source(ws, r, user, version=body.version, goods=body.goods, shipping=body.shipping, proof=body.proof))


@router.post("/refunds/{refund_id}/bank-credits")
def credit(refund_id: str, body: Credit, request: Request, session=Session):
    return _change(request, session, "refund.bank-credit", refund_id, body, body.proof, lambda ws, r, user: finance_desk.use_bank_credit(ws, r, user, version=body.version, dispute_id=body.disputeId, amount=body.amount, proof=body.proof))


def _result(request, session, refund_id, body, **more):
    def run(ctx):
        ctx.about("refund", refund_id, body.proof)
        saved = finance_desk.record_result(ctx.ws, _find(ctx.ws, refund_id), ctx.user, version=body.version, result=body.result, reference=body.reference, proof=body.proof, occurred_at=body.occurredAt, owner_id=body.ownerId, due_at=body.due, **more)
        return {"id": saved["id"], "result": saved["result"], "waiting": bool(saved.get("awaitingVerification"))}
    return write(request, session, "refund.result", {"refund": refund_id, "attempt": more.get("attempt_id", ""), **body.model_dump(mode="json")}, run)


@router.post("/refunds/{refund_id}/attempts")
def new_attempt(refund_id: str, body: Attempt, request: Request, session=Session):
    return _result(request, session, refund_id, body, amount=body.amount)


@router.post("/refunds/{refund_id}/attempts/{attempt_id}/result")
def later_result(refund_id: str, attempt_id: str, body: Later, request: Request, session=Session):
    return _result(request, session, refund_id, body, attempt_id=attempt_id, conflict_checked=body.conflictChecked)


@router.get("/refunds/{refund_id}/forms/{form}")
def refund_forms(refund_id: str, form: str, session=Session):
    """The facts one refund dialog was opened on. The save compares the version or token it carries back."""
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = _find(ws, refund_id)
        t, limit = ws.tickets.get(r["ticketId"]), refunds.refund_limit(ws, r)
        flags = _refund_flags(ws, r, user, t, limit, refund_scope_issue(ws, r))
        if form not in flags:
            raise NotFound("Nothing was found at this address.")
        if not flags[form]:
            raise Refused("This action is not available for the refund's current state or your access. Check its latest details.")
        balance, order = refund_balance(r), refund_order_balance(ws, r)
        out = {**{k: r.get(k) for k in ("id", "ticketId", "order", "currency", "goods", "shipping", "requestId", "requestRevision", "reason", "evidence", "proposedOrderCap", "decisionNote")}, "version": r.get("version") or 1, "balance": balance, "ledger": order,
               "due": ist_local(future(24, ws.now))}
        if form == "decide":
            out.update(token=refunds.refund_token(r), panel=_panel(ws, r, True, limit), checksBalance=((limit or {}).get("source") or {}).get("source") == EVIDENCE, early=(r.get("release") or {}).get("type") in refunds.EARLY)
        elif form == "credit":
            out["credits"] = refunds.open_bank_credits(ws, r)
        elif form in ("attempt", "result"):
            out.update(outcomes=refunds.OUTCOMES, owners=_people(ws, eligible_users(ws, "finance", t)), ownerId=user["id"], issue=refund_scope_issue(ws, r), attempts=[_attempt_row(a) for a in r["attempts"] if a["result"] in WAITING])
        return out
    return read(session, build)


# ---- disputes -------------------------------------------------------------------------------

def _dispute_row(ws, d):
    return {**{k: d.get(k) for k in ("id", "ticketId", "status", "due", "providerDeadline")}, "owner": staff_label(ws, d.get("ownerId"), d.get("owner") or "")}


@router.get("/disputes")
def dispute_list(q: str = "", page: int = 1, session=Session):
    return read(session, lambda ctx: _listing(ctx, ctx.ws.disputes, q, page, _shown_dispute, _dispute_row))


@router.get("/dispute-tickets")
def dispute_tickets(q: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        if not can(ws, user, "dispute"):
            raise Denied("Registering a dispute needs dispute access.")
        out = _choices(ctx, q, lambda t: eligible_user(ws, user, "dispute", t))
        return {**out, "providers": disputes.PROVIDERS, "kinds": disputes.KINDS, "nextCheck": ist_local(future(24, ws.now))}
    return read(session, build)


@router.get("/tickets/{ticket_id}/dispute-owners")
def dispute_owners(ticket_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        t = _ticket(ws, ticket_id)
        if not eligible_user(ws, user, "dispute", t):
            raise Denied("Registering a dispute needs dispute access.")
        return {"owners": _people(ws, eligible_users(ws, "dispute", t)), "ownerId": user["id"] if eligible_user(ws, user, "dispute", t) else preferred_owner(ws, "dispute", t)}
    return read(session, build)


@router.post("/tickets/{ticket_id}/disputes")
def new_dispute(ticket_id: str, body: NewDispute, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", _ticket(ctx.ws, ticket_id)["id"], body.notes)
        d = disputes.register_dispute(ctx.ws, ctx.user, ticket_id, external_reference=body.externalReference, provider=body.provider, kind=body.kind, provider_deadline=body.providerDeadline, owner_id=body.ownerId, next_check=body.nextCheck,
                                      notes=body.notes, proof=body.proof)
        ctx.about("dispute", d["id"])
        return {"id": d["id"]}
    return write(request, session, "dispute.register", {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


def _find_dispute(ws, dispute_id):
    d = ws.disputes.get(dispute_id)
    if not d:
        raise NotFound("Dispute not found.")
    return d


@router.get("/disputes/{dispute_id}")
def dispute_detail(dispute_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        d = _shown_dispute(ws, user, _find_dispute(ws, dispute_id))
        t, closed = ws.tickets.get(d["ticketId"]), d["status"] == disputes.CLOSED
        out = {**{k: d.get(k) for k in ("id", "ticketId", "status", "provider", "externalReference", "providerDeadline", "kind", "paymentReference", "currency", "amount", "settlement", "bankCredit", "orderReference", "submittedAt", "lastProviderUpdate",
                                        "nextCheck")}, "submitted": bool(d.get("submitted")), "owner": staff_label(ws, d.get("ownerId"), d.get("owner") or ""), "closed": closed, "notice": (d.get("customerNotice") or {}).get("evidence"),
               "history": [{"action": h["action"], "notes": h.get("notes") or (h.get("after") or {}).get("notes") or "", "proof": h.get("proof") or (h.get("after") or {}).get("proof") or h.get("evidence") or "", "actor": h.get("actor") or "Imported source",
                            "recordedAt": h.get("recordedAt") or h.get("at"), "occurredAt": h.get("occurredAt")} for h in d.get("history") or []],
               "ticketClosed": terminal(t), "may": {"update": not closed and not terminal(t) and eligible_user(ws, user, "dispute", t)}}
        if out["may"]["update"]:
            ahead = ms(d.get("nextCheck")) is not None and ms(d["nextCheck"]) > ms(ws.now)
            payment = refunds.credit_evidence(ws, d)
            out["form"] = {"version": d.get("version") or 1, "updates": disputes.UPDATES[1:] if d.get("submitted") else disputes.UPDATES, "proof": d.get("proof") or "", "notes": d.get("notes") or "", "nextCheck": ist_local(d["nextCheck"] if ahead else future(24, ws.now)),
                           "settlements": disputes.SETTLEMENTS, "currencies": CURRENCIES, "currency": payment["currency"] or CURRENCY.get(t["country"], "USD"), "capturedAmount": payment["capturedAmount"] or None}
        return out
    return read(session, build)


@router.post("/disputes/{dispute_id}/updates")
def update_dispute(dispute_id: str, body: DisputeUpdate, request: Request, session=Session):
    def run(ctx):
        ctx.about("dispute", _find_dispute(ctx.ws, dispute_id)["id"], body.notes)
        d = disputes.save_dispute_update(ctx.ws, dispute_id, ctx.user, version=body.version, result=body.result, proof=body.proof, notes=body.notes, next_check=body.nextCheck, occurred_at=body.occurredAt, event_id=body.eventId,
                                         allow_revision=body.allowRevision, settlement=body.settlement, bank_credit=body.bankCredit, currency=body.currency, captured_amount=body.capturedAmount, external_reference=body.externalReference)
        return {"id": d["id"], "status": d["status"]}
    return write(request, session, "dispute.update", {"dispute": dispute_id, **body.model_dump(mode="json")}, run)


# ---- Finance's check of a reported dispute --------------------------------------------------

@router.get("/payment-checks")
def payment_checks(q: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        search, book = RecordSearch(ws, q, can(ws, user, "finance")), TaskBook(ws)
        return {"rows": [{**{k: x[k] for k in ("id", "ticketId", "dueAt")}, "owner": book.owner(x["ownerId"]), "escalated": bool(x["paymentReview"].get("escalatedAt")), "mayVerify": may_verify(ws, x, user)}
                         for x in open_payment_reviews(ws) if search.task(x, book.owner(x["ownerId"]))]}
    return read(session, build)


@router.get("/payment-checks/{task_id}")
def payment_check(task_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        task = ws.tasks.get(task_id)
        if not task or not task.get("paymentReview"):
            raise NotFound("Finance check not found.")
        if task["status"] != "open":
            raise Refused("The Finance check is no longer open.")
        if not may_verify(ws, task, user):
            raise Denied("A separate authorised Finance reviewer must verify this payment.")
        review, t = task["paymentReview"], ws.tickets.get(task["ticketId"])
        known, payment = verification.matching_disputes(ws, task), refunds.credit_evidence(ws, t)
        return {"id": task["id"], "version": review["version"], "ticketVersion": t["version"], "ticketId": t["id"], "country": t["country"], "order": order_of(t), "nextCheck": review["nextCheck"],
                "results": [x for x in verification.RESULTS if x != verification.LINK or known], "disputes": [{"id": d["id"], "label": f"{d['id']} · {d.get('externalReference') or 'Reference required'}", "providerDeadline": d.get("providerDeadline")} for d in known],
                "providers": disputes.PROVIDERS, "currencies": ["GBP", "USD", "EUR"], "currency": payment["currency"] or verification.CURRENCY.get(t["country"], "GBP"), "check": ist_local(future(1, ws.now))}
    return read(session, build)


@router.post("/payment-checks/{task_id}/verification")
def verify(task_id: str, body: Verification, request: Request, session=Session):
    def run(ctx):
        ctx.about("task", task_id)
        d = verification.verify_payment(ctx.ws, task_id, ctx.user, version=body.version, ticket_version=body.ticketVersion, result=body.result, proof=body.proof, confirmed=body.confirmed, amount=body.amount, currency=body.currency,
                                        payment_reference=body.paymentReference, dispute_id=body.disputeId, provider=body.provider, external_reference=body.externalReference, provider_deadline=body.providerDeadline, next_check=body.nextCheck)
        return {"disputeId": d["id"] if d else None}
    return write(request, session, "payment.verify", {"task": task_id, **body.model_dump(mode="json")}, run)
