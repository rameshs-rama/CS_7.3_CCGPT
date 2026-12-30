"""Which records concern the same payment (reference: finance-ledger.js). Never sends money.

Everything is looked up by the order reference first, so a check reads the records of one purchase
and not the whole desk.
"""
from ..js import js_json
from .config import STORE
from .orders import _on_order, order_reference, requests_on_order, verified_context


def order_of(ticket):
    link = ticket.get("shopifyLink") or {}
    return str(ticket.get("order") or (not link.get("invalidatedAt") and link.get("orderName")) or "").strip()


def _identity(ws, row):
    """The store order behind a record. A support ticket number is never a payment identity."""
    saved = row.get("orderSnapshot") or row
    ticket = ws.tickets.get(row.get("ticketId")) or row
    source, link = saved.get("sourceOrder") or {}, ticket.get("shopifyLink") or {}
    reference = saved.get("orderReference")
    if reference is None:
        reference = saved.get("order") or source.get("orderName") or ticket.get("order") or (not link.get("invalidatedAt") and link.get("orderName")) or ""
    norm = order_reference(reference)
    return {"store": source.get("storeId") or saved.get("storeId"), "source": source.get("orderId") or saved.get("sourceOrderId") or saved.get("orderId"),
            "key": (saved.get("country") or ticket.get("country"), saved.get("brand") or ticket.get("brand"), norm) if norm else None}


def same_payment(ws, a, b):
    left, right = _identity(ws, a), _identity(ws, b)
    if left["store"] and right["store"] and left["store"] != right["store"]:
        return False
    if left["source"] and right["source"] and left["source"] != right["source"]:
        return False
    return bool(left["key"]) and left["key"] == right["key"]


def payment_key(ws, row):
    """One capture per market, brand and order here. A live connector must supply the provider's own payment ID."""
    key = _identity(ws, row)["key"]
    return js_json(key) if key else None


def _related(ws, collection, row):
    key = _identity(ws, row)["key"]
    if not key:
        return []
    found = {x["id"]: x for x in [*_on_order(collection, "orderRef", key[2]), *collection.where(orderRef=None)]}
    return sorted((x for x in found.values() if same_payment(ws, x, row)), key=lambda x: collection.place(x) or float("inf"))


def refunds_of(ws, row):
    """Refund allocations of this purchase on any ticket, except rejected ones."""
    return [r for r in _related(ws, ws.refunds, row) if r["status"] != "Rejected"]


def disputes_of(ws, row):
    return _related(ws, ws.disputes, row)


def requests_of(ws, row):
    key = _identity(ws, row)["key"]
    return [q for q in requests_on_order(ws, key[2], None) if same_payment(ws, q, row)] if key else []


def _tickets_naming(ws, reference):
    if reference.isascii():
        return ws.tickets.where(purchaseRefs=reference)
    return [t for t in ws.tickets if ws.tickets.spec.matches(t, "purchaseRefs", reference)]


def verified_purchase(ws, row):
    """The store order of this payment when another ticket has already verified it."""
    key = _identity(ws, row)["key"]
    for ticket in _tickets_naming(ws, key[2]) if key else ():
        if ticket.get("shopifyLink") and same_payment(ws, ticket, row):
            context = verified_context(ws, ticket)
            if context["valid"]:
                return context["order"]
    return None


def purchase_conflict(ws, row):
    """A typed receipt never replaces a purchase that was verified in the store, not even while the store is unreachable."""
    ticket = ws.tickets.get(row.get("ticketId")) or row
    if verified_context(ws, ticket)["valid"]:
        return ""
    key = _identity(ws, row)["key"]

    def names(link, other):
        return bool((link or {}).get("orderId")) and same_payment(ws, row, {"country": (STORE.get(link.get("storeId")) or {}).get("country") or other["country"], "brand": other["brand"],
                                                                            "order": link.get("orderName") or other.get("order"), "storeId": link.get("storeId"), "sourceOrderId": link["orderId"]})
    seen = key and any(names(link, other) for other in _tickets_naming(ws, key[2]) for link in [other.get("shopifyLink"), *(e.get(k) for e in other.get("shopifyHistory") or [] for k in ("before", "after"))])
    ledger = ws.refund_ledgers.get(row.get("ledgerId")) or {}
    evidence = ((row.get("authorization") or {}).get("sourceEvidence") or {}).get("source") or {}
    if seen or row.get("sourceOrder") or ledger.get("sourceOrder") or evidence.get("orderId") or any(x.get("sourceOrder") for x in _related(ws, ws.refunds, row)):
        return "This payment matches a Shopify order. Verify the Shopify order, customer and item on this ticket before continuing. Finance evidence cannot replace the verified balance."
    return ""


def pending_payment_check(ws, row):
    """A customer's report holds the payment until Finance has looked at the provider.

    Without an order on the reporting ticket, the same customer's payments in that market wait too.
    """
    ticket = ws.tickets.get(row.get("ticketId")) or row

    def concerns(other_id):
        linked = ws.tickets.get(other_id)
        return bool(linked) and (same_payment(ws, linked, row) or not _identity(ws, linked)["key"] and bool(ticket.get("customerId"))
                                 and all(linked.get(k) == ticket.get(k) for k in ("customerId", "country", "brand")))
    for task in ws.tasks.where(step="verify-payment", status="open"):
        review = task.get("paymentReview")
        if review and (ticket.get("id") in review["ticketIds"] or same_payment(ws, review, row) or any(concerns(i) for i in review["ticketIds"])):
            return task
    return None
