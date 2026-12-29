"""M22 User Management."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..accounts import INVITATION, has_password, issue_link, revoke_links
from ..auth import require_step_up, revoke_sessions
from ..domain import admin
from ..domain.access import can
from ..domain.config import COUNTRIES, GRANTS
from ..errors import Denied, NotFound, Refused
from ..js import squash
from .http import Session, read, write

router = APIRouter(tags=["M22 User Management"])
HELD = "Held locally. No invitation email was sent."
REISSUED = "Reissued invitation for {}. Earlier links no longer work."
DECIDERS = ("super", "cm", "head")


class UserForm(BaseModel):
    name: str = Field(max_length=200)
    email: str = Field(max_length=254)
    scope: str = Field(max_length=100)
    status: str
    roles: list[str] = Field(max_length=100)


class RoleForm(BaseModel):
    name: str = Field(max_length=200)
    grants: list[str] = Field(max_length=100)


# A change always names the version the person was looking at.
class UserChange(UserForm):
    revision: int


class RoleChange(RoleForm):
    revision: int


class Markets(BaseModel):
    markets: list[str] = Field(max_length=10)
    revision: int


def _user(ws, u):
    return {**{k: u.get(k) for k in ("id", "name", "email", "roles", "scope", "status")}, "extraDownloadMarkets": u.get("extraDownloadMarkets") or [],
            "roleNames": " + ".join(r["name"] for r in (ws.roles.get(i) for i in u["roles"]) if r), "revision": ws.users.revision(u)}


def _role(ws, r):
    return {**{k: r.get(k) for k in ("id", "name", "grants", "builtin")}, "assigned": sum(r["id"] in u["roles"] for u in ws.users),
            "decides": r["id"] in DECIDERS, "revision": ws.roles.revision(r)}


@router.get("/admin/users")
def users(q: str = "", session=Session):
    def build(ctx):
        ws, me = ctx.ws, ctx.user
        if not can(ws, me, "users"):
            raise Denied("User Management is not available for your current role.")
        invited = {u["id"] for u in ws.users if u["status"] != "Inactive" and u["id"] != me["id"] and not has_password(ctx.conn, u["id"])}
        return {"users": [{**_user(ws, u), "awaitingPassword": u["id"] in invited, "downloadMarkets": "super" in me["roles"] and u["id"] != me["id"] and "cm" in u["roles"] and u["scope"] != "All markets" and u["status"] == "Active"}
                          for u in ws.users if admin.staff_matches(ws, u, q)],
                "roles": [{k: r[k] for k in ("id", "name", "grants")} for r in ws.roles],
                "scopes": admin.scope_choices(ws), "statuses": admin.STATUSES, "markets": COUNTRIES}
    return read(session, build)


@router.get("/admin/roles")
def roles(q: str = "", session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "users") and not can(ctx.ws, ctx.user, "roles"):
            raise Denied("User Management is not available for your current role.")
        found = [_role(ctx.ws, r) for r in ctx.ws.roles]
        needle = squash(q)
        return {"roles": [r for r in found if needle in squash(" ".join([r["id"], r["name"], *r["grants"], *[GRANTS.get(g, g) for g in r["grants"]]]))],
                "grants": GRANTS, "mayEdit": can(ctx.ws, ctx.user, "roles")}
    return read(session, build)


@router.get("/admin/activity")
def activity(q: str = "", limit: int = 200, session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "users"):
            raise Denied("Admin activity is not available for your current role.")
        rows = [r for r in ctx.ws.admin_log if squash(q) in squash(f"{r.get('actor')} {r.get('actorId')} {r['text']} {r['at']}")]
        return {"rows": rows[:max(1, min(limit, 500))], "total": len(rows)}
    return read(session, build)


def _save_user(request, session, user_id, form):
    def run(ctx):
        ctx.about("user", user_id or "(new)")
        user, changed = admin.save_user(ctx.ws, ctx.user, user_id, form.model_dump(), getattr(form, "revision", None))
        ctx.about("user", user["id"])
        require_step_up(session)
        ended, invite = 0, not user_id
        if user_id and changed:
            ended = revoke_sessions(ctx.conn, user["id"], "Access changed")
            revoke_links(ctx.conn, user["id"])
            invite = not has_password(ctx.conn, user["id"])  # the first link has just stopped working
        invite = invite and user["status"] != "Inactive"
        if invite:
            issue_link(ctx, user, "INVITE-" + user["id"], INVITATION)
            if user_id:
                admin.admin_log(ctx.ws, ctx.user, REISSUED.format(user["name"]))
        return {"id": user["id"], "status": user["status"], "sessionsEnded": ended, "invitation": HELD if invite else None}
    return write(request, session, "user.save", {"id": user_id, **form.model_dump()}, run)


@router.post("/admin/users")
def create_user(form: UserForm, request: Request, session=Session):
    return _save_user(request, session, None, form)


@router.put("/admin/users/{user_id}")
def update_user(user_id: str, form: UserChange, request: Request, session=Session):
    return _save_user(request, session, user_id, form)


@router.post("/admin/users/{user_id}/invitation")
def reissue_invitation(user_id: str, request: Request, session=Session):
    def run(ctx):
        user = ctx.ws.users.get(user_id)
        ctx.about("user", user_id)
        if not user:
            raise NotFound("Staff account not found.")
        if user["id"] == ctx.user["id"]:
            raise Denied("Use Request password reset for your own account.")
        admin.assert_delegation(ctx.ws, ctx.user, "user", user, user)
        if user["status"] == "Inactive" or has_password(ctx.conn, user_id):
            raise Refused("Only an account that has not chosen a password can receive a new invitation. Use a reviewed password reset instead.")
        require_step_up(session)
        issue_link(ctx, user, "INVITE-" + user_id, INVITATION)
        admin.admin_log(ctx.ws, ctx.user, REISSUED.format(user["name"]))
        return {"id": user_id, "invitation": HELD}
    return write(request, session, "user.invitation", {"id": user_id}, run)


@router.put("/admin/users/{user_id}/download-markets")
def download_markets(user_id: str, form: Markets, request: Request, session=Session):
    def run(ctx):
        ctx.about("user", user_id)
        user = admin.set_extra_markets(ctx.ws, ctx.user, user_id, form.markets, form.revision)
        require_step_up(session)
        return {"id": user_id, "extraDownloadMarkets": user["extraDownloadMarkets"]}
    return write(request, session, "user.download-markets", {"id": user_id, **form.model_dump()}, run)


def _save_role(request, session, role_id, form):
    def run(ctx):
        ctx.about("role", role_id or "(new)")
        role, changed = admin.save_role(ctx.ws, ctx.user, role_id, form.model_dump(), getattr(form, "revision", None))
        ctx.about("role", role["id"])
        require_step_up(session)
        ended = sum(revoke_sessions(ctx.conn, u["id"], "Role permissions changed") for u in ctx.ws.users if changed and role["id"] in u["roles"])
        return {"id": role["id"], "sessionsEnded": ended}
    return write(request, session, "role.save", {"id": role_id, **form.model_dump()}, run)


@router.post("/admin/roles")
def create_role(form: RoleForm, request: Request, session=Session):
    return _save_role(request, session, None, form)


@router.put("/admin/roles/{role_id}")
def update_role(role_id: str, form: RoleChange, request: Request, session=Session):
    return _save_role(request, session, role_id, form)
