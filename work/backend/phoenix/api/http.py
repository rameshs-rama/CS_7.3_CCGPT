"""HTTP plumbing shared by every router."""
import uuid

from fastapi import Depends, Request
from sqlalchemy import text as sql

from .. import auth
from ..commands import command, query
from ..errors import Denied


def client_label(request: Request) -> str:
    return request.headers.get("user-agent", "")[:200]


def signed_in(request: Request) -> dict:
    session = auth.resolve(request.cookies.get(auth.COOKIE), active=request.headers.get("x-background") != "1")
    request.state.person = session["user_id"]
    if request.method not in ("GET", "HEAD") and request.headers.get("x-csrf-token") != session["csrf_token"]:
        raise Denied("This page is out of date. Reload it and try again.", code="csrf")
    return session


Session = Depends(signed_in)


def meta(request: Request) -> dict:
    key = (request.headers.get("idempotency-key") or "").strip()[:200] or None
    return {"idempotency_key": key, "correlation_id": getattr(request.state, "correlation_id", None) or str(uuid.uuid4())}


def write(request: Request, session: dict, action: str, body, fn):
    """Run one command for the signed-in person. `body` identifies the request for safe retries."""
    if hasattr(body, "model_dump"):
        body = body.model_dump(mode="json")
    return command(action, session, body, fn, request=meta(request))


def read(session: dict, fn):
    return query(session, fn)


def database_ok(conn) -> bool:
    return conn.execute(sql("SELECT 1")).scalar() == 1
