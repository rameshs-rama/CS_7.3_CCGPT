"""M12 Insights: Voice of the Customer by ticket and by question, missed follow-ups and the manager's safety summary."""
from fastapi import APIRouter, Depends, Query

from ..domain import insights as report
from ..domain.access import can
from ..domain.downloads import allowed
from ..errors import Denied, Refused
from ..js import ms
from .filters import Filters
from .http import Session, read
from .m06_tickets import _people, task_row

router = APIRouter(tags=["M12 Insights"])
PAGE, SHOWN = 10, 5
MODES = ("topics", "products", "together", "windows")
SOURCES = ("ticket", "request", "return", "waiver", "refund", "dispute", "parcel", "call", "review")
_GROUPS = ("parents", "topics", "products", "comparisons", "together")


def require_insights(ws, user):
    if not can(ws, user, "insights") or not can(ws, user, "read"):
        raise Denied("Insights are not available for your current role.")


def not_ahead(ws, period):
    if period["to"] > report.day_of(ws.now):
        raise Refused("Choose a date on or before today.")


def _choices(ws, f):
    """Everything a past ticket can carry, archived choices included, narrowed as the filters are."""
    types = {q["id"]: q["name"] for q in ws.master("Query Types")}
    named = lambda rows, value="id": [{"id": r[value], "name": r["name"], "archived": r.get("active") is False} for r in rows]  # noqa: E731
    fits = lambda n: not f.get("queryTypeId") or n["queryTypeId"] == f["queryTypeId"]  # noqa: E731
    kind, parent = lambda n: types.get(n["queryTypeId"]) or "Unknown type", lambda n: (ws.category_nodes.get(n["parentId"]) or {}).get("name") or "Missing parent"  # noqa: E731
    row = lambda n, *path: {"id": n["id"], "name": " > ".join(path), "archived": n.get("active") is False}  # noqa: E731
    return {"queryTypes": named(ws.master("Query Types")), "products": named(ws.products), "channels": named(ws.master("Query Channels"), "name"), "countries": named(ws.master("Countries"), "name"),
            "parents": [row(n, kind(n), n["name"]) for n in ws.category_nodes if not n.get("parentId") and not n.get("deleted") and fits(n)],
            "children": [row(n, kind(n), parent(n), n["name"]) for n in ws.category_nodes if n.get("parentId") and not n.get("deleted") and fits(n) and f.get("parentId") in (None, "", n["parentId"])]}


def _dates(period, today):
    return {**{k: period[k] for k in ("from", "to", "days", "previousFrom", "previousTo")}, "today": today, "partial": period["to"] == today}


class TicketReport:
    """The ticket report's choices, for the screen and for its downloads."""

    def __init__(self, start: str = Query("", alias="from", max_length=10), end: str = Query("", alias="to", max_length=10), owner: str = Query("", max_length=60), source: str = Query("", max_length=20), filters: dict = Filters):
        self.start, self.end, self.owner, self.source, self.filters = start, end, owner, source, filters

    def scope(self, ws, user):
        require_insights(ws, user)
        today = report.day_of(ws.now)
        f, notice = report.refresh_scope(ws, {**self.filters, "from": self.start or report.shift(today, -30), "to": self.end or report.shift(today, -1)})
        not_ahead(ws, f)
        return f, notice


@router.get("/insights/tickets")
def ticket_insights(chosen: TicketReport = Depends(), session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        (f, notice), today, owner, source = chosen.scope(ws, user), report.day_of(ws.now), chosen.owner, chosen.source
        r = report.ticket_report(ws, f)
        ranked = lambda rows: [{k: v for k, v in g.items() if k != "ticketIds"} for g in rows]  # noqa: E731
        missed = report.missed_report(ws, f, owner, source)
        safety = report.safety_summary(ws, user, f["from"], f["to"], report.in_scope(ws, f, owner, source)) if any(x in ("super", "head", "cm") for x in user["roles"]) else None
        return {"filters": {k: v for k, v in f.items() if v}, "notice": notice, "period": _dates(r["range"], today), "policy": report.POLICY, "choices": _choices(ws, f), "metrics": r["metrics"], "previous": r["previousMetrics"], "parents": ranked(r["parents"]), "children": ranked(r["children"]),
                "windows": [{**w, "parents": ranked(w["parents"]), "children": ranked(w["children"])} for w in r["windows"]],
                "missed": {**missed, "rows": [task_row(ws, t, ws.now) for t in missed["rows"][:SHOWN]], "total": len(missed["rows"]), "people": _people(ws, ws.users), "sources": SOURCES},
                "safety": safety, "mayExport": allowed(ws, user, "insights-created-cohort"), "mayExportMissed": allowed(ws, user, "missed-follow-ups")}
    return read(session, build)


def _detail(r):
    return {"ticketId": r["ticket_id"], "id": r["question_id"], "at": r["created_at"], "category": r["current_category_path"], "text": r["question_text"], "products": r["product_names"], "channel": r["channel"], "country": r["country"], "answered": r["status"] == "Answered", "immediate": r["immediate"],
            "by": r["answered_by"] if r["status"] == "Answered" else r["owner"], "when": r["answered_at"] if r["status"] == "Answered" else r["due_at"]}


def selected(r, group, group_id):
    """One line of a ranking: the questions behind it and the dates it covers."""
    name, _, days = group.partition(":")
    if name in _GROUPS and not days:
        rows, period = r[name], r["range"]
    else:
        window = next((w for w in r["windows"] if str(w["days"]) == days), None) if name in report.KINDS else None
        rows, period = (window[name], window) if window else ([], r["range"])
    found = next((g for g in rows if g["id"] == group_id), None)
    return (found, period) if found else (None, r["range"])


class QuestionReport:
    """The question report's choices, for the screen and for its downloads."""

    def __init__(self, start: str = Query("", alias="from", max_length=10), end: str = Query("", alias="to", max_length=10), q: str = Query("", max_length=250), linked: bool = False, status: str = Query("", max_length=20), mode: str = "topics", kind: str = "enquiries",
                 group: str = Query("", max_length=30), group_id: str = Query("", alias="groupId", max_length=250), filters: dict = Filters):
        self.start, self.end, self.q, self.linked, self.status, self.mode, self.kind, self.group, self.group_id, self.filters = start, end, q, linked, status, mode, kind, group, group_id, filters

    def scope(self, ws, user):
        require_insights(ws, user)
        if self.mode not in MODES or self.kind not in report.KINDS or self.status and self.status not in dict(report.STATUSES):
            raise Refused("Choose a report view from the list.")
        today = report.day_of(ws.now)
        f, notice = report.refresh_scope(ws, {**self.filters, "from": self.start or report.shift(today, -29), "to": self.end or today})
        not_ahead(ws, f)
        exact = report.exact_ticket(ws, self.q)
        return {**f, "status": self.status, "q": self.q, "includeLinked": self.linked and bool(exact)}, notice, exact


@router.get("/insights/questions")
def question_insights(page: int = 1, chosen: QuestionReport = Depends(), session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        (f, notice, exact), today, mode, kind, group = chosen.scope(ws, user), report.day_of(ws.now), chosen.mode, chosen.kind, chosen.group
        r = report.question_report(ws, f)
        top = lambda rows: [{"id": g["id"], "name": g["name"], "count": g["count"], "questions": len(g["rows"])} for g in rows[:report.TOP]]  # noqa: E731
        shown = {"windows": [{"days": w["days"], "from": w["from"], "to": w["to"], "groups": top(w[kind])} for w in r["windows"]]} if mode == "windows" else {name: top(r[name]) for name in {"topics": ("parents", "topics"), "products": ("products", "comparisons"), "together": ("together",)}[mode]}
        choice, period = selected(r, group, chosen.group_id) if group else (None, r["range"])
        rows = choice["rows"] if choice else r["rows"]
        pages = max(1, -(-len(rows) // PAGE))
        at = min(max(1, page), pages)
        return {"filters": {k: v for k, v in f.items() if v and k not in ("status", "q", "includeLinked")}, "notice": notice, "period": _dates(r["range"], today), "choices": {**_choices(ws, f), "statuses": [{"id": i, "name": n} for i, n in report.STATUSES]}, "search": report.search_scope(ws, chosen.q, chosen.linked), "exact": exact["id"] if exact else "",
                "metrics": r["metrics"], "previous": r["previousMetrics"], "coverage": r["coverage"], "cohort": r["ticketCohort"], "groups": shown,
                "selection": {"name": choice["name"] if choice else "", "from": period["from"], "to": period["to"], "metrics": report.question_metrics(rows, ws.now), "rows": [{**_detail(x), "overdue": x["status"] != "Answered" and ms(x["due_at"]) is not None and ms(x["due_at"]) < ms(ws.now)} for x in rows[(at - 1) * PAGE:at * PAGE]], "page": at, "pages": pages},
                "captured": bool(r["metrics"]["questions"]) or any(t.get("questions") and not t.get("test") for t in ws.tickets), "mayWork": can(ws, user, "work"), "mayExport": allowed(ws, user, "voc-questions")}
    return read(session, build)


@router.get("/insights/exact")
def exact(q: str = Query("", max_length=250), session=Session):
    """Whether the words are one complete ticket number, so linked tickets can be offered (MD-10)."""
    def build(ctx):
        if not allowed(ctx.ws, ctx.user, "support-questions"):  # the Exports page offers it too
            require_insights(ctx.ws, ctx.user)
        found = report.exact_ticket(ctx.ws, q)
        return {"id": found["id"] if found else ""}
    return read(session, build)
