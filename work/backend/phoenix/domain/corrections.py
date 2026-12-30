"""Protected customer corrections, MD-12 (reference: protected-changes.js).

One person proposes, a different eligible person decides, and the original value stays in
effect until then. Two accounts of one person never count as two people.
"""
import re
import unicodedata

from ..errors import Denied, NotFound, Refused
from ..js import js_json, trim
from . import invitations
from .access import eligible_user, require_action, same_person
from .admin import normal_email
from .contacts import contact_matches, emails_of, normal_phone, valid_email
from .orders import invalidate_link, order_reference

NAMES = {"email": "Customer email", "phone": "Identity phone", "order": "Order number", "orderItem": "Shopify order item",
         "financial": "Refund identity reference", "merge": "Merge reviewed records", "undoMerge": "Undo reviewed merge"}
WAITING = ("Pending review", "Finance verification")
MERGES = ("merge", "undoMerge")
ON_TICKET = ("order", "orderItem")
MERGE_EVIDENCE = ("Verified purchase and identity", "Independent customer confirmation")
SOURCES = ("Customer confirmation", "Verified order", "Case history", "Finance reconciliation")
MERGE_PLAN = "Show the two histories together under the survivor. Preserve all original IDs, payments and order links for reversal."
UNDO_PLAN = "Restore separate history views. Preserve the original ticket, payment and order links."


def _swap_hidden(value, replacement):
    return trim("".join(replacement if unicodedata.category(c) in ("Cf", "Cc") else c for c in str(value or "")))


def clean(value):
    return _swap_hidden(value, " ")


def clean_order(value):
    return _swap_hidden(value, "")


def _context(ws, r):
    find = lambda rows, key: rows.get(r[key]) if r.get(key) else None  # noqa: E731
    return find(ws.customers, "customerId"), find(ws.tickets, "ticketId"), find(ws.customers, "otherId")


def _event(ws, r, user, action, note=""):
    r.setdefault("history", []).append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "roles": list(user["roles"]), "action": action, "note": note})


def merged_group(ws, customer_id):
    customer = ws.customers.get(customer_id)
    primary = (customer or {}).get("mergedInto") or customer_id
    return [primary, *[c["id"] for c in ws.customers.where(mergedInto=primary)]]


def merged_history(ws, customer_id):
    """Every ticket of the linked records. Tickets, orders and payments keep their original identities."""
    group = set(merged_group(ws, customer_id))
    return [t for t in ws.tickets if t["customerId"] in group and not t.get("test")]


def _identity(c):
    return [c.get(k) for k in ("id", "version", "email", "phone", "name", "country", "mergedInto", "financialReference")]


def _record_stamp(ws, r):
    c, t, other = _context(ws, r)
    rights = [[x["id"], x["customerId"], x["version"]] for x in ws.tickets if x["customerId"] in (other["id"], c["id"]) and not x.get("test")] if other else []
    link = (t or {}).get("shopifyLink") or {}
    ticket = t and [t["id"], t.get("order"), t["version"], t["customerId"], *(link.get(k) for k in ("orderId", "lineId", "sourceVersion", "invalidatedAt"))]
    return js_json([_identity(c), other and _identity(other), rights, ticket])


def _proposal(r):
    return js_json([r.get(k) for k in ("id", "customerId", "otherId", "ticketId", "field", "before", "after", "plan", "reason", "source",
                                       "requestedById", "baseVersion", "needsFinance", "createdAt")])


def _corrected_email(ws, customer, value):
    email = normal_email(value)
    if not valid_email(email):
        raise Refused("Enter a valid complete email address.")
    if email == normal_email(customer.get("email")):
        raise Refused("Enter a different corrected email. Email case and spacing are ignored.")
    if any(c["id"] != customer["id"] and email in emails_of(c) for c in ws.customers):
        raise Refused("This contact already exists on another customer, including retained aliases. Review identity separately before applying it.")
    return email


def _values(ws, r):
    """The value in effect now and the value proposed, with every check repeated on current records."""
    c, t, other = _context(ws, r)
    field, after = r["field"], r.get("after") or ""
    if not c or c.get("mergedInto") and not t and field != "undoMerge":
        raise Refused("Review the surviving customer record first.")
    if field == "email":
        return c.get("email"), _corrected_email(ws, c, after)
    if field == "phone":
        found = contact_matches(ws, after)
        if not found["valid"] or not found.get("phone") or not after.startswith(("+", "00")):
            raise Refused("Use a valid international mobile number starting with + or 00.")
        if normal_phone(c.get("phone")) == normal_phone(found["phone"]):
            raise Refused("Enter a different phone number.")
        if any(x["id"] != c["id"] for x in found["matches"]):
            raise Refused("That phone already matches another customer. Verify the identity separately.")
        return c.get("phone"), found["phone"]
    if field == "financial":
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{2,63}", after) or re.search(r"[0-9]{8}", after):
            raise Refused("Use a synthetic reference such as REF-DEMO-1. Never enter account or card details.")
        if c.get("financialReference") == after or any(x["id"] != c["id"] and x.get("financialReference") == after for x in ws.customers):
            raise Refused("Use a new, verified reference specific to this customer.")
        return c.get("financialReference") or "", after
    if field in ON_TICKET:
        if not t or t["customerId"] != c["id"]:
            raise Refused("Review the ticket customer again.")
        return _order_values(ws, c, t, field, after)
    if field in MERGES:
        if not other or other["id"] == c["id"] or other["country"] != c["country"] or not r.get("plan") or not r.get("source") or len(r.get("reason") or "") < 8:
            raise Refused("Name a survivor and provide independent evidence and a transfer plan.")
        if field == "merge":
            if other.get("mergedInto") or c.get("mergedInto") or any(x.get("mergedInto") == other["id"] for x in ws.customers):
                raise Refused("One of the records is already linked. Review the existing merge first.")
            if r["source"] not in MERGE_EVIDENCE:
                raise Refused("Shared contact details alone cannot authorise a merge.")
            if c.get("financialReference") and other.get("financialReference") and c["financialReference"] != other["financialReference"]:
                raise Refused("Resolve conflicting payment identities with Finance first.")
            return other["id"], c["id"]
        if other.get("mergedInto") != c["id"]:
            raise Refused("Recheck the current merged records.")
        return c["id"], other["id"]
    raise Refused("Select a supported protected change.")


def _order_values(ws, c, t, field, after):
    link = t.get("shopifyLink") or {}
    current = t.get("order") or link.get("orderName") or ""
    if field == "orderItem":
        order = ws.orders.get(link["orderId"]) if link.get("orderId") else None
        if (not order or link.get("storeId") != order["storeId"] or order["version"] != link.get("sourceVersion") or order_reference(current) != order_reference(order["name"])
                or not any(x["eligible"] and x["brand"] == t["brand"] and x["id"] == after and x["id"] != link["lineId"] for x in order["lines"])):
            raise Refused("Choose another eligible item on the current verified order.")
        return link["lineId"], after
    value = clean_order(after)
    if not any(unicodedata.category(x)[0] in "LN" for x in value) or order_reference(value) == order_reference(current):
        raise Refused("Enter a changed order number.")
    store = next((s for s in ws.shops if s["country"] == t["country"]), {})
    matches = [o for o in ws.orders if o["storeId"] == store.get("id") and order_reference(o["name"]) == order_reference(value)]
    if len(matches) > 1 or any((o.get("customer") or {}).get("portalCustomerId") not in (None, "", c["id"]) for o in matches):
        raise Refused("This purchase conflicts with the selected customer. Verify the order and record before continuing.")
    return current, value


def _eligible(ws, r, user, status=None):
    c, t, _ = _context(ws, r)
    if not c or not user or not r.get("requestedById") or same_person(ws, r["requestedById"], user["id"]):
        return False
    if (status or r["status"]) == "Finance verification":
        return not same_person(ws, r.get("reviewedById"), user["id"]) and "finance" in user["roles"] and eligible_user(ws, user, "finance", t or c)
    return eligible_user(ws, user, "correction", t or c) and (r["field"] not in MERGES or eligible_user(ws, user, "merge", c))


def reviewers(ws, r):
    return [u for u in ws.users if _eligible(ws, r, u)]


def _refer(ws, r, user):
    chosen = next(iter(reviewers(ws, r)), None)
    r["ownerId"] = chosen["id"] if chosen else ""
    _event(ws, r, user, "Referred for independent review" if chosen else "Escalated · independent reviewer needed",
           chosen["name"] if chosen else "Assign a different eligible reviewer in User Management.")


def _touches_money(ws, r):
    if r["field"] == "financial":
        return True
    if r["field"] != "merge":
        return False
    c, _, other = _context(ws, r)
    tickets = {t["id"] for t in ws.tickets if t["customerId"] in (c["id"], other["id"])}
    return bool(c.get("financialReference") or other.get("financialReference")
                or any(f["ticketId"] in tickets and f["status"] != "Rejected" for f in ws.refunds) or any(d["ticketId"] in tickets for d in ws.disputes))


def request_correction(ws, user, values):
    field = values.get("field") or "email"
    if field not in NAMES:
        raise Refused("Select a supported protected change.")
    r = {"field": field, "customerId": values.get("customerId"), "ticketId": values.get("ticketId"), "otherId": values.get("otherId"),
         "reason": clean(values.get("reason")), "source": clean(values.get("source") or "Customer confirmation"),
         "plan": clean(values.get("plan")) if field in MERGES else None, "after": clean(values.get("after"))}
    r = {k: v for k, v in r.items() if v is not None}
    c, t, _ = _context(ws, r)
    if not c or r.get("ticketId") and not t or bool(t) != (field in ON_TICKET):
        raise Refused("Select the current customer and ticket.")
    actor = require_action(ws, user, "merge" if field in MERGES else "work", t or c, allow_terminal=not t)
    if (t or c)["version"] != values.get("baseVersion"):
        raise Refused("The record changed. Reopen the correction form.")
    if not r["reason"] or not r["source"]:
        raise Refused("Record a reason and evidence source.")
    if any(x["status"] in WAITING and all(x.get(k) == r.get(k) for k in ("field", "customerId", "ticketId", "otherId")) for x in ws.corrections):
        raise Refused("Another correction is pending for this value. Review or reject it before resubmitting.")
    r["before"], r["after"] = _values(ws, r)
    if field in ("email", "order", "phone"):
        r[field] = r["after"]
    r.update(id="CR-" + str(ws.next_id()), baseVersion=values["baseVersion"], requestedBy=actor["name"], requestedById=actor["id"],
             createdAt=ws.now, status="Pending review", needsFinance=_touches_money(ws, r))
    r["sourceStamp"] = _record_stamp(ws, r)
    r["proposal"] = _proposal(r)
    _event(ws, r, actor, "Requested", r["reason"])
    _refer(ws, r, actor)
    return ws.corrections.add(r)


def _apply(ws, r, user):
    c, t, other = _context(ws, r)
    field, note = r["field"], f"Independent correction {r['id']} · {r['field']}"
    if field in ON_TICKET:
        if field == "order":
            t["order"] = r["after"]
        t["approvedLineId"] = r["after"] if field == "orderItem" else ""
        if not invalidate_link(ws, t, user, note):
            t.update(lastEditor=user["name"], version=t["version"] + 1)
        t.setdefault("events", []).append({"at": ws.now, "recordedAt": ws.now, "actorId": user["id"], "actor": user["name"], "type": "Protected correction",
                                           "text": note + " · please verify the current purchase."})
        return
    if field in ("email", "phone"):
        if field == "email":
            kept = [normal_email(v) for v in [*(c.get("aliases") or []), c.get("email")]]
            c["aliases"] = [v for v in dict.fromkeys(kept) if v and v != r["after"]]
        c[field] = r["after"]
        for ticket in ws.tickets.where(customerId=c["id"]):
            if ticket.get("shopifyLink") and not ticket["shopifyLink"].get("invalidatedAt"):
                invalidate_link(ws, ticket, user, note)
    elif field in MERGES:
        if field == "merge":
            other["mergedInto"] = c["id"]
            invitations.follow_merge(ws, c, user)
        else:
            joined = [ws.customers.get(i) for i in invitations.same_customer(ws, c["id"])]
            other.pop("mergedInto", None)
            invitations.follow_undo(ws, joined, user)
        other["version"] += 1
        other.setdefault("history", []).append({"at": ws.now, "actorId": user["id"], "action": note, "otherId": c["id"]})
    else:
        c["financialReference"] = r["after"]
    c["version"] += 1
    entry = {"at": ws.now, "actorId": user["id"], "action": note}
    c.setdefault("history", []).append({**entry, "otherId": other["id"]} if other else entry)


def review_correction(ws, user, correction_id, values):
    r = ws.corrections.get(correction_id)
    if not r:
        raise NotFound("Correction not found.")
    if r["status"] not in WAITING:
        raise Refused("This correction already has a final decision.")
    try:
        return _decide(ws, user, r, values)
    except Refused as refusal:
        # The attempt stays in the correction's own history even though nothing else is saved.
        reason = refusal.message

        def record(fresh):
            current = fresh.corrections.get(correction_id)
            _event(fresh, current, fresh.users.get(user["id"]) or user, "Refused", reason)
        refusal.record = record
        raise


def _decide(ws, user, r, values):
    c, t, _ = _context(ws, r)
    finance = r["status"] == "Finance verification"
    actor = require_action(ws, user, "finance" if finance else "correction", t or c, allow_terminal=True)
    note = clean(values.get("note"))
    if not note:
        raise Refused("Record a meaningful decision note.")
    if not _eligible(ws, r, actor):
        raise Denied("A different authorised reviewer is required. Changing roles cannot approve your own request.")
    if values.get("result") not in ("Approve", "Reject") or values.get("stage") != r["status"] or values.get("reviewedById") != actor["id"]:
        raise Refused("The review changed. Reopen it under your own account.")
    if values["result"] == "Approve":
        if not r.get("sourceStamp") or not r.get("reason") or not r.get("source") or r.get("proposal") != _proposal(r) or _record_stamp(ws, r) != r["sourceStamp"] or not ws.users.get(r["requestedById"]):
            raise Refused("The record or evidence changed. Reject and submit a fresh correction.")
        if finance and not _eligible(ws, r, ws.users.get(r["reviewedById"]), status="Pending review"):
            raise Refused("The first reviewer is no longer eligible. Seek a fresh review.")
        if t and any(x["status"] != "Rejected" for x in ws.refunds.where(ticketId=t["id"])):
            raise Refused("Keep this ticket linked to its original refund. Review a different purchase separately.")
        if t and any(x["status"] == "Approved" for x in ws.requests.where(ticketId=t["id"])):
            raise Refused("This ticket has an approved remedy. Preserve its original order link.")
        if t and any(ws.disputes.where(ticketId=t["id"])):
            raise Refused("This order is linked to a dispute. Reconcile the payment separately.")
        if _values(ws, r) != (r["before"], r["after"]) or r["needsFinance"] != _touches_money(ws, r):
            raise Refused("The identity, evidence or payment links changed. Request a fresh review.")
        if r["needsFinance"] and not finance:
            r.update(reviewedById=actor["id"], reviewedAt=ws.now, status="Finance verification")
            _event(ws, r, actor, "Identity checks approved", note)
            _refer(ws, r, actor)
            return r
        _apply(ws, r, actor)
    r.update(status="Approved" if values["result"] == "Approve" else "Rejected", actor=actor["name"], actorId=actor["id"], decidedAt=ws.now, note=note, ownerId="")
    if finance:
        r["financeReviewerId"] = actor["id"]
    _event(ws, r, actor, r["status"], note)
    return r
