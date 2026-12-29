"""Store-order references and purchase links (reference: shopify-v7.js)."""
import copy
import re

from ..errors import Refused
from ..js import trim
from .markets import service_log

WAITING = ("Queued locally", "Paused after reopen", "Paused for customer reply")
SENT = ("Submitted to Judge.me (demo)", "Submission outcome unknown")


def order_reference(value):
    """#1001 and 1001 are the same order."""
    return re.sub(r"^#", "", trim(value)).lower()


def invalidate_link(ws, ticket, user, reason):
    """Keep the evidence, but stop treating it as a current verification."""
    link = (ticket or {}).get("shopifyLink")
    if not link:
        return False
    note = trim(reason)
    if not note:
        raise Refused("Record why the purchase verification needs review.")
    actor = (user or {}).get("id") or "system"
    before = copy.deepcopy(link)
    link.update(invalidatedAt=ws.now, invalidatedBy=actor, invalidationReason=note)
    ticket.setdefault("shopifyHistory", []).append({"at": ws.now, "actorId": actor, "action": "Verification invalidated", "reason": note, "before": before, "after": copy.deepcopy(link)})
    for review in ws.reviews.where(ticketId=ticket["id"]):
        if review.get("type") != "product":
            continue
        if review["status"] in WAITING:
            review.update(status="Paused for purchase correction", pauseReason=note, pausedAt=ws.now)
            review.setdefault("history", []).append({"at": ws.now, "actorId": actor, "actor": (user or {}).get("name") or "Purchase verification", "status": review["status"],
                                                      "text": "Local request paused after a purchase correction. No provider cancellation was attempted."})
        elif review["status"] in SENT:
            review["vendorCheckRequired"] = True
    service_log(ws, ticket, user, "Shopify verification needs review", note + " Previous source evidence is retained.")
    return True
