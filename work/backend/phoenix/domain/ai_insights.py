"""AI insights (reference: aiInsights in ai-assist-v7.js; MD-08): what people did with reply drafts.

Only recorded actions are counted. A draft placed in the reply box is a use, never a sent reply: whether an
assisted reply was handed to the mail provider is counted apart, from the reply itself.
"""
import hashlib
import re

from ..errors import Conflict, Denied, Refused
from ..js import ms
from .access import can, eligible_user
from .config import STORE, STORES

DAY = 86400000
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)
SETTINGS = "Automation settings changed"


def readable_stores(ws, user):
    return [s for s in STORES if eligible_user(ws, user, "read", {"country": s["country"]})]


def store_words(ws, user, store):
    """The scope by name. Someone with one store is told that store, never "All three stores" (MD-08)."""
    mine = readable_stores(ws, user)
    return (STORE.get(store) or (mine[0] if len(mine) == 1 else {})).get("name") or "All three stores"


def _edge(value):
    if not value:
        return None
    at = ms(value + "T00:00:00+05:30") if _DATE.fullmatch(value) else None
    if at is None:
        raise Refused("Use a valid activity calendar date.")
    return at


def report(ws, user, start="", end="", store="all"):
    if not can(ws, user, "read") or not can(ws, user, "aiInsights"):
        raise Denied("AI insights permission is required.")
    if store != "all" and store not in STORE:
        raise Refused("Select a configured store.")
    first, last = _edge(start), _edge(end)
    if first is not None and last is not None and first > last:
        raise Refused("Use a valid activity date range.")
    if store != "all" and not eligible_user(ws, user, "read", {"country": STORE[store]["country"]}):
        raise Denied("This store is outside your market scope.")
    settings, tickets = can(ws, user, "automationManage"), {}

    def visible(ticket_id):
        if ticket_id not in tickets:
            ticket = ws.tickets.get(ticket_id)
            tickets[ticket_id] = ticket is not None and not ticket.get("test") and eligible_user(ws, user, "read", ticket)
        return tickets[ticket_id]

    def within(at):
        at = ms(at)
        return at is not None and (first is None or at >= first) and (last is None or at < last + DAY)

    events = [e for e in ws.ai_events if within(e["at"]) and store in ("all", e["storeId"]) and (visible(e["ticketId"]) if e["ticketId"] else settings)]
    count = lambda kind: sum(e["type"] == kind for e in events)  # noqa: E731
    # The evidence for an outbound attempt is the queued reply that names the draft, not the draft's own activity.
    replies = [r for r in ws.outbox if (r.get("attribution") or {}).get("draftId") and store in ("all", r["mailboxId"]) and visible(r["ticketId"])]
    return {"from": start or None, "to": end or None, "storeId": store, "events": events,
            "metrics": {"generated": count("Draft generated"), "approved": count("Draft approved"), "rejected": count("Draft rejected"), "usedInReply": count("Draft used in reply"),
                        "handedOff": sum(e["type"] == "Draft generated" and bool(e.get("handoff")) for e in events), "settingsChanges": count(SETTINGS)},
            "outbound": {"queued": sum(within(r["queuedAt"]) for r in replies), "accepted": sum(r["status"] == "Accepted" and within(r["resultAt"]) for r in replies)}}


def snapshot(r):
    """A mark for exactly these rows. A download names the one its screen shows."""
    return hashlib.sha256("|".join([r["storeId"], r["from"] or "", r["to"] or "", *(e["id"] for e in r["events"])]).encode()).hexdigest()[:24]


def moved_on():
    return Conflict("Activity changed. Review the updated report before downloading.")
