"""AI settings and provider rehearsal (reference: ai-assist-v7.js, onboarding-v7.js).

Nothing here calls a model, holds a key or can switch on automatic sending, approval or closure.
"""
import json
import math

from ..errors import Conflict, Denied, Refused
from .access import can
from .config import STORE_BY_COUNTRY
from .connections import SETUP_CHANGED, refuse_credentials, setup_event

PROVIDERS = ["OpenAI", "Anthropic"]
MODES = ["Drafts for review", "Off"]
PRESETS = ["Balanced draft model (demo)", "Economy draft model (demo)"]
RESULTS = {"Demo checks pass": "pass", "Credential rejected": "rejected", "Budget limit reached": "budget"}
_NEVER = ("autoSend", "autoClose", "autoReviews")
_ACCEPTED = {"baseVersion", "provider", "mode", "globalPaused", "knowledgeRequired", *_NEVER}


def store_of(ticket):
    return ticket.get("storeId") or (ticket.get("email") or {}).get("mailboxId") or (ticket.get("shopifyLink") or {}).get("storeId") or (STORE_BY_COUNTRY.get(ticket.get("country")) or {}).get("id") or ""


def ai_event(ws, user, kind, ticket=None, draft=None, **extra):
    """AI activity is kept apart from the ticket: it never changes a ticket's revision."""
    event = {"id": f"AI-EVENT-{ws.next_id('ai_event')}", "at": ws.now, "actorId": user["id"], "actor": user["name"], "type": kind, "ticketId": ticket["id"] if ticket else "", "storeId": store_of(ticket) if ticket else "",
             "draftId": (draft or {}).get("id") or "", "status": (draft or {}).get("status") or "", "simulation": True, **extra}
    ws.ai_events.add(event)
    ws.service_audit.add({**event, "text": extra.get("detail") or kind})
    return event


def save_settings(ws, user, values):
    """Every save raises the version, so a draft made under earlier settings has to be made again."""
    if not can(ws, user, "automationManage"):
        raise Denied("Automation management permission is required.")
    settings = ws.setting("ai")
    if values.get("baseVersion") != settings["version"]:
        raise Conflict("Automation settings changed. Refresh before saving.")
    if set(values) - _ACCEPTED:
        raise Refused("Unsupported automation setting.")
    if values.get("provider") not in PROVIDERS or values.get("mode") not in MODES:
        raise Refused("Choose a supported provider preference and review-only mode.")
    if values.get("knowledgeRequired") is not True:
        raise Refused("Published knowledge must remain required.")
    if any(values.get(k, False) is not False for k in _NEVER):
        raise Refused("Automatic sending, closure and review requests cannot be enabled.")
    paused = values.get("globalPaused", settings["globalPaused"])
    if not isinstance(paused, bool):
        raise Refused("Global pause must be true or false.")
    before = json.loads(json.dumps(settings))
    settings.update(version=settings["version"] + 1, provider=values["provider"], mode=values["mode"], globalPaused=paused, knowledgeRequired=True, autoSend=False, autoClose=False, autoReviews=False, updatedAt=ws.now, updatedBy=user["id"])
    setup = ws.setting("ai_provider")
    if before["provider"] != settings["provider"]:
        setup.update(version=setup["version"] + 1, provider=settings["provider"], credentialStatus="Not supplied", credentialReference="Server secret reference (demo only)", status="Provider changed", test=None, liveConnected=False,
                     updatedAt=ws.now, updatedBy=user["id"])
        change = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "type": "Provider preference changed", "text": f"{before['provider']} to {settings['provider']}. Save and check the new setup.", "setupId": setup["id"], "simulation": True}
        setup["history"].append(change)
        ws.service_audit.add(dict(change))
    ai_event(ws, user, "Automation settings changed", before=before, after=json.loads(json.dumps(settings)), detail="Demo preferences only; no provider connection or automated actions enabled.")
    return settings


def _setup(ws, user, version, extra):
    if not can(ws, user, "automationManage"):
        raise Denied("Active automationManage permission is required.")
    refuse_credentials(extra)
    setup = ws.setting("ai_provider")
    if setup["version"] != version:
        raise Conflict(SETUP_CHANGED)
    return setup


def configure_provider(ws, user, *, version, settings_version, provider, preset, budget, extra=()):
    setup, settings = _setup(ws, user, version, extra), ws.setting("ai")
    if provider not in PROVIDERS:
        raise Refused("Choose OpenAI or Anthropic.")
    if preset not in PRESETS:
        raise Refused("Choose a demonstration model preset.")
    if not math.isfinite(budget) or not 1 <= budget <= 10000:
        raise Refused("Set a planning budget from USD 1 to 10,000.")
    if settings_version != settings["version"]:
        raise Conflict("Automation settings changed. Reopen provider setup before saving.")
    save_settings(ws, user, {"baseVersion": settings["version"], "provider": provider, "mode": settings["mode"], "globalPaused": settings["globalPaused"], "knowledgeRequired": True, **dict.fromkeys(_NEVER, False)})
    setup.update(provider=provider, modelPreset=preset, monthlyBudgetUSD=budget, credentialStatus="Not supplied", credentialReference="demo/phoenix/ai/" + provider.lower(), status="Preferences saved", test=None, liveConnected=False)
    return setup_event(ws, user, setup, "AI provider preferences saved")


def test_provider(ws, user, *, version, result, extra=()):
    setup = _setup(ws, user, version, extra)
    if setup["status"] == "Provider changed":
        raise Refused("Provider preference changed. Save the provider setup again before running demo checks.")
    if setup["status"] not in ("Preferences saved", "Demo checks passed", "Demo checks failed"):
        raise Refused("Save provider preferences before running demo checks.")
    if result not in RESULTS.values():
        raise Refused("Choose a supported test outcome.")
    if setup["provider"] != ws.setting("ai")["provider"]:
        raise Refused("Provider preference changed in Automation settings. Save the provider setup again.")
    passed = result == "pass"
    setup.update(test={"result": result, "at": ws.now, "actorId": user["id"], "modelCalled": False, "realSpendUSD": 0, "simulation": True}, status="Demo checks passed" if passed else "Demo checks failed",
                 credentialStatus="Demo reference verified; no key supplied" if passed else "No key supplied", liveConnected=False)
    return setup_event(ws, user, setup, "AI connection rehearsal: " + result)
