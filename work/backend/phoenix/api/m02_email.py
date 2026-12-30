"""M02 Email inbox: shared conversations, held messages and every reply attempt."""
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import drafts
from ..database import engine
from ..domain import ai_drafts, concerns, email, samples
from ..domain.access import can, eligible_user, terminal
from ..domain.config import STORE, STORE_BY_COUNTRY, STORES
from ..domain.contacts import RecordSearch
from ..domain.customers import require_read
from ..domain.evidence import mail_resolution_issue, pending_reply
from ..domain.markets import pending_market
from ..domain.tasks import TaskBook
from ..domain.tickets import staff_label
from ..domain.timing import HISTORY_REASONS
from ..errors import NotFound
from ..js import ist_local
from ..settings import get_settings
from .http import Session, read, write
from .m06_tickets import _referral as referral

router = APIRouter(tags=["M02 Email inbox"])
PAGE, OUTBOX = 25, 50
ARCHIVED = "Archived market - review"
VIEWS = ["All email tickets", "Needs classification", "Customer replies", "Resolved / closed", "Exceptions", ARCHIVED]
OPEN_REPLY = ("Queued", "Outcome unknown")


class Versioned(BaseModel):
    version: int


class ComposerDraft(BaseModel):
    draftId: str = Field(max_length=60)
    draftVersion: int


class Reply(Versioned):
    composer: ComposerDraft | None = None  # the AI draft this reply box was opened with
    text: str = Field(max_length=20000)
    cc: str = Field("", max_length=2000)
    language: str = Field("", max_length=20)
    respondsTo: list[str] | None = Field(None, max_length=500)
    acknowledgement: bool = False
    escalationReview: str = Field("", max_length=60)
    finalConfirmed: bool = False


class Result(BaseModel):
    result: Literal["accepted", "failed", "unknown"]


class Alternative(Versioned):
    attemptId: str = Field(max_length=60)
    channel: str = Field(max_length=20)
    evidence: str = Field(max_length=2000)
    confirmed: bool = False


class Topic(Versioned):
    messageId: str = Field(max_length=250)
    questionId: str = Field(max_length=60)
    confirmed: bool = False


class Decision(Versioned):
    action: Literal["outside", "courtesy", "flag", "escalation"]
    messageId: str = Field(max_length=250)
    channel: str = Field("", max_length=20)
    contactAt: str = Field("", max_length=30)
    reference: str = Field("", max_length=250)
    historicalReason: str = Field("", max_length=60)
    kind: str = Field("", max_length=20)
    decision: str = Field("", max_length=60)
    reason: str = Field("", max_length=2000)
    confirmed: bool = False


class Sample(BaseModel):
    scenario: str = Field(max_length=60)
    mailboxId: str = Field(max_length=10)


class Arrival(BaseModel):
    """A provider's message as this desk stores it. Its sender proves nothing about who owns an order."""
    mailboxId: str = Field(max_length=60)
    id: str = Field(max_length=250)
    threadId: str = Field(max_length=250)
    sender: str = Field(alias="from", max_length=320)
    fromName: str | None = Field(None, max_length=300)
    subject: str | None = None
    text: str | None = None
    receivedAt: str | None = Field(None, max_length=40)
    spam: bool = False
    autoSubmitted: str | None = Field(None, max_length=60)
    domestic: bool = False
    business: str | None = Field(None, max_length=200)
    attachments: list[dict] | None = None


# ---- reading -------------------------------------------------------------------------------

def _store(ticket):
    mail = ticket.get("email") or {}
    return STORE.get(ticket.get("mailboxId") or ticket.get("emailMailboxId") or mail.get("mailboxId") or (ticket.get("shopifyLink") or {}).get("storeId")) or STORE_BY_COUNTRY.get(ticket.get("country")) or {}


def _may_receive(ws, user):
    return can(ws, user, "read") and (can(ws, user, "work") or can(ws, user, "integrationsManage"))


def _pages(rows, page):
    pages = max(1, -(-len(rows) // PAGE))
    at = min(max(1, page), pages)
    return rows[(at - 1) * PAGE:at * PAGE], {"total": len(rows), "page": at, "pages": pages}


def _conversation_row(ws, user, ticket, waiting, topics):
    store, customer, questions = _store(ticket), ws.customers.get(ticket["customerId"]) or {}, ticket.get("questions") or []
    done = terminal(ticket)
    return {**{k: ticket.get(k) for k in ("id", "subject", "type", "category", "status", "country")}, "customer": customer.get("name"), "customerEmail": customer.get("email"), "inbox": store.get("name"), "inboxEmail": store.get("email"),
            "owner": staff_label(ws, ticket.get("ownerId"), ticket.get("owner") or ""), "worker": staff_label(ws, ticket.get("workerId"), ticket.get("worker") or ""),
            "questions": {"total": len(questions), "waiting": sum(q["status"] != "Answered" for q in questions)} if questions else None,
            "note": ("Reopen to answer" if done else "Answer pending") if waiting else "Check message topic" if topics else "", "mayReply": eligible_user(ws, user, "emailSend", ticket)}


def _outbox_row(ws, user, item):
    ticket = ws.tickets.get(item["ticketId"])
    return {**{k: item.get(k) for k in ("id", "ticketId", "to", "from", "status", "acknowledgementOnly")}, "open": item["status"] in OPEN_REPLY,
            "mayRecord": item["status"] in OPEN_REPLY and email.may_reply(ws, user, ticket) and (item["actorId"] == user["id"] or can(ws, user, "integrationsManage")), "sender": staff_label(ws, item["actorId"], item.get("actor") or "")}


@router.get("/inbox")
def inbox(q: str = "", market: str = "", view: str = VIEWS[0], page: int = 1, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        shown = view if view in VIEWS else VIEWS[0]
        by_ticket, held = {}, []
        for m in ws.messages:
            if m["state"] == "Exception":
                held.append(m)
            if m.get("ticketId"):
                by_ticket.setdefault(m["ticketId"], []).append(m)
        look = RecordSearch(ws, q, show_financial=can(ws, user, "finance"))
        in_market = lambda store_id: not market or store_id == market  # noqa: E731
        inbound = lambda t: [m for m in by_ticket.get(t["id"], ()) if m["direction"] == "inbound" and m["state"] != "Exception"]  # noqa: E731
        waiting = lambda t: any(m.get("requiresOutcome") and not m.get("outcome") for m in inbound(t))  # noqa: E731
        topics = lambda t: any(concerns.needs_topic(t, m) for m in inbound(t))  # noqa: E731
        fits = {"Needs classification": lambda t: t["type"] == "Unclassified", "Resolved / closed": terminal,
                "Customer replies": lambda t: any(m.get("unread") for m in by_ticket[t["id"]]) or waiting(t) or topics(t)}.get(shown, lambda t: True)
        tickets = ws.tickets.all()
        out = {"view": shown, "views": VIEWS, "stores": [{"id": s["id"], "name": s["name"]} for s in STORES], "mayReceive": _may_receive(ws, user), "mayConnect": can(ws, user, "integrationsManage")}
        if shown == "Exceptions":
            def told(m):
                store = STORE.get(m["mailboxId"]) or {}
                return look.text(" ".join(str(x or "") for x in (m["id"], m["threadId"], m.get("relatedTicketId"), m["subject"], m.get("fromName"), m["from"], m["text"], m["reason"], m["mailboxId"], store.get("name"), store.get("country"), store.get("email"))))
            # Lists come in pages here, so the newest mail is first: at the end it would stay unseen.
            rows, out["paging"] = _pages([m for m in reversed(held) if in_market(m["mailboxId"]) and told(m)], page)
            out["held"] = [{**{k: m.get(k) for k in ("key", "id", "subject", "from", "reason", "receivedAt", "relatedTicketId")}, "inbox": (STORE.get(m["mailboxId"]) or {}).get("name") or m["mailboxId"]} for m in rows]
        else:
            has = pending_market if shown == ARCHIVED else lambda t: by_ticket.get(t["id"])
            found = [t for t in tickets if not t.get("test") and has(t) and in_market(_store(t).get("id")) and fits(t) and (look.ticket(t) or any(look.text(m["text"]) for m in by_ticket.get(t["id"], ())))]
            newest = lambda t: max((email.arrived(m) for m in inbound(t)), default=0)  # noqa: E731
            found.sort(key=newest, reverse=True)
            if shown == ARCHIVED:
                found.sort(key=lambda t: not any(i.get("escalatedAt") for i in pending_market(t)))
            rows, out["paging"] = _pages(found, page)
            out["rows"] = [{**_conversation_row(ws, user, t, waiting(t), topics(t)), **({"referral": referral(ws, t, user), "version": t["version"]} if shown == ARCHIVED else {})} for t in rows]
        attempts = ws.outbox.all()
        recent = {o["id"] for o in attempts[-OUTBOX:]}
        out["counts"] = {"tickets": len(by_ticket), "unclassified": sum(t["type"] == "Unclassified" for t in tickets), "queued": sum(o["status"] == "Queued" for o in attempts), "problems": sum(o["status"] in ("Outcome unknown", "Failed") for o in attempts)}
        out["outbox"] = [_outbox_row(ws, user, o) for o in attempts if o["id"] in recent or o["status"] in OPEN_REPLY]
        out["outboxTotal"] = len(attempts)
        return out
    return read(session, build)


@router.get("/inbox/referrals")
def referrals(session=Session):
    """Contacts of an archived market that nobody has acknowledged yet, for the notice above every page."""
    def build(ctx):
        require_read(ctx.ws, ctx.user)
        waiting = [i for t in ctx.ws.tickets if not t.get("test") for i in pending_market(t)]
        return {"pending": len(waiting), "escalated": sum(bool(i.get("escalatedAt")) for i in waiting)}
    return read(session, build)


@router.get("/inbox/sample-choices")
def sample_choices(session=Session):
    def build(ctx):
        require_read(ctx.ws, ctx.user)
        return {"scenarios": samples.SCENARIOS, "stores": [{"id": s["id"], "name": s["name"]} for s in STORES]}
    return read(session, build)


def question_rows(ticket):
    return [{"id": q["id"], "status": q["status"], "category": q["category"], "topic": str(q["category"] or "Question").split(" > ")[-1], "products": q.get("productNames") or [], "text": q.get("text") or ""} for q in ticket.get("questions") or []]


def _staff(ws, user_id):
    user = ws.users.get(user_id) if user_id else None
    return f"{user['name']} · {user_id}" if user else "Needs assignment"


def _message(ws, book, ticket, user, m, may):
    told = email.attribution_of(m)
    signed = lambda who: f"{who['name']} · {who['id']}" if who else ""  # noqa: E731
    out = {**{k: m.get(k) for k in ("id", "direction", "state", "from", "fromName", "text", "unread")}, "at": m.get("receivedAt") or m.get("recordedAt"), "label": told["label"], "sentBy": signed(told.get("sentBy")), "checkedBy": signed(told.get("reviewedBy")),
           "firstRead": {"by": (ws.users.get(m["reviewedBy"]) or {}).get("name") or m["reviewedBy"], "at": m.get("reviewedAt")} if m["direction"] == "inbound" and m.get("reviewedBy") else None,
           "attachments": [{"name": a["name"], "status": a["status"]} for a in m.get("attachments") or []]}
    if told["kind"] == "ai-assisted-demo":
        out["ai"] = {**{k: told[k] for k in ("draftId", "draftVersion", "providerPreference", "sourceLabel", "editedBeforeApproval", "editedAfterApproval")}, **{k: (told.get(k) or {}).get("name") or "" for k in ("generatedBy", "reviewedBy", "usedBy")},
                     "sources": [f"{s['id']} v{s['version']}" for s in told["sources"]]}
    if m["direction"] != "inbound" or m.get("requiresOutcome") is None:
        return out
    risk, done, open_topic = m.get("escalation"), m.get("outcome"), concerns.needs_topic(ticket, m)
    cleared, courtesy = not risk or bool(risk.get("reviewedBy")), bool(m.get("courtesyOnly")) and not risk
    if risk:
        out["risk"] = {**{k: risk.get(k) for k in ("kind", "decision", "reason", "signal", "language", "taskId")}, "reviewedBy": _staff(ws, risk["reviewedBy"]) if risk.get("reviewedBy") else "",
                       "owner": _staff(ws, (book.get(risk.get("taskId")) or {}).get("ownerId") or risk.get("ownerId")), "backup": _staff(ws, risk["backupId"]) if risk.get("backupId") else "", "mayReview": not cleared and concerns.may_review(ws, ticket, user)}
    if open_topic and (not m.get("courtesyOnly") or risk or done):
        out["topic"] = {"mayAdd": may["capture"], "mayLink": may["capture"] and bool(ticket.get("questions"))}
    elif m.get("topicLink"):
        out["continues"] = f"{m['topicLink']['questionId']} · {_staff(ws, m['topicLink']['actorId'])}"
    if done:
        out["outcome"] = {**{k: done.get(k) for k in ("kind", "channel", "reference", "at")}, "by": _staff(ws, done.get("actorId"))}
    else:
        out["needs"] = {"label": "Check acknowledgement" if courtesy else "Needs outcome", "mayFlag": may["handle"] and not risk, "mayRecord": may["capture"] and cleared, "mayAcknowledge": may["handle"] and courtesy}
    return out


def _ticket(ws, ticket_id):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    return ticket


@router.get("/tickets/{ticket_id}/conversation")
def conversation(ticket_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        t = _ticket(ws, ticket_id)
        messages, store, book, mine, active = email.conversation(ws, t["id"]), _store(t), TaskBook(ws, user), t.get("workerId") == user["id"], not terminal(t)
        sends, works = bool(messages) and eligible_user(ws, user, "emailSend", t), eligible_user(ws, user, "work", t)
        may = {"send": sends, "write": sends and mine and active, "handle": works and mine, "capture": sends and works and mine and active, "read": can(ws, user, "work")}
        rows, waiting, attempt = [_message(ws, book, t, user, m, may) for m in messages], concerns.unanswered_mail(ws, t["id"]), pending_reply(ws, t["id"])
        latest, linked = email.latest_inbound(ws, t["id"]), ai_drafts.composer(ws, t["id"], user["id"]) if may["write"] else None
        return {"id": t["id"], "version": t["version"], "status": t["status"], "subject": t["subject"], "type": t["type"], "inbox": store.get("name") or "", "from": store.get("email") or "", "to": (latest or {}).get("from") or "", "created": t["created"],
                "customer": {"id": t["customerId"], "others": sum(x["id"] != t["id"] and not x.get("test") for x in ws.tickets.where(customerId=t["customerId"]))},
                "owner": staff_label(ws, t.get("ownerId"), t.get("owner") or ""), "worker": staff_label(ws, t.get("workerId"), t.get("worker") or ""), "active": active, "may": may, "messages": rows, "topics": sum("topic" in m for m in rows),
                "waiting": [{"id": m["id"], "text": m["text"], "at": m.get("receivedAt")} for m in waiting], "attempt": {"id": attempt["id"], "issue": mail_resolution_issue(ws, t["id"])} if attempt else None, "review": email.reply_review(ws, t),
                "questions": question_rows(t), "aiDraft": ai_drafts.offered(ws, user, t), "composer": linked and {"draftId": linked["draftId"], "draftVersion": linked["draftVersion"]},
                "language": store.get("language") or "English", "languages": email.LANGUAGES, "templates": email.ACKNOWLEDGEMENTS, "holding": [*email.ACKNOWLEDGEMENTS.values(), *email.HOLDING, *([ws.ai_drafts.get(linked["draftId"])["originalText"]] if linked else [])], "decisions": concerns.DECISIONS,
                "historyReasons": HISTORY_REASONS, "now": ist_local(ws.now)}
    return read(session, build)


@router.get("/replies/{reply_id}")
def reply_detail(reply_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        item = ws.outbox.get(reply_id)
        if not item:
            raise NotFound("Queued reply not found.")
        return {**_outbox_row(ws, user, item), **{k: item.get(k) for k in ("cc", "subject", "text", "language", "queuedAt")}}
    return read(session, build)


# ---- changing ------------------------------------------------------------------------------

def _change(request, session, ticket_id, action, body, fn, reply=None):
    def run(ctx):
        ctx.about("ticket", ticket_id)
        ticket = _ticket(ctx.ws, ticket_id)
        found = fn(ctx, ticket)
        return {"id": ticket["id"], "version": ticket["version"], **(reply(found) if reply else {})}
    return write(request, session, action, {"ticket": ticket_id, **body.model_dump(mode="json")}, run)


def _arrived(ctx, values):
    found = email.receive_email(ctx.ws, ctx.user, values)
    if found["ticketId"]:
        ctx.about("ticket", found["ticketId"])
    return {k: bool(found.get(k)) if k != "ticketId" else found[k] for k in ("ticketId", "created", "duplicate", "exception", "route")}


@router.post("/inbox/samples")
def receive_sample(body: Sample, request: Request, session=Session):
    return write(request, session, "email.sample", body, lambda ctx: _arrived(ctx, samples.sample_email(ctx.ws, ctx.user, body.scenario, body.mailboxId)))


if get_settings().test:
    @router.post("/events/gmail")
    def provider_event(body: Arrival, request: Request, session=Session):
        """Test desk only. A real mailbox needs a verified provider signature, which is a release item."""
        return write(request, session, "email.receive", body, lambda ctx: _arrived(ctx, body.model_dump(by_alias=True, exclude_none=True)))


@router.post("/tickets/{ticket_id}/conversation/review")
def reviewed(ticket_id: str, body: Versioned, request: Request, session=Session):
    return _change(request, session, ticket_id, "email.reviewed", body, lambda ctx, t: email.mark_reviewed(ctx.ws, ticket_id, ctx.user, version=body.version))


@router.post("/tickets/{ticket_id}/replies")
def send_reply(ticket_id: str, body: Reply, request: Request, session=Session):
    saved = _change(request, session, ticket_id, "email.reply", body, lambda ctx, t: email.queue_reply(
        ctx.ws, ticket_id, ctx.user, version=body.version, text=body.text, cc=body.cc, final_confirmed=body.finalConfirmed, escalation_review=body.escalationReview, responds_to=body.respondsTo, language=body.language or None,
        acknowledgement=body.acknowledgement, composer=body.composer and body.composer.model_dump()), lambda item: {"replyId": item["id"], "entry": {"text": body.text}})
    with engine().begin() as conn:  # the queued words leave the sender's private draft
        drafts.settle(conn, session["user_id"], "reply", ticket_id, just_saved=True)
    return saved


@router.post("/replies/{reply_id}/result")
def reply_result(reply_id: str, body: Result, request: Request, session=Session):
    def run(ctx):
        item = email.record_result(ctx.ws, reply_id, ctx.user, body.result)
        ctx.about("ticket", item["ticketId"])
        return {"id": item["id"], "ticketId": item["ticketId"], "status": item["status"]}
    return write(request, session, "email.result", {"reply": reply_id, **body.model_dump()}, run)


@router.post("/tickets/{ticket_id}/alternative-contact")
def alternative(ticket_id: str, body: Alternative, request: Request, session=Session):
    return _change(request, session, ticket_id, "email.alternative", body, lambda ctx, t: email.record_alternative(ctx.ws, ticket_id, ctx.user, version=body.version, attempt_id=body.attemptId, channel=body.channel, evidence=body.evidence, confirmed=body.confirmed))


@router.post("/tickets/{ticket_id}/topics")
def continue_topic(ticket_id: str, body: Topic, request: Request, session=Session):
    return _change(request, session, ticket_id, "email.topic", body, lambda ctx, t: concerns.link_existing_topic(ctx.ws, ticket_id, ctx.user, {**body.model_dump(), "baseVersion": body.version}))


@router.post("/tickets/{ticket_id}/message-decisions")
def message_decision(ticket_id: str, body: Decision, request: Request, session=Session):
    decide = {"outside": concerns.record_outside_reply, "courtesy": concerns.record_courtesy, "flag": concerns.flag_concern, "escalation": concerns.review_concern}[body.action]
    return _change(request, session, ticket_id, "email." + body.action, body, lambda ctx, t: decide(ctx.ws, ticket_id, ctx.user, {**body.model_dump(), "baseVersion": body.version}))
