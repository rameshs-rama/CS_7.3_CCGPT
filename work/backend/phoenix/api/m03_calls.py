"""M03 Calls: a local simulation of one mapped agent's calls. Nothing here rings or contacts a provider."""
import uuid
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import drafts
from ..database import engine
from ..domain import calls
from ..domain.access import can, eligible_user
from ..domain.downloads import allowed
from ..domain.config import STORE
from ..errors import Denied
from ..settings import get_settings
from .http import Session, meta, read, write

router = APIRouter(tags=["M03 Calls"])
PAGE = 25
SAMPLES = {"Known USA customer": ("us", "+12025550103"), "Unknown USA caller": ("us", "+12025550199"), "Ambiguous UK household": ("uk", "+447700900005")}


class Versioned(BaseModel):
    version: int


class Setup(Versioned):
    agentUserId: str = Field(max_length=60)
    uk: bool = False
    fr: bool = False
    handoverOutstanding: bool = False
    reason: str = Field("", max_length=2000)


class Outbound(Versioned):
    phone: str = Field("", max_length=60)


class Sample(BaseModel):
    sample: str = Field(max_length=60)
    outcome: Literal["Incoming ringing", "Missed"]


class Event(Versioned):
    outcome: str = Field(max_length=30)
    note: str = Field("", max_length=4000)


class ProviderCall(BaseModel):
    marketId: str = Field(max_length=10)
    phone: str = Field(max_length=60)
    callUuid: str = Field(max_length=120)
    eventId: str = Field(max_length=120)
    outcome: str = Field("Incoming ringing", max_length=30)


class ProviderEvent(Event):
    eventId: str = Field(max_length=120)


class Link(Versioned):
    ticketId: str = Field("", max_length=60)
    ticketVersion: int | None = None
    identityConfirmed: bool = False
    identityEvidence: str = Field("", max_length=2000)


class Disposition(Versioned):
    disposition: str = Field(max_length=40)
    note: str = Field("", max_length=4000)
    wrongNumberReason: str = Field("", max_length=40)
    confirmWrongNumber: bool = False


class Correction(Versioned):
    correctionReason: str = Field("", max_length=2000)


class FollowUp(Versioned):
    callbackCallId: str = Field("", max_length=60)
    continuedTaskId: str = Field("", max_length=60)
    continuedTaskState: str | None = Field(None, max_length=2000)
    continuedTaskAccepted: bool = False
    continuationNote: str = Field("", max_length=4000)


def _name(ws, user_id):
    return (ws.users.get(user_id) or {}).get("name") or "Needs assignment"


def _market(call):
    return (STORE.get(call["marketId"]) or {}).get("name") or call["marketId"]


# ---- reading -------------------------------------------------------------------------------

@router.get("/calls")
def call_list(page: int = 1, session=Session):
    def build(ctx):
        ws, user = ctx.ws, calls.reader(ctx.ws, ctx.user)
        rows, at, pages, total = ws.calls.latest(page, PAGE)
        return {"mapped": calls.is_mapped(ws, user), "mayConnect": eligible_user(ws, user, "integrationsManage"), "mayExport": allowed(ws, user, "Call logs"), "total": total, "page": at, "pages": pages,
                "rows": [{**{k: c.get(k) for k in ("id", "direction", "phone", "createdAt", "ticketId", "status", "disposition")}, "market": _market(c), "agent": _name(ws, c["agentUserId"]),
                          "caller": (ws.customers.get(c["customerId"]) or {}).get("name") if c.get("customerId") else c["identityState"],
                          "followup": "Follow-up outstanding" if c["followupRequired"] and not c["followupCompletedAt"] else "Follow-up accounted for" if c["followupCompletedAt"] else ""} for c in rows]}
    return read(session, build)


@router.get("/calls/setup")
def setup_form(session=Session):
    def build(ctx):
        ws, user = ctx.ws, calls.reader(ctx.ws, ctx.user)
        if not can(ws, user, "integrationsManage"):
            raise Denied("Integration management permission is required.")
        config = ws.setting("calls")
        return {"version": config["version"], "agentUserId": config["agentUserId"], "markets": config["enabledMarkets"], "agents": [{"id": u["id"], "name": u["name"]} for u in ws.users if eligible_user(ws, u, "work")]}
    return read(session, build)


@router.get("/calls/{call_id}")
def call_detail(call_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, calls.reader(ctx.ws, ctx.user)
        c, mapped = calls.find_call(ws, call_id), calls.is_mapped(ws, user)
        own, ticket, pending, wrong = mapped and c["agentUserId"] == user["id"], ws.tickets.get(c.get("ticketId")), calls.pending_ticket(ws, call_id), c.get("wrongNumber")
        out = {**{k: c.get(k) for k in ("id", "version", "direction", "marketId", "phone", "identityState", "status", "ticketId", "disposition", "note", "followupOutcome", "safetyReviewTaskId")}, "market": _market(c), "me": user["id"],
               "outstanding": c["followupRequired"] and not c["followupCompletedAt"], "required": c["followupRequired"], "pendingTicket": pending["id"] if pending else None,
               "wrongNumber": {"reason": wrong["wrongNumberReason"], "actor": wrong["actor"], "at": wrong["at"]} if wrong else None, "matches": calls.phone_matches(ws, user, c["phone"]),
               "history": [{**{k: h.get(k) for k in ("action", "at", "actor", "note", "reason")}, "wrongNumberReason": h.get("wrongNumberReason")} for h in c["history"]],
               "may": {"act": own, "ask": own and bool(ticket) and ticket.get("workerId") == user["id"] and c["status"] in ("In progress", "Completed"), "correct": mapped and c["disposition"] == "Wrong number" and bool(wrong)}}
        if own and c["status"] in calls.DONE and not c["disposition"]:
            fits = {"Cancelled before connection": c["status"] == "Cancelled", "Question answered": c["status"] == "Completed" and bool(ticket), "No answer": c["status"] in calls.UNANSWERED}
            out.update(dispositions=[d for d in calls.DISPOSITIONS if fits.get(d, True)], reasons=calls.WRONG_NUMBER_REASONS)
        if own and c["disposition"] and out["outstanding"]:
            callbacks, tasks = calls.followup_choices(ws, c)
            out.update(callbacks=[{"id": x["id"], "label": f"{x['id']} · {x['disposition']}"} for x in callbacks],
                       tasks=[{"id": t["id"], "state": calls.task_state(t), "label": f"{t['id']} · {t['title']} · {_name(ws, t['ownerId'])}"} for t in tasks])
        return out
    return read(session, build)


@router.get("/calls/{call_id}/tickets")
def link_form(call_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, calls.reader(ctx.ws, ctx.user)
        c = calls.find_call(ws, call_id)
        if not calls.is_mapped(ws, user) or c["agentUserId"] != user["id"]:
            raise Denied("This call belongs to a different mapped agent.")
        pending, rows = calls.link_choices(ws, c)
        return {"version": c["version"], "pending": pending["id"] if pending else None, "tickets": [{"id": t["id"], "version": t["version"], "label": " · ".join((t["id"], ws.customers.get(t["customerId"])["name"], t["subject"], t["status"]))} for t in rows]}
    return read(session, build)


@router.get("/calls/{call_id}/intake")
def intake_start(call_id: str, session=Session):
    """What New Query starts with. The number helps the search; the agent still verifies the caller."""
    def build(ctx):
        ws, user = ctx.ws, calls.reader(ctx.ws, ctx.user)
        c, channel = calls.find_call(ws, call_id), calls.call_channel(ws)
        if not calls.is_mapped(ws, user) or c["agentUserId"] != user["id"]:
            raise Denied("This call belongs to a different mapped agent.")
        return {"id": c["id"], "phone": c["phone"], "ticketId": c.get("ticketId") or (calls.pending_ticket(ws, call_id) or {}).get("id"), "channelId": channel["id"] if channel else ""}
    return read(session, build)


# ---- changing ------------------------------------------------------------------------------

def _identity(request, kind):
    """The provider names its calls and events. Here the request itself does, so sending it twice is one event."""
    return f"{kind}-{meta(request)['idempotency_key'] or uuid.uuid4()}"


def _change(request, session, call_id, action, body, fn):
    def run(ctx):
        ctx.about("call", call_id)
        call = fn(ctx)
        return {"id": call["id"], "version": call["version"], "ticketId": call.get("ticketId"), "status": call["status"]}
    return write(request, session, action, {"call": call_id, **body.model_dump(mode="json")}, run)


@router.post("/calls/setup")
def setup(body: Setup, request: Request, session=Session):
    def run(ctx):
        config = calls.configure(ctx.ws, ctx.user, version=body.version, agent_id=body.agentUserId, markets=["us", *(["uk"] if body.uk else []), *(["fr"] if body.fr else [])], handover=body.handoverOutstanding, reason=body.reason)
        ctx.about("user", config["agentUserId"], "Mapped call agent")
        return {"version": config["version"]}
    return write(request, session, "call.setup", body, run)


@router.post("/tickets/{ticket_id}/calls")
def outbound(ticket_id: str, body: Outbound, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", ticket_id)
        call = calls.start_outbound(ctx.ws, ticket_id, ctx.user, version=body.version, request_id=_identity(request, "request"), phone=body.phone)
        ctx.about("call", call["id"])
        return {"id": call["id"], "version": call["version"], "ticketId": ticket_id, "status": call["status"]}
    return write(request, session, "call.start", {"ticket": ticket_id, **body.model_dump()}, run)


def _received(ctx, **values):
    call = calls.receive_incoming(ctx.ws, ctx.user, **values)
    ctx.about("call", call["id"])
    return {"id": call["id"], "version": call["version"], "status": call["status"]}


@router.post("/calls/samples")
def sample(body: Sample, request: Request, session=Session):
    def run(ctx):
        if body.sample not in SAMPLES:
            raise Denied("Choose a sample from the list.")
        market, phone = SAMPLES[body.sample]
        return _received(ctx, market_id=market, phone=phone, outcome=body.outcome, call_uuid=_identity(request, "incoming"), event_id=_identity(request, "event"))
    return write(request, session, "call.incoming", body, run)


if get_settings().test:
    @router.post("/events/cloudtalk")
    def provider_call(body: ProviderCall, request: Request, session=Session):
        """Test desk only. A real provider needs a verified signature, which is a release item."""
        return write(request, session, "call.incoming", body, lambda ctx: _received(ctx, market_id=body.marketId, phone=body.phone, outcome=body.outcome, call_uuid=body.callUuid, event_id=body.eventId))

    @router.post("/events/cloudtalk/{call_id}")
    def provider_event(call_id: str, body: ProviderEvent, request: Request, session=Session):
        return _change(request, session, call_id, "call.event", body, lambda ctx: calls.record_event(ctx.ws, call_id, ctx.user, version=body.version, event_id=body.eventId, outcome=body.outcome, note=body.note))


@router.post("/calls/{call_id}/events")
def event(call_id: str, body: Event, request: Request, session=Session):
    return _change(request, session, call_id, "call.event", body, lambda ctx: calls.record_event(ctx.ws, call_id, ctx.user, version=body.version, event_id=_identity(request, "event"), outcome=body.outcome, note=body.note))


@router.post("/calls/{call_id}/link")
def link(call_id: str, body: Link, request: Request, session=Session):
    return _change(request, session, call_id, "call.link", body, lambda ctx: calls.link_call(ctx.ws, call_id, ctx.user, version=body.version, ticket_id=body.ticketId, ticket_version=body.ticketVersion, confirmed=body.identityConfirmed,
                                                                                              evidence=body.identityEvidence))


@router.post("/calls/{call_id}/disposition")
def disposition(call_id: str, body: Disposition, request: Request, session=Session):
    saved = _change(request, session, call_id, "call.disposition", body, lambda ctx: calls.record_disposition(
        ctx.ws, call_id, ctx.user, version=body.version, disposition=body.disposition, note=body.note, wrong_number_reason=body.wrongNumberReason, confirm_wrong_number=body.confirmWrongNumber))
    with engine().begin() as conn:  # one disposition per call, so nothing of the note stays behind
        drafts.discard(conn, session["user_id"], "call", call_id)
    return saved


@router.post("/calls/{call_id}/correction")
def correction(call_id: str, body: Correction, request: Request, session=Session):
    return _change(request, session, call_id, "call.correction", body, lambda ctx: calls.correct_wrong_number(ctx.ws, call_id, ctx.user, version=body.version, reason=body.correctionReason))


@router.post("/calls/{call_id}/follow-up")
def follow_up(call_id: str, body: FollowUp, request: Request, session=Session):
    return _change(request, session, call_id, "call.followup", body, lambda ctx: calls.complete_followup(
        ctx.ws, call_id, ctx.user, version=body.version, callback_id=body.callbackCallId, task_id=body.continuedTaskId, task_was=body.continuedTaskState, accepted=body.continuedTaskAccepted, note=body.continuationNote))
