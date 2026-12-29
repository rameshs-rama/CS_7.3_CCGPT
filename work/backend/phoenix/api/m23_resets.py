"""M23 User Profile Requests: independent review of password resets."""
import time

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import cache
from ..accounts import RESET, issue_link, set_password
from ..auth import digest, require_step_up
from ..commands import command
from ..domain import admin
from ..domain.access import can
from ..errors import Denied
from ..settings import get_settings
from .http import Session, meta, read, write

router = APIRouter(tags=["M23 User Profile Requests"])
TOO_MANY = "Too many requests. This one was not recorded. Try again in 15 minutes or ask an administrator."
SAME_TIME = 0.08  # seconds; a known and an unknown email take equally long
NEUTRAL = "If this is a staff account, an administrator will review the request. No email was sent."


class Review(BaseModel):
    evidence: str = Field("", max_length=500)


class Forgotten(BaseModel):
    email: str = Field(max_length=254)


class NewPassword(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=200)


@router.get("/admin/resets")
def resets(session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "accounts"):
            raise Denied("User Profile Requests is not available for your current role.")
        rows = []
        for r in ctx.ws.resets:
            identity = admin.reset_identity(ctx.ws, r)
            rows.append({"id": r["id"], "email": r["email"], "status": r["status"], "requestedAt": r.get("requestedAt"), "complete": admin.reset_complete(r),
                         "own": ctx.user["id"] in (r.get("requesterId"), r.get("accountId")), "eligible": identity["eligible"], "message": identity["message"],
                         "origin": r.get("origin"), "history": r.get("reviewHistory") or []})
        return {"resets": rows}
    return read(session, build)


@router.post("/admin/resets/{request_id}/review")
def review(request_id: str, body: Review, request: Request, session=Session):
    def run(ctx):
        ctx.about("reset", request_id)
        already = ctx.ws.resets.get(request_id)
        already = bool(already) and admin.reset_complete(already)
        row, identity = admin.record_reset_review(ctx.ws, ctx.user, request_id, body.evidence)
        if not already:
            require_step_up(session)
        if identity["eligible"] and not already:
            issue_link(ctx, ctx.ws.users.get(identity["accountId"]), request_id, RESET)
        return {"id": request_id, "status": row["status"], "changed": not already, "message": identity["message"],
                "delivery": "Held locally. No reset email was sent." if identity["eligible"] else None}
    return write(request, session, "reset.review", {"id": request_id, **body.model_dump()}, run)


@router.post("/me/reset-request")
def my_reset(request: Request, session=Session):
    def run(ctx):
        row = admin.request_reset(ctx.ws, ctx.user)
        ctx.about("reset", row["id"])
        return {"id": row["id"], "status": row["status"]}
    return write(request, session, "reset.request", {}, run)


@router.post("/session/forgotten")
def forgotten(body: Forgotten, request: Request):
    """Signed-out request. The answer never reveals whether the account exists."""
    started, email, s = time.monotonic(), admin.normal_email(body.email), get_settings()
    for key, limit in (("forgot:" + digest(email)[:24], s.login_attempts), ("forgot-from:" + (request.client.host if request.client else ""), s.login_attempts * 10)):
        if cache.attempts(key, s.login_window_seconds) > limit:
            raise Denied(TOO_MANY, code="throttled")

    def run(ctx):
        user = next((u for u in ctx.ws.users if admin.normal_email(u["email"]) == email and u["status"] == "Active"), None)
        if user:
            ctx.about("reset", admin.request_reset(ctx.ws, user, signed_out=True)["id"])
        return {}
    command("reset.request-signed-out", None, {}, run, request={**meta(request), "idempotency_key": None})  # signed-out callers share no identity; repeating is safe
    time.sleep(max(0, SAME_TIME - (time.monotonic() - started)))
    return {"message": NEUTRAL}


@router.post("/session/password")
def choose_password(body: NewPassword):
    status = set_password(body.token, body.password)
    return {"message": "Password saved. Sign in to continue." if status == "Active" else "Password saved. An administrator must activate your account before you can sign in."}
