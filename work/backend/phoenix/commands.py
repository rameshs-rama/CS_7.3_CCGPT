"""Runs every write the same way.

command(): resolve the live account, replay a repeated request, run the domain function on
fresh records, save records + audit + the stored response in ONE serialisable transaction.
A serialisation clash is retried from the start, so checks always see current state.
"""
import hashlib
import json
import logging
import random
import time

from sqlalchemy import text as sql
from sqlalchemy.exc import DBAPIError, IntegrityError

from .database import current_time, engine, saving
from .domain.invitations import follow_changes
from .errors import STALE, Conflict, Refused
from .js import canonical, storable
from .workspace import PgStore, Workspace

log = logging.getLogger("phoenix")
RETRIES = 8
REPLAYED = {"call_events_event_id_key", "calls_uuid", "calls_request"}  # one provider event delivered twice at the same moment
TOGETHER = 3  # attempts made alongside other saves before taking a turn alone
REFUSAL_RETRIES = 30  # a refusal has no user waiting to retry it, so it tries for longer


class Context:
    """What a domain command may use: records, the acting account, the time and the session."""

    def __init__(self, conn, ws, user, session):
        self.conn, self.ws, self.user, self.session = conn, ws, user, session
        self.now = ws.now
        self.entity = (None, None)
        self.reason = None
        self.after_commit = []  # callables run once, only after the transaction is saved

    def about(self, kind, identity, reason=None):
        self.entity, self.reason = (kind, identity), reason or self.reason


def _audit(conn, ctx_user, session, action, outcome, entity, reason, request, changes):
    return conn.execute(sql("""INSERT INTO audit_log(actor_id,session_id,action,outcome,entity_type,entity_id,reason,correlation_id,idempotency_key,roles,scope,changes)
      VALUES(:a,CAST(:s AS uuid),:n,:o,:t,:e,:r,:c,:i,CAST(:g AS jsonb),:m,CAST(:h AS jsonb)) RETURNING id"""),
                        {"a": ctx_user and ctx_user["id"], "s": session and str(session["id"]), "n": action, "o": outcome, "t": entity[0],
                         "e": entity[1], "r": (reason or "")[:2000] or None, "c": request.get("correlation_id"), "i": request.get("idempotency_key"),
                         "g": json.dumps(ctx_user and ctx_user.get("roles")), "m": ctx_user and ctx_user.get("scope"), "h": json.dumps(changes)}).scalar_one()


def request_hash(action, body):
    return hashlib.sha256(canonical([action, body]).encode()).hexdigest()


def command(action, session, body, fn, *, request=None):
    """fn(ctx) -> JSON-safe dict. `session` is the verified session row or None for system work."""
    request, key = request or {}, (request or {}).get("idempotency_key")
    actor_id = session["user_id"] if session else "system"
    for attempt in range(1, RETRIES + 1):
        ctx = None
        try:
            with saving(alone=attempt > TOGETHER) as conn:
                if key:
                    stored = conn.execute(sql("SELECT request_hash,status,response FROM idempotency_keys WHERE actor_id=:a AND key=:k"), {"a": actor_id, "k": key}).first()
                    if stored:
                        if stored.request_hash != request_hash(action, body):
                            raise Conflict("An earlier version of this entry was already saved. Refresh to review it before making another change.",
                                           code="idempotency_mismatch", details={"saved": stored.response.get("id"), "entry": stored.response.get("entry")})
                        return {**stored.response, "replayed": True}
                ws = Workspace(PgStore(conn, changed_by=actor_id), current_time(conn))
                user = live_user(ws, conn, session)
                ws.actor = user
                ctx = Context(conn, ws, user, session)
                result = fn(ctx) or {}
                follow_changes(ws)
                changes = ws.flush()
                result["auditId"] = _audit(conn, user, session, action, "committed", ctx.entity, ctx.reason, request, changes)
                if key:
                    conn.execute(sql("INSERT INTO idempotency_keys(actor_id,key,request_hash,status,response) VALUES(:a,:k,:h,200,CAST(:r AS jsonb))"),
                                 {"a": actor_id, "k": key, "h": request_hash(action, body), "r": json.dumps(result)})
            # The change is already saved. A failed follow-up is reported, never presented as a failed save.
            for follow_up in ctx.after_commit:
                try:
                    follow_up()
                except Exception as error:
                    log.error("Follow-up after %s failed: %s", action, type(error).__name__)
                    result = {**result, "undelivered": True}
                    _keep_answer(actor_id, key, result)
            return result
        except Refused as refusal:
            if refusal.code != "step_up_required":  # a prompt for the password, not a denial
                record_refusal(action, session, ctx, refusal, request)
            raise
        except IntegrityError as error:
            state = getattr(error.orig, "sqlstate", "")
            name = getattr(getattr(error.orig, "diag", None), "constraint_name", "") or ""
            if (key and name == "idempotency_keys_pkey" or name in REPLAYED) and attempt < RETRIES:
                continue  # the same request or event committed in parallel; the next pass returns its result
            refusal = Conflict("Another person completed this change first. Review the current version." if state == "23505" else "A linked record changed or is missing. Refresh and try again.",
                               code="duplicate" if state == "23505" else "conflict", details={"constraint": name})
            record_refusal(action, session, ctx, refusal, request)
            raise refusal from error
        except DBAPIError as error:
            if getattr(error.orig, "sqlstate", "") in {"40001", "40P01"} and attempt < RETRIES:
                time.sleep(random.uniform(0.005, 0.03) * attempt)
                continue
            if getattr(error.orig, "sqlstate", "") in {"40001", "40P01"}:
                raise Conflict(STALE) from error
            raise


def _keep_answer(actor_id, key, result):
    """A repeat of the same request gets the same answer, including that something was not stored."""
    try:
        with engine().begin() as conn:
            conn.execute(sql("UPDATE idempotency_keys SET response=CAST(:r AS jsonb) WHERE actor_id=:a AND key=:k"), {"r": json.dumps(result), "a": actor_id, "k": key or ""})
    except Exception:
        log.exception("Could not keep the answer to a repeated request")


def record_refusal(action, session, ctx, refusal, request):
    """Keep a consequential refusal after its work was rolled back. Never masks the refusal itself."""
    for attempt in range(1, REFUSAL_RETRIES + 1):
        try:
            return _record_refusal(action, session, ctx, refusal, request, keep_history=attempt < REFUSAL_RETRIES, alone=attempt > TOGETHER)
        except (Conflict, DBAPIError) as error:  # another refusal reached the same record first
            clash = isinstance(error, Conflict) or getattr(error.orig, "sqlstate", "") in {"40001", "40P01"}
            if not clash or attempt == REFUSAL_RETRIES:
                log.error("Could not record refusal for %s: %s", action, type(error).__name__)
                return
            time.sleep(random.uniform(0.005, 0.03) * min(attempt, 6))
        except Exception:  # the person still receives the original refusal
            log.exception("Could not record refusal for %s", action)
            return


def _record_refusal(action, session, ctx, refusal, request, keep_history, alone):
    with saving(alone=alone) as conn:
        user = ctx.user if ctx else None
        changes = []
        if refusal.record and keep_history:
            ws = Workspace(PgStore(conn, changed_by=user and user["id"], repair=storable), current_time(conn), user)
            refusal.record(ws)
            changes = ws.flush()
        _audit(conn, user or ({"id": session["user_id"]} if session else None), session, action, "refused",
               storable(ctx.entity) if ctx else (None, None), storable(refusal.message), request, storable(changes))


def query(session, fn):
    """Consistent, read-only view. Derived values may be computed on the records; nothing is saved."""
    with engine().connect().execution_options(isolation_level="REPEATABLE READ") as conn, conn.begin():
        conn.execute(sql("SET TRANSACTION READ ONLY"))
        ws = Workspace(PgStore(conn), current_time(conn))
        user = live_user(ws, conn, session)
        ws.actor = user
        return fn(Context(conn, ws, user, session))


def live_user(ws, conn, session):
    """The account behind the session as stored now. Roles are never taken from the browser or a cache."""
    from .errors import SignInRequired
    if session is None:
        return {"id": "system", "name": "Workflow", "roles": [], "scope": "", "status": "Active"}
    current = conn.execute(sql("SELECT revoked_at FROM sessions WHERE id=:i AND user_id=:u"), {"i": session["id"], "u": session["user_id"]}).first()
    user = ws.users.get(session["user_id"])
    if not current or current.revoked_at or not user or user.get("status") != "Active":
        raise SignInRequired("Your session has ended. Sign in again to continue.")
    return user
