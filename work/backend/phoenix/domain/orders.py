"""Store-order references and purchase links (reference: shopify-v7.js)."""
import copy
import re

from ..errors import Refused
from ..js import ms, trim, written
from ..workspace import reference_key
from .config import BRAND, STORE
from .contacts import emails_of, normal_phone
from .markets import service_log

WAITING = ("Queued locally", "Paused after reopen", "Paused for customer reply")
SENT = ("Submitted to Judge.me (demo)", "Submission outcome unknown")


order_reference = reference_key


def _on_order(collection, name, reference):
    """Records for one order. The database lower-cases plain letters only, so any other reference is compared here."""
    return collection.where(**{name: reference}) if reference.isascii() else [r for r in collection if collection.spec.value(r, name) == reference]


def tickets_verified_on(ws, reference):
    """Tickets whose current purchase link names this order."""
    return _on_order(ws.tickets, "linkedOrder", reference) if reference else []


def requests_on_order(ws, reference, store_order):
    """Requests that may concern one order, and older ones that never recorded theirs."""
    found = [*(_on_order(ws.requests, "orderRef", reference) if reference else []), *(ws.requests.where(storeOrder=store_order) if store_order else []), *ws.requests.where(orderRef=None)]
    return sorted({r["id"]: r for r in found}.values(), key=lambda r: ws.requests.place(r) or float("inf"))


def invalidate_link(ws, ticket, user, reason):
    """Keep the evidence, but stop treating it as a current verification."""
    link = (ticket or {}).get("shopifyLink")
    if not link:
        return False
    note = written(reason)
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


NOT_VERIFIED = "Verify the current Shopify order, customer and affected item before continuing."
_WITH_CODE = re.compile(r"(?:\+|00)[\d\s().-]+", re.ASCII)


def _email(value):
    return re.sub(r"^mailto:", "", trim(value), flags=re.I).lower()


def store_customer_matches(ws, person):
    """Directory records sharing the store customer's email or full international number."""
    email, raw = _email(person.get("email")), trim(person.get("phone"))
    phone = normal_phone(raw) if _WITH_CODE.fullmatch(raw) else ""
    return [c for c in ws.customers if email and email in emails_of(c) or phone and _WITH_CODE.fullmatch(trim(c.get("phone"))) and normal_phone(c["phone"]) == phone]


def history_available(order, shop):
    """Without the wider store permission only the last 60 days can be read."""
    return bool(shop.get("readAllOrders")) or (ms(order.get("createdAt")) or 0) >= (ms(shop.get("lastCheckedAt")) or 0) - 60 * 86400000


def _covers(ticket, line):
    """With no product on the ticket, any product chosen in its questions may match."""
    if ticket.get("productId"):
        return ticket["productId"] == line.get("portalProductId")
    chosen = [p for q in ticket.get("questions") or [] for p in q.get("productIds") or [] if p]
    return not chosen or line.get("portalProductId") in chosen


def verified_context(ws, ticket):
    """The purchase this ticket is verified against right now, or why it no longer counts.

    Earlier links stay on the record for audit but never stand in for a current check.
    """
    ticket = ticket or {}
    link = ticket.get("shopifyLink")
    store = STORE.get((link or {}).get("storeId"))
    order = ws.orders.get(link["orderId"]) if link and link.get("orderId") else None
    if order and order.get("storeId") != link.get("storeId"):
        order = None
    line = next((x for x in (order or {}).get("lines") or [] if x["id"] == link.get("lineId") and x.get("productId") == link.get("productId")), None)
    found = {"link": link, "store": store, "order": order, "line": line, "valid": False, "reason": NOT_VERIFIED}
    if not link or not store or not order or not line or ticket.get("brand") and ticket["brand"] != BRAND:
        return found
    if link.get("invalidatedAt"):
        return {**found, "reason": "The previous Shopify verification needs review after a protected correction. Re-verify the current purchase."}
    shop = ws.shops.get(store["id"])
    if not shop or shop.get("domain") != store["domain"] or shop.get("status") != "Ready":
        return {**found, "reason": "Restore Shopify source access and verify the current order before continuing."}
    buyer = order.get("customer") or {}
    if (ms(link.get("verifiedAt")) is None or order.get("sourceDomain") != store["domain"] or link.get("sourceDomain") != store["domain"] or ticket.get("country") != store["country"]
            or link.get("portalCustomerId") != ticket.get("customerId") or buyer.get("portalCustomerId") and buyer["portalCustomerId"] != ticket.get("customerId")
            or link.get("sourceCustomerId") != buyer.get("id") or order.get("customerDataStatus") == "Redacted" or link.get("sourceVersion") != order.get("version")
            or link.get("portalProductId") != line.get("portalProductId") or link.get("handle") != line.get("handle") or line.get("eligible") is not True or line.get("brand") != BRAND):
        return found
    customer = ws.customers.get(ticket["customerId"])
    matches = store_customer_matches(ws, buyer) if order.get("customer") else []
    unsure = len(matches) != 1 or not buyer.get("id")
    if not customer or matches and customer["id"] not in [c["id"] for c in matches] or unsure and not written(link.get("identityEvidence")):
        return {**found, "reason": "Verify the current customer identity and record guest or ambiguous-order evidence before continuing."}
    if ticket.get("order") and order_reference(ticket["order"]) != order_reference(order.get("name")):
        return {**found, "reason": "The ticket order differs from its Shopify verification. Re-verify the corrected order."}
    expected = link["caseProductId"] if "caseProductId" in link else line.get("portalProductId")
    if ticket.get("productId") and ticket["productId"] != expected or not _covers(ticket, line):
        return {**found, "reason": "The affected product changed after verification. Re-verify the selected Shopify item."}
    return {**found, "valid": True, "reason": ""}
