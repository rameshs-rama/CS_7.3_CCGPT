"""Who may change a customer commitment, and which order it is about (reference: work-handover.js, service-identity.js)."""
import unicodedata

from ..errors import Conflict, Denied, Refused
from ..js import can_be_seen, pick, trim
from .access import require_action
from .orders import order_reference, requests_on_order, tickets_verified_on, verified_context
from .revisions import replaced


def assert_service_worker(ws, ticket, user, version):
    """A service decision is separate from the right to change the customer commitment."""
    current = require_action(ws, user, "work", ticket)
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review the latest customer instructions and existing requests before continuing.")
    if (ticket.get("worker") or ticket.get("workerId")) and ticket.get("workerId") != current["id"]:
        raise Denied(f"Request takeover from {ticket.get('worker') or 'the current agent'} before changing this service request.")
    if ticket.get("handover"):
        raise Refused("Review the pending takeover before making a new customer commitment.")
    if ticket.get("unreviewedContact"):
        raise Refused("Review the latest customer update on this ticket first.")
    return current


def service_text(value):
    """Text without characters nobody can see. A reason of spaces or joiners only becomes empty."""
    text = trim("".join(" " if unicodedata.category(c) in ("Cf", "Cc") else c for c in str(value or "")))
    return text if can_be_seen(text) else ""


def service_identity(ws, ticket):
    """The checked customer, store and order. Recorded once with every submitted revision."""
    source, held = verified_context(ws, ticket), ticket.get("shopifyLink") or {}
    link = source["link"] if source["valid"] else {}
    order = service_text(ticket.get("order")) or service_text(link.get("orderName"))
    if not any(unicodedata.category(c)[0] in "LN" for c in order):
        raise Refused("Enter a valid order number. Link the correct Shopify order or request an order correction first.")
    if held and not held.get("invalidatedAt") and not source["valid"]:
        raise Refused(source["reason"])
    return {"order": order, **pick(ticket, ("customerId", "brand", "country")), "storeId": link.get("storeId") or ticket.get("storeId") or ticket.get("store") or "", "orderId": link.get("orderId") or "",
            "lineId": link.get("lineId") or "", "productId": ticket.get("productId") or link.get("portalProductId") or "", "sku": ticket.get("sku") or "", "sourceVersion": link.get("sourceVersion")}


def service_identity_issue(ws, request):
    try:
        current = service_identity(ws, ws.tickets.get(request["ticketId"]))
    except Refused as error:
        return error.message
    if request.get("orderSnapshot") and current != request["orderSnapshot"]:
        return "The order or affected item changed. Check the order, items and quantities again and submit a new revision for approval."
    return ""


def whole(value, most=2**53 - 1):
    """A counted quantity, or None."""
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value == value // 1 and 1 <= value <= most else None


def _known_elsewhere(ws, ticket, reference):
    return any(t["country"] == ticket["country"] and t["brand"] == ticket["brand"] for t in tickets_verified_on(ws, reference))


def return_quantity_issue(ws, request):
    """Returns already authorised for a purchased line, on any ticket, count against what was bought."""
    if request["kind"] not in ("Return", "Replacement") or not request.get("itemLines"):
        return ""
    t = ws.tickets.get(request["ticketId"])
    source = verified_context(ws, t)
    if not source["valid"]:
        held = t.get("shopifyLink") or {}
        if held and not held.get("invalidatedAt"):
            return source["reason"]
        return "An existing verified purchase matches this order. Verify the Shopify order on this ticket before requesting this return." if _known_elsewhere(ws, t, order_reference(t.get("order"))) else ""
    order, reference = source["order"], order_reference(source["order"]["name"])
    lineage, parent = {request["id"]}, request.get("previousId")
    while parent and parent not in lineage:  # a revised scope replaces its predecessor, it does not use up another unit
        lineage.add(parent)
        parent = (ws.requests.get(parent) or {}).get("previousId")

    def counts(q):
        if q["id"] in lineage or q["status"] != "Approved" or q["kind"] not in ("Return", "Replacement") or replaced(ws, q):
            return False
        other = q.get("orderSnapshot") or ws.tickets.get(q["ticketId"])
        if not other or other.get("country") != t["country"] or other.get("brand") != t["brand"]:
            return False
        if other.get("orderId"):
            return other["orderId"] == order["id"] and other.get("storeId") == order["storeId"]
        return order_reference(other.get("order") or (other.get("shopifyLink") or {}).get("orderName")) == reference

    committed = [q for q in requests_on_order(ws, reference, order["id"]) if counts(q)]
    for item in request["itemLines"]:
        lines = [x for x in order["lines"] if x.get("eligible") and x.get("brand") == t["brand"] and x.get("portalProductId") == item["productId"]]
        if len(lines) != 1:
            return "Verify the returned SKU against one unique item on this order before continuing."
        amount = lambda q: sum(i["expected"] for i in q.get("itemLines") or [] if i["productId"] == item["productId"])  # noqa: E731, B023
        bought, wanted, already = lines[0]["quantity"], amount(request), sum(amount(q) for q in committed)
        if whole(bought) is None or whole(wanted) is None or wanted + already > bought:
            return f"Return quantity exceeds the verified purchase for {lines[0]['title']}. Purchased {bought}, already authorised {already}. Check existing RMAs."
    return ""
