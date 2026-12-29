"""Refund promises, balances and their scope (reference: finance-ledger.js). Never sends money.

Amounts are held in pence or cents while they are compared, so rounding can never hide a shortfall.
"""
import math
import re

from ..errors import Refused
from ..js import js_json, pick, same_json
from .orders import order_reference, verified_context

_AMOUNT = re.compile(r"\d+(?:\.\d{1,2})?", re.ASCII)
MAX_CENTS = 10000000000


def cents(value):
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = "" if value is None else str(value).strip()
    if not _AMOUNT.fullmatch(text):
        raise Refused("Use a non-negative amount with no more than two decimal places.")
    amount = math.floor(float(text) * 100 + 0.5)
    if amount > MAX_CENTS:
        raise Refused("Enter a valid amount.")
    return amount


def _ledger(ws, r):
    return ws.refund_ledgers.get(r["ledgerId"]) if r.get("ledgerId") else None


def _source_key(source):
    return ("shopify", source.get("storeId"), source.get("orderId"))


def _snapshot(context):
    order, store = context["order"], context["store"]
    return {"storeId": store["id"], "orderId": order["id"], "orderName": order["name"], "currency": order["currency"], "country": store["country"], "sourceVersion": order["version"]}


def _manual_key(ws, r):
    ticket = ws.tickets.get(r["ticketId"]) if r.get("ticketId") else None
    return (r.get("customerId"), r.get("brand"), r.get("country") or (ticket or {}).get("country") or "", order_reference(r.get("order")))


def order_key(ws, r):
    """The purchase a refund or ticket belongs to: the verified store order, or its typed reference."""
    saved = r.get("sourceOrder") or (_ledger(ws, r) or {}).get("sourceOrder")
    if saved:
        return _source_key(saved)
    ticket = ws.tickets.get(r["ticketId"]) if r.get("ticketId") else r
    context = verified_context(ws, ticket)
    if context["valid"] and (not r.get("ticketId") or _manual_key(ws, r) == _manual_key(ws, ticket)):
        return _source_key(_snapshot(context))
    return _manual_key(ws, r)


def refund_order_context(ws, ticket):
    context = verified_context(ws, ticket)
    valid = context["valid"]
    return {"order": context["order"]["name"] if valid else str(ticket.get("order") or "").strip(), "currency": context["order"]["currency"] if valid else "", "verified": valid,
            "issue": context["reason"] if ticket.get("shopifyLink") and not valid else "", "source": _snapshot(context) if valid else None}


def refund_scope(r):
    """Exactly what was authorised. Any change needs a fresh decision."""
    return js_json({"release": r.get("release") or None, **pick(r, ("ticketId", "customerId", "brand", "order")), "sourceOrder": r.get("sourceOrder") or None, "requestId": r.get("requestId") or "",
                    "requestRevision": r.get("requestRevision") or None, **pick(r, ("currency",)), "goods": cents(r.get("goods")), "shipping": cents(r.get("shipping")), "ledgerId": r.get("ledgerId") or "",
                    "proposedOrderCap": r.get("proposedOrderCap")})


def _balance(r):
    sums = lambda results: sum(cents(a["amount"]) for a in r.get("attempts") or [] if a["result"] in results)  # noqa: E731
    total, paid, reserved = cents(r.get("goods")) + cents(r.get("shipping")), sums(("Succeeded",)), sums(("Pending", "Outcome unknown"))
    return {"total": total, "paid": paid, "reserved": reserved, "available": max(0, total - paid - reserved)}


def refund_balance(r):
    return {k: v / 100 for k, v in _balance(r).items()}


def refund_order_balance(ws, r):
    """Every allocation on one order shares a single cap."""
    ledger = _ledger(ws, r)
    rows = [_balance(x) for x in ws.refunds.where(ledgerId=r.get("ledgerId")) if x["status"] != "Rejected"]
    cap = (ledger or {}).get("cap")
    total = cents(cap) if cap is not None else _balance(r)["total"]
    paid, reserved = sum(x["paid"] for x in rows), sum(x["reserved"] for x in rows)
    return {"total": total / 100, "paid": paid / 100, "reserved": reserved / 100, "available": max(0, total - paid - reserved) / 100, "allocations": len(rows), "version": (ledger or {}).get("version") or 1}


def _identity_issue(ws, r):
    ticket = ws.tickets.get(r["ticketId"])
    changed = "The ticket customer, brand or order changed. Review the refund scope before proceeding."
    if not ticket or ticket["customerId"] != r.get("customerId") or ticket["brand"] != r.get("brand"):
        return changed
    # A shared order groups allocations. It never rewrites the check behind another ticket's authorisation.
    context, saved, shared = refund_order_context(ws, ticket), r.get("sourceOrder"), (_ledger(ws, r) or {}).get("sourceOrder")
    if shared and context["source"] and _source_key(shared) != _source_key(context["source"]):
        return "The verified source order differs from this shared ledger. Review the order before proceeding."
    if context["issue"]:
        return "The verified order link changed or is no longer current. Reverify it before a new finance action."
    if saved and (not context["source"] or _source_key(context["source"]) != _source_key(saved)):
        return "The verified source order changed. The original refund ledger and payment history remain unchanged."
    if not saved and _manual_key(ws, r) != _manual_key(ws, {**ticket, "ticketId": ticket["id"], "order": context["order"]}):
        return changed
    if context["currency"] and r.get("currency") != context["currency"] or saved and r.get("currency") != saved.get("currency"):
        return "Use the verified Shopify order currency; the refund currency does not match its source."
    return ""


def refund_scope_issue(ws, r):
    issue = _identity_issue(ws, r)
    if issue or not r.get("requestId"):
        return issue
    q = ws.requests.get(r["requestId"])
    if not q or q["ticketId"] != r["ticketId"] or q["revision"] != r.get("requestRevision") or q.get("supersededBy") or q["status"] != "Approved" or not q.get("final"):
        return "The linked service approval is no longer current. Review its scope before proceeding."
    return ""


def refund_requirement_issue(ws, request, treatment=None):
    """A promised refund needs its own authorisation for this exact request and revision."""
    treatment = request.get("refundTreatment") if treatment is None else treatment
    if treatment not in ("No refund due", "Refund required"):
        return "Review refund eligibility and select No refund due or Refund required."
    if treatment == "No refund due":
        return ""
    ticket = ws.tickets.get(request["ticketId"])
    accepted = [request]
    # A cancellation that came too late can point to its one selected return.
    other = (request.get("execution") or {}).get("alternativeRequestId") if request["kind"] == "Cancellation" else None
    q = ws.requests.get(other) if other else None
    if q and q["ticketId"] == request["ticketId"] and q["kind"] == "Return" and q["status"] == "Approved" and q.get("final") and not q.get("supersededBy"):
        accepted.append(q)
    for f in ws.refunds.where(ticketId=ticket["id"]) if ticket else ():
        if f["status"] == "Rejected" or not any(f.get("requestId") == x["id"] and f.get("requestRevision") == x["revision"] for x in accepted):
            continue
        if order_key(ws, f) == order_key(ws, ticket) or not f.get("sourceOrder") and _manual_key(ws, f) == _manual_key(ws, ticket):
            return ""
    return "Create a linked refund authorisation for the promised refund before confirming this remedy. Select this approved request in Logistics > Refunds."


def refund_resolution_issue(ws, ticket_id):
    for q in ws.requests.where(ticketId=ticket_id):
        if not q.get("supersededBy") and q["status"] == "Approved" and q.get("refundTreatment"):
            issue = refund_requirement_issue(ws, q)
            if issue:
                return issue
    for r in ws.refunds.where(ticketId=ticket_id):
        if r["status"] == "Rejected":
            continue
        if not r.get("final") or r["status"] != "Approved":
            return "A refund authorisation is still awaiting a decision or information."
        issue = refund_scope_issue(ws, r)
        if issue:
            return issue
        if not same_json((r.get("authorization") or {}).get("scope"), refund_scope(r)):
            return "The refund scope no longer matches its authorisation."
        balance = _balance(r)
        if balance["paid"] != balance["total"] or balance["reserved"]:
            return "The promised refund is not confirmed in full. Keep the finance task open."
        order = refund_order_balance(ws, r)
        if cents(order["paid"]) + cents(order["reserved"]) > cents(order["total"]):
            return "The shared order cap needs Finance review."
    return ""
