"""M24 Profile & Security: who is operating the desk and what they may do."""
from fastapi import APIRouter

from ..domain.access import can, grants_of, manager_may_decide, navigation
from ..domain.config import COUNTRIES, GRANTS
from ..settings import get_settings
from .http import Session, read

router = APIRouter(tags=["M24 Profile & Security"])


def profile(ctx):
    ws, user = ctx.ws, ctx.user
    held = grants_of(ws, user)
    return {
        "id": user["id"], "name": user["name"], "email": user["email"], "status": user["status"],
        "roles": [{"id": r["id"], "name": r["name"]} for r in (ws.roles.get(i) for i in user["roles"]) if r],
        "roleNames": " + ".join(r["name"] for r in (ws.roles.get(i) for i in user["roles"]) if r),
        "scope": user["scope"], "displayZone": "India Standard Time (IST)", "now": ctx.now,
        "permissions": [{"key": g, "label": label, "granted": g in held} for g, label in GRANTS.items()],
        "grants": sorted(held),
        "serviceApprover": {c: manager_may_decide(user, {"country": c}) for c in COUNTRIES},
        "navigation": navigation(ws, user),
        "home": "dashboard" if can(ws, user, "read") else "developer-tools" if can(ws, user, "developerTools") else "profile",
        "mode": get_settings().mode,
    }


@router.get("/me")
def me(session=Session):
    return read(session, profile)
