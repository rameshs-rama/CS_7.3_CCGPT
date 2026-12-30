"""Refund authorisations and the results Finance records for them (reference: finance-ledger.js, MD-01, MD-07, MD-11).

A manager authorises an exact amount, scope and order cap. Finance then records what a payment
provider did outside this desk. Nothing here sends money. Every balance is worked out again from
the stored attempts, credits and allocations of the same purchase each time it matters.
"""
import copy
import hashlib
import re

from ..errors import Conflict, Denied, Refused
from ..js import canonical, from_ms, future, js_json, ms, pick, same_json, shown, stamp
from ..workspace import reference_key
from .access import approvers, current_user, eligible_user, eligible_users, manager_may_decide, preferred_owner, same_person, terminal
from .finance import MAX_CENTS, _balance, _identity_issue, _ledger, _manual_key, _source_key, cents, order_key, refund_balance, refund_order_balance, refund_order_context, refund_scope, refund_scope_issue
from .orders import order_reference, verified_context
from .payments import disputes_of, payment_key, pending_payment_check, purchase_conflict, refunds_of, requests_of, verified_purchase
from .revisions import replaced, same_service
from .returns import inspection_satisfied, pending_receipt_check
from .service import service_text, whole
from .tasks import TaskBook
from .waivers import cs_owner

ROUTES = ("Standard", "Inspected items only", "Earlier entitlement", "Discretionary early refund")
EARLY = ROUTES[2:]
BASES = ("Verified dispatch proof", "Verified receipt", "Merchant collection", "Other verified obligation")
OUTCOMES = ("Outcome unknown", "Pending", "Succeeded", "Failed")
WAITING, FINAL = ("Pending", "Outcome unknown"), ("Succeeded", "Failed")
SHOPIFY, EVIDENCE = "Shopify demo", "Finance evidence"
CLOSED = "Provider confirmed closed"
CHANGED = "Refund changed. Reopen the latest record."
NO_FINANCE = "Finance permission in this market is required."
SETTLE = "Settle the original payment with"
OVER_ALLOCATED = "The allocations exceed the verified remaining balance, discounted goods or eligible shipping. Review prior credits and reservations."


# ---- small shared checks --------------------------------------------------------------------

def _text(value, message):
    value = service_text(value)
    if not value:
        raise Refused(message)
    return value


def _together(*amounts):
    total = sum(amounts)
    if total > MAX_CENTS:
        raise Refused("The combined refund or shared order total exceeds the supported amount.")
    return total


def _ticket(ws, r):
    return ws.tickets.get(r["ticketId"])


def _writable(ws, r):
    ticket = _ticket(ws, r)
    if not ticket or terminal(ticket):
        raise Refused("Reopen the ticket before recording a new finance action.")
    return ticket


def _finance(ws, user, ticket):
    if not eligible_user(ws, user, "finance", ticket):
        raise Denied(NO_FINANCE)
    return user


def _requester(ws, user, ticket):
    if not eligible_user(ws, user, "work", ticket) and not eligible_user(ws, user, "finance", ticket):
        raise Denied("CS or Finance permission within this ticket market is required.")


def _manager(ws, user, ticket):
    return bool(user) and eligible_user(ws, user, "read", ticket) and manager_may_decide(user, ticket)


def _same_version(r, version):
    if version != (r.get("version") or 1):
        raise Conflict(CHANGED)


def _audit(ws, r, user, action, **detail):
    r["version"] = (r.get("version") or 1) + 1
    r["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "action": action, **copy.deepcopy(detail)})


def _ledger_event(ws, ledger, user, action, **detail):
    ledger["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "action": action, **copy.deepcopy(detail)})
    ledger["version"] += 1


def _members(ws, ledger_id):
    return [r for r in ws.refunds.where(ledgerId=ledger_id) if r["status"] != "Rejected"]


def find_order_refund(ws, ticket):
    """The refund that already holds this customer's ledger for the purchase, if there is one."""
    names = {order_reference(ticket.get("order")), order_reference(refund_order_context(ws, ticket)["order"])}
    key, manual = order_key(ws, ticket), _manual_key(ws, ticket)
    found = {r["id"]: r for r in [*ws.refunds.where(orderRef=None), *(r for name in names if name for r in _by_order(ws, name))]}
    ranked = sorted(found.values(), key=lambda r: ws.refunds.place(r) or float("inf"))
    return next((r for r in ranked if r["status"] != "Rejected" and (order_key(ws, r) == key or _manual_key(ws, r) == manual)), None)


def _by_order(ws, name):
    return ws.refunds.where(orderRef=name) if name.isascii() else [r for r in ws.refunds if order_reference(r.get("order")) == name]


def refund_token(r):
    """What the manager was shown."""
    shown_state = [r.get("version") or 1, r.get("revision"), r["status"], r.get("requestedScope"), r.get("ledgerBaseVersion")]
    return hashlib.sha256(canonical(shown_state).encode()).hexdigest()[:32]


# ---- what the original payment still allows --------------------------------------------------

def refund_source(ws, r):
    """The captured balance: the verified store order, or evidence a manager has already accepted."""
    ticket, context = _ticket(ws, r), verified_context(ws, _ticket(ws, r))
    order = context["order"] if context["valid"] else None
    if not order:
        prior = verified_purchase(ws, r)
        order = prior if prior and (ticket or {}).get("customerId") == (prior.get("customer") or {}).get("portalCustomerId") else None
    if order and order.get("paymentBalance"):
        return {**order["paymentBalance"], "source": SHOPIFY, "orderId": order["id"], **({"updatedAt": order["lastCheckedAt"]} if "lastCheckedAt" in order else {}),
                "blocked": bool(order.get("refunded")) or order.get("paymentStatus") in ("Refunded", "Voided", "Unpaid")}
    return (_ledger(ws, r) or {}).get("manualBalance")


def current_source(ws, r):
    source = refund_source(ws, r)
    return source if (source or {}).get("source") == SHOPIFY else r.get("proposedBalance") or source


def _original(source):
    return _together(cents(source["goods"]), cents(source["shipping"]))


def differing_payments(ws, r, stage="approve"):
    """Refunds of the same payment, in another customer's ledger, whose receipt evidence shows another original amount.

    approve: evidence a manager accepted counts. When two accepted amounts are both being corrected, the proposed one counts as well, so that one can go first.
    pay: the accepted evidence itself has to agree. Money never moves on a correction nobody approved.
    settle: anything on record that disagrees, also an amount Finance has only proposed.
    """
    own, found = current_source(ws, r), {}
    if not own or own["source"] == SHOPIFY:
        return []
    stage = "pay" if stage == "approve" and not _corrects_payment(ws, r) else stage
    for x in refunds_of(ws, r):
        accepted, offered = refund_source(ws, x), x.get("proposedBalance")
        if x["ledgerId"] == r["ledgerId"] or not accepted and (stage != "settle" or not offered):
            continue
        agreed = [_original(s) == _original(own) for s in (accepted, offered) if s]
        if not (agreed[0] if stage == "pay" else all(agreed) if stage == "settle" else any(agreed)):
            found.setdefault(x["ledgerId"], x)
    return list(found.values())


def _corrects_payment(ws, r):
    """Only the original payment behind an earlier approval is put right, on an order where another customer's refund differs from it. No more money is promised."""
    before, accepted = (r.get("amendment") or {}).get("before"), (_ledger(ws, r) or {}).get("manualBalance")
    if not before or not accepted or not r.get("proposedBalance") or cents(r["goods"]) > cents(before["goods"]) or cents(r["shipping"]) > cents(before["shipping"]):
        return False
    elsewhere = [s for x in refunds_of(ws, r) if x["ledgerId"] != r["ledgerId"] for s in (refund_source(ws, x), x.get("proposedBalance")) if s]
    return any(_original(s) != _original(accepted) for s in elsewhere)


def unsettled(ws, r, stage="approve"):
    others = differing_payments(ws, r, stage)
    return f"Refund on hold. {', '.join(x['id'] for x in others)} on this order records a different original payment. Finance must check the provider and correct the wrong amount before this refund can continue." if others else ""


def _beyond_lines(ws, rows, source):
    """Whether the goods promised so far need more than the verified, discounted lines can give."""
    if source["source"] != SHOPIFY:
        return False
    order, limits = ws.orders.get(source.get("orderId")), source.get("lineLimits") or []
    left = {x["lineId"]: cents(x["amount"]) for x in limits}
    if not order or len(left) != len(limits):
        return True
    allocations = []
    for x in rows:
        ticket = _ticket(ws, x) or {}
        link = ticket.get("shopifyLink") or {}
        product = link.get("portalProductId") or ticket.get("productId")
        fitting = [line for line in order["lines"] if line.get("portalProductId") == product and line.get("eligible")]
        line_id = link.get("lineId") or (fitting[0]["id"] if len(fitting) == 1 else None)
        allocations.append((cents(x["goods"]), (x.get("release") or {}).get("lines") or [{"lineId": line_id, "productId": product}]))
    for due, items in sorted(allocations, key=lambda a: len(a[1])):  # the narrowest promise takes its share first
        for item in items:
            if not due:
                break
            lines = [line for line in order["lines"] if line["id"] == item.get("lineId") and line.get("portalProductId") == item.get("productId")]
            if len(lines) != 1 or item["lineId"] not in left:
                return True
            bought = lines[0]["quantity"]
            quantity = whole(item["quantity"] if item.get("quantity") is not None else bought)
            if whole(bought) is None or quantity is None or quantity > bought:
                return True
            cap = cents(next(x["amount"] for x in limits if x["lineId"] == item["lineId"]))
            applied = min(due, left[item["lineId"]], cap * quantity // bought)
            left[item["lineId"]] -= applied
            due -= applied
        if due:
            return True
    return False


def _lower(value):
    return str(value if value is not None else "").lower()


def open_bank_credits(ws, r):
    """Money the bank already returned to the customer that no refund promise has used yet."""
    source = current_source(ws, r)
    if not source or source.get("blocked") or source.get("currency") != r["currency"]:
        return []
    original, key, found = _original(source), payment_key(ws, r), []
    for d in disputes_of(ws, r):
        if (cents(d.get("capturedAmount") or 0) == original and d["status"] == CLOSED and d.get("settlement") == "Customer credited" and d.get("currency") == r["currency"]
                and d.get("providerPaymentId") == key and (d.get("capturedAmount") or 0) >= (d.get("bankCredit") or 0)):
            used = sum(cents(a["amount"]) for x in ws.refunds.where(creditRefs=d["id"]) for a in x.get("attempts") or [] if a.get("creditDisputeId") == d["id"])
            left = max(0, cents(d.get("bankCredit") or 0) - used)
            if left:
                found.append({"id": d["id"], "reference": d.get("externalReference"), "available": left / 100})
    return found


def refund_limit(ws, r):
    """What is left of the original payment after every refund, reservation and bank credit on it."""
    source = current_source(ws, r)
    if not source:
        return None
    rows = list({x["id"]: x for x in [*_members(ws, r["ledgerId"]), *refunds_of(ws, r)]}.values())
    attempts = [a for x in rows for a in x.get("attempts") or [] if a["result"] != "Failed"]
    included = {_lower(x) for x in source.get("reflectedReferences") or []}
    goods, shipping = sum(cents(x["goods"]) for x in rows), sum(cents(x["shipping"]) for x in rows)
    committed = sum(cents(a["amount"]) for a in attempts)
    pending = sum(cents(a["amount"]) for a in attempts if not a.get("creditDisputeId") and (not a.get("reference") or _lower(a["reference"]) not in included))
    credits = [d for d in disputes_of(ws, r) if d.get("bankCredit")]
    credited = sum(cents(d["bankCredit"]) for d in credits if _lower(d.get("externalReference")) not in included)
    original, unallocated = _original(source), sum(cents(c["available"]) for c in open_bank_credits(ws, r))
    available = max(0, min(original - committed - unallocated, cents(source["remaining"]) - pending - credited))
    others = sum(_balance(x)["available"] for x in rows if x["id"] != r["id"])
    if any(d.get("currency") != r["currency"] or d.get("providerPaymentId") != payment_key(ws, r) or cents(d.get("capturedAmount") or 0) != original for d in credits):
        issue = "Reconcile the original payment, currency and captured amount with all prior credits."
    elif _beyond_lines(ws, rows, source):
        issue = "The selected item exceeds its verified discounted payment limit."
    elif source.get("blocked") or source.get("currency") != r["currency"]:
        issue = "This payment is unavailable or has a different currency."
    elif goods > cents(source["goods"]) or shipping > cents(source["shipping"]) or goods + shipping - committed > available:
        issue = OVER_ALLOCATED
    else:
        issue = ""
    return {"source": source, "issue": purchase_conflict(ws, r) or unsettled(ws, r) or issue, "remaining": available / 100, "otherAuthorisations": others / 100, "available": max(0, available - others) / 100}


def _captured(ws, d):
    """The original payment behind a dispute, and what has already come back to the customer on it."""
    related = refunds_of(ws, d)
    order = ws.orders.get(d["sourceOrderId"]) if d.get("sourceOrderId") else None
    if not order or order["storeId"] != d.get("storeId"):
        order = verified_purchase(ws, d)
    sources = [x for x in (refund_source(ws, r) for r in related) if x]
    source = (order or {}).get("paymentBalance") or next((x for x in sources if x["source"] == SHOPIFY), sources[0] if sources else None)
    prior = [x for x in disputes_of(ws, d) if x["id"] != d["id"] and x.get("bankCredit")]
    currency = (source or {}).get("currency") or (related[0]["currency"] if related else "") or (prior[0].get("currency") if prior else "") or ""
    claims = [*({"amount": x["bankCredit"], "reference": x.get("externalReference")} for x in prior), *(a for r in related for a in r.get("attempts") or [] if a["result"] != "Failed" and not a.get("creditDisputeId"))]
    included = {_lower(x) for x in (source or {}).get("reflectedReferences") or []}
    return {"currency": currency, "ceiling": _original(source) if source else cents((prior[0] if prior else {}).get("capturedAmount") or 0), "source": source, "paid": sum(cents(c["amount"]) for c in claims),
            "pending": sum(cents(c["amount"]) for c in claims if _lower(c.get("reference")) not in included), "conflict": any(x.get("currency") and x["currency"] != currency for x in [*related, *prior, *sources])}


def credit_evidence(ws, d):
    captured = _captured(ws, d)
    return {"currency": captured["currency"], "capturedAmount": captured["ceiling"] / 100 if captured["ceiling"] else "", "providerPaymentId": payment_key(ws, d)}


def validate_credit(ws, d, amount, *, currency="", captured_amount=None):
    """A bank credit must fit the captured payment together with every earlier credit and refund."""
    key, known = payment_key(ws, d), _captured(ws, d)
    if not key or not d.get("externalReference"):
        raise Refused("Verify the original payment and provider reference before recording a credit.")
    currency = str(currency or known["currency"] or "").strip().upper()
    if known["conflict"] or not re.fullmatch("[A-Z]{3}", currency) or known["currency"] and currency != known["currency"]:
        raise Refused("Currency differs from the original payment. Keep the hold until Finance reconciles the evidence.")
    cap, credit = cents(captured_amount or known["ceiling"] / 100), cents(amount)
    if not cap or known["ceiling"] and cap != known["ceiling"] or known["paid"] + credit > cap or known["source"] and known["pending"] + credit > cents(known["source"]["remaining"]):
        raise Refused("The bank credit and prior payments exceed or conflict with the verified captured amount. Keep this case open for Finance reconciliation.")
    return {"providerPaymentId": key, "currency": currency, "capturedAmount": cap / 100}


# ---- what holds a payment back ---------------------------------------------------------------

def _linked_return(ws, request):
    return next(iter(ws.returns.where(requestId=request["id"])), None)


def _too_late(q):
    return q.get("stop") == "Already dispatched" or (q.get("execution") or {}).get("outcome") == "Not possible after dispatch"


def _cancelled(q):
    return q.get("stop") == "Stopped before dispatch" and q.get("cancel") == "Confirmed cancelled"


def other_service_hold(ws, r):
    """Another ticket may still be collecting or cancelling the same goods."""
    if not cents(r["goods"]) and cents(r["shipping"]) and r.get("reason") and r.get("evidence") and not r.get("requestId"):
        return ""  # a shipping correction has its own evidence and approval
    related = requests_of(ws, r)
    for q in related:
        if (q["kind"] == "Cancellation" and q["id"] != r.get("requestId") and q["status"] == "Approved" and q.get("final") and not replaced(ws, q) and not _cancelled(q)
                and not (r.get("requestId") and (q.get("execution") or {}).get("alternativeRequestId") == r["requestId"])):
            return f"Refund on hold. Review cancellation {q['id']}. Link its approved request or the alternative return before payment."
    release, ticket = r.get("release") or {}, _ticket(ws, r) or {}
    if release.get("lines"):
        selected = [i.get("productId") for i in release["lines"]]
    else:
        selected = [p for p in [release.get("productId") or (ticket.get("shopifyLink") or {}).get("portalProductId")] if p]
    for q in related:
        if q["id"] == r.get("requestId") or q["status"] == "Rejected" or q["kind"] not in ("Return", "Replacement") or q["kind"] == "Replacement" and not q.get("itemLines"):
            continue
        if q.get("supersededBy") and (q["status"] != "Approved" or replaced(ws, q)):  # only the scope in force and the newest change can hold money
            continue
        ret = _linked_return(ws, q)
        lines = ret["items"] if ret else q.get("itemLines") or []
        settled = bool(ret) and not ret.get("hold") and inspection_satisfied(ret) and not pending_receipt_check(ret)
        if not lines or any((not selected or not i.get("productId") or i["productId"] in selected) and (not settled or i["received"] < i["expected"]) for i in lines):
            return f"Refund on hold. Check the outstanding return {q['id']} on {q['ticketId']}. Use its linked refund or seek an independent early release on that request."
    return ""


def _early_allowed(ws, r):
    approval = r.get("authorization") or {}
    return bool(approval.get("earlyApproved")) and not (approval.get("actorId") and same_person(ws, approval["actorId"], r.get("requesterId")))


def payment_hold(ws, r):
    """The first reason why no further money may be recorded for this allocation, or an empty text."""
    pending = pending_payment_check(ws, r)
    if pending:
        return f"Refund on hold. Finance must verify the reported payment dispute in {pending['id']} before any further credit."
    issue = purchase_conflict(ws, r) or unsettled(ws, r, "pay") or other_service_hold(ws, r)
    if issue:
        return issue
    key = payment_key(ws, r)
    for d in disputes_of(ws, r):
        credit = d.get("bankCredit")
        if d["status"] != CLOSED or not d.get("settlement") or credit and (d.get("currency") != r["currency"] or d.get("providerPaymentId") != key or not (d.get("capturedAmount") or 0) >= credit):
            return f"Refund on hold. Finance must reconcile {d.get('kind') or 'dispute'} {d['id']} with the original payment. Keep the bank deadline and customer updates active."
    if open_bank_credits(ws, r):
        return "A bank credit is available. Check it against outstanding obligations before recording a separate refund."
    limit = refund_limit(ws, r)
    if not limit:
        return "Finance payment evidence is missing."
    if limit["issue"]:
        return limit["issue"]
    q = ws.requests.get(r.get("requestId"))
    if not q:
        return "Link the applicable approved return to this allocation before releasing payment." if _owed_return(ws, r["ticketId"]) else ""
    if q["kind"] == "Cancellation":
        if _too_late(q):
            return "Cancellation is no longer possible. Check the linked alternative return before payment."
        release = r.get("release") or {}
        if not _cancelled(q) and (release.get("type") != ROUTES[3] or not service_text(release.get("routeProof")) or not _early_allowed(ws, r)):
            return "Confirm the warehouse stop and order cancellation before payment or request an independent early release decision."
    if q["kind"] == "Return" or q["kind"] == "Replacement" and q.get("condition") != "Replace without a return":
        return _return_hold(ws, r, q)
    return ""


def _return_hold(ws, r, q):
    ret, route = _linked_return(ws, q), r.get("release") or {"type": "Standard"}
    if route["type"] in EARLY:
        return "" if _early_allowed(ws, r) else "A separate independent early release decision is required."
    if not ret or not ret.get("items") or ret.get("hold") or pending_receipt_check(ret) or not inspection_satisfied(ret):
        return "Wait for a matched receipt and acceptable warehouse inspection or request an independent earlier release decision."
    if route["type"] == ROUTES[1]:
        line = next((i for i in ret["items"] if i["lineId"] == route.get("lineId") and i.get("productId") == route.get("productId")), None)
        return "" if ret["id"] == route.get("receiptId") and line and line["received"] >= route["quantity"] else "Recheck the approved inspected quantity."
    if any(i["received"] < i["expected"] for i in ret["items"]):
        return "Physical quantities still missing. A return waiver alone cannot release funds. Complete receipt or request an independent earlier release decision."
    return ""


def _owed_return(ws, ticket_id):
    return any(q["kind"] == "Return" and not q.get("supersededBy") and q["status"] != "Rejected" and q.get("refundTreatment") != "No refund due" for q in ws.requests.where(ticketId=ticket_id))


# ---- asking for a refund ---------------------------------------------------------------------

def _allocated(ws, q, own_id=None):
    """The refund that already covers the goods of this request, whichever revision it was made for."""
    return next((r for i in (same_service(ws, q) if q else ()) for r in ws.refunds.where(requestId=i) if r["status"] != "Rejected" and r["id"] != own_id), None)


def _same_goods(ws, earlier_id, q):
    """Money already paid can only follow the same service."""
    return bool(earlier_id) and earlier_id in same_service(ws, q)


def _service(ws, ticket, request_id):
    q = ws.requests.get(request_id) if request_id else None
    if request_id and (not q or q["ticketId"] != ticket["id"] or q.get("supersededBy") or not q.get("final") or q["status"] != "Approved"):
        raise Refused("Select a current approved service request for this ticket.")
    return q


def _route(ws, ticket, q, values):
    """Under which arrangement this money may be released, and for exactly which purchased lines."""
    kind = values.get("route") or "Standard"
    if kind not in ROUTES:
        raise Refused("Select a valid payment route.")
    route, context, ret = {"type": kind, "market": ticket["country"]}, verified_context(ws, ticket), _linked_return(ws, q) if q else None
    if context["valid"]:
        items = [i for i in (ret or {}).get("items") or [] if i["lineId"] == values.get("lineId")] if kind == ROUTES[1] else (q or {}).get("itemLines")
        if items:
            route["lines"] = [_purchased(context, ticket, i, values.get("quantity") if kind == ROUTES[1] else i["expected"]) for i in items]
        else:
            route["lines"] = [{"lineId": context["line"]["id"], "productId": context["line"]["portalProductId"], "quantity": context["line"]["quantity"]}]
    if kind == "Standard":
        return route
    early_exception = kind == ROUTES[3] and q and (q["kind"] == "Replacement" and bool(q.get("itemLines")) or q["kind"] == "Cancellation")
    if not q or q["kind"] != "Return" and not early_exception:
        raise Refused("Select an approved return for this payment route.")
    if q["kind"] == "Cancellation" and q.get("stop") == "Already dispatched":
        raise Refused("Cancellation is no longer possible. Review the alternative return before requesting payment.")
    if kind == ROUTES[1]:
        line, quantity = next((i for i in (ret or {}).get("items") or [] if i["lineId"] == values.get("lineId")), None), whole(values.get("quantity"))
        if not line or quantity is None or quantity > line["received"] or not inspection_satisfied(ret) or ret.get("hold") or pending_receipt_check(ret):
            raise Refused("Select a physically received and inspected quantity.")
        return {**route, "lineId": line["lineId"], "item": line["name"], "quantity": quantity, "receiptId": ret["id"], "productId": line["productId"]}
    proof = _text(values.get("routeProof"), "Record eligible items and quantities, supporting proof and the reason for early release.")
    if kind == ROUTES[3]:
        return {**route, "routeProof": proof}
    basis = _text(values.get("basis"), "Choose a verified basis for the earlier entitlement.")
    if basis not in BASES or not values.get("dueBy") or ms(stamp(values["dueBy"])) is None:
        raise Refused("Select the verified basis and applicable customer deadline. A label alone is not dispatch proof.")
    return {**route, "routeProof": proof, "basis": basis, "dueBy": stamp(values["dueBy"])}


def _purchased(context, ticket, item, quantity):
    lines = [x for x in context["order"]["lines"] if x.get("eligible") and x.get("portalProductId") == item["productId"] and x.get("brand") == ticket["brand"]]
    if len(lines) != 1:
        raise Refused("Match this refund to one verified purchase line for each returned SKU.")
    quantity = whole(quantity)
    if quantity is None or quantity > lines[0]["quantity"]:
        raise Refused("Check the quantity against the verified purchase line.")
    return {"lineId": lines[0]["id"], "productId": item["productId"], "quantity": quantity}


def _ledger_ready(ws, ledger_id, sample):
    if any(not x.get("final") for x in _members(ws, ledger_id)):
        raise Refused("Finish the other refund decision for this order before continuing.")
    if refund_order_balance(ws, sample)["reserved"]:
        raise Refused("Reconcile pending or unknown attempts for this order before revising or adding an allocation.")


def _proposed_cap(ws, ledger_id, own_id, total):
    return _together(*(_together(cents(x["goods"]), cents(x["shipping"])) for x in _members(ws, ledger_id) if x["id"] != own_id), total) / 100


def request_refund(ws, user, ticket_id, *, request_id="", currency="", goods, shipping, reason, evidence, approver_id, ledger_id="", ledger_version=None, **route):
    user, ticket = current_user(ws, user), _writable(ws, {"ticketId": ticket_id})
    _requester(ws, user, ticket)
    context = refund_order_context(ws, ticket)
    if context["issue"]:
        raise Refused("Reverify the Shopify order link before requesting a refund.")
    issue = purchase_conflict(ws, ticket)
    if issue:
        raise Refused(issue)
    order = _text(context["order"], "Link and verify the customer order before requesting a refund.")
    currency = _text(currency, "Enter the order currency.").upper()
    if not re.fullmatch("[A-Z]{3}", currency):
        raise Refused("Use the three-letter order currency, for example GBP.")
    if context["currency"] and currency != context["currency"]:
        raise Refused(f"Use the verified Shopify order currency: {context['currency']}.")
    g, s = cents(goods), cents(shipping)
    total = _together(g, s)
    if total <= 0:
        raise Refused("The requested refund must be greater than zero.")
    existing, ledger = find_order_refund(ws, ticket), None
    if existing:
        ledger = _shared_ledger(ws, existing, ticket, context, currency, request_id, ledger_id, ledger_version)
    payment = {"ticketId": ticket["id"], "order": order, "brand": ticket["brand"], "country": ticket["country"]}
    if any(d.get("bankCredit") and d.get("currency") != currency for d in disputes_of(ws, payment)):
        raise Refused("Use the original payment currency. Finance must reconcile the prior bank credit first.")
    q = _service(ws, ticket, request_id)
    if not q and _owed_return(ws, ticket["id"]):
        raise Refused("Link the applicable approved return before requesting payment.")
    held = _allocated(ws, q)
    if held:
        raise Refused("This approved service request already has a refund allocation." if held.get("requestId") == q["id"] else
                      f"The same goods already have refund allocation {held['id']}. Open it and choose Review amount / service link. One allocation covers every revision and a late cancellation's return.")
    approver = ws.users.get(approver_id)
    if not _manager(ws, approver, ticket):
        raise Refused("Select an eligible manager for this ticket market.")
    if not eligible_users(ws, "finance", ticket):
        raise Refused("Assign an eligible Finance owner first.")
    reason, evidence = _text(reason, "Explain the refund request."), _text(evidence, "Record evidence of the order amount and refund eligibility.")
    if same_person(ws, user["id"], approver_id):
        raise Refused("Assign a different authorised manager. Self-approval is not permitted.")
    release = _route(ws, ticket, q, route)
    cap, refund_id = _proposed_cap(ws, ledger["id"], None, total) if ledger else total / 100, f"RF-{ws.next_id()}"
    if not ledger:
        ledger = {"id": "LEDGER-" + refund_id, "key": js_json(order_key(ws, ticket)), "sourceOrder": context["source"], "currency": currency, "cap": 0, "version": 1, "history": []}
        ws.refund_ledgers.add(ledger)
    elif context["source"] and not ledger.get("sourceOrder") and all(_verified_same(ws, x, context["source"]) for x in _members(ws, ledger["id"])):
        _bind(ws, ledger, user, context["source"], "Verified source order bound to existing ledger")
    r = {"id": refund_id, "ticketId": ticket["id"], "order": order, "release": release, "sourceOrder": copy.deepcopy(context["source"]), **pick(ticket, ("country", "customerId", "brand")), "revision": 1, "version": 1, "ledgerId": ledger["id"],
         "ledgerBaseVersion": ledger["version"], "requestId": q["id"] if q else "", "requestRevision": q["revision"] if q else None, "currency": currency, "goods": g / 100, "shipping": s / 100, "paid": 0, "status": "Pending decision",
         "final": False, "reason": reason, "evidence": evidence, "requesterId": user["id"], "approverId": approver_id, "requestedAt": ws.now, "attempts": [], "history": [], "proposedOrderCap": cap}
    r["requestedScope"] = refund_scope(r)
    _audit(ws, r, user, "Refund allocation requested", scope=r["requestedScope"], proposedOrderCap=cap, reason=reason, evidence=evidence)
    ws.refunds.add(r)
    return r


def _shared_ledger(ws, existing, ticket, context, currency, request_id, ledger_id, ledger_version):
    """A second allocation joins the one cap of this order. It never opens a cap of its own."""
    if not ledger_id or ledger_id != existing["ledgerId"]:
        raise Refused("A refund authorisation already exists for this customer, brand and order. Open its shared order ledger to add a reviewed ticket allocation.")
    ledger = _ledger(ws, existing)
    if not ledger or ledger_version != ledger["version"]:
        raise Conflict("The order ledger changed. Refresh before adding an allocation.")
    if existing["currency"] != currency:
        raise Refused("Use the existing order ledger currency.")
    if ledger.get("sourceOrder") and context["source"] and _source_key(ledger["sourceOrder"]) != _source_key(context["source"]):
        raise Refused("The verified order differs from the shared ledger. Review the order first.")
    if any(x["ticketId"] == ticket["id"] and (not request_id or x.get("requestId") == request_id) for x in _members(ws, ledger["id"])):
        raise Refused("This ticket or service already has a refund allocation. Review its amount / service link; separate allocations require distinct approved service requests.")
    _ledger_ready(ws, ledger["id"], existing)
    if not request_id:
        raise Refused("A further ticket allocation requires its own current approved service request.")
    return ledger


def _verified_same(ws, r, source):
    ticket = _ticket(ws, r)
    verified = ticket and refund_order_context(ws, ticket)["source"]
    return bool(verified) and _source_key(verified) == _source_key(source)


def _bind(ws, ledger, user, source, action):
    ledger.update(sourceOrder=copy.deepcopy(source), key=js_json(_source_key(source)))
    _ledger_event(ws, ledger, user, action, sourceOrder=source)


def verify_source(ws, r, user, *, version, goods, shipping, proof):
    """Finance reads the original receipt. A different manager must still accept that evidence."""
    user, ticket, ledger = current_user(ws, user), _writable(ws, r), _ledger(ws, r)
    _finance(ws, user, ticket)
    issue = purchase_conflict(ws, r)
    if issue:
        raise Refused(issue)
    if r["status"] != "Pending decision" or r.get("final") or not ledger or same_person(ws, user["id"], r["approverId"]) or (refund_source(ws, r) or {}).get("source") == SHOPIFY:
        raise Refused("Open a pending allocation that needs a manual balance check.")
    _same_version(r, version)
    issue = refund_scope_issue(ws, r)
    if issue:
        raise Refused(issue)
    g, s = cents(goods), cents(shipping)
    limit = _together(g, s)
    if not limit:
        raise Refused("Verify a positive payment ceiling from the original receipt.")
    proof = _text(proof, "Record the payment reference and prior refund evidence.")
    if any(d.get("bankCredit") and (d.get("currency") != r["currency"] or cents(d.get("capturedAmount") or 0) != limit) for d in disputes_of(ws, r)):
        raise Refused("Reconcile this payment against the currency and original captured amount on the bank credit before continuing.")
    source = {"source": EVIDENCE, "goods": g / 100, "shipping": s / 100, "remaining": limit / 100, "proof": proof, "actorId": user["id"], "actor": user["name"], "at": ws.now, "currency": r["currency"]}
    r["proposedBalance"] = source  # kept on the proposal, so a rejection leaves the approved ceiling alone
    _audit(ws, r, user, "Finance verified the source ceiling", evidence=proof, balance=source)
    return r


# ---- the manager's decision -------------------------------------------------------------------

def _approvable(ws, r, user, checked_balance):
    issue = purchase_conflict(ws, r)
    if issue:
        raise Refused(issue)
    limit = refund_limit(ws, r)
    if not limit:
        raise Refused("Finance must verify the original payment and previous refunds before a manager can approve.")
    correction = _corrects_payment(ws, r)  # goods still on their way do not stop it: every payment checks them again
    issue = "" if correction else other_service_hold(ws, r)
    if issue:
        raise Refused(issue)
    q = ws.requests.get(r.get("requestId"))
    if q and q["kind"] == "Cancellation" and _too_late(q) and not correction:
        raise Refused("Cancellation is no longer possible. Use a linked alternative return for this refund.")
    source = limit["source"]
    if limit["issue"]:
        credit = sum(cents(c["available"]) for c in open_bank_credits(ws, r))
        covered = (credit and limit["issue"] == OVER_ALLOCATED and source.get("currency") == r["currency"] and cents(r["goods"]) <= cents(source["goods"])
                   and cents(r["shipping"]) <= cents(source["shipping"]) and _balance(r)["available"] <= cents(limit["available"]) + credit)
        if not covered:
            raise Refused(limit["issue"])
    if source["source"] == EVIDENCE and (same_person(ws, source.get("actorId"), user["id"]) or not checked_balance):
        raise Refused("A different manager must confirm the Finance evidence and remaining balance.")


_AMENDED = ("release", "proposedBalance", "revision", "goods", "shipping", "requestId", "requestRevision", "proposedOrderCap", "authorization", "requestedScope", "reason", "evidence", "approverId", "requesterId",
            "requestedAt", "decisionNote", "ledgerBaseVersion")


def decide_refund(ws, r, user, *, token, decision, note, checked_balance=False, early_approved=False):
    user, ticket = current_user(ws, user), _writable(ws, r)
    if not _manager(ws, user, ticket):
        raise Denied("An eligible Country Manager, Head of CS or Super Admin must decide this refund.")
    if r.get("final") or r["status"] != "Pending decision":
        raise Conflict("Open the current undecided refund request.")
    if same_person(ws, r["requesterId"], user["id"]):
        raise Denied("A different authorised manager must decide this refund. Self-approval is not permitted.")
    if token != refund_token(r):
        raise Conflict("The displayed refund decision changed. Refresh and review its current revision, scope and amount.")
    if decision not in ("Approve", "Reject", "Need information"):
        raise Refused("Choose a valid decision.")
    note, ledger = _text(note, "Record a decision note or question."), _ledger(ws, r)
    if not ledger or ledger["version"] != r["ledgerBaseVersion"] or not same_json(refund_scope(r), r["requestedScope"]):
        raise Conflict("The amount, order ledger or linked scope changed after submission. Refresh and review.")
    approve = decision == "Approve"
    if approve:
        issue = refund_scope_issue(ws, r)
        if issue:
            raise Refused(issue)
        if cents(r["proposedOrderCap"]) != cents(_proposed_cap(ws, r["ledgerId"], r["id"], _balance(r)["total"])):
            raise Conflict("The order allocations changed. Review the total again.")
        balance = _balance(r)
        settled = balance["paid"] == balance["total"]
        if not eligible_users(ws, "work" if settled else "finance", ticket):
            raise Refused(f"Assign an eligible {'CS' if settled else 'Finance'} owner before approving this refund.")
        _approvable(ws, r, user, checked_balance is True)
        if (r.get("release") or {}).get("type") in EARLY and early_approved is not True:
            raise Refused("Review the items, evidence and applicable deadline. Explicit approval for early payment is required.")
    r.update(status={"Approve": "Approved", "Reject": "Rejected"}.get(decision, decision), final=decision != "Need information", decisionNote=note)
    if decision == "Reject" and r.get("amendment"):
        return _restore(ws, r, user, note)
    if approve:
        if r.get("sourceOrder") and not ledger.get("sourceOrder"):
            _bind(ws, ledger, user, r["sourceOrder"], "Verified source order bound on approval")
        if r.get("proposedBalance"):
            if (refund_source(ws, r) or {}).get("source") != SHOPIFY:
                ledger["manualBalance"] = copy.deepcopy(r["proposedBalance"])
            r.pop("proposedBalance")
        r["authorization"] = {"scope": refund_scope(r), "sourceEvidence": copy.deepcopy(refund_limit(ws, r)), "earlyApproved": early_approved is True, "checkedBalance": checked_balance is True, "actorId": user["id"], "actor": user["name"],
                              "roles": list(user["roles"]), "at": ws.now, "note": note}
        before, ledger["cap"] = ledger["cap"], r["proposedOrderCap"]
        _ledger_event(ws, ledger, user, "Order cap and allocation approved", refundId=r["id"], before=before, cap=ledger["cap"], scope=r["requestedScope"])
    _audit(ws, r, user, "Refund decision", decision=r["status"], note=note, scope=refund_scope(r))
    if approve:
        r.pop("amendment", None)
    return r


def _restore(ws, r, user, note):
    """A rejected change leaves the earlier authorisation exactly as it was."""
    proposed = refund_scope(r)
    proposal = {**pick(r, ("revision", "reason", "evidence", "approverId", "requesterId", "requestedAt")), "scope": proposed}
    before = r["amendment"]["before"]
    for key in _AMENDED:
        if key in before:
            r[key] = before[key]
        else:
            r.pop(key, None)
    r.update(status="Approved", final=True)
    _audit(ws, r, user, "Refund revision rejected; prior authorisation retained", note=note, proposed=proposed, proposal=proposal)
    r.pop("amendment")
    return r


def revise_refund(ws, r, user, *, version, request_id="", goods, shipping, reason, evidence, approver_id, **route):
    user, ticket = current_user(ws, user), _writable(ws, r)
    _requester(ws, user, ticket)
    if version != (r.get("version") or 1):
        raise Conflict("The refund changed. Refresh before submitting this revision.")
    if r["status"] != "Approved" or not r.get("final"):
        raise Refused("Finish the current decision before requesting a revision.")
    _ledger_ready(ws, r["ledgerId"], r)
    issue = _identity_issue(ws, r) or purchase_conflict(ws, r)
    if issue:
        raise Refused(issue)
    q, balance = _service(ws, ticket, request_id), _balance(r)
    if r.get("requestId") and not q:
        raise Refused("Select the current approved service revision; an existing service link cannot be removed.")
    if q and q["id"] != r.get("requestId") and balance["paid"] and not _same_goods(ws, r.get("requestId"), q):
        raise Refused("Keep verified payments on their original allocation. Request a separate refund for this service.")
    if _allocated(ws, q, r["id"]):
        raise Refused("This service approval already has an allocation.")
    release, g, s = _route(ws, ticket, q, route), cents(goods), cents(shipping)
    total = _together(g, s)
    cap = _proposed_cap(ws, r["ledgerId"], r["id"], total)
    if total < balance["paid"] or total <= 0:
        raise Refused("The revised total cannot be below the amount already paid.")
    recover = r.get("sourceHistoryIncomplete") and not current_source(ws, r) and balance["available"] > 0 and any(a["result"] == "Failed" for a in r["attempts"])
    same_scope = g == cents(r["goods"]) and s == cents(r["shipping"]) and (q["id"] if q else "") == (r.get("requestId") or "") and (q["revision"] if q else None) == (r.get("requestRevision") or None)
    settle = same_scope and bool(differing_payments(ws, r, "settle"))  # the amount stays; Finance proposes the right original payment
    if not recover and not settle and same_scope and canonical(release) == canonical(r.get("release") or {"type": "Standard", "market": ticket["country"]}):
        raise Refused("Change the amount or select the current approved service revision.")
    if not _manager(ws, ws.users.get(approver_id), ticket):
        raise Refused("Select an eligible manager.")
    reason, evidence, ledger = _text(reason, "Explain the refund revision."), _text(evidence, "Record order and refund eligibility evidence."), _ledger(ws, r)
    if same_person(ws, user["id"], approver_id):
        raise Refused("Select a different authorised manager. Self-approval is not permitted.")
    before = copy.deepcopy(pick(r, _AMENDED))
    revision = 1 + max([r.get("revision") or 1, *((h.get("proposal") or {}).get("revision") or 0 for h in r["history"])])
    r["amendment"] = {"before": before, "at": ws.now}
    r.update(release=release, goods=g / 100, shipping=s / 100, requestId=q["id"] if q else "", requestRevision=q["revision"] if q else None, reason=reason, evidence=evidence, approverId=approver_id, requesterId=user["id"], requestedAt=ws.now,
             decisionNote="", revision=revision, status="Pending decision", final=False, ledgerBaseVersion=ledger["version"], proposedOrderCap=cap)
    r["requestedScope"] = refund_scope(r)
    _audit(ws, r, user, "Refund amount / scope revision requested", before=before, scope=r["requestedScope"], note=reason, evidence=evidence)
    return r


def answer_refund(ws, r, user, *, version, note):
    user, ticket = current_user(ws, user), _writable(ws, r)
    _requester(ws, user, ticket)
    if r.get("final") or r["status"] != "Need information":
        raise Refused("This refund is not awaiting information.")
    _same_version(r, version)
    note = _text(note, "Provide the requested information.")
    r["status"] = "Pending decision"
    _audit(ws, r, user, "Information supplied", note=note)
    pool = [u for u in approvers(ws, ticket) if not same_person(ws, u["id"], r["requesterId"])]
    if r["approverId"] not in [u["id"] for u in pool]:
        checker = ((refund_limit(ws, r) or {}).get("source") or {}).get("actorId")
        r["approverId"] = next((u["id"] for u in pool if u["id"] != checker), "")
    return r


# ---- what the provider did --------------------------------------------------------------------

def _event_time(ws, r, occurred_at, attempt):
    """When the provider acted: never in the future, before its own attempt or before the approval."""
    time = stamp(occurred_at or ws.now)
    actual, started = ms(time), (attempt or {}).get("occurredAt") or (attempt or {}).get("at")
    if actual is None or actual > ms(ws.now) or started and (ms(started) is None or actual < ms(started)):
        raise Refused("Record the actual confirmation time between the original attempt and now. Leave blank for now.")
    if not attempt:
        purchase = verified_context(ws, _ticket(ws, r))["order"]
        approved = (r.get("authorization") or {}).get("at")
        earliest = [ms(stamp(x)) for x in (approved, (purchase or {}).get("createdAt")) if x]
        if not approved or purchase and not purchase.get("createdAt") or any(x is None or actual < x for x in earliest):
            raise Refused("A new provider event cannot predate the purchase or manager approval. Check the time or refer older evidence to Finance for reconciliation.")
    return time


def _checked(ws, r, user, ticket, *, amount, result, reference, proof, occurred_at, conflict_checked, existing=None):
    if not eligible_user(ws, user, "finance", ticket):
        raise Denied("Finance permission for this ticket market is required to record an external result.")
    if r["status"] != "Approved" or not r.get("final") or not same_json((r.get("authorization") or {}).get("scope"), refund_scope(r)):
        raise Refused("A manager must approve this exact amount and scope before an external attempt can be recorded.")
    issue = _identity_issue(ws, r) if existing else refund_scope_issue(ws, r)  # an attempt already made can always be reconciled
    if issue:
        raise Refused(issue)
    if existing and amount is not None and cents(amount) != cents(existing["amount"]):
        raise Refused("Do not change the original amount.")
    contradicted = any(e["reportedResult"] in FINAL and e["reportedResult"] != result for e in (existing or {}).get("reconciliationEvidence") or [])
    if existing and existing.get("awaitingVerification") and result in FINAL and contradicted and conflict_checked is not True:
        raise Refused("Investigate contradictory results and confirm the final provider evidence before settlement.")
    proof = _text(proof, "Record meaningful verification evidence; spaces alone are not evidence.")
    if result not in OUTCOMES:
        raise Refused("Select a verified provider outcome.")
    held = (existing or {}).get("reference") or ""
    reference = service_text(reference) or held
    if not existing and not reference_key(reference):
        raise Refused("Record the external attempt reference so retries have distinct identities.")
    own = (existing or {}).get("id")
    if reference and any(a["id"] != own and reference_key(a.get("reference")) == reference_key(reference) for x in ws.refunds.where(attemptRefs=reference_key(reference)) for a in x["attempts"]):
        raise Refused("This external attempt reference is already recorded. Update its existing attempt.")
    if held and reference_key(reference) != reference_key(held):
        raise Refused("The external attempt identity cannot change. Record another attempt only after this one is confirmed failed.")
    if existing and existing["result"] in FINAL:
        raise Refused("This attempt has a final verified result and cannot be overwritten. Its history is retained.")
    value = cents(existing["amount"] if existing else amount)
    if value <= 0:
        raise Refused("The external attempt amount must be greater than zero.")
    _within_cap(ws, r, value, existing)
    return {"amount": value / 100, "result": result, "reference": held or reference, "proof": proof, "occurredAt": _event_time(ws, r, occurred_at, existing), "recordedAt": ws.now}


def _within_cap(ws, r, value, existing):
    rows, own = _members(ws, r["ledgerId"]), (existing or {}).get("id")
    others = [a for x in rows for a in x["attempts"] if a["id"] != own]
    if not existing and any(a["result"] in WAITING for a in others):
        raise Refused("Resolve the pending or unknown attempt for this order before recording another attempt.")
    if not existing and any(not x.get("final") for x in rows):
        raise Refused("Finish the pending order allocation decision before recording another attempt.")
    used = lambda attempts: sum(cents(a["amount"]) for a in attempts if a["result"] != "Failed")  # noqa: E731
    if used([a for a in r["attempts"] if a["id"] != own]) + value > _balance(r)["total"] or used(others) + value > cents((_ledger(ws, r) or {}).get("cap") or 0):
        raise Refused("This attempt exceeds the remaining authorised amount or shared order cap. No additional refund may be recorded.")
    if not existing:
        hold = payment_hold(ws, r)
        if hold:
            raise Refused(hold)
        if value > cents(refund_limit(ws, r)["available"]):
            raise Refused("Payment exceeds the available source balance after reserved funds.")


def _settle(r, attempt):
    r["attempt"], r["paid"] = copy.deepcopy(attempt), refund_balance(r)["paid"]


def record_attempt(ws, r, user, *, version, amount, result, reference, proof, occurred_at=""):
    user, ticket = current_user(ws, user), _writable(ws, r)
    _same_version(r, version)
    checked = _checked(ws, r, user, ticket, amount=amount, result=result, reference=reference, proof=proof, occurred_at=occurred_at, conflict_checked=False)
    attempt = {"id": f"ATT-{ws.next_id()}", **checked, "refundId": r["id"], "ledgerId": r["ledgerId"], "authorisedScope": r["authorization"]["scope"], "recordedBy": user["name"], "actorId": user["id"], "at": ws.now,
               "history": [{"at": ws.now, "actorId": user["id"], "actor": user["name"], **checked}]}
    r["attempts"].append(attempt)
    _settle(r, attempt)
    _audit(ws, r, user, "External attempt recorded", attemptId=attempt["id"], **checked)
    return attempt


def update_attempt(ws, r, attempt_id, user, *, version, result, reference, proof, occurred_at="", conflict_checked=False):
    """Later news about the same attempt. It keeps its identity and its amount."""
    user, attempt = current_user(ws, user), next((a for a in r["attempts"] if a["id"] == attempt_id), None)
    if not attempt:
        raise Refused("Open an attempt belonging to this refund.")
    shop = ws.shops.get((r.get("sourceOrder") or {}).get("storeId"))
    _same_version(r, version)
    if shop and shop.get("status") == "Unavailable":
        return _keep_evidence(ws, r, attempt, user, result=result, reference=reference, proof=proof, occurred_at=occurred_at)
    checked = _checked(ws, r, user, _writable(ws, r), amount=None, result=result, reference=reference, proof=proof, occurred_at=occurred_at, conflict_checked=conflict_checked, existing=attempt)
    before = pick(attempt, ("result", "reference", "proof"))
    attempt.setdefault("history", []).append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "before": before, **checked})
    attempt.update(checked, awaitingVerification=False)
    _settle(r, attempt)
    _audit(ws, r, user, "External result verified", attemptId=attempt["id"], before=before, **checked)
    return attempt


def _keep_evidence(ws, r, attempt, user, *, result, reference, proof, occurred_at):
    """The store cannot be read. The evidence is kept, and the amount stays reserved until it can be checked."""
    ticket, source = _writable(ws, r), r.get("sourceOrder") or {}
    link = ticket.get("shopifyLink") or {}
    if (not eligible_user(ws, user, "finance", ticket) or not source or link.get("orderId") != source.get("orderId") or link.get("storeId") != source.get("storeId") or ticket["customerId"] != r["customerId"]
            or ticket["brand"] != r["brand"] or link.get("invalidatedAt") or not same_json((r.get("authorization") or {}).get("scope"), refund_scope(r))):
        raise Refused("Finance must check the original payment identity and source.")
    reference = service_text(reference)
    if attempt["result"] not in WAITING or result not in OUTCOMES or not attempt.get("reference") or reference and reference_key(reference) != reference_key(attempt["reference"]):
        raise Refused("Use the pending attempt, its original reference and exact amount.")
    proof = _text(proof, "Record the confirmation evidence.")
    entry = {**pick(attempt, ("reference", "amount")), "currency": r["currency"], "reportedResult": result, "occurredAt": _event_time(ws, r, occurred_at, attempt), "proof": proof, "recordedAt": ws.now, "actorId": user["id"], "actor": user["name"]}
    attempt.setdefault("reconciliationEvidence", []).append(entry)
    attempt["awaitingVerification"] = True
    if (r.get("attempt") or {}).get("id") == attempt["id"]:
        r["attempt"] = copy.deepcopy(attempt)
    _audit(ws, r, user, "Evidence received - awaiting verification", **entry)
    return attempt


def apply_bank_credit(ws, r, user, *, version, dispute_id, amount, proof):
    """Use money the bank already returned. It settles the promise and is never a second payment."""
    user, ticket = current_user(ws, user), _writable(ws, r)
    _finance(ws, user, ticket)
    _same_version(r, version)
    if pending_payment_check(ws, r):
        raise Refused("Verify the reported payment dispute before allocating a bank credit.")
    if not r.get("final") or r["status"] != "Approved" or not same_json((r.get("authorization") or {}).get("scope"), refund_scope(r)) or refund_scope_issue(ws, r):
        raise Refused("Review the approved allocation and order before applying an existing credit.")
    issue = unsettled(ws, r, "pay") or other_service_hold(ws, r)
    if issue:
        raise Refused(issue)
    limit = refund_limit(ws, r)
    if not limit or limit["source"].get("currency") != r["currency"] or limit["issue"] and limit["issue"] != OVER_ALLOCATED:
        raise Refused("Recheck the purchase and authorised goods before allocating a bank credit.")
    credit, value, proof = next((c for c in open_bank_credits(ws, r) if c["id"] == dispute_id), None), cents(amount), _text(proof, "Verify the original payment and amount credited by the bank.")
    if not credit or value <= 0 or value > cents(credit["available"]) or value > _balance(r)["available"] or refund_order_balance(ws, r)["reserved"]:
        raise Refused("Reconcile pending attempts and choose only the verified outstanding credit.")
    number = f"CREDIT-{ws.next_id()}"
    attempt = {"id": number, "creditDisputeId": dispute_id, "amount": value / 100, "result": "Succeeded", "reference": number, "proof": proof, "refundId": r["id"], "ledgerId": r["ledgerId"], "authorisedScope": r["authorization"]["scope"],
               "recordedBy": user["name"], "actorId": user["id"], "at": ws.now, "history": [{"action": "Existing bank credit allocated", "at": ws.now, "actor": user["name"], "disputeId": dispute_id, "proof": proof}]}
    r["attempts"].append(attempt)
    _settle(r, attempt)
    _audit(ws, r, user, "Existing bank credit applied without payment", disputeId=dispute_id, amount=value / 100, proof=proof)
    return attempt


# ---- the next follow-up -----------------------------------------------------------------------

def refund_work(ws, r, user, reason):
    """Exactly one open follow-up says who acts next on this allocation, and by when."""
    ticket, balance, due, limit = _ticket(ws, r), refund_balance(r), future(24, ws.now), refund_limit(ws, r)
    cs = r["requesterId"] if eligible_user(ws, ws.users.get(r["requesterId"]), "work", ticket) else cs_owner(ws, r, ticket)
    finance = [u["id"] for u in eligible_users(ws, "finance", ticket)]
    if r["status"] == "Pending decision":
        step, title, owner = ("decision", "Decide refund authorisation", r["approverId"]) if limit else ("reconcile", "Verify original payment and prior credits", preferred_owner(ws, "finance", ticket))
        others = differing_payments(ws, r) if limit else []
        if others and owner:  # a refund without a manager is refused here as always
            step, title, owner = "reconcile", f"{SETTLE} {others[0]['id']}", preferred_owner(ws, "finance", ticket)
    elif r["status"] == "Need information":
        step, title, owner = "information", "Provide requested refund information", cs
    elif r["status"] == "Rejected":
        step, title, owner = "rejection", "Explain rejected refund request to customer", cs
    elif r.get("sourceHistoryIncomplete") and not limit and balance["available"] > 0:
        step, title, owner = "reconcile", "Reverify original refund and request approval for the unpaid amount", preferred_owner(ws, "finance", ticket)
    elif balance["paid"] == balance["total"] and not balance["reserved"]:
        step, title, owner = "customer-update", "Confirm refund update with customer", cs
    else:
        step, title = "reconcile", "Verify refund provider outcome" if balance["reserved"] else "Check payment holds and record the next verified external refund attempt"
        owner = user["id"] if user["id"] in finance else next(iter(finance), "")
    if not owner:
        raise Refused("Assign an eligible owner before continuing.")
    clock = (r.get("release") or {}).get("dueBy")
    if clock and step not in ("customer-update", "rejection"):
        title += " · deadline " + shown(clock)
        if ms(clock) <= ms(due):
            title, due = "Urgent · " + title, future(0.05, ws.now) if ms(clock) <= ms(ws.now) else clock
    task = TaskBook(ws, user).transition("refund", r["id"], ticket["id"], step, title, owner, due, reason)
    if clock and step in ("decision", "reconcile", "information"):
        task["remindAt"] = from_ms(max(ms(ws.now), min(ms(stamp(due)), ms(clock) - 4 * 3600000)))
    ticket["status"] = {"decision": "Pending review", "reconcile": "Waiting for finance"}.get(step, "In progress")
    return task


def pass_on(ws, r, user):
    """After this decision or evidence, another customer's waiting refund on the same payment may need Finance first, or may be ready for its manager again.

    Returns the refunds whose follow-up moved. Their tickets keep the status that staff gave them.
    """
    moved = []
    for x in refunds_of(ws, r):
        ticket, task = _ticket(ws, x), next((t for t in ws.tasks.where(sourceType="refund", sourceId=x["id"], status="open")), None)
        if x["ledgerId"] == r["ledgerId"] or x["status"] != "Pending decision" or not task or not ticket or terminal(ticket) or not current_source(ws, x):
            continue
        others = differing_payments(ws, x)
        if f"{SETTLE} {others[0]['id']}" in task["title"] if others else SETTLE not in task["title"]:
            continue
        pool = [u["id"] for u in approvers(ws, ticket) if not same_person(ws, u["id"], x["requesterId"])]
        if x["approverId"] not in pool:  # the chosen manager has left or changed role
            checker = current_source(ws, x).get("actorId")
            x["approverId"] = next((u for u in pool if u != checker), x["approverId"])
        if not x["approverId"] or others and not eligible_users(ws, "finance", ticket):
            continue
        status = ticket["status"]
        refund_work(ws, x, user, f"Original payment checked with {r['id']}")
        if status not in ("Pending review", "Waiting for finance"):
            ticket["status"] = status
        moved.append(x)
    return moved
