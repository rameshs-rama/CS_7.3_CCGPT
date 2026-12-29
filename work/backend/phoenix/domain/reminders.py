"""The follow-up list, personal reminders and team alerts (reference: portal.js matchingTasks, reminderPanel)."""
from ..js import from_ms, ist_date, ms, trim
from .access import eligible_user, manager_may_decide, user_in_scope
from .contacts import RecordSearch
from .tasks import TaskBook

MISSED = "Missed in period"
VIEWS = ("Open", "Mine", "Overdue", "Decisions", "Rejected", "History", MISSED)
SOURCES = ("ticket", "request", "return", "waiver", "refund", "dispute", "parcel", "call", "review")
DAY = 86400000


def overdue(ws, task):
    return task["status"] == "open" and ms(task["dueAt"]) < ms(ws.now)


def last_month(ws):
    """The usual reporting period: the thirty days that ended yesterday, in IST."""
    return ist_date(from_ms(ms(ws.now) - 30 * DAY)), ist_date(from_ms(ms(ws.now) - DAY))


def missed_tasks(ws, start, end, owner="", source=""):
    """Counted by the first missed deadline and whoever owned it then. Later changes never move it."""
    def counts(task):
        ticket = ws.tickets.get(task["ticketId"]) if task.get("ticketId") else None
        return not (ticket or {}).get("test") and (not owner or (task.get("ownerAtFirstMiss") or task["ownerId"]) == owner) and (not source or task["sourceType"] == source)
    return [t for t in TaskBook(ws).missed(start, end) if counts(t)]


def matching_tasks(ws, user, *, view="Open", q="", owner="", source="", missed=None, show_financial=True):
    TaskBook(ws).check(ws.tasks.where(status="open"))
    if view == MISSED:
        rows = missed_tasks(ws, *missed)
    elif view == "History":
        rows = [t for t in ws.tasks if t["status"] != "open"]
    else:
        keep = {"Mine": lambda t: t["ownerId"] == user["id"], "Overdue": lambda t: overdue(ws, t), "Decisions": lambda t: t["step"] == "decision", "Rejected": lambda t: t["step"] == "rejection"}.get(view, lambda t: True)
        rows = [t for t in ws.tasks.where(status="open") if keep(t)]
    look, book, exact = RecordSearch(ws, q, show_financial=show_financial), TaskBook(ws), trim(q).upper()
    found = [t for t in rows if (not owner or t["ownerId"] == owner) and (not source or t["sourceType"] == source) and look.task(t, book.owner(t["ownerId"]))]
    return sorted(found, key=lambda t: (t["id"] != exact, ms(t["dueAt"])))


def team_overdue(ws, user):
    """Managers see every overdue promise in their markets. Snoozing a personal reminder does not hide one."""
    if not any(r in ("super", "head", "cm") for r in user["roles"]):
        return []
    return [t for t in TaskBook(ws).open() if overdue(ws, t) and (not t.get("ticketId") or user_in_scope(user, ws.tickets.get(t["ticketId"])))]


def my_reminders(ws, user):
    """Due reminders of the current owner, then escalations this person backs up."""
    book = TaskBook(ws)
    own = book.reminders(user["id"])
    mine = {t["id"] for t in own}

    def backs_up(task):
        ticket = ws.tickets.get(task["ticketId"]) if task.get("ticketId") else None
        return task.get("backupId") == user["id"] and task["id"] not in mine and bool(ticket) and eligible_user(ws, user, "work", ticket) and manager_may_decide(user, ticket)
    return own, [t for t in book.open() if backs_up(t)]


def alerts_due(ws, user):
    """What deserves an on-screen alert now: one per task and reminder time."""
    return [*my_reminders(ws, user)[0], *(t for t in team_overdue(ws, user) if t["ownerId"] != user["id"])]
