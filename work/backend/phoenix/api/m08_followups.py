"""M08 Follow-ups: the shared list, personal reminders and one-time alerts. Changes to a task are in M06."""
import re

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text as sql

from ..database import engine
from ..domain import followups, insights, reminders
from ..domain.access import can
from ..domain.customers import require_read
from ..domain.downloads import allowed
from ..domain.tasks import TaskBook
from ..errors import Refused
from ..js import future, ist_local, ms
from .filters import Filters, described
from .http import Session, read
from .m06_tickets import PAGE, _people, task_row

router = APIRouter(tags=["M08 Follow-ups"])


def _period(ws, start, end):
    first, last = reminders.last_month(ws)
    start, end = start or first, end or last
    if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) and ms(d) is not None for d in (start, end)) or start > end:
        raise Refused("Choose a valid period: a start date on or before the end date.")
    return start, end


class TaskList:
    """The follow-ups as filtered on screen. The download of the list uses the same choices."""

    def __init__(self, view: str = Query("Open", max_length=30), q: str = Query("", max_length=2000), owner: str = Query("", max_length=60), source: str = Query("", max_length=20), start: str = Query("", max_length=10), end: str = Query("", max_length=10),
                 missed_owner: str = Query("", max_length=60), missed_source: str = Query("", max_length=20), filters: dict = Filters):
        self.view, self.q, self.owner, self.source, self.start, self.end, self.missed_owner, self.missed_source, self.filters = view, q, owner, source, start, end, missed_owner, missed_source, filters

    def find(self, ws, user):
        """The matching follow-ups, and the period when only missed ones are listed."""
        require_read(ws, user)
        if self.view not in reminders.VIEWS:
            raise Refused("Choose a follow-up view from the list.")
        period = _period(ws, self.start, self.end) if self.view == reminders.MISSED else None
        missed = period and (*period, insights.in_scope(ws, self.filters, self.missed_owner, self.missed_source))
        return reminders.matching_tasks(ws, user, view=self.view, q=self.q, owner=self.owner, source=self.source, missed=missed, show_financial=can(ws, user, "finance")), period


@router.get("/tasks")
def tasks(page: int = 1, chosen: TaskList = Depends(), session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        found, period = chosen.find(ws, user)
        pages = max(1, -(-len(found) // PAGE))
        at = min(max(1, page), pages)
        return {"rows": [task_row(ws, t, ws.now) for t in found[(at - 1) * PAGE:at * PAGE]], "total": len(found), "page": at, "pages": pages, "people": _people(ws, ws.users), "sources": reminders.SOURCES, "mayExport": allowed(ws, user, "follow-ups"),
                "period": period and {"from": period[0], "to": period[1], "owner": TaskBook(ws).owner(chosen.missed_owner) if chosen.missed_owner else "All owners", "scope": described(ws, chosen.filters) if chosen.filters else ""}}
    return read(session, build)


def _pending(conn, user_id, due):
    shown = {(r.task_id, r.remind_at) for r in conn.execute(sql("SELECT task_id,floor(extract(epoch FROM remind_at)*1000)::bigint AS remind_at FROM reminder_alerts WHERE user_id=:u"), {"u": user_id})}
    return [t for t in due if (t["id"], ms(t["remindAt"])) not in shown]


@router.get("/reminders")
def my_reminders(session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        own, backup = reminders.my_reminders(ws, user)
        team = reminders.team_overdue(ws, user)
        row = lambda t: {**task_row(ws, t, ws.now), "version": followups.task_version(t), "maySnooze": t["ownerId"] == user["id"] and t["step"] not in followups.FIXED}  # noqa: E731
        return {"rows": [row(t) for t in [*own, *backup]], "team": [row(t) for t in team], "alerts": len(_pending(ctx.conn, user["id"], reminders.alerts_due(ws, user))), "remindDefault": ist_local(future(.5, ws.now))}
    return read(session, build)


@router.post("/reminders/alerts")
def claim_alerts(session=Session):
    """Mark the alerts now due as shown. Only the screen that marks one announces it, however many are open."""
    def build(ctx):
        require_read(ctx.ws, ctx.user)
        return [{"u": ctx.user["id"], "t": t["id"], "r": t["remindAt"]} for t in _pending(ctx.conn, ctx.user["id"], reminders.alerts_due(ctx.ws, ctx.user))]
    rows = read(session, build)
    with engine().begin() as conn:
        new = sum(conn.execute(sql("INSERT INTO reminder_alerts(user_id,task_id,remind_at) VALUES(:u,:t,:r) ON CONFLICT DO NOTHING"), r).rowcount for r in rows)
    return {"alerts": new}
