"""M16 Automation settings: the provider preference, the review-only mode and the pause. Nothing here can send, approve or close."""
from typing import Any

from fastapi import APIRouter, Request

from ..domain import automation
from ..domain.access import can
from ..domain.tickets import staff_label
from ..errors import Denied
from .http import Session, read, write
from .m15_connections import Setup, _named, _provider

router = APIRouter(tags=["M16 Automation settings"])
CHANGED, ACTIVITY = "Automation settings changed", 100
SHOWN = (("provider", "Provider"), ("mode", "Mode"), ("globalPaused", "Paused"))


class Settings(Setup):
    """Values stay as sent, so the rules see and refuse anything that would switch on an automatic action."""
    version: int
    provider: Any = None
    mode: Any = None
    globalPaused: Any = None
    knowledgeRequired: Any = None


def _change(ws, event):
    say = lambda v: {True: "yes", False: "no"}.get(v, v) if isinstance(v, bool) else v  # noqa: E731
    before, after = event.get("before") or {}, event.get("after") or {}
    changed = [f"{label}: {say(before.get(k))} to {say(after.get(k))}" for k, label in SHOWN if before.get(k) != after.get(k)]
    return {"at": event["at"], "action": event["type"], "actor": staff_label(ws, event["actorId"], event["actor"]), "text": event.get("detail") or "", "changes": changed}


@router.get("/automation")
def settings(session=Session):
    def build(ctx):
        ws = ctx.ws
        if not can(ws, ctx.user, "automationManage"):
            raise Denied("Automation management permission is required.")
        kept, events = ws.setting("ai"), ws.ai_events.where(type=CHANGED)
        return {**{k: kept[k] for k in ("version", "provider", "mode", "globalPaused")}, "providers": automation.PROVIDERS, "modes": automation.MODES, "setup": _provider(ws), "activity": [_change(ws, e) for e in events[:-ACTIVITY - 1:-1]], "earlier": max(0, len(events) - ACTIVITY)}
    return read(session, build)


@router.post("/automation")
def save(body: Settings, request: Request, session=Session):
    def run(ctx):
        ctx.about("setting", "ai", CHANGED)
        sent = {k: v for k, v in body.model_dump().items() if k in body.model_fields_set}
        done = automation.save_settings(ctx.ws, ctx.user, {"baseVersion": sent.pop("version"), **sent})
        return {"version": done["version"]}
    return write(request, session, "automation.save", _named(body), run)
