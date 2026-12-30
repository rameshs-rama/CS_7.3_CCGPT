"""M13 AI insights: recorded draft activity for one authorised store and period, read again on every request."""
from fastapi import APIRouter, Query

from ..domain import ai_insights
from ..domain.config import STORE
from ..domain.downloads import allowed
from ..domain.tickets import staff_label
from .http import Session, read

router = APIRouter(tags=["M13 AI insights"])
PAGE = 50


@router.get("/ai-insights")
def insights(start: str = Query("", alias="from", max_length=10), end: str = Query("", alias="to", max_length=10), store: str = Query("all", max_length=10), page: int = Query(1, ge=1), session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        r = ai_insights.report(ws, user, start, end, store)
        rows = r["events"][::-1]
        pages = max(1, -(-len(rows) // PAGE))
        at = min(page, pages)
        line = lambda e: {**{k: e.get(k) or "" for k in ("id", "at", "ticketId", "draftId", "storeId", "type", "detail")}, "store": (STORE.get(e["storeId"]) or {}).get("name", "All three stores"),  # noqa: E731
                          "actor": staff_label(ws, e["actorId"], e["actor"]), "edited": bool(e.get("edited"))}
        return {**{k: r[k] for k in ("from", "to", "storeId", "metrics", "outbound")}, "scope": ai_insights.store_words(ws, user, r["storeId"]), "stores": [{"id": s["id"], "name": s["name"]} for s in ai_insights.readable_stores(ws, user)],
                "rows": [line(e) for e in rows[PAGE * (at - 1):PAGE * at]], "snapshot": ai_insights.snapshot(r), "total": len(rows), "page": at, "pages": pages, "mayExport": allowed(ws, user, "ai-demo-activity")}
    return read(session, build)
