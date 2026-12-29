"""M01 My work: the shared queue, personal commitments and hand-over notices on one page."""
from fastapi import APIRouter

from ..domain.customers import require_read
from ..domain.my_work import today
from ..domain.tickets import staff_label, ticket_row
from .http import Session, read
from .m06_tickets import task_row

router = APIRouter(tags=["M01 My work"])
TICKETS, TASKS = 6, 4  # how many of each the page previews


@router.get("/work")
def my_work(session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        found = today(ws, user)
        preview = lambda rows: {"total": len(rows), "rows": [ticket_row(ws, t) for t in rows[:TICKETS]]}  # noqa: E731
        return {"now": ws.now, "counts": {view: len(rows) for view, rows in found["tasks"].items()},
                "notices": [{"ticketId": t["id"], "text": t["workNotice"]["text"], "worker": staff_label(ws, t.get("workerId"), t.get("worker") or "")} for t in found["notices"]],
                "team": preview(found["open"]), "own": preview(found["own"]), "tasks": [task_row(ws, t, ws.now) for t in found["tasks"]["Mine"][:TASKS]]}
    return read(session, build)
