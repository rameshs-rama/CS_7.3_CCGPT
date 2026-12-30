"""Store-order references and purchase links (reference: shopify-v7.js)."""
import copy
import re

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import BLANKS, ms, trim, written
from ..workspace import reference_key
from .access import can
from .config import BRAND, STORE, STORES
from .contacts import emails_of, normal_phone
from .markets import holds, service_log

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
_DIALLED = rf"[0-9{BLANKS}().-]+"  # pasted numbers carry non-breaking and thin spaces
_WITH_CODE = re.compile(r"(?:\+|00)" + _DIALLED)


def _email(value):
    return re.sub(r"^mailto:", "", trim(value), flags=re.I).lower()


def _full_phone(value):
    """Digits of a number that carries its country code. A code is never guessed."""
    raw = trim(value)
    return normal_phone(raw) if _WITH_CODE.fullmatch(raw) else ""


def store_customer_matches(ws, person):
    """Directory records sharing the store customer's email or full international number."""
    email, phone = _email(person.get("email")), _full_phone(person.get("phone"))
    return [c for c in ws.customers if email and email in emails_of(c) or phone and _full_phone(c.get("phone")) == phone]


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


# ---- looking up a customer or an order ------------------------------------------------------

def _eligible(line):
    return line.get("eligible") is True and line.get("brand") == BRAND


def _from(order, store):
    return order.get("storeId") == store["id"] and order.get("sourceDomain") == store["domain"]


def require_lookup(ws, user):
    if not can(ws, user, "read") or not can(ws, user, "shopifyRead"):
        raise Denied("This role cannot look up Shopify customer or order information.")
    return user


def _shop(ws, store):
    shop = ws.shops.get(store["id"])
    return shop if shop and shop.get("domain") == store["domain"] else None


def _matched_by(order, raw, email, phone):
    buyer = order.get("customer") or {}
    names = (order["id"], order["name"], order["name"].removeprefix("#"))
    return [kind for kind, hit in (("email", "@" in email and _email(buyer.get("email")) == email), ("phone", bool(phone) and _full_phone(buyer.get("phone")) == phone),
                                   ("order", raw.lower() in [n.lower() for n in names])) if hit]


def search_orders(ws, user, query, store_id="all"):
    """Every store is asked separately and says how far back it can see, so "nothing found" is never read as "never bought"."""
    require_lookup(ws, user)
    raw = trim(query)
    email, phone = _email(raw), _full_phone(raw)
    if store_id != "all" and store_id not in STORE:
        raise Refused("Select one of the three configured Phoenix stores.")
    if store_id != "all" and not holds(ws, user, "shopifyRead", STORE[store_id]["country"]):
        raise Denied("This store is outside your assigned market.")
    errors, coverage, rows = [], [], []
    for store in STORES:
        shop = _shop(ws, store) if store_id in ("all", store["id"]) and holds(ws, user, "shopifyRead", store["country"]) else None
        if not shop:
            continue
        checked = shop.get("lastCheckedAt")
        coverage.append({"storeId": store["id"], "domain": store["domain"], "history": "All demo history" if shop.get("readAllOrders") else "Last 60 days only", "readAllOrders": bool(shop.get("readAllOrders")),
                         "lastCheckedAt": checked, "status": shop["status"], "setupStatus": shop.get("setupStatus")})
        if shop["status"] != "Ready":
            errors.append({"storeId": store["id"], "domain": store["domain"], "code": {"Access limited": "ACCESS_LIMITED", "Disconnected": "DISCONNECTED"}.get(shop["status"], "UNAVAILABLE"),
                           "message": shop.get("lastError") or "Lookup is not available for this store.", "lastCheckedAt": checked})
            continue
        for order in ws.orders.where(storeId=store["id"]) if raw else []:
            lines = [x for x in order["lines"] if _eligible(x)]
            matched = _matched_by(order, raw, email, phone) if lines and _from(order, store) and history_available(order, shop) else []
            if matched:
                rows.append({**copy.deepcopy(order), "lines": copy.deepcopy(lines), "matchedBy": matched, **_known(ws, user, order)})
    local = bool(raw) and bool(re.fullmatch(_DIALLED, raw)) and not phone and not rows
    return {"query": raw, "rows": rows, "stores": [copy.deepcopy(ws.shops.get(c["storeId"])) for c in coverage], "errors": errors, "coverage": coverage, "simulation": True, "needsCountryCode": local}


def _known(ws, user, order):
    """Who this buyer may be in the directory. Shared contacts stay a question for a person."""
    hidden, buyer = order.get("customerDataStatus") == "Redacted", order.get("customer") or {}
    matches = [] if hidden else store_customer_matches(ws, buyer)
    state = ("Access limited" if hidden else "Guest order" if not buyer.get("id") else "Multiple customer matches" if len(matches) > 1 else "Customer match to review" if matches else "No linked CS customer")
    past = sorted((t for c in matches for t in ws.tickets.where(customerId=c["id"]) if holds(ws, user, "read", t["country"])), key=lambda t: ws.tickets.place(t) or float("inf"))
    return {"localCustomerIds": [c["id"] for c in matches], "ticketIds": [t["id"] for t in past], "identityState": state}


def order_to_review(ws, user, order_id):
    """One order as it can be read now, for the person about to confirm it."""
    require_lookup(ws, user)
    order = ws.orders.get(order_id)
    store = STORE.get((order or {}).get("storeId"))
    lines = [x for x in (order or {}).get("lines") or [] if _eligible(x)]
    if not store or not lines or not _from(order, store) or not holds(ws, user, "shopifyRead", store["country"]):
        raise NotFound("Order not found in the stores you can search.")
    shop = _shop(ws, store)
    if not shop or shop["status"] != "Ready":
        raise Refused("Refresh or restore store access before confirming this order.")
    if not history_available(order, shop):
        raise Refused("This order is outside the available store history.")
    return order, store, lines


# ---- attaching the order to a ticket --------------------------------------------------------

def _same_link(old, store, order, line, customer_id, product_id):
    return (old.get("storeId"), old.get("orderId"), old.get("lineId"), old.get("portalCustomerId"), old.get("sourceVersion"), old.get("caseProductId")) == (
        store["id"], order["id"], line["id"], customer_id, order["version"], product_id or "")


def _refund_kept(refund, ticket, order, store, line):
    """A refund that belongs to another purchase, currency or item than the one being linked."""
    source, linked = refund.get("sourceOrder") or {}, (ticket.get("shopifyLink") or {}).get("lineId")
    return (refund.get("currency") != order["currency"] or order_reference(refund.get("order")) != order_reference(order["name"])
            or bool(source) and (source.get("orderId") != order["id"] or source.get("storeId") != store["id"] or bool(linked) and linked != line["id"]))


def _check_replacement(ticket, old, store, order, line, *, reason, approved):
    """An earlier link is only renewed here. A different order or item goes to an independent reviewer."""
    if not reason:
        raise Refused("Explain why the verified order link is being changed.")
    stale, same_order, same_line = old.get("invalidatedAt"), old.get("orderId") == order["id"], old.get("lineId") == line["id"]
    if not stale and not (old.get("storeId") == store["id"] and same_order and same_line):
        raise Refused("Use Correct order link for independent review before changing a verified order or item.")
    if stale and not ticket.get("order") and not same_order:
        raise Refused("Use Correct order link to verify the new source independently.")
    if stale and ticket.get("approvedLineId") and ticket["approvedLineId"] != line["id"]:
        raise Refused("Select the independently approved order item for verification.")
    if stale and not ticket.get("approvedLineId") and same_order and not same_line:
        raise Refused("Use Correct order link for independent review before changing the verified item.")
    if approved and not (stale and _same_link(old, store, order, line, ticket["customerId"], ticket.get("productId"))):
        raise Refused("An approved service request uses this ticket. Review its scope before replacing the verified order link.")


def link_order(ws, ticket_id, user, *, version, store_id, order_id, line_id, source_version, customer_id, confirmed=False, identity_confirmed=False, product_confirmed=False, evidence="", reason=""):
    """Record that a person checked this order, buyer and item against the ticket. The store itself never changes."""
    require_lookup(ws, user)
    ticket = ws.tickets.get(ticket_id)
    if not ticket or not holds(ws, user, "read", ticket["country"]) or not holds(ws, user, "work", ticket["country"]):
        raise Denied("This role cannot attach an order to this ticket.")
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review the latest ticket before linking an order.")
    store = STORE.get(store_id)
    shop = _shop(ws, store) if store else None
    if not shop or not holds(ws, user, "shopifyRead", store["country"]):
        raise Denied("Select a configured store within your assigned market.")
    if ticket.get("brand") != BRAND or ticket["country"] != store["country"]:
        raise Refused("The order store does not match this ticket brand and market.")
    if shop["status"] != "Ready":
        raise Refused("Refresh or restore store access before confirming this order.")
    order = ws.orders.get(order_id)
    if not order or not _from(order, store) or not history_available(order, shop):
        raise Refused("This order is outside the available store history.")
    approved = any(r["status"] == "Approved" for r in ws.requests.where(ticketId=ticket["id"]))
    if ticket.get("order") and order_reference(ticket["order"]) != order_reference(order["name"]):
        raise Refused("The source order differs from the existing ticket order. Review the ticket order through a separate correction before linking.")
    if approved and not written(ticket.get("order")):
        raise Refused("An approved service request has no verified order reference. Review its scope before attaching a source order.")
    if source_version != order["version"]:
        raise Conflict("The source order changed or its reviewed version is missing. Search again before confirming it.")
    if order.get("customerDataStatus") == "Redacted":
        raise Refused("Customer data is unavailable. Restore access before linking this order.")
    line = next((x for x in order["lines"] if x["id"] == line_id and _eligible(x)), None)
    if not line:
        raise Refused("Select an eligible Phoenix product from this source order.")
    held = next((r for r in ws.refunds.where(ticketId=ticket["id"]) if r["status"] != "Rejected" and _refund_kept(r, ticket, order, store, line)), None)
    if held:
        raise Refused("Keep the original refund " + held["id"] + " linked to its verified purchase, currency and item. Open a separate ticket for a different purchase.")
    if approved and ticket.get("productId") and ticket["productId"] != line["portalProductId"]:
        raise Refused("The selected product differs from the approved service scope. Review that scope before linking.")
    customer, buyer = ws.customers.get(ticket["customerId"]), order.get("customer") or {}
    if not customer or customer_id != ticket["customerId"]:
        raise Refused("Confirm the current ticket customer, not another customer.")
    if confirmed is not True or identity_confirmed is not True or product_confirmed is not True:
        raise Refused("Confirm the customer identity, selected product and order link explicitly.")
    if buyer.get("portalCustomerId") and buyer["portalCustomerId"] != customer["id"]:
        raise Refused("This order belongs to a different customer. Do not merge customers here.")
    matches, evidence, reason = store_customer_matches(ws, buyer), written(evidence), written(reason)
    if matches and customer["id"] not in [c["id"] for c in matches]:
        raise Refused("The source contact matches another customer. Review identity separately.")
    if (len(matches) != 1 or not buyer.get("id")) and not evidence:
        raise Refused("Record how the guest or ambiguous customer identity was checked.")
    old = ticket.get("shopifyLink")
    if old:
        if not old.get("invalidatedAt") and _same_link(old, store, order, line, customer["id"], ticket.get("productId")):
            return {"link": copy.deepcopy(old), "duplicate": True}
        _check_replacement(ticket, old, store, order, line, reason=reason, approved=approved)
    if not _covers(ticket, line):
        raise Refused("The Shopify item does not match the affected product on this ticket. Select the matching item or request a product correction first.")
    link = {"storeId": store["id"], "sourceDomain": store["domain"], "orderId": order["id"], "orderName": order["name"], "lineId": line["id"], "productId": line["productId"], "portalProductId": line["portalProductId"],
            "handle": line["handle"], "sourceCustomerId": buyer.get("id"), "portalCustomerId": customer["id"], "currency": order["currency"], "fulfilledAt": order["fulfilledAt"], "sourceUpdatedAt": order["sourceUpdatedAt"],
            "sourceVersion": order["version"], "verifiedAt": ws.now, "verifiedBy": user["id"], "identityEvidence": evidence, "reason": reason, "synthetic": True,
            "snapshot": {"customer": copy.deepcopy(buyer), "line": copy.deepcopy(line), **{k: order[k] for k in ("currency", "paymentStatus", "fulfillmentStatus", "lastCheckedAt")}}, "caseProductId": ticket.get("productId") or ""}
    before = copy.deepcopy(old) if old else None
    ticket["shopifyLink"] = link
    ticket.pop("approvedLineId", None)
    ticket.setdefault("shopifyHistory", []).append({"at": ws.now, "actorId": user["id"], "before": before, "after": copy.deepcopy(link)})
    service_log(ws, ticket, user, "Shopify order linked", f"{store['name']} {order['name']} · {line['title']}. Customer and product confirmed; Shopify is unchanged.")
    return {"link": copy.deepcopy(link), "duplicate": False}
