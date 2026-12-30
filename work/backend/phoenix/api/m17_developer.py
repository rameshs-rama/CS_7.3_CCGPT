"""M17 Developer tools: fixed configuration, health and totals. No record, message, name, address, log text or credential ever leaves here."""
from fastapi import APIRouter
from sqlalchemy import text as sql

from .. import __version__, cache
from ..domain.access import can
from ..domain.config import BRAND, STORES
from ..errors import Denied
from ..settings import get_settings
from .http import Session, read

router = APIRouter(tags=["M17 Developer tools"])
REFERENCE = "307d0c5d423a"  # the approved package this build follows
MODES = {"desk": "Local desk with sign-in", "demo": "Local demonstration with role selector", "test": "Local desk with test clock"}
TABLES = {"users": "users", "roles": "roles", "customers": "customers", "tickets": "tickets", "emailMessages": "email_messages",
          "replyOutbox": "outbound_messages", "reviewRequests": "reviews", "auditEvents": "service_audit"}
COUNTS = "SELECT " + ",".join(f'(SELECT count(*) FROM {table}) AS "{name}"' for name, table in TABLES.items())
QUIET_SECONDS = 90  # several missed rounds of 20 seconds
JOBS = """SELECT count(*) FILTER (WHERE status IN ('queued','running')) AS waiting,
  count(*) FILTER (WHERE (status='queued' AND run_at<now()-interval '2 minutes') OR (status='running' AND locked_until<now())) AS late, count(*) FILTER (WHERE status='failed') AS failed,
  (SELECT extract(epoch FROM now()-(value->>'at')::timestamptz) FROM system_state WHERE key='worker') AS seen,
  (SELECT (value->>'failing')::int FROM system_state WHERE key='worker') AS failing FROM jobs"""


def _worker(seen, failing):
    if seen is None:
        return "Not started"
    if seen < QUIET_SECONDS and failing:
        return f"Failed · running, but {failing} scheduled check{'s are' if failing > 1 else ' is'} failing"
    return "Ready" if seen < QUIET_SECONDS else f"Failed · no signal for {int(seen // 60)} min" if seen < 6000 else "Failed · no signal for more than an hour"


@router.get("/developer")
def diagnostics(session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "developerTools"):
            raise Denied("Active developer-tools permission is required to view diagnostics.")
        jobs = ctx.conn.execute(sql(JOBS)).mappings().one()
        revision = __version__.rsplit(".", 1)
        return {
            "build": {"version": f"Version {revision[0]} · revision {revision[1]}", "reference": REFERENCE, "environment": MODES[get_settings().mode], "storage": "PostgreSQL on this computer; records are kept", "liveProviderCalls": False},
            "configuration": {"business": BRAND, "storeCount": len(STORES), "storeDomains": [s["domain"] for s in STORES], "domesticBusinessIncluded": False},
            "health": {"database": "Ready", "cache": "Ready" if cache.healthy() else "Failed · the desk works without it, more slowly", "worker": _worker(jobs["seen"], jobs["failing"]), "waiting": jobs["waiting"], "late": jobs["late"], "failed": jobs["failed"]},
            "connections": [{"service": name, "status": "Not connected"} for name in ("Shopify", "Email", "Review requests", "AI provider", "CloudTalk")],
            "counts": dict(ctx.conn.execute(sql(COUNTS)).mappings().one()),
        }
    return read(session, build)
