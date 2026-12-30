"""Rehearsal of the three country mailboxes and stores (reference: onboarding-v7.js, shopify-v7.js).

Nothing here opens Google or Shopify, and no credential is ever accepted or stored.
"""
import re
from datetime import date

from ..errors import Conflict, Denied, Refused
from ..js import ist_date, ms
from .access import can
from .config import STORE
from .markets import service_log
from .orders import history_available

SETUP_CHANGED = "Setup changed. Reopen the latest setup before continuing."
TEST_RESULTS = {"Pass all checks": "pass", "Google access rejected": "rejected"}


def refuse_credentials(names):
    """No set-up form has a field for a key, so anything beyond its own fields is refused, whatever it is called."""
    if names:
        raise Refused("Real credentials are not accepted by this demonstration.")


def setup_event(ws, user, setup, action, **details):
    """One step on the setup's own history and in the service audit."""
    event = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "type": action, "text": "Demonstration only; no provider contacted.", "setupId": setup["id"], "simulation": True, **details}
    setup.update(version=setup["version"] + 1, updatedAt=ws.now, updatedBy=user["id"])
    setup["history"].append(event)
    ws.service_audit.add(dict(event))
    return setup


# ---- country mailboxes ----------------------------------------------------------------------

def _history_date(ws, value):
    text = str(value or "")
    try:
        chosen = date.fromisoformat(text) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text, re.ASCII) else None
    except ValueError:
        chosen = None
    if not chosen or text > ist_date(ws.now):
        raise Refused("Choose a valid history start date, today or earlier.")
    return text


def mailbox_step(ws, user, mailbox_id, action, *, version, email="", confirmed=False, history_start="", store_id="", result="", extra=()):
    """One step of the setup. The desk keeps using a mailbox only while it is Connected."""
    if not can(ws, user, "integrationsManage"):
        raise Denied("Active integrationsManage permission is required.")
    setup, store = ws.gmail_setups.get(mailbox_id), STORE.get(mailbox_id)
    if not setup or not store:
        raise Refused("Choose a confirmed Phoenix mailbox.")
    refuse_credentials(extra)
    if setup["version"] != version:
        raise Conflict(SETUP_CHANGED)
    mailbox = ws.mailboxes.get(mailbox_id)
    if not mailbox:
        raise Refused("Demo mailbox is unavailable.")
    if action == "authorise":
        if email != store["email"] or confirmed is not True:
            raise Refused("Confirm the exact separate Gmail mailbox shown.")
        setup.update(authorisedEmail=store["email"], status="Account confirmed", test=None)
    elif action == "configure":
        if setup["authorisedEmail"] != store["email"] or setup["status"] in ("Not started", "Disconnected"):
            raise Refused("Simulate Google authorisation first.")
        start = _history_date(ws, history_start)
        if store_id != mailbox_id:
            raise Refused("The mailbox must route to its confirmed Phoenix store.")
        setup.update(historyStart=start, routingStoreId=mailbox_id, includeSpam=False, includeTrash=False, status="Routing saved", test=None)
    elif action == "test":
        if setup["status"] not in ("Routing saved", "Test passed", "Test failed"):
            raise Refused("Save routing and history settings before testing.")
        if result not in TEST_RESULTS.values():
            raise Refused("Choose a supported demonstration test outcome.")
        passed = result == "pass"
        checks = ["Exact sender matched", "Correct country routing", "History date recorded", "Duplicate notification ignored"] if passed else ["Simulated Google access rejection"]
        setup.update(test={"result": result, "at": ws.now, "actorId": user["id"], "checks": checks, "simulation": True}, status="Test passed" if passed else "Test failed")
        if not passed:
            mailbox["status"] = "Paused"
    elif action == "finish":
        if setup["status"] != "Test passed" or (setup["test"] or {}).get("result") != "pass" or confirmed is not True:
            raise Refused("Pass the latest demo checks and confirm the setup summary first.")
        setup.update(status="Demo ready", effectiveHistoryStart=setup["historyStart"])
        mailbox.update(status="Connected", effectiveHistoryStart=setup["historyStart"])
    elif action == "pause":
        if setup["status"] != "Demo ready":
            raise Refused("Finish the demo setup before pausing.")
        setup["status"] = mailbox["status"] = "Paused"
    elif action == "disconnect":
        setup.update(status="Disconnected", authorisedEmail="", test=None)
        mailbox["status"] = "Paused"
    else:
        raise Refused("Unsupported Gmail setup action.")
    setup["liveConnected"] = False
    finished = setup["effectiveHistoryStart"]
    return setup_event(ws, user, setup, "Gmail setup: " + action, effectiveHistoryStart=finished, status=mailbox["status"], result=(setup["test"] or {}).get("result") or "",
                       text=f"Demo mailbox {mailbox['status']} · {setup['status']} · selected {setup['historyStart']} · last finished {finished or 'none'}")


# ---- stores ---------------------------------------------------------------------------------

_DOWN = {"unavailable": ("Unavailable", "Store lookup failed. Previously checked data may be stale."), "redacted": ("Access limited", "Customer-data access is unavailable. This is not a no-match result."),
         "disconnected": ("Disconnected", "Store access needs reconnection. Canonical Shopify host and account access remain unconfigured.")}
_UP = ("ready", "history-limited", "history-all")


def refresh_store(ws, user, store_id, outcome="ready"):
    """Records what a store check would have found. Purchases verified on a store that is not Ready stop counting until it is."""
    if not can(ws, user, "integrationsManage"):
        raise Denied("Only an integration administrator can change the simulated store connection.")
    store, shop = STORE.get(store_id), ws.shops.get(store_id)
    if not store or not shop or shop["domain"] != store["domain"]:
        raise Refused("Select one of the three configured Phoenix stores.")
    if outcome not in _DOWN and outcome not in _UP:
        raise Refused("Select a supported demo refresh outcome.")
    if ms(ws.now) < ms(shop.get("lastAttemptAt") or shop["lastCheckedAt"]):
        raise Conflict("A newer store refresh has already been recorded. The older result was not applied.")
    state = lambda: {k: shop[k] for k in ("status", "readAllOrders", "lastCheckedAt")}  # noqa: E731
    before = state()
    shop["lastAttemptAt"] = ws.now
    if outcome in _UP:
        shop.update(status="Ready", lastError="", lastCheckedAt=ws.now, readAllOrders={"history-limited": False, "history-all": True}.get(outcome, shop["readAllOrders"]))
        for order in ws.orders.where(storeId=store["id"]):
            if order.get("sourceDomain") == store["domain"] and history_available(order, shop):
                order["lastCheckedAt"] = ws.now
    else:
        shop["status"], shop["lastError"] = _DOWN[outcome]
    shop["refreshHistory"].append({"at": ws.now, "actorId": user["id"], "outcome": outcome, "before": before, "after": state()})
    service_log(ws, None, user, "Shopify demo refresh", f"{store['name']}: {shop['status']}. Synthetic data only; no Shopify API call.")
    return shop
