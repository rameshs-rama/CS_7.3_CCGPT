"""Which records concern the same payment (reference: finance-ledger.js). Never sends money."""
from .orders import order_reference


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
