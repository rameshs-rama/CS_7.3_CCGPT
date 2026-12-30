"""M14 Exports: every download in the desk is made, listed and opened here.

A file is worked out from one consistent view of the records, stored with its criteria, and belongs to the
person who made it. Their right to it is checked again each time it is listed or opened (MD-11).
"""
import hashlib
import uuid

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from .. import export_files
from ..commands import command
from ..domain import downloads, exports, insights, review_package
from ..domain.reminders import MISSED
from ..domain.tasks import TaskBook
from ..errors import Denied, Refused
from ..settings import get_settings
from .filters import described, period_words
from .http import Session, meta, read, write
from .m06_tickets import TicketList
from .m08_followups import TaskList
from .m12_insights import QuestionReport, TicketReport, selected

router = APIRouter(tags=["M14 Exports"])
SHOWN, PREVIEW = 50, 2_000_000  # several times the complete review file; larger ones are downloaded
TYPES = {"csv": "text/csv", "json": "application/json"}


def _public(entry, ready):
    return {**{k: entry[k] for k in ("id", "name", "rows", "criteria", "format", "at", "actor", "note")}, "ready": ready}


def _make(request, session, payload, build):
    """Work the file out from a read-only view first, so a long file never holds up other people's saves."""
    def prepare(ctx):
        try:
            return build(ctx.ws, ctx.user), None
        except Refused as problem:
            return None, problem
    file, problem = read(session, prepare)

    def run(ctx):
        ws, user = ctx.ws, ctx.user
        ctx.about("export", None)
        if problem:
            raise problem
        scope = downloads.scope_of(ws, user)
        if not scope or scope.stamp != file.scope.stamp or not downloads.allowed(ws, user, file.name, scope):
            raise downloads.denied(file.name, file.criteria)
        entry = ws.exports.add({"id": "FILE-" + uuid.uuid4().hex[:12], "at": ws.now, "name": file.name, "actor": user["name"], "actorId": user["id"], "rows": file.count, "fields": file.columns, "criteria": file.criteria, "format": file.format, "scopeLabel": scope.label,
                                "requiredGrants": list(downloads.grants_for(file.name)), "grantStamp": scope.stamp, "note": getattr(file, "note", ""), "sha256": hashlib.sha256(file.text.encode()).hexdigest(), "manifest": getattr(file, "manifest", None)})
        ctx.about("export", entry["id"], f"{file.name} · {file.count} rows")
        downloads.audit(ws, user, file.name, "Created", file.criteria, file.count, file.columns)
        export_files.keep(ctx.conn, entry["id"], file.text)
        return {"id": entry["id"]}
    made = write(request, session, "export.create", payload, run)

    def show(ctx):
        entry, text = ctx.ws.exports.get(made["id"]), export_files.content(ctx.conn, made["id"])
        if not downloads.may_open(ctx.ws, ctx.user, entry):
            raise Denied("Access has changed. Run a new authorised export.")
        return {**_public(entry, text is not None), "manifest": entry.get("manifest"), "preview": (text or "")[:PREVIEW], "cut": len(text or "") > PREVIEW}
    return read(session, show)


@router.get("/exports")
def page(session=Session):
    """What this person may download now, and the files they made that they may still open."""
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        scope = downloads.scope_of(ws, user)
        if not scope:
            raise Denied("Export permission is required.")
        mine = [e for e in ws.exports.where(actorId=user["id"]) if downloads.may_open(ws, user, e)]
        ready = export_files.ready(ctx.conn, [e["id"] for e in mine[:SHOWN]])
        return {"scope": {"label": scope.label, "full": scope.full}, "datasets": [d for d in exports.SETS if downloads.allowed(ws, user, exports.slug(d), scope)], "files": [_public(e, e["id"] in ready) for e in mine[:SHOWN]], "earlier": max(0, len(mine) - SHOWN), "minutes": get_settings().export_ttl_minutes}
    return read(session, build)


class Dataset(BaseModel):
    dataset: str = Field(max_length=40)
    q: str = Field("", max_length=250)
    linked: bool = False


@router.post("/exports/datasets")
def dataset(body: Dataset, request: Request, session=Session):
    return _make(request, session, {"kind": "dataset", **body.model_dump()}, lambda ws, user: exports.dataset(ws, user, body.dataset, body.q, body.linked))


@router.post("/exports/package")
def package(request: Request, session=Session):
    return _make(request, session, {"kind": "package"}, review_package.Package)


def _asked(kind, request):
    """The address of the request is the whole of its criteria."""
    return {"kind": kind, "asked": sorted(request.query_params.multi_items())}


@router.post("/exports/tickets")
def tickets(request: Request, chosen: TicketList = Depends(), session=Session):
    def build(ws, user):
        words = described(ws, chosen.filters, chosen.status, downloads.search_words(ws, downloads.scope_of(ws, user), chosen.q), chosen.owner and TaskBook(ws).owner(chosen.owner), chosen.open_only and "Open only", period_words(chosen.start, chosen.end))
        return exports.ticket_list(ws, user, "filtered-tickets", chosen.find(ws, user), words)
    return _make(request, session, _asked("tickets", request), build)


def _applied(chosen, ws, user):
    """The report's filters as they are on screen. If a category was moved or removed since, nothing wider is exported instead (MD-08)."""
    f, notice, *_ = chosen.scope(ws, user)
    if notice:
        raise Refused(notice)
    return f


def _missed_words(ws, chosen, f):
    return " · ".join([described(ws, f, period_words(f["from"], f["to"])), TaskBook(ws).owner(chosen.owner) if chosen.owner else "All owners", chosen.source or "All sources"])


@router.post("/exports/insights/tickets")
def cohort(request: Request, chosen: TicketReport = Depends(), session=Session):
    def build(ws, user):
        f = _applied(chosen, ws, user)
        return exports.ticket_list(ws, user, "insights-created-cohort", insights.ticket_cohort(ws, f["from"], f["to"], f), described(ws, f, period_words(f["from"], f["to"])) + " · Ticket created · IST", {"time_basis": "Ticket created · IST"})
    return _make(request, session, _asked("cohort", request), build)


@router.post("/exports/insights/missed")
def missed(request: Request, chosen: TicketReport = Depends(), session=Session):
    def build(ws, user):
        f = _applied(chosen, ws, user)
        return exports.follow_ups(ws, user, "missed-follow-ups", insights.missed_report(ws, f, chosen.owner, chosen.source)["rows"], _missed_words(ws, chosen, f))
    return _make(request, session, _asked("missed", request), build)


@router.post("/exports/insights/questions/{part}")
def questions(part: str, request: Request, chosen: QuestionReport = Depends(), today: str = Query("", max_length=10), session=Session):
    """`today` is the day the screen was worked out for. It matters only for files whose windows end today."""
    def build(ws, user):
        f = _applied(chosen, ws, user)
        return exports.questions(ws, user, part, f, described(ws, f, dict(insights.STATUSES).get(chosen.status)), mode=insights.search_scope(ws, chosen.q, chosen.linked), kind=chosen.kind, select=lambda r: selected(r, chosen.group, chosen.group_id), seen=today if part == "rankings" or part == "selection" and ":" in chosen.group else "")
    return _make(request, session, _asked("questions/" + part, request), build)


@router.post("/exports/follow-ups")
def follow_ups(request: Request, chosen: TaskList = Depends(), session=Session):
    def build(ws, user):
        found, period = chosen.find(ws, user)
        owner = lambda i: TaskBook(ws).owner(i) if i else "All owners"  # noqa: E731
        more = [described(ws, chosen.filters, period_words(*period)), owner(chosen.missed_owner), chosen.missed_source or "All sources"] if chosen.view == MISSED else []
        words = [chosen.view, *more, owner(chosen.owner), chosen.source or "All sources", downloads.search_words(ws, downloads.scope_of(ws, user), chosen.q)]
        return exports.follow_ups(ws, user, "follow-ups", found, " · ".join(filter(None, words)))
    return _make(request, session, _asked("follow-ups", request), build)


@router.post("/exports/calls")
def calls(request: Request, session=Session):
    return _make(request, session, {"kind": "calls"}, exports.calls)


class Activity(BaseModel):
    start: str = Field("", max_length=10)
    end: str = Field("", max_length=10)
    store: str = Field("all", max_length=10)
    snapshot: str = Field(max_length=40)


@router.post("/exports/ai-activity")
def ai_activity(body: Activity, request: Request, session=Session):
    return _make(request, session, {"kind": "ai-activity", **body.model_dump()}, lambda ws, user: exports.ai_activity(ws, user, body.start, body.end, body.store, body.snapshot))


@router.get("/exports/{export_id}/file")
def open_file(export_id: str, request: Request, copy: bool = False, session=Session):
    """Opening is recorded, and refused as soon as the account, a role, a market or a grant has changed."""
    action = "Copy" if copy else "Download"

    def run(ctx):
        ws, user = ctx.ws, ctx.user
        entry = ws.exports.get(export_id)
        name = entry["name"] if entry and entry["actorId"] == user["id"] else "Unknown file"
        ctx.about("export", export_id[:60], action)
        if not downloads.may_open(ws, user, entry):
            raise downloads.refuse(name, "Denied " + action, "Access has changed. Run a new authorised export.", "Access expired", Denied)
        text = export_files.content(ctx.conn, export_id)
        if text is None:
            raise downloads.refuse(name, "Expired " + action, "This download has expired. Run a new authorised export.", entry["criteria"])
        downloads.audit(ws, user, name, action, entry["criteria"], entry["rows"], entry["fields"])
        return {"name": f"{name}.{entry['format']}", "type": TYPES[entry["format"]], "text": text}
    made = command("export.open", session, None, run, request={**meta(request), "idempotency_key": None})  # an answer kept for a retry would outlive the file
    return Response(made["text"].encode(), media_type=made["type"] + "; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{made["name"]}"', "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "no-store"})
