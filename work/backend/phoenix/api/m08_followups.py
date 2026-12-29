"""M08 Follow-ups: the shared list, personal reminders and one-time alerts. Changes to a task are in M06."""
import re

from fastapi import APIRouter
from sqlalchemy import text as sql

from ..database import engine
from ..domain import followups, reminders
from ..domain.access import can
from ..domain.customers import require_read
from ..domain.tasks import TaskBook
from ..errors import Refused
from ..js import future, ist_local, ms
from .http import Session, read
from .m06_tickets import PAGE, _people, task_row

router = APIRouter(tags=["M08 Follow-ups"])


def _period(ws, start, end):
    first, last = reminders.last_month(ws)
    start, end = start or first, end or last
    if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) and ms(d) is not None for d in (start, end)) or start > end:
        raise Refused("Choose a valid period: a start date on or before the end date.")
    return start, end


@router.get("/tasks")
def tasks(view: str = "Open", q: str = "", owner: str = "", source: str = "", page: int = 1, start: str = "", end: str = "", missed_owner: str = "", missed_source: str = "", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        if view not in reminders.VIEWS:
            raise Refused("Choose a follow-up view from the list.")
        period = _period(ws, start, end) if view == reminders.MISSED else None
        found = reminders.matching_tasks(ws, user, view=view, q=q, owner=owner, source=source, missed=period and (*period, missed_owner, missed_source), show_financial=can(ws, user, "finance"))
        pages = max(1, -(-len(found) // PAGE))
        at = min(max(1, page), pages)
        return {"rows": [task_row(ws, t, ws.now) for t in found[(at - 1) * PAGE:at * PAGE]], "total": len(found), "page": at, "pages": pages, "people": _people(ws, ws.users), "sources": reminders.SOURCES,
                "period": period and {"from": period[0], "to": period[1], "owner": TaskBook(ws).owner(missed_owner) if missed_owner else "All owners"}}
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
