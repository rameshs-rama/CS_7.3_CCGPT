"""M06 All Tickets: the shared ticket list, the ticket page and every change made on it."""
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from .. import drafts
from ..database import engine
from ..domain import ai_drafts, classification, concerns, followups, handover, status, suggestions, updates
from ..domain.access import assert_active_work, can, eligible_user, manager_may_decide, role_names, task_owner_eligible, terminal, user_in_scope
from ..domain.catalog import usable_category
from ..domain.config import STORE, STORE_BY_COUNTRY
from ..domain.contacts import RecordSearch
from ..domain.customers import require_read
from ..domain.downloads import allowed
from ..domain.insights import Filters as TicketFilter
from ..domain.markets import acknowledge_market, market_paused, monitor_ok, pending_market
from ..domain.orders import history_available, verified_context
from ..domain.replacements import scope_confirmed
from ..domain.questions import check_call
from ..domain.revisions import current as current_revision
from ..domain.tasks import TaskBook
from ..domain.tickets import current_requests, question_summary, staff_label, ticket_row
from ..domain.timing import HISTORY_REASONS, case_timing
from ..domain.triage import may_verify
from ..errors import Denied, NotFound
from ..js import future, ist_local, ms
from .filters import Filters, created_within, described, period_words
from .http import Session, read, write
from .m05_new_query import Proof, Question, choices

router = APIRouter(tags=["M06 All Tickets"])
PAGE = 10


class Versioned(BaseModel):
    version: int


class Update(Versioned):
    kind: str = Field(max_length=40)
    text: str = Field(max_length=10000)
    at: str = Field(max_length=30)
    taskId: str = Field("", max_length=60)
    requestId: str = Field("", max_length=60)
    refundTreatment: str = Field("", max_length=40)
    confirmed: bool = False
    earlier: bool = False
    historicalReason: str = Field("", max_length=60)
    historicalReference: str = Field("", max_length=250)
    correctedFrom: str = Field("", max_length=30)


class State(Versioned):
    status: str = Field(max_length=40)
    note: str = Field(max_length=4000)
    confirmed: bool = False
    takeClosure: bool = False


class Owner(Versioned):
    ownerId: str = Field(max_length=60)


class Work(Versioned):
    start: bool


class Handover(Versioned):
    action: Literal["Request", "Accept", "Decline", "Withdraw", "Supervisor transfer"]
    successorId: str = Field("", max_length=60)
    reason: Literal["", *handover.TRANSFER_REASONS] = ""


class Classification(Versioned):
    queryTypeId: str = Field("", max_length=60)
    mainCategoryId: str = Field("", max_length=60)
    childCategoryId: str = Field("", max_length=60)
    productId: str = Field("", max_length=60)
    reason: str = Field(max_length=2000)


class FollowUp(Versioned):
    title: str = Field(max_length=80)
    ownerId: str = Field(max_length=60)
    dueAt: str = Field(max_length=30)


class Questions(Versioned):
    messageId: str = Field("", max_length=250)
    callId: str = Field("", max_length=60)
    questions: list[Question] = Field(max_length=200)
    proof: Proof | None = None


class Answers(Versioned):
    questionIds: list[str] = Field(max_length=200)
    answer: str = Field(max_length=4000)
    confirmed: bool = False
    proof: Proof | None = None


class Report(Versioned):
    report: str = Field(max_length=4000)


class Reason(Versioned):
    reason: str = Field(max_length=2000)


class ContactDecision(Versioned):
    action: Literal["outcome", "courtesy", "flag", "escalation"]
    messageId: str = Field(max_length=120)
    channel: str = Field("", max_length=20)
    contactAt: str = Field("", max_length=30)
    reference: str = Field("", max_length=250)
    historicalReason: str = Field("", max_length=60)
    kind: str = Field("", max_length=20)
    decision: str = Field("", max_length=60)
    reason: str = Field("", max_length=2000)
    confirmed: bool = False


class TaskChange(Versioned):
    ownerId: str = Field(max_length=60)
    dueAt: str = Field(max_length=30)
    reason: str = Field(max_length=2000)


class Reminder(Versioned):
    at: str | None = Field(None, max_length=30)


class Completion(Versioned):
    outcome: str = Field(max_length=60)
    note: str = Field(max_length=4000)
    confirmed: bool = False
    contactAt: str | None = Field(None, max_length=30)
    reference: str = Field("", max_length=250)


# ---- reading -------------------------------------------------------------------------------

def _ticket(ws, ticket_id):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    return ticket


def _people(ws, users):
    """Choices of a person: the name, the address when two people share it, and their roles."""
    names = [u["name"] for u in ws.users]
    return [{"id": u["id"], "name": u["name"], "label": " · ".join([u["name"], *([u.get("email") or u["id"]] if names.count(u["name"]) > 1 else []), role_names(ws, u)])} for u in users]


def _opens(ws, task, ticket, user):
    """What "Open related action" leads to. None is the ticket itself."""
    if task["step"] == "verify-payment":
        return "payment" if may_verify(ws, task, user) else None
    if task["step"] == "email-escalation":
        return None if any((m.get("escalation") or {}).get("taskId") == task["id"] for m in concerns.notes(ticket or {})) else "conversation"
    if task["step"] == "customer-update" or task["sourceType"] == "request" and task["step"] in ("rejection", "remedy"):
        return None
    return task["sourceType"] if task["sourceType"] in ("call", "request", "waiver", "return", "refund", "dispute", "parcel", "review") else None


def _others_changes(ticket, user):
    """How many entries come from someone else. A person writing an update must have read them all."""
    return sum(e.get("actorId") != user["id"] for e in ticket.get("events") or [])


def _workers(ws, ticket):
    return [u for u in ws.users if eligible_user(ws, u, "work", ticket)]


class TicketList:
    """The list as filtered on screen. The download of the list uses the same choices."""

    def __init__(self, q: str = Query("", max_length=2000), status: str = Query("", max_length=60), open_only: bool = False, owner: str = Query("", max_length=60), start: str = Query("", max_length=10), end: str = Query("", max_length=10), filters: dict = Filters):
        self.q, self.status, self.open_only, self.owner, self.start, self.end, self.filters = q, status, open_only, owner, start, end, filters

    def find(self, ws, user):
        require_read(ws, user)
        look, made, keep = RecordSearch(ws, self.q, show_financial=can(ws, user, "finance")), created_within(self.start, self.end), TicketFilter(ws, self.filters)
        return [t for t in (ws.tickets.where(status=self.status) if self.status else ws.tickets) if not t.get("test") and keep.match(t) and made(t) and (not self.open_only or not terminal(t)) and (not self.owner or t.get("ownerId") == self.owner) and look.ticket(t)]


@router.get("/tickets")
def tickets(page: int = 1, chosen: TicketList = Depends(), session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        found = chosen.find(ws, user)
        pages = max(1, -(-len(found) // PAGE))
        at = min(max(1, page), pages)
        narrowed = chosen.filters or chosen.start or chosen.end
        return {"rows": [ticket_row(ws, t) for t in found[(at - 1) * PAGE:at * PAGE]], "total": len(found), "page": at, "pages": pages, "statuses": [s["name"] for s in ws.master("Query Statuses")],
                "ownerName": TaskBook(ws).owner(chosen.owner) if chosen.owner else "", "report": described(ws, chosen.filters, period_words(chosen.start, chosen.end)) if narrowed else "", "mayWork": can(ws, user, "work"), "mayExport": allowed(ws, user, "filtered-tickets")}
    return read(session, build)


def task_row(ws, task, now):
    label = lambda i: staff_label(ws, i, TaskBook(ws).owner(i)) if i else ""  # noqa: E731
    overdue = task["status"] == "open" and ms(task["dueAt"]) < ms(now)
    return {**{k: task.get(k) for k in ("id", "ticketId", "sourceId", "sourceType", "step", "title", "status", "dueAt", "recoveryDueAt", "firstMissedAt")}, "owner": label(task["ownerId"]) or "Needs reassignment", "missedBy": label(task.get("ownerAtFirstMiss")),
            "overdue": overdue, "minutesLate": max(1, int((ms(now) - ms(task["dueAt"])) // 60000)) if overdue else 0}


def _context_cells(ws, ticket):
    """The four facts shown on every ticket: inbox, conversation, purchase and optional review."""
    link, email = ticket.get("shopifyLink") or {}, ticket.get("email") or {}
    store = STORE.get(ticket.get("mailboxId") or ticket.get("emailMailboxId") or email.get("mailboxId") or link.get("storeId")) or STORE_BY_COUNTRY.get(ticket.get("country")) or {}
    messages, purchase = ws.messages.where(ticketId=ticket["id"]), verified_context(ws, ticket)
    waiting = ("Customer reply to review" if any(m.get("unread") for m in messages) else "Reply or evidence required" if concerns.unanswered_mail(ws, ticket["id"])
               else "Check message topic" if concerns.pending_topics(ws, ticket) else "Shared with the team")
    shop = ws.shops.get(link.get("storeId")) if link else None
    old = bool(link) and (not purchase["valid"] or not shop or shop.get("readAllOrders") is False and not history_available(purchase["order"], shop))
    order = link.get("orderName") or link.get("orderId")
    title, detail = (("Order verification needs review · historical only", f"{order} · {purchase['reason'] or 'Outside available history'}") if old else ("Order linked (demo)", order) if purchase["valid"]
                     else ("Order not verified in Shopify", "Match the store, customer and product"))
    reviews = ws.reviews.where(ticketId=ticket["id"])
    count = len(messages)
    return [["Country inbox", store.get("name") or "Select source store", store.get("email") or "No mailbox selected"],
            ["Customer conversation", f"{count} email message{'' if count == 1 else 's'}", f"{'Needs classification' if ticket.get('type') == 'Unclassified' else ticket.get('type')} · {waiting}"],
            ["Shopify context", title, detail], ["Optional review", reviews[-1]["status"] if reviews else "No request prepared", "Never required for closure"]]


def _referral(ws, ticket, user):
    waiting = pending_market(ticket)
    if not waiting:
        mailbox = STORE.get((ticket.get("email") or {}).get("mailboxId")) or {}
        return {"archived": market_paused(ws, ticket.get("country")) or bool(mailbox) and market_paused(ws, mailbox["country"]), "items": []}
    name = lambda i: (ws.users.get(i) or {}).get("name") or ""  # noqa: E731
    return {"archived": True, "items": [{**{k: i.get(k) for k in ("status", "source", "subject", "receivedAt", "dueAt")}, "lead": name(i["leadId"]), "backup": name(i["backupId"])} for i in waiting],
            "mayAcknowledge": all(user["id"] in (i["leadId"], i["backupId"]) and monitor_ok(ws, user, i["country"]) for i in waiting)}


def _triage(ws, ticket, user):
    """Safety and Finance are separate lines, with separate owners (MD-06, MD-07)."""
    owner, lines = TaskBook(ws).owner, []
    cases = [t for t in ws.tasks.where(ticketId=ticket["id"]) if t.get("safetyReview")]
    safety = next((t for t in cases if t["status"] == "open"), None) or next((t for t in cases if not t["safetyReview"].get("customerOutcome")), None) or (cases[-1] if cases else None)
    if safety:
        review = safety["safetyReview"]
        lines.append({"kind": "Safety", "status": review["triageStatus"], "signal": review["signal"], "language": review["language"], "owner": owner(safety["ownerId"]), "backup": owner(safety["backupId"]) if safety.get("backupId") else "",
                      "updatedAt": (review.get("customerOutcome") or {}).get("at"), "taskId": safety["id"], "pending": not review.get("customerOutcome")})
    for task in ws.tasks.where(step="verify-payment"):
        review = task["paymentReview"]
        if ticket["id"] not in review["ticketIds"]:
            continue
        dispute, waiting = ws.disputes.get(review["disputeId"]) if review.get("disputeId") else None, task["status"] == "open"
        progress = []
        if dispute:
            progress = [dispute["status"]]
            if dispute.get("settlement"):
                credit = f" {dispute['currency']} {dispute['bankCredit']}" if dispute.get("bankCredit") else ""
                progress += [dispute["settlement"] + credit, "Customer informed" if dispute.get("customerNotice") else "Customer notice due"]
        lines.append({"kind": "Finance", "status": review["status"], "owner": owner(task["ownerId"]), "taskId": task["id"], "dueAt": task["dueAt"], "escalated": bool(review.get("escalatedAt")), "checkedAt": review.get("checkedAt"),
                      "progress": progress, "pending": waiting, "mayVerify": waiting and may_verify(ws, task, user),
                      "disputeId": review.get("disputeId") if not waiting and eligible_user(ws, user, "dispute", ws.tickets.get(task["ticketId"])) else None})
    return lines


def _contacts(ws, ticket, user):
    """Customer updates typed by colleagues. Each waits for a manager's decision or a real outcome."""
    book, rows, first = TaskBook(ws), concerns.notes(ticket), (ticket.get("unreviewedContact") or {}).get("id")
    if not first:
        return []
    out = []
    for m in rows or [ticket["unreviewedContact"]]:
        held = m.get("escalation") or {}
        waiting = bool(held) and not held.get("reviewedBy")
        mine = not waiting and ticket.get("workerId") == user["id"] and m["id"] == first and can(ws, user, "work")
        out.append({"id": m["id"], "text": m["text"], "receivedAt": m.get("receivedAt"), "kind": held.get("kind"), "waiting": waiting, "decision": held.get("decision"), "reason": held.get("reason"),
                    "owner": book.owner((book.get(held.get("taskId")) or {}).get("ownerId") or held.get("ownerId")) if held else "", "backup": book.owner(held["backupId"]) if held.get("backupId") else "",
                    "mayReview": waiting and concerns.may_review(ws, ticket, user), "mayAnswer": mine, "mayAcknowledge": mine and bool(m.get("courtesyOnly")) and not held, "mayFlag": mine and not held})
    return out


def _questions(ws, ticket, user):
    owner, rows = TaskBook(ws).owner, []
    for q in ticket.get("questions") or []:
        task, done = ws.tasks.get(q.get("taskId")) if q.get("taskId") else None, q["status"] == "Answered"
        rows.append({**{k: q.get(k) for k in ("id", "category", "text", "productNames", "sourceCallId", "recoveryDueAt")}, "done": done, "immediate": bool(q.get("immediate")), "by": owner(q.get("answeredById") if done else q["ownerId"]),
                     "at": q.get("answeredAt") if done else q["dueAt"], "missed": not done and bool((task or {}).get("firstMissedAt")), "taskId": (task or {}).get("id"),
                     "waiting": not done and bool(task) and task["status"] == "open" and q["categoryId"] != "CAT-15",
                     "history": [{"action": h["action"], "by": owner(h["actorId"]), "at": h["at"], "reason": h.get("reason") or ""} for h in q.get("history") or [] if h["action"] not in ("Follow-up requested", "Answered immediately")]})
    return rows


def _events(ws, ticket):
    keys = ("at", "recordedAt", "actor", "type", "text", "historicalReason", "historicalReference", "correctedFrom")
    rows = [{k: e[k] for k in keys if e.get(k)} for e in ticket.get("events") or []]
    rows += [{"at": e["at"], "actor": e.get("actor"), "type": "AI · " + e["type"], "text": e.get("detail") or "Recorded draft action"} for e in ws.ai_events.where(ticketId=ticket["id"])]
    return sorted(rows, key=lambda e: -(ms(e["at"]) or 0))


@router.get("/tickets/{ticket_id}")
def ticket_page(ticket_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        t, book = _ticket(ws, ticket_id), TaskBook(ws, user)
        tasks = book.open(t["id"])
        book.sync(t["id"])
        customer, link, email, active = ws.customers.get(t["customerId"]), t.get("shopifyLink") or {}, t.get("email") or {}, not terminal(t)
        work, inside, mine = can(ws, user, "work"), user_in_scope(user, t), t.get("workerId") == user["id"]
        requests = current_requests(ws, t["id"])
        current, call = t.get("handover"), ws.calls.get(t["pendingCallId"]) if t.get("pendingCallId") else None
        prior = next((e["text"] for e in reversed(t.get("events") or []) if e["type"] == "Status" and str(e.get("text") or "").startswith("Resolved:")), None)
        initial = email.get("initialClassification")
        view = {k: t.get(k) for k in ("id", "customerId", "subject", "brand", "country", "status", "type", "category", "version", "lastEditor", "created", "received", "description", "nextAction", "taskOwner", "due", "resolutionDue", "workerId")}
        lag = case_timing({**t, "slaBasis": ""})["ticket_entry_minutes"]
        return {**view, "customer": {k: customer.get(k) for k in ("id", "name", "email", "phone")}, "order": t.get("order") or "", "orderName": t.get("order") or link.get("orderName") or "",
                "product": t.get("product") or ((link.get("snapshot") or {}).get("line") or {}).get("title") or "", "sku": t.get("sku") or "", "evidence": t.get("evidence") or [], "slaBasis": t.get("slaBasis") or "", "lag": lag,
                "worker": staff_label(ws, t.get("workerId"), t.get("worker") or ""), "owner": staff_label(ws, t.get("ownerId"), t.get("owner") or ""), "ownerId": t.get("ownerId"),
                "active": active, "initialClassification": bool(initial), "unread": bool(email.get("unread")),
                "may": {"aiDraft": ai_drafts.offered(ws, user, t), "work": work and inside, "record": work, "assign": can(ws, user, "assign") and inside, "supervise": work and inside and manager_may_decide(user, t),
                        "classify": classification.may_classify(ws, user, t) and not initial, "ask": active and mine and work and inside and (not initial or can(ws, user, "emailSend")), "capture": active and mine and work and inside and can(ws, user, "emailSend")},
                "mine": mine, "othersChanges": _others_changes(t, user), "context": _context_cells(ws, t), "referral": _referral(ws, t, user), "triage": _triage(ws, t, user),
                "linkedServices": [{"id": r["id"], "status": r["status"], "reference": (r.get("shipment") or {}).get("reference") or "Not dispatched"} for r in {q["id"]: q for q in (current_revision(ws, r) for r in ws.requests if any(x["ticketId"] == t["id"] for x in r.get("linkedContacts") or []))}.values()],
                "handover": {"to": book.owner(current["toId"]), "own": current["toId"] == user["id"]} if current else None,
                "notice": t["workNotice"]["text"] if user["id"] in (t.get("workNotice") or {}).get("recipients", []) else None,
                "contacts": _contacts(ws, t, user), "call": call["id"] if call and not call.get("ticketId") and call.get("agentUserId") == user["id"] else None,
                "questions": _questions(ws, t, user), "questionSummary": question_summary(t), "related": t.get("relatedTicketIds") or [], "events": _events(ws, t),
                "decisions": [{"kind": r["kind"], "status": r["status"], "reason": (r.get("decisionReason") or r.get("reason")) if r["status"] == "Rejected" else ""} for r in requests],
                "tasks": [task_row(ws, x, ws.now) for x in tasks], "noticeTasks": [{"id": x["id"], "label": updates.notice_label(ws, x)} for x in tasks if updates.notice_task(x)],
                "remedies": [{"id": r["id"], "label": f"{r['kind']} · {r['id']} · Revision {r['revision']}{' · already confirmed' if scope_confirmed(r) else ''}"} for r in requests if r["status"] == "Approved" and r["kind"] in ("Return", "Replacement")],
                "prior": (prior or "Review the imported history.") if status.new_closer(t, user) else None, "historyReasons": HISTORY_REASONS, "statuses": status.CHOICES, "now": ist_local(ws.now)}
    return read(session, build)


@router.get("/tickets/{ticket_id}/forms/{form}")
def form_choices(ticket_id: str, form: Literal["assign", "handover", "classification", "followup", "questions", "order"], message: str = "", call: str = "", session=Session):
    """What one dialog offers right now. The save checks every choice again."""
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        t = _ticket(ws, ticket_id)
        need = "assign" if form == "assign" else "work"
        if not eligible_user(ws, user, need, t):
            raise Denied("Your current role and country scope do not permit this action. Ask an eligible team member to continue.")
        out = {"version": t["version"], "people": _people(ws, _workers(ws, t)), "me": user["id"]}
        if form == "assign":
            return {**out, "ownerId": t.get("ownerId")}
        if form == "handover":
            if not manager_may_decide(user, t):
                raise Denied("Supervisor transfer is not allowed for your current role.")
            return {**out, "people": [p for p in out["people"] if p["id"] != t.get("workerId")], "successorId": (t.get("handover") or {}).get("toId") or user["id"], "reasons": handover.TRANSFER_REASONS}
        if form == "followup":
            assert_active_work(t)
            return {**out, "titles": followups.TITLES, "dueAt": ist_local(future(24, ws.now))}
        if form == "order":
            link = t.get("shopifyLink") or {}
            order = ws.orders.get(link["orderId"]) if link.get("orderId") else None
            lines = (order or {}).get("lines") or [] if order and order["storeId"] == link.get("storeId") else []
            return {**out, "order": t.get("order") or link.get("orderName") or "", "customerId": t["customerId"], "lines": [{"id": x["id"], "title": x["title"]} for x in lines if x["id"] != link.get("lineId") and x.get("eligible") and x.get("brand") == t["brand"]]}
        if form == "questions":
            if call:
                check_call(ws, t, user, call)
            source = None if call else followups.question_message(ws, t, user, message)
            first = {"id": source["id"], "at": source.get("receivedAt") or source.get("recordedAt"), "text": source.get("text") or t.get("description") or ""} if source else None
            initial = bool((t.get("email") or {}).get("initialClassification"))
            suggest = source and can(ws, user, "aiDraft") and can(ws, user, "kbRead") and not any(q.get("sourceMessageId") == source["id"] for q in t.get("questions") or [])
            if initial and (call or not can(ws, user, "emailSend")):
                raise Denied("Complete the incoming email classification with an authorised agent first.")
            found, unmatched = suggestions.read(ws, t, source["id"]) if suggest else ([], [])
            return {**out, "choices": choices(ws, user, t["country"]), "channel": "Call" if call else t["channel"], "existing": len(t.get("questions") or []), "created": t["created"], "manual": not source and not call and followups.email_intake(t), "message": first, "initial": initial, "suggested": found, "unmatched": unmatched if found else [],
                    "manualAnswer": followups.email_intake(t) and not t.get("email"), "waiting": [q["id"] for q, _ in followups.waiting_questions(ws, t)]}
        if not classification.may_classify(ws, user, t):
            raise Denied("Edit classification is not allowed for your current role.")
        node = ws.category_nodes.get(t.get("categoryId")) or {}
        active = [{k: n.get(k) or "" for k in ("id", "name", "parentId", "queryTypeId")} for n in ws.category_nodes if usable_category(ws, n)]
        offered = [p for p in ws.products if p["id"] == t.get("productId") or p["active"] and not p.get("deleted") and p["brand"] in (t["brand"], "Both brands")]
        return {**out, "queryTypes": [{"id": x["id"], "name": x["name"]} for x in ws.master("Query Types") if x["active"]], "categories": active,
                "products": [{"id": p["id"], "name": f"{p['name']} · {p.get('sku') or ''}{'' if p['active'] and not p.get('deleted') else ' · current archived product'}"} for p in offered],
                "current": {"queryTypeId": t.get("queryTypeId") or "", "mainCategoryId": node.get("parentId") or node.get("id") or "", "childCategoryId": node["id"] if node.get("parentId") else "", "productId": t.get("productId") or ""}}
    return read(session, build)


# ---- changing ------------------------------------------------------------------------------

def _change(request, session, ticket_id, action, body, fn, reply=None):
    def run(ctx):
        ctx.about("ticket", ticket_id)
        ticket = _ticket(ctx.ws, ticket_id)
        found = fn(ctx, ticket)
        return {"id": ticket["id"], "version": ticket["version"], **(reply(ticket, found) if reply else {})}
    return write(request, session, action, {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


@router.post("/tickets/{ticket_id}/activity")
def activity(ticket_id: str, body: Update, request: Request, session=Session):
    # The answer keeps the saved entry, so one whose answer was lost can be recognised later.
    reply = _change(request, session, ticket_id, "ticket.activity", body, lambda ctx, t: updates.record_update(ctx.ws, t, ctx.user, body.model_dump()), lambda t, _: {"entry": {"text": body.text, "kind": body.kind, "at": body.at}})
    with engine().begin() as conn:
        drafts.settle(conn, session["user_id"], "ticket", ticket_id, just_saved=True)
    return reply


@router.post("/tickets/{ticket_id}/state")
def state(ticket_id: str, body: State, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.state", body, lambda ctx, t: status.change_status(ctx.ws, t, ctx.user, version=body.version, status=body.status, note=body.note, confirmed=body.confirmed, take_closure=body.takeClosure))


@router.post("/tickets/{ticket_id}/assignment")
def assignment(ticket_id: str, body: Owner, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.assign", body, lambda ctx, t: status.assign_ticket(ctx.ws, t, ctx.user, version=body.version, owner_id=body.ownerId))


@router.post("/tickets/{ticket_id}/work")
def work(ticket_id: str, body: Work, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.work", body, lambda ctx, t: handover.claim(ctx.ws, t, ctx.user, version=body.version, start=body.start))


@router.post("/tickets/{ticket_id}/handovers")
def hand_over(ticket_id: str, body: Handover, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.handover", body, lambda ctx, t: handover.transfer_worker(ctx.ws, t, ctx.user, action=body.action, version=body.version, successor_id=body.successorId, reason=body.reason))


@router.post("/tickets/{ticket_id}/classification")
def classify(ticket_id: str, body: Classification, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.classify", body, lambda ctx, t: classification.classify(
        ctx.ws, t, ctx.user, version=body.version, reason=body.reason, query_type_id=body.queryTypeId, main_category_id=body.mainCategoryId, child_category_id=body.childCategoryId, product_id=body.productId))


@router.post("/tickets/{ticket_id}/follow-ups")
def add_followup(ticket_id: str, body: FollowUp, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.followup", body, lambda ctx, t: followups.add_followup(ctx.ws, t, ctx.user, version=body.version, title=body.title, owner_id=body.ownerId, due_at=body.dueAt),
                   lambda t, task: {"taskId": task["id"]})


@router.post("/tickets/{ticket_id}/questions")
def add_questions(ticket_id: str, body: Questions, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.questions", body, lambda ctx, t: followups.add_questions(ctx.ws, t, ctx.user, version=body.version, rows=[q.model_dump() for q in body.questions], proof=body.proof and body.proof.model_dump(), message_id=body.messageId, call_id=body.callId),
                   lambda t, summary: {"summary": summary})


@router.post("/tickets/{ticket_id}/answers")
def answer_several(ticket_id: str, body: Answers, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.answers", body, lambda ctx, t: followups.answer_several(ctx.ws, t, ctx.user, version=body.version, question_ids=body.questionIds, note=body.answer, confirmed=body.confirmed, proof=body.proof and body.proof.model_dump()),
                   lambda t, _: {"summary": question_summary(t)})


@router.post("/tickets/{ticket_id}/safety")
def flag_safety(ticket_id: str, body: Report, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.safety", body, lambda ctx, t: updates.flag_safety(ctx.ws, t, ctx.user, version=body.version, report=body.report))


@router.post("/tickets/{ticket_id}/contact-decisions")
def contact_decision(ticket_id: str, body: ContactDecision, request: Request, session=Session):
    decide = {"outcome": concerns.record_contact_outcome, "courtesy": concerns.record_courtesy, "flag": concerns.flag_concern, "escalation": concerns.review_concern}[body.action]
    return _change(request, session, ticket_id, "ticket.contact." + body.action, body, lambda ctx, t: decide(ctx.ws, ticket_id, ctx.user, {**body.model_dump(), "baseVersion": body.version, "manual": True}))


@router.post("/tickets/{ticket_id}/separate-conversation")
def separate(ticket_id: str, body: Reason, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.separate", body, lambda ctx, t: updates.separate_conversation(ctx.ws, t, ctx.user, version=body.version, reason=body.reason))


@router.post("/tickets/{ticket_id}/referral")
def acknowledge(ticket_id: str, body: Versioned, request: Request, session=Session):
    return _change(request, session, ticket_id, "ticket.referral", body, lambda ctx, t: acknowledge_market(ctx.ws, t, ctx.user))


# ---- follow-ups ----------------------------------------------------------------------------

def _task(ws, task_id):
    task = ws.tasks.get(task_id)
    if not task:
        raise NotFound("Follow-up not found.")
    return task


def _task_change(request, session, task_id, action, body, fn):
    def run(ctx):
        ctx.about("task", task_id)
        task = _task(ctx.ws, task_id)
        fn(ctx, task)
        return {"id": task["id"], "ticketId": task.get("ticketId"), "version": followups.task_version(task)}
    return write(request, session, action, {"task": task_id, **body.model_dump(mode="json")}, run)


@router.get("/tasks/{task_id}")
def task_detail(task_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        task, book = _task(ws, task_id), TaskBook(ws, user)
        book.check([task])
        label = lambda i: staff_label(ws, i, book.owner(i)) if i else ""  # noqa: E731
        ticket = ws.tickets.get(task.get("ticketId"))
        question = next((q for q in (ticket or {}).get("questions") or [] if q["id"] == task.get("questionId")), None) if task.get("questionId") else None
        side = lambda x: {"owner": book.owner(x["ownerId"]), "dueAt": x["dueAt"]}  # noqa: E731
        history = [{**{k: h.get(k) for k in ("action", "reason", "actor", "at")}, **({"before": side(h["before"]), "after": side(h["after"])} if h.get("before") else {})} for h in reversed(task["history"])]
        may_edit, may_finish = followups.may_manage_task(ws, user, task), followups.may_complete_task(ws, user, task)
        out = {**task_row(ws, task, ws.now), **{k: task.get(k) for k in ("originalDueAt", "caseDueAt", "questionDueAt", "questionId", "remindAt", "completedAt", "outcome", "coverage", "ownerId")}, "history": history, "version": followups.task_version(task),
               "mayEdit": may_edit, "mayComplete": may_finish, "maySnooze": task["step"] not in followups.FIXED and task["ownerId"] == user["id"] and task["status"] == "open", "remindDefault": ist_local(future(.5, ws.now)), "now": ist_local(ws.now),
               "opens": _opens(ws, task, ticket, user),
               "needsClassification": bool(ticket) and bool(classification.completion_issue(task, ticket))}
        if may_edit:
            out["people"] = _people(ws, [u for u in ws.users if task_owner_eligible(ws, u, task)])
        if may_finish and question:
            message = ws.messages.where(ticketId=ticket["id"], id=question["sourceMessageId"]) if question.get("sourceMessageId") else []
            proof = (message[0].get("outcome") or {}) if message else {}
            offered = followups.outside_evidence_offered(ws, ticket, question)
            out["question"] = {"category": question["category"], "text": question.get("text") or " · ".join(question.get("productNames") or []), "unclassified": question["categoryId"] == "CAT-15", "offerProof": offered,
                               "manualEmail": offered and followups.email_intake(ticket), "fromEmail": bool(message), "evidence": {k: proof.get(k) for k in ("channel", "reference", "at")} if proof else None, "created": ticket["created"], "historyReasons": HISTORY_REASONS}
        if may_finish:
            out["outcomes"] = list(("Answered by phone", "Answered by email", "Answered in chat", "Answer shared with customer") if question else followups.OUTCOMES)
        return out
    return read(session, build)


@router.post("/tasks/{task_id}/changes")
def change_task(task_id: str, body: TaskChange, request: Request, session=Session):
    return _task_change(request, session, task_id, "task.change", body, lambda ctx, t: followups.change_task(ctx.ws, t, ctx.user, version=body.version, owner_id=body.ownerId, due_at=body.dueAt, reason=body.reason))


@router.post("/tasks/{task_id}/reminder")
def snooze_task(task_id: str, body: Reminder, request: Request, session=Session):
    return _task_change(request, session, task_id, "task.reminder", body, lambda ctx, t: followups.snooze_task(ctx.ws, t, ctx.user, version=body.version, at=body.at))


@router.post("/tasks/{task_id}/completion")
def complete_task(task_id: str, body: Completion, request: Request, session=Session):
    return _task_change(request, session, task_id, "task.complete", body, lambda ctx, t: followups.complete_task(ctx.ws, t, ctx.user, version=body.version, outcome=body.outcome, note=body.note, confirmed=body.confirmed, contact_at=body.contactAt, reference=body.reference))
