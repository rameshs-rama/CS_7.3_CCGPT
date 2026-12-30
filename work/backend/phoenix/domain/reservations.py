"""Which purchased unit a replacement uses, across every ticket (reference: replacement-controls.js, MD-01, MD-02).

Reservations live on the requests themselves. Every submission, approval and dispatch reads them
again inside a serialisable transaction, so two people can never take the same unit.
"""
from ..errors import Conflict, Refused
from ..js import written
from .access import eligible_user, exception_askers, manager_may_decide, same_person
from .config import STORE_BY_COUNTRY
from .orders import order_reference, requests_on_order, verified_context
from .revisions import under_review
from .service import _known_elsewhere, service_text, whole

REPEAT_REASONS = ("Defective replacement", "Lost shipment", "Incorrect product", "Other verified exception")
OTHER_UNIT = "Different purchased unit"
LINK_EXISTING = "Duplicate contact · link existing request"
TOO_MANY = "Replacement quantity exceeds the verified purchased quantity."
NOT_COUNTED = "More items would go out than come back, and no verified order shows how many were bought. Verify the Shopify order on this ticket or send no more than the items expected back."
ONE_ONLY = "No verified order shows how many were bought. Verify the Shopify order on this ticket or send one unit."
USED_BEFORE = "Units sent on this order before it was verified use up the verified purchase. Check the earlier replacement."
REPEAT_TOO_MANY = "A repeat replacement may not send more units than come back with it."
QUEUE = {"id": "system", "name": "Manager queue", "roles": []}


def replacement_event(ws, request, user, action, detail=""):
    country = (request.get("orderSnapshot") or {}).get("country")
    request.setdefault("history", []).append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "roles": list(user["roles"]), "action": action, "detail": detail,
                                              "requestId": request["id"], "revision": request["revision"], **({"country": country} if country else {})})


def independent_managers(ws, ticket, askers):
    """Managers who may decide this market and did not ask for it themselves, under any account."""
    return [u for u in ws.users if eligible_user(ws, u, "read", ticket) and manager_may_decide(u, ticket) and not any(same_person(ws, asker, u["id"]) for asker in askers)]


def route_no_return(ws, ticket, request, owner_id):
    """Send an exception to an independent manager. With nobody available it waits in the escalation queue."""
    requester = ws.users.get(request["requesterId"])
    if not requester:
        raise Refused("Record a named staff requester before routing.")
    pool = independent_managers(ws, ticket, exception_askers(ws, request))
    owner = next((u for u in pool if u["id"] == owner_id), None)
    if pool and not owner:
        raise Refused("Choose a different eligible decision owner for the exception.")
    request["escalatedAt"] = None if pool else ws.now
    request["approverId"] = request["ownerId"] = owner["id"] if owner else ""
    request["owner"] = owner["name"] if owner else "Escalated · independent reviewer needed"
    replacement_event(ws, request, requester, "Independent review requested" if pool else "Escalated for independent review", request["owner"])
    return request["ownerId"]


def _market(record):
    return record.get("storeId") or (STORE_BY_COUNTRY.get(record.get("country")) or {}).get("id") or record.get("country")


def _identity(ws, request):
    return request.get("orderSnapshot") or ws.tickets.get(request["ticketId"]) or {}


def _order_of(record):
    return record.get("order") or (record.get("shopifyLink") or {}).get("orderName")


def _active(ws, q):
    if q["kind"] != "Replacement":
        return False
    if q.get("shipment"):
        return True
    if q.get("supersededBy"):
        return q["status"] == "Approved" and under_review(ws, q)  # it returns to force if the change is rejected, so it keeps its units
    return q["status"] == "Approved" or not q.get("final") and q["status"] != "Rejected"


def _replaced_by(ws, request):
    """Earlier revisions this request stands in for. A shipped one is never ignored."""
    ids, parent = {request.get("id")}, request.get("previousId")
    while parent and parent not in ids:
        older = ws.requests.get(parent)
        if not older or older.get("shipment") or older["ticketId"] != request["ticketId"]:
            break
        ids.add(parent)
        parent = older.get("previousId")
    return ids


def prior_replacements(ws, ticket, request=None):
    """Active requests and past shipments for the same store and order, whichever ticket they are on."""
    request = request or {}
    ignored, reference, linked = _replaced_by(ws, request), order_reference(_order_of(ticket)), (ticket.get("shopifyLink") or {}).get("orderId")
    if not reference and not linked:
        return []
    found = []
    for q in requests_on_order(ws, reference, linked):
        if not _active(ws, q) or q["id"] == request.get("id") or not q.get("shipment") and q["id"] in ignored:
            continue
        x = _identity(ws, q)
        if _market(x) == _market(ticket) and x.get("brand") == ticket.get("brand") and (x.get("orderId") and x["orderId"] == linked or reference and order_reference(_order_of(x)) == reference):
            found.append(q)
    return found


def own_priors(ws, ticket, request=None):
    """The ones a screen may show and link: made for this same customer record."""
    return [q for q in prior_replacements(ws, ticket, request) if (q.get("orderSnapshot") or {}).get("customerId") == ticket["customerId"]]


def _affected(ticket, request):
    if request.get("itemLines"):
        return request["itemLines"]
    out = request.get("replacementLines") or []
    # A kit can hold several products for one faulty purchased item.
    product_id = ticket.get("productId") or (ticket.get("shopifyLink") or {}).get("portalProductId") or (request.get("affectedProduct") or {}).get("productId")
    if not product_id:
        return out
    line = next((i for i in out if i["productId"] == product_id), None)
    return [{"productId": product_id, "expected": line["expected"] if line and line["expected"] else max([1, *(i["expected"] for i in out)])}]


def _claims(ws, request):
    return request.get("allocation") or [{"productId": x["productId"], "units": list(range(1, x["expected"] + 1))} for x in _affected(ws.tickets.get(request["ticketId"]) or {}, request)]


def _purchased_lines(source, ticket, product_id):
    return [x for x in (source["order"] or {}).get("lines") or [] if x.get("eligible") and x.get("brand") == ticket["brand"] and x.get("portalProductId") == product_id]


def _purchased_line(source, ticket, product_id):
    matches = _purchased_lines(source, ticket, product_id)
    return matches[0] if len(matches) == 1 else next((x for x in matches if x["id"] == (source["link"] or {}).get("lineId")), None)


def _source_lines(ws, ticket, request):
    source = verified_context(ws, ticket)
    if not source["valid"] and (ticket.get("shopifyLink") or _known_elsewhere(ws, ticket, order_reference(_order_of(ticket)))):
        raise Refused("Verify the Shopify order and affected line on this ticket before reserving a replacement.")
    rows = []
    for item in _affected(ticket, request):
        quantity = whole(item["expected"], 999)
        if quantity is None:
            raise Refused("Check the replacement quantity.")
        line = _purchased_line(source, ticket, item["productId"])
        if source["valid"] and not line:
            raise Refused("Verify the affected product against one purchased order line before continuing.")
        if line and (whole(line.get("quantity")) is None or line["quantity"] < quantity):
            raise Refused(TOO_MANY)
        rows.append({"productId": item["productId"], "lineId": line["id"] if line else "", "quantity": quantity, "purchased": line["quantity"] if line else None})
    _cover_outgoing(rows, request, lambda product_id: _purchased_lines(source, ticket, product_id))
    return rows


def _cover_outgoing(rows, request, bought):
    """No more units may go out than were bought, whichever products they are: of the returned items, or without a return of the affected product and of each other purchased product that is sent.
    Units sent beyond those coming back are reserved too, so a second request cannot send them again."""
    sent, returned = {}, bool(request.get("itemLines"))
    for i in request.get("replacementLines") or []:
        sent[i["productId"]] = sent.get(i["productId"], 0) + i["expected"]
    if not returned and not all(x["purchased"] for x in rows) and sum(sent.values()) > 1:
        raise Refused(ONE_ONLY)
    extra = sum(sent.values()) - sum(x["quantity"] for x in rows)
    for product_id in sent if not returned else ():
        wanted = sent[product_id] if product_id not in {x["productId"] for x in rows} else 0
        for line in bought(product_id) if wanted else ():  # one product can be bought on several order lines
            more = max(0, min(extra, wanted, whole(line.get("quantity")) or 0))
            if more:
                rows.append({"productId": product_id, "lineId": line["id"], "quantity": more, "purchased": line["quantity"]})
                extra, wanted = extra - more, wanted - more
    for wanted in (lambda x: sent.get(x["productId"], 0) - x["quantity"], lambda x: extra):  # first of the product that is sent, then of the others
        for row in rows:
            more = max(0, min(extra, wanted(row), (row["purchased"] or 0) - row["quantity"]))
            row["quantity"] += more
            extra -= more
    if extra > 0:
        raise Refused(TOO_MANY if all(x["purchased"] for x in rows) else NOT_COUNTED)


def _same_line(a, b):
    return a["productId"] == b["productId"] and (not a.get("lineId") or not b.get("lineId") or a["lineId"] == b["lineId"])


def replacement_plan(ws, ticket, request, reason="", evidence="", prior_request_id=""):
    """The purchased units this request reserves, or why it cannot have them."""
    lines = _source_lines(ws, ticket, request)
    if not lines:
        raise Refused("Select a replacement product.")
    place = ws.requests.place(request)
    later = lambda q: place is not None and (ws.requests.place(q) or float("inf")) > place  # noqa: E731
    # A later request that has not shipped cannot take an earlier reservation away.
    prior = [q for q in prior_replacements(ws, ticket, request) if q.get("shipment") or not later(q)]
    reason, proof, matched, allocation = written(reason), service_text(evidence), False, []
    for line in lines:
        reserved = next((c for c in request.get("allocation") or [] if _same_line(line, c)), None)
        held = []
        for q in prior:
            for claim in _claims(ws, q):
                # Later shipments on a verified, different purchased unit can complete first.
                apart = reserved and line["lineId"] and line["purchased"] and claim.get("lineId") == line["lineId"] and later(q) and not set(claim["units"]) & set(reserved["units"])
                shared = not line["purchased"] and not request.get("itemLines") and not q.get("itemLines")  # without a verified order all requests share one unit
                if (_same_line(line, claim) or shared) and not apart:
                    held.append({"units": claim["units"], "request": q})
        if not held and not (reserved and reason == OTHER_UNIT):
            allocation.append({**line, "units": list(range(1, line["quantity"] + 1))})
            continue
        matched = True
        allocation.append({**line, "units": _repeat_units(ws, ticket, line, reserved, held, reason, proof, prior_request_id)})
    repeat = {"reason": reason, "proof": proof} if matched else None
    if not repeat or reason == OTHER_UNIT:
        _count_unplaced(ws, ticket, prior, allocation)
    if repeat and reason != OTHER_UNIT and request.get("itemLines") and sum(x["quantity"] for x in lines) > sum(x["expected"] for x in request["itemLines"]):
        raise Refused(REPEAT_TOO_MANY)
    if repeat and reason != OTHER_UNIT:
        first = next(q for q in prior if q["id"] == prior_request_id)
        repeat.update(priorRequestId=first["id"], priorShipment=first["shipment"]["reference"])
    return {"allocation": allocation, "repeat": repeat}


def _count_unplaced(ws, ticket, prior, allocation):
    """A unit sent without a return before the order was verified, as a product that is not on it, still counts against the purchase."""
    bought = {x["id"]: x for x in (verified_context(ws, ticket)["order"] or {}).get("lines") or [] if x.get("eligible") and x.get("brand") == ticket["brand"] and x.get("portalProductId") and whole(x.get("quantity"))}
    line_of = {x["portalProductId"]: x["id"] for x in reversed(list(bought.values()))}
    unplaced, taken = 0, {(x["lineId"], n) for x in allocation for n in x["units"]}
    for q in prior:
        again = (q.get("repeat") or {}).get("reason") not in (None, OTHER_UNIT)
        for claim in _claims(ws, q):
            line_id = claim.get("lineId") or line_of.get(claim["productId"])
            if line_id:
                taken |= {(line_id, n) for n in claim["units"]}
            elif not again and not q.get("itemLines"):
                unplaced += len(claim["units"])
    if bought and unplaced and len(taken) + unplaced > sum(x["quantity"] for x in bought.values()):
        raise Refused(USED_BEFORE)


def _repeat_units(ws, ticket, line, reserved, held, reason, proof, prior_request_id):
    if any(_identity(ws, x["request"]).get("customerId") != ticket["customerId"] for x in held):
        raise Refused("Another customer record has this order. Recheck the purchase identity with a manager.")
    if not reason or reason == LINK_EXISTING:
        raise Conflict("Existing replacement found. Link the duplicate contact or select a verified exception.", code="existing_replacement")
    if not proof:
        raise Refused("Record the evidence reference for this unit or repeat shipment.")
    if reason == OTHER_UNIT:
        if not line["purchased"]:
            raise Refused("Verify the Shopify purchase quantity before selecting a different unit.")
        busy = {n for x in held for n in x["units"]}
        kept = (reserved or {}).get("units") or []
        if reserved and len(kept) == line["quantity"] == len(set(kept)) and all(0 < n <= line["purchased"] and n not in busy for n in kept):
            return list(kept)
        free = [n for n in range(1, line["purchased"] + 1) if n not in busy][:line["quantity"]]
        if len(free) < line["quantity"]:
            raise Refused("No further unreserved units on the verified purchase. Check the existing replacement.")
        return free
    if reason not in REPEAT_REASONS:
        raise Refused("Select a recognised repeat reason.")
    original = next((x for x in held if x["request"]["id"] == prior_request_id and x["request"].get("shipment")), None)
    if not original or line["quantity"] > len(original["units"]):
        raise Refused("Choose the matching earlier shipment and check the quantity.")
    units = original["units"][:line["quantity"]]
    for x in held:
        q = x["request"]
        if q["id"] != original["request"]["id"] and set(x["units"]) & set(units) and (not q.get("shipment") or (q.get("repeat") or {}).get("priorRequestId") == original["request"]["id"]):
            raise Conflict("A repeat already exists. Review the current request or latest shipment first.", code="existing_replacement")
    return units


def _still_covered(request, kept, now):
    """Without a return, another product's purchased quantity may change while the units reserved from it are still covered."""
    if kept == now or request.get("itemLines") or len(kept) != len(now) or kept[0] != now[0]:
        return kept == now
    return all({**a, "purchased": b["purchased"]} == b and max(b["units"]) <= b["purchased"] for a, b in zip(kept[1:], now[1:]))


def reservation_issue(ws, request):
    """Why the reserved units no longer stand, or an empty text. Checked at approval and again at dispatch."""
    if request["kind"] != "Replacement":
        return ""
    ticket, repeat = ws.tickets.get(request["ticketId"]), request.get("repeat") or {}
    if not ticket:
        return "The associated ticket is missing."
    try:
        plan = replacement_plan(ws, ticket, request, repeat.get("reason"), repeat.get("proof"), repeat.get("priorRequestId"))
    except Refused as error:
        return error.message
    if request.get("allocation") and not _still_covered(request, request["allocation"], plan["allocation"]):
        return "The reserved units changed. Review the current purchase and submit a fresh request."
    if plan["repeat"] != request.get("repeat"):
        return "The prior shipment changed. Check the latest replacement history."
    return ""


def link_duplicate(ws, ticket, request_id, user):
    """The same fault reported again: join the existing request. Nothing extra is requested or sent."""
    existing = next((q for q in prior_replacements(ws, ticket) if q["id"] == request_id), None)
    if not existing or _identity(ws, existing).get("customerId") != ticket["customerId"]:
        raise Refused("Check the existing request and customer identity again.")
    if not any(x["ticketId"] == ticket["id"] for x in existing.get("linkedContacts") or []):
        existing.setdefault("linkedContacts", []).append({"ticketId": ticket["id"], "at": ws.now, "actorId": user["id"]})
        replacement_event(ws, existing, user, "Duplicate contact linked", ticket["id"])
    return existing
