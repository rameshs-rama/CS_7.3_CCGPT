"""Optional Judge.me invitations and the customer's own preference (reference: reviews-v7.js, MD-07).

Nothing is sent from here. An invitation is prepared by a person, checked again when its result is
recorded, and held as soon as the ticket reopens, the customer writes or the purchase is in doubt.
A stop asked for by the customer stays: neither a later "yes" nor a late provider answer undoes it.
"""
import copy
import re

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import from_ms, future, js_json, ms, written
from .access import can, terminal
from .concerns import incoming
from .config import BRAND, STORE, STORE_BY_COUNTRY
from .markets import holds, service_log
from .orders import history_available, order_reference, store_customer_matches, verified_context
from .tasks import TaskBook

SUBMITTED = ("Submitted to Judge.me (demo)", "Invitation recorded (demo)")
UNKNOWN, QUEUED, OPTED_OUT = "Submission outcome unknown", "Queued locally", "Paused for customer preference"
EXPIRED, MINUTE = "The local request expired without dispatch.", 60000
PAUSED = ("Paused after reopen", "Paused for customer reply", "Paused for purchase correction")
UNSENT = (QUEUED, *PAUSED, OPTED_OUT)
FREE = ("Failed", "Cancelled locally", "Skipped")  # these no longer keep the customer and target reserved
RESULTS = ("submitted", "unknown", "failed")
STOPPED, ALREADY_SENT, ESCALATE = STOP_RESULTS = ("Stopped or nothing pending", "Already sent, future requests stopped", "Escalate to review lead")
LANGUAGES = ("English", "French")
MANAGERS = ("super", "head", "cm")
MARKET_ARCHIVED = "This country is archived. Review invitations are paused."
_EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
_OPENING = {"English": ("You are welcome to share an honest review of ", " Feedback is optional and does not affect the resolution of your support request."),
            "French": ("Vous pouvez partager un avis honnête sur ", " Votre avis est facultatif et ne change pas la résolution de votre demande.")}
_ABOUT = {("English", "store"): "your experience with Phoenix Gravity Water Filters.", ("English", "product"): "the Phoenix Gravity Water Filters product you purchased.",
          ("French", "store"): "votre expérience avec Phoenix Gravity Water Filters.", ("French", "product"): "le produit Phoenix Gravity Water Filters que vous avez acheté."}


def _normal(value):
    return str(value or "").strip().lower()


def _by_time(value):
    return ms(value) or 0


# ---- people ---------------------------------------------------------------------------------

def may_ask(ws, user, ticket):
    return can(ws, user, "read") and holds(ws, user, "reviewSend", ticket["country"])


def _actor(ws, user, ticket):
    current = ws.users.get((user or {}).get("id"))
    if not may_ask(ws, current, ticket):
        raise Denied("Review request permission within this ticket market is required.")
    return current


def _open(ws, review_id, user):
    review = ws.reviews.get(review_id)
    if not review:
        raise NotFound("The review invitation was not found.")
    ticket = ws.tickets.get(review["ticketId"])
    return review, ticket, _actor(ws, user, ticket)


def _held_ticket(ws, ticket_id):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("The ticket was not found.")
    return ticket


def same_customer(ws, customer_id):
    """The kept record first, then every one merged into it, whichever of them was asked about. What a person asked for follows them through a merge."""
    top, seen = customer_id, set()
    while top not in seen and (ws.customers.get(top) or {}).get("mergedInto"):
        seen.add(top)
        top = ws.customers.get(top)["mergedInto"]
    found, waiting = [], [top]
    while waiting:
        one = waiting.pop()
        if one not in found:
            found.append(one)
            waiting += [c["id"] for c in ws.customers.where(mergedInto=one)]
    return found


# ---- what the customer asked for ------------------------------------------------------------

def opted_out(customer, store_id):
    customer = customer or {}
    return bool(customer.get("reviewOptOut")) or store_id in (customer.get("reviewOptOutStores") or [])


def _records(ws, customer_id):
    return [c for c in map(ws.customers.get, same_customer(ws, customer_id)) if c]


def wishes(ws, customer_id):
    """What this person asked for, on whichever of their records it was written."""
    records = _records(ws, customer_id)
    return {"reviewOptOut": any(c.get("reviewOptOut") for c in records), "reviewOptOutStores": list(dict.fromkeys(s for c in records for s in c.get("reviewOptOutStores") or []))}


def customer_opted_out(ws, customer_id, store_id):
    return opted_out(wishes(ws, customer_id), store_id)


def _invited(ws, people):
    return [r for person in people for r in ws.reviews.where(customerId=person)]


def stop_pending(review):
    return (review.get("stopCheck") or {}).get("status") in ("Open", "Escalated")


def _begin_stop_check(ws, review, user):
    """One check with the provider per opt-out, due within four hours and never after today."""
    if stop_pending(review) or (review.get("stopCheck") or {}).get("status") == "Confirmed":
        return
    ticket = ws.tickets.get(review["ticketId"])
    # The stop counts even when nobody who handles reviews is available to check it.
    owner = next((u for u in [user, *ws.users] if may_ask(ws, u, ticket)), None)
    now, day, ist = ms(ws.now), 86400000, 19800000
    due = from_ms(min((now + ist) // day * day + day - ist - 1, now + 4 * 3600000))
    task = TaskBook(ws, user).create(ticket_id=review["ticketId"], source_type="review", source_id=review["id"], step="stop-invitation", title="Confirm review opt-out · " + review["id"], owner_id=(owner or user)["id"], due_at=due)
    review["stopCheck"] = {"invitationId": review["id"], "status": "Open", "taskId": task["id"], "createdAt": ws.now, "ownerId": task["ownerId"], "dueAt": due}
    review["vendorCheckRequired"] = True
    invitation_log(ws, ticket, user, review, f"Review opt-out recorded. Check pending invitations and reminders with the provider. {task['id']} opened for {owner['name'] if owner else 'supervisor reassignment'}.")


def _apply_stop(ws, review, user, reason):
    if review["status"] in (QUEUED, *PAUSED):
        review.update(status=OPTED_OUT, pausedAt=ws.now, pauseReason=reason)
        invitation_log(ws, ws.tickets.get(review["ticketId"]), user, review, "Local request paused because the customer opted out. No provider cancellation was claimed.")
    elif review["status"] in (*SUBMITTED, UNKNOWN):
        _begin_stop_check(ws, review, user)


def follow_merge(ws, customer, user):
    """One of the joined records had opted out: what still waits for the other stops now, and renewed consent never revives it."""
    for review in _invited(ws, same_customer(ws, customer["id"])):
        if customer_opted_out(ws, customer["id"], review["storeId"]):
            _apply_stop(ws, review, user, "The linked customer record has opted out.")


def follow_undo(ws, customers, user):
    """Two people after all. Consent given while the records were joined does not lift what the other one had asked."""
    for customer in customers:
        own = customer.pop("reviewOptOutBefore", None)
        if own:
            customer.update(reviewOptOut=bool(customer.get("reviewOptOut") or own["reviewOptOut"]), reviewOptOutStores=list(dict.fromkeys([*(customer.get("reviewOptOutStores") or []), *own["reviewOptOutStores"]])), reviewPreferenceVersion=(customer.get("reviewPreferenceVersion") or 0) + 1)
            for review in ws.reviews.where(customerId=customer["id"]):
                if opted_out(customer, review["storeId"]):
                    _apply_stop(ws, review, user, "The earlier opt-out applies again after the records were separated.")


def kept_record(ws, customer_id):
    """The record a linked person is now known by. It carries the version of their preference, so two open forms cannot pass each other."""
    return ws.customers.get(same_customer(ws, customer_id)[0])


def preference_customer(ws, ticket, user):
    """The customer whose wishes this person may record from this ticket."""
    user, customer = _actor(ws, user, ticket), ws.customers.get(ticket["customerId"])
    if not customer or not holds(ws, user, "reviewSend", customer.get("country") or ticket["country"]):
        raise Denied("Review preference permission within the customer market is required.")
    return customer


def record_preference(ws, ticket_id, user, *, version, customer_version, opt_out, reason, store_id="all"):
    ticket = _held_ticket(ws, ticket_id)
    customer = preference_customer(ws, ticket, user)
    user, own = _actor(ws, user, ticket), customer
    customer = kept_record(ws, own["id"])
    if version != (customer.get("reviewPreferenceVersion") or 0) or customer_version != (customer.get("version") or 0):
        raise Conflict("The customer or preference changed. Reopen the current details.")
    if not isinstance(opt_out, bool):
        raise Refused("Select the customer review preference.")
    reason = written(reason)
    if not reason:
        raise Refused("Record the customer instruction or consent evidence.")
    store, scope = STORE_BY_COUNTRY.get(ticket["country"]), store_id or "all"
    if scope != "all" and scope != (store or {}).get("id"):
        raise Refused("Choose all Phoenix stores or this ticket store.")
    # Permission can lift a wish written on a linked record, so it needs access to that record's market as well.
    if not opt_out and not all(holds(ws, user, "reviewSend", c.get("country") or ticket["country"]) for c in _records(ws, customer["id"]) if c.get("reviewOptOut") or c.get("reviewOptOutStores")):
        raise Denied("Review preference permission within the customer market is required.")
    before = wishes(ws, customer["id"])
    if scope != "all" and not opt_out and before["reviewOptOut"]:
        raise Refused("A Phoenix-wide opt-out is active. Obtain specific permission before changing that preference.")
    stores = [s for s in before["reviewOptOutStores"] if s != scope or opt_out]
    if scope != "all" and opt_out and scope not in stores:
        stores.append(scope)
    after = {"reviewOptOut": opt_out if scope == "all" else before["reviewOptOut"], "reviewOptOutStores": stores}
    for record in _records(ws, customer["id"]):  # one answer for every linked record, so any of their tickets gives it
        if record is own:
            record.pop("reviewOptOutBefore", None)
        elif not opt_out and (record.get("reviewOptOut") or record.get("reviewOptOutStores")):
            record.setdefault("reviewOptOutBefore", {"reviewOptOut": bool(record.get("reviewOptOut")), "reviewOptOutStores": list(record.get("reviewOptOutStores") or [])})
        if record is not customer and (opted := (after["reviewOptOut"], stores)) != (bool(record.get("reviewOptOut")), record.get("reviewOptOutStores") or []):
            record.update(reviewOptOut=opted[0], reviewOptOutStores=list(stores))
    customer.update(reviewOptOutStores=list(stores), reviewOptOut=after["reviewOptOut"], reviewPreferenceVersion=(customer.get("reviewPreferenceVersion") or 0) + 1, version=(customer.get("version") or 0) + 1, updatedAt=ws.now)
    customer.setdefault("reviewPreferenceHistory", []).append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "reason": reason, "before": before, "after": after, "storeId": scope})
    if opt_out:
        for review in _invited(ws, same_customer(ws, customer["id"])):
            if scope in ("all", review["storeId"]):
                _apply_stop(ws, review, user, reason)
    service_log(ws, ticket, user, "Customer review preference", f"{'All Phoenix stores' if scope == 'all' else store['name']} · {'Do not request reviews' if opt_out else 'Review permission recorded'}: {reason}. Other email and provider restrictions remain in force.")
    return customer


def may_check(user, task):
    return user["id"] == task["ownerId"] or any(r in MANAGERS for r in user["roles"])


def open_stop_check(ws, review_id, user):
    review, _, user = _open(ws, review_id, user)
    task = ws.tasks.get((review.get("stopCheck") or {}).get("taskId"))
    if not stop_pending(review) or not task or task["status"] != "open":
        raise Refused("Open an outstanding provider check.")
    if not may_check(user, task):
        raise Denied("Only the assigned reviewer or an authorised manager can update this check.")
    return review, task


def record_stop_check(ws, review_id, user, *, task_id, owner_id, outcome, evidence, confirmed=False):
    review, ticket, user = _open(ws, review_id, user)
    check, task = review.get("stopCheck") or {}, ws.tasks.get((review.get("stopCheck") or {}).get("taskId"))
    if (check.get("invitationId") != review["id"] or not stop_pending(review) or not task or (task["sourceType"], task["sourceId"], task["step"]) != ("review", review["id"], "stop-invitation")
            or task["status"] != "open" or check["taskId"] != task_id or task["ownerId"] != owner_id):
        raise Conflict("The provider follow-up changed. Open the latest request.")
    if not may_check(user, task):
        raise Denied("Only the assigned reviewer or an authorised manager can update this check.")
    if _by_time(ws.now) < _by_time(check.get("checkedAt") or check["createdAt"]) or _by_time(ws.now) < _by_time(review.get("resultAt") or review["createdAt"]):
        raise Refused("Use a time at or after the latest provider update.")
    proof = written(evidence)
    if outcome not in STOP_RESULTS or not proof:
        raise Refused("Choose the provider outcome and record the evidence or escalation reference.")
    tasks, escalate = TaskBook(ws, user), outcome == ESCALATE
    if escalate:
        lead = next((u for role in ("head", "cm", "super") for u in ws.users if role in u["roles"] and u["id"] != user["id"] and may_ask(ws, u, ticket)), None)
        if not lead:
            raise Refused("No other eligible manager. Keep the check open for reassignment.")
        tasks.revise(task, owner_id=lead["id"], due_at=task["dueAt"], reason="Provider confirmation still outstanding. " + proof)
    else:
        if confirmed is not True:
            raise Refused("Confirm future invitations and reminders are stopped before closing this check.")
        tasks.finish(task, f"{outcome} · {proof}")
    check.update(status="Escalated" if escalate else "Confirmed", ownerId=task["ownerId"], dueAt=task["dueAt"], actorId=user["id"], checkedAt=ws.now, outcome=outcome, evidence=proof)
    if not escalate:
        check["closedAt"] = ws.now
    # A recorded stop never edits the invitation's own result, renews consent or claims a recall.
    review["vendorCheckRequired"] = escalate or review["status"] == UNKNOWN
    invitation_log(ws, ticket, user, review, f"Provider opt-out check · {outcome} · {proof}" + (f" · assigned to {tasks.owner(task['ownerId'])}" if escalate else " · reminders stopped (demo)."))
    return check


# ---- may this customer be asked? ------------------------------------------------------------

def reply_needs_review(ws, ticket):
    email = (ticket or {}).get("email") or {}
    return bool(email.get("needsReview") or email.get("unread") or email.get("replyAttention") or ticket and any(m.get("unread") for m in incoming(ws, ticket["id"])))


def _market_archived(ws, ticket):
    return any(c["name"] == ticket["country"] and c.get("active") is False for c in ws.master("Countries"))


def _history_issue(ws, ticket):
    link = ticket.get("shopifyLink") or {}
    order, shop = ws.orders.get(link.get("orderId")), ws.shops.get(link.get("storeId"))
    if not order or order["storeId"] != link.get("storeId") or not shop:
        return ""
    if shop["status"] != "Ready":
        return "Restore Shopify source access and verify the current order before continuing."
    if shop.get("readAllOrders") is False and not history_available(order, {**shop, "lastCheckedAt": max(ws.now, shop["lastCheckedAt"], key=_by_time)}):
        return "Historical purchase only. This order is outside current Shopify history. Restore access before requesting a product review."
    return ""


def _returned_or_refunded(ws, ticket, order, line):
    """Bought, delivered and kept: anything else is not asked about."""
    if line.get("eligible") is not True or line.get("brand") != BRAND or any(line.get(k) for k in ("cancelled", "refunded", "returned")) or any(order.get(k) for k in ("cancelled", "refunded", "returned")):
        return True
    if order.get("fulfillmentStatus") and order["fulfillmentStatus"].lower() != "fulfilled" or (order.get("paymentStatus") or "").lower() in ("refunded", "voided"):
        return True
    product, reference = line.get("portalProductId"), order_reference(order["name"])
    # Tickets linked to this very order, ended links included.
    linked = [t["id"] for t in ws.tickets.where(purchaseRefs=reference) if (t.get("shopifyLink") or {}).get("orderId") == order["id"] and t["shopifyLink"].get("storeId") == order["storeId"]]
    for ticket_id in {ticket["id"], *linked}:
        if any(i.get("productId") == product and (i.get("received") or 0) > 0 for r in ws.returns.where(ticketId=ticket_id) for i in r.get("items") or []):
            return True
        for refund in ws.refunds.where(ticketId=ticket_id):
            paid = float(refund.get("paid") or 0) > 0 or any(a.get("result") == "Succeeded" for a in refund.get("attempts") or [])
            affected = (refund.get("affectedProduct") or {}).get("productId")
            if paid and (not affected or affected == product):
                return True
    return False


def dispatch_issue(ws, ticket, review):
    """What stops a waiting invitation right now. Empty when it may go."""
    if _market_archived(ws, ticket):
        return MARKET_ARCHIVED
    if review["type"] != "product":
        return ""
    unavailable = _history_issue(ws, ticket)
    if unavailable:
        return unavailable
    source = verified_context(ws, ticket)
    if not source["valid"]:
        return source["reason"]
    order, line = source["order"], source["line"]
    if (order["id"], line["id"], order.get("version")) != (review.get("orderId"), review.get("lineId"), review.get("sourceVersion")):
        return "Verify the newly linked purchase and prepare a fresh request."
    if ms(order.get("fulfilledAt")) is None or ms(order["fulfilledAt"]) > ms(ws.now) or _returned_or_refunded(ws, ticket, order, line):
        return "The product is not eligible for a review. Check fulfilment, cancellation, return and refund status."
    return ""


def _basis(ws, order, customer, matches, guest):
    if _normal(order["customer"].get("email")) == _normal(customer["email"]):
        return "Current email"
    if any(_normal(a) == _normal(order["customer"].get("email")) for a in customer.get("aliases") or []):
        return "Retained email alias"
    return "Verified contact match" if customer["id"] in matches else "Explicit identity evidence"


def _purchase(ws, ticket, customer, store):
    """The verified purchase a product invitation is about, with how the buyer was recognised."""
    issue = _history_issue(ws, ticket)
    if issue:
        raise Refused(issue)
    source = verified_context(ws, ticket)
    if not source["valid"]:
        raise Refused(source["reason"])
    shop = ws.shops.get(store["id"])
    if not shop or shop.get("domain") != store["domain"] or shop["status"] != "Ready":
        raise Refused("Restore Shopify source access and review the current order before requesting a product review.")
    link, order, line = source["link"], source["order"], source["line"]
    buyer = order.get("customer")
    # verified_context has compared the store, customer, version and item. A review also needs a page to point to and a delivery.
    if not buyer or not line.get("handle") or not line.get("productId") or link["storeId"] != store["id"] or ms(order.get("fulfilledAt")) is None:
        raise Refused("Verify a current Shopify order, customer and fulfilled product match before requesting a product review.")
    matches, evidence = [c["id"] for c in store_customer_matches(ws, buyer)], str(link.get("identityEvidence") or "").strip()
    if matches and customer["id"] not in matches or (len(matches) != 1 or not buyer.get("id")) and not evidence:
        raise Refused("Verify the current customer identity and record guest or ambiguous-order evidence before requesting a product review.")
    if _returned_or_refunded(ws, ticket, order, line):
        raise Refused("This order item is not eligible for a product review request.")
    return order, line, {"portalCustomerId": customer["id"], "sourceCustomerId": buyer.get("id") or None, "sourceOrderId": order["id"], "storeId": store["id"], "sourceVersion": order["version"], "verifiedAt": link["verifiedAt"],
                         "verifiedBy": link.get("verifiedBy") or "", "evidence": evidence, "contactBasis": _basis(ws, order, customer, matches, not buyer.get("id")), "guest": not buyer.get("id")}


def _suppressed(ws, records, store, kind, product_id, order_id):
    people, emails = {c["id"] for c in records}, {_normal(v) for c in records for v in (c.get("email"), *(c.get("aliases") or [])) if v}
    for s in ws.review_suppressions:
        if (s.get("storeId") == store["id"] and (s.get("customerId") in people or s.get("email") and _normal(s["email"]) in emails)
                and s.get("type") in (None, "", kind) and s.get("productId") in (None, "", product_id) and s.get("orderId") in (None, "", order_id)):
            raise Refused(s.get("reason") or "The customer or review target is suppressed. Check the recorded preference or existing request.")


def _resolution_issue(ws, ticket):
    from .status import resolution_issue  # the closing checks live there and call back here when a ticket reopens
    return resolution_issue(ws, ticket)


def _basics(ws, ticket, user, kind):
    if _market_archived(ws, ticket):
        raise Refused(MARKET_ARCHIVED)
    _actor(ws, user, ticket)
    if kind not in ("store", "product"):
        raise Refused("Choose a store or product review.")
    if not terminal(ticket):
        raise Refused("Resolve the enquiry or complaint before preparing a review invitation.")
    if reply_needs_review(ws, ticket):
        raise Refused("Review the new customer reply and confirm the issue is still resolved before preparing a review invitation.")
    if ticket.get("categoryId") == "CAT-15" or ticket.get("category") == "Needs classification":
        raise Refused("Classify the customer issue first.")
    issue = _resolution_issue(ws, ticket)
    if issue:
        raise Refused(issue)
    if any(d["status"] != "Provider confirmed closed" for d in ws.disputes.where(ticketId=ticket["id"])):
        raise Refused("Record the outstanding dispute outcome first.")
    customer = ws.customers.get(ticket["customerId"])
    if not customer:
        raise Refused("The customer was not found.")
    if not _EMAIL.fullmatch(customer.get("email") or ""):
        raise Refused("A valid customer email is required.")
    store = STORE.get(ticket["storeId"]) if ticket.get("storeId") else STORE_BY_COUNTRY.get(ticket["country"])
    if not store or store["country"] != ticket["country"]:
        raise Refused("Confirm the ticket store and market before requesting a review.")
    records = _records(ws, customer["id"])
    if customer_opted_out(ws, customer["id"], store["id"]) or any(c.get("emailOptOut") or c.get("unsubscribed") or c.get("reviewBlocked") for c in records):
        raise Refused("This customer has opted out or is blocked. A review invitation cannot override that preference.")
    people = [c["id"] for c in records]
    if any(r["storeId"] == store["id"] and stop_pending(r) for r in _invited(ws, people)):
        raise Refused("Complete the provider opt-out follow-up before preparing another invitation.")
    order, line, identity = _purchase(ws, ticket, customer, store) if kind == "product" else ({}, {}, None)
    out = {"ticketId": ticket["id"], "type": kind, "storeId": store["id"], "customerId": customer["id"], "email": _normal(customer["email"]), "customerName": customer["name"], "orderId": order.get("id") or "",
           "productId": line.get("productId") or "", "lineId": line.get("id") or "", "productHandle": line.get("handle") or "", "fulfilledAt": order.get("fulfilledAt") or "", "sourceVersion": order.get("version"), "identityVerification": identity}
    _suppressed(ws, records, store, kind, out["productId"], out["orderId"])
    target = lambda who: js_json([out["storeId"], who, kind, out["productId"], out["orderId"]])  # noqa: E731
    out["targetKey"] = target(customer["id"])
    out["scope"] = js_json([out[k] for k in ("storeId", "customerId", "email", "type", "orderId", "lineId", "productId", "productHandle", "sourceVersion", "identityVerification")])
    return out, {target(p): p for p in people}


def _reserved(ws, targets, but=""):
    return next((r for r in _invited(ws, targets.values()) if r["targetKey"] in targets and r["status"] not in FREE and r["id"] != but), None)


def eligibility(ws, ticket, user, kind="store"):
    try:
        found, targets = _basics(ws, ticket, user, kind)
    except Refused as issue:
        return {"eligible": False, "reason": issue.message, "type": kind}
    existing = _reserved(ws, targets)
    if existing:
        return {**found, "eligible": False, "reason": "A review invitation for this customer and target already exists. Open its history before creating another.", "existingId": existing["id"]}
    return {**found, "eligible": True, "reason": "", "baseVersion": ticket["version"], "linkSetupRequired": kind == "store", "providerEligibility": "Not checked — demonstration only"}


# ---- the invitation -------------------------------------------------------------------------

def wording(ticket, kind="store", language=""):
    store = STORE.get(ticket.get("storeId")) or STORE_BY_COUNTRY.get(ticket["country"])
    if not store or kind not in ("store", "product"):
        raise Refused("Confirm the review store and target.")
    chosen = language or store["language"]
    if chosen not in LANGUAGES:
        raise Refused("Choose English or French for the invitation.")
    first, last = _OPENING[chosen]
    return {"language": chosen, "templateId": f"phoenix-{kind}-{'fr' if chosen == 'French' else 'en'}", "templateVersion": 1, "sender": store["email"],
            "subject": "Votre avis sur Phoenix Gravity Water Filters" if chosen == "French" else "Your feedback on Phoenix Gravity Water Filters", "body": first + _ABOUT[chosen, kind] + last}


def invitation_log(ws, ticket, user, review, text):
    review.setdefault("history", []).append({"at": ws.now, "actorId": user["id"] if user else "system", "actor": user["name"] if user else "Review workflow (demo)", "status": review["status"], "text": text})
    service_log(ws, ticket, user, "Review invitation", text)


def queue(ws, ticket_id, user, *, version, store_id, kind="store", language=""):
    ticket = _held_ticket(ws, ticket_id)
    user = _actor(ws, user, ticket)
    if ms(ticket.get("resolvedAt")) is not None and ms(ws.now) < ms(ticket["resolvedAt"]):
        raise Refused("A review request cannot precede ticket resolution.")
    if version != ticket["version"]:
        raise Conflict("The ticket changed. Refresh and review the latest details before queuing.")
    found = eligibility(ws, ticket, user, kind or "store")
    if not found["eligible"]:
        raise Refused(found["reason"])
    if store_id != found["storeId"]:
        raise Refused("Choose the store belonging to this ticket market.")
    if ms(found["fulfilledAt"]) is not None and ms(found["fulfilledAt"]) > ms(ws.now):
        raise Refused("The order fulfilment date cannot be in the future.")
    store = found["type"] == "store"
    review = {"id": f"REVIEW-V7-{ws.next_id('review')}", **{k: v for k, v in found.items() if k not in ("eligible", "reason")}, **wording(ticket, found["type"], language), "status": QUEUED, "createdAt": ws.now, "createdBy": user["id"], "history": [], "demo": True,
              "targetUrl": None, "linkSetupRequired": store, "providerSubmissionSupported": not store, "channel": "Portal email invitation (demo)" if store else "Judge.me product request (demo)", "deliveryStatus": "Not sent — demonstration only", "vendorCheckRequired": False}
    if not store:
        review["sendBy"] = future(24, ws.now)
    ws.reviews.add(review)
    invitation_log(ws, ticket, user, review, "Queued locally for simulation. No email was sent. Honest feedback is optional and does not affect ticket closure.")
    return review


def past_cutoff(ws, review):
    return bool(review.get("sendBy")) and ms(ws.now) >= ms(review["sendBy"])


def live_hold(ws, review):
    """What holds a waiting invitation at this moment, whether or not the clock has written it down yet."""
    if review["status"] != QUEUED:
        return review.get("reviewHold") or ""
    return dispatch_issue(ws, ws.tickets.get(review["ticketId"]), review) or (EXPIRED if past_cutoff(ws, review) else "")


def refresh_hold(ws, review, ticket):
    """Mark a waiting invitation as held, freed or expired. Returns what holds it."""
    issue = dispatch_issue(ws, ticket, review)
    if past_cutoff(ws, review):
        review.update(reviewHold=issue or EXPIRED, status="Skipped", skippedAt=ws.now)
        invitation_log(ws, ticket, None, review, "Skipped at the demo send cutoff. " + review["reviewHold"])
    elif (review.get("reviewHold") or "") != issue:
        review["reviewHold"] = issue
        invitation_log(ws, ticket, None, review, "Invitation on hold. " + issue if issue else "Source access restored. Eligibility will be checked again before dispatch.")
    return issue


def _follow(ws, review, ticket):
    """A reopened ticket or a new reply stops what has not gone out. Only a person can check what has."""
    closed = terminal(ticket)
    reason = "a customer reply needs review" if closed else "the ticket reopened"
    if closed and not reply_needs_review(ws, ticket):
        if review["status"] == QUEUED:
            refresh_hold(ws, review, ticket)
    elif review["status"] == QUEUED:
        review.update(status="Paused for customer reply" if closed else "Paused after reopen", pauseReason=reason, pausedAt=ws.now)
        invitation_log(ws, ticket, None, review, f"Local invitation paused because {reason}. No provider cancellation is claimed.")
    elif review["status"] in (*SUBMITTED, UNKNOWN) and not review.get("vendorCheckRequired") and (review.get("stopCheck") or {}).get("status") != "Confirmed":
        review["vendorCheckRequired"] = True
        invitation_log(ws, ticket, None, review, f"Review needed after submission (demo): {reason}. Check the provider manually; no request was recalled.")


def pause_reviews(ws, ticket):
    for review in ws.reviews.where(ticketId=ticket["id"]):
        _follow(ws, review, ticket)


def follow_changes(ws):
    """Runs with every save: whatever reopened a ticket or brought a reply, its invitations stop in the same transaction."""
    for ticket in [record for kind, _, _, record in ws.tickets.changes() if kind == "update"]:
        pause_reviews(ws, ticket)


def check_waiting(ws):
    """Runs with the clock: a cut-off passes or a store changes without anyone opening the ticket."""
    for review in ws.reviews:
        _follow(ws, review, ws.tickets.get(review["ticketId"]))


def record_result(ws, review_id, user, result, *, occurred_at=None):
    review, ticket, user = _open(ws, review_id, user)
    event = None
    if occurred_at:
        if ms(occurred_at) is None:
            raise Refused("A valid activity time is required.")
        event, earliest = future(0, occurred_at), review.get("submittedAt") or review["createdAt"]
        # The form takes whole minutes, so the minute the invitation was made in still counts.
        if ms(event) // MINUTE < ms(earliest) // MINUTE or ms(event) > ms(ws.now):
            raise Refused("Check the provider event time against the invitation and entry time.")
    if ms(ws.now) < ms(review["createdAt"]):
        raise Refused("The provider outcome cannot precede the queued request.")
    if result not in RESULTS:
        raise Refused("Choose submitted, unknown or failed. Delivery cannot be simulated as confirmed.")
    if result == "submitted" and review["status"] in SUBMITTED:
        return review
    if review.get("resultAt") and ms(ws.now) < ms(review["resultAt"]):
        raise Refused("A newer submission result is already recorded.")
    if review["status"] not in (QUEUED, UNKNOWN):
        raise Refused("This invitation cannot be submitted or reconciled from its current state.")
    if review["status"] == QUEUED:
        _still_fits(ws, review, ticket, user)
    store = review["type"] == "store"
    review["status"] = {"submitted": SUBMITTED[store], "unknown": UNKNOWN, "failed": "Failed"}[result]
    check = review.get("stopCheck") or {}
    # An unknown submission can turn out accepted after the stop was confirmed. Unless it is known to be from an earlier minute, the stop is checked again.
    if result == "submitted" and check.get("status") == "Confirmed" and (not event or ms(check.get("checkedAt")) is None or ms(event) // MINUTE >= ms(check["checkedAt"]) // MINUTE):
        review.setdefault("previousStopChecks", []).append(copy.deepcopy(check))
        del review["stopCheck"]
        _begin_stop_check(ws, review, user)
        invitation_log(ws, ticket, user, review, "Later acceptance needs a fresh provider check. Previous stop evidence retained.")
    review.update(providerResultAt=event, resultAt=ws.now, vendorCheckRequired=stop_pending(review) or result == "unknown" or result == "submitted" and not terminal(ticket), deliveryStatus="Delivery not confirmed — demonstration only")
    if result != "failed" and not review.get("submittedAt"):
        review["submittedAt"] = ws.now
    invitation_log(ws, ticket, user, review, {
        "submitted": "Demo store invitation recorded. The real Judge.me store-review link still needs setup; no email was sent." if store else "Demo product request accepted. No Judge.me API was called and delivery is not confirmed.",
        "unknown": "Submission outcome unknown (demo). Check the provider before retrying; another request is blocked.", "failed": "Simulated confirmed submission failure. No email was sent."}[result])
    return review


def _still_fits(ws, review, ticket, user):
    """The same questions as when it was prepared, asked again at the moment it would go."""
    expired = past_cutoff(ws, review)
    issue = dispatch_issue(ws, ticket, review)
    keep = lambda fresh: refresh_hold(fresh, fresh.reviews.get(review["id"]), fresh.tickets.get(ticket["id"])) and None  # noqa: E731
    if expired:
        raise Refused("The demo send cutoff passed. This request was skipped.", record=keep)
    if issue:
        raise Refused(issue, record=keep)
    refresh_hold(ws, review, ticket)
    found, targets = _basics(ws, ticket, user, review["type"])
    if _reserved(ws, targets, but=review["id"]):
        raise Refused("A review request already exists for this target.")
    if found["scope"] != review["scope"]:
        raise Refused("The customer, store or linked product changed. Cancel this local invitation and prepare it again.")


def cancel(ws, review_id, user):
    review, ticket, user = _open(ws, review_id, user)
    if review["status"] not in UNSENT:
        raise Refused("Only an unsent local invitation can be cancelled here. Check Judge.me for a submitted or unknown request.")
    review.update(status="Cancelled locally", cancelledAt=ws.now)
    invitation_log(ws, ticket, user, review, "Unsent local invitation cancelled. No provider cancellation was attempted.")
    return review


def skip(ws, review_id, user):
    review, ticket, user = _open(ws, review_id, user)
    issue = live_hold(ws, review) if review["status"] == QUEUED else ""
    if not issue:
        raise Refused("Only a local request with a current verification hold can be skipped.")
    review.update(reviewHold=issue, status="Skipped", skippedAt=ws.now)
    invitation_log(ws, ticket, user, review, "Skipped before dispatch. " + issue)
    return review
