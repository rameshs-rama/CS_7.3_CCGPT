"""Checks that run by themselves: passed deadlines, overdue referrals, urgent Finance checks, old drafts and downloads."""
from .. import drafts, export_files
from ..commands import command
from ..database import current_time, engine
from ..domain.invitations import check_waiting
from ..domain.markets import check_routes
from ..domain.requests import release_escalated
from ..domain.tasks import TaskBook
from ..domain.triage import check_payment_reviews
from ..js import ms
from ..worker import tick
from ..workspace import PgStore, Workspace


def _late():
    with engine().connect() as conn:
        ws = Workspace(PgStore(conn), current_time(conn))
        return [t["id"] for t in ws.tasks.where(status="open") if not t.get("firstMissedAt") and ms(t["dueAt"]) < ms(ws.now)]


@tick
def mark_missed_deadlines():
    """One short transaction per follow-up, so a busy ticket never blocks the others."""
    for task_id in _late():
        def run(ctx, task_id=task_id):
            ctx.about("task", task_id, "Deadline passed")
            task = ctx.ws.tasks.get(task_id)
            TaskBook(ctx.ws).check([task])
            return {}
        command("task.missed", None, {}, run)


def _when_needed(action, check):
    """Look first without writing. Most ticks find nothing and leave no audit entry."""
    with engine().connect() as conn:
        ws = Workspace(PgStore(conn), current_time(conn))
        check(ws)
        needed = any(True for _ in ws.dirty())
    if needed:
        command(action, None, {}, lambda ctx: check(ctx.ws) and None)


@tick
def escalate_overdue_referrals():
    _when_needed("market.escalate", check_routes)


@tick
def route_escalated_requests():
    _when_needed("request.route", release_escalated)


@tick
def route_finance_checks():
    _when_needed("payment-check.route", check_payment_reviews)


@tick
def hold_waiting_invitations():
    _when_needed("review.check", check_waiting)


@tick
def remove_old_drafts():
    with engine().begin() as conn:
        drafts.purge(conn)
        export_files.purge(conn)
