"""Recording a new customer issue (reference: portal.js newQuery, manual-intake.js).

One contact becomes one ticket with every question, follow-up and reply evidence saved together.
A serious report in the details or notes is held for a manager whatever topic was chosen.
"""
import re

from ..errors import Refused
from ..js import from_ms, future, ist_local, ms, written
from .access import has_grant, manager_may_decide, require_action
from .calls import call_channel, check_intake
from .catalog import capacity_choices, capture_snapshot, category_path, usable_category
from .concerns import hold_safety
from .config import BRAND
from .corrections import clean_order
from .customers import find_customer
from .markets import market_paused, market_row, route_contact
from .questions import REVIEW, assert_no_repeats, check_link, link_tickets, prepare_questions, record_questions, recorded_summary
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import historical_proof, ist_input, outside_proof

CASE_HOURS = 72
_EMAIL = re.compile(r"e-?mail", re.I)


def email_intake(ticket):
    """A manual email has no provider receipt, so an answer needs its own evidence."""
    return ticket.get("channelId") == "QUE-1" or bool(_EMAIL.fullmatch(ticket.get("channel") or ""))


def attach_proof(ticket, prepared, proof, user, now):
    """One verified reference covers the questions answered in the same reply."""
    answered = [q for q in prepared if q["immediate"]]
    if not answered or not email_intake(ticket):
        return
    proof = proof or {}
    if not written(proof.get("reference")):
        raise Refused("Enter the reply reference for the answered questions or select Follow-up.")
    at = ist_local(now) if proof.get("at") is None else proof["at"]  # an untouched time means now
    checked = historical_proof(ticket, proof.get("historicalReason"), outside_proof({"reference": proof["reference"], "contactAt": at, "channel": proof.get("channel"), "confirmed": True}, ticket["received"], now), "Immediate reply recorded")
    for q in answered:
        q["answeredAt"] = checked["at"]
        entry = {"action": "Outside answer recorded", "actorId": user["id"], "at": now, "reason": " · ".join(x for x in (checked["channel"], checked["at"], checked["reference"], checked.get("historicalReason")) if x)}
        if checked.get("historicalReason"):
            entry["historicalReason"] = checked["historicalReason"]
        q["history"].append(entry)


def classification_owner(ws, country):
    """The manager asked to classify an unclear issue. The Head of CS comes first."""
    able = [u for u in ws.users if manager_may_decide(u, {"country": country}) and has_grant(ws, u, "read") and has_grant(ws, u, "work")]
    return next(iter(sorted(able, key=lambda u: "head" not in u["roles"])), None)


def _received(value, now):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", value or "", re.ASCII):
        raise Refused("Enter a valid received time in IST.")
    at = ist_input(value)
    if at is None:
        raise Refused("Choose a valid calendar date.")
    if at > ms(now):
        raise Refused("Received time cannot be in the future.")
    return at


def record_contact(ws, user, values):
    customer = find_customer(ws, values.get("customerId"))
    country = customer["country"]
    require_action(ws, user, "work", {"country": country})
    market = market_row(ws, country)
    call = check_intake(ws, values["fromCallId"], user, customer) if values.get("fromCallId") else None
    if call and (call_channel(ws) or {"id": None})["id"] != values.get("channelId"):
        raise Refused("Use the active call channel for an incoming call. Review the call before starting a separate enquiry.")
    order = clean_order(values.get("order"))
    if values.get("order") and not order:  # spaces alone are an entry too: the agent is told
        raise Refused("Enter an order number or clear the field.")
    if not market or not (market["active"] or market.get("routing")):
        raise Refused("This customer country is archived. Ask an administrator to restore it before creating a new query.")
    query_type = ws.master("Query Types").get(values.get("queryTypeId"))
    if not query_type or not query_type["active"]:
        raise Refused("Select an active query type.")
    channel = ws.master("Query Channels").get(values.get("channelId"))
    if not channel or not channel["active"]:
        raise Refused("Select an active query channel. Ask an administrator to restore a channel if none is available.")
    product = ws.products.get(values.get("productId")) if values.get("productId") else None
    if values.get("productId") and not product:
        raise Refused("Select an existing approved product.")
    capacity = (product or {}).get("capacity") or values.get("capacity") or "Not applicable"
    if not (product or {}).get("capacity") and capacity not in capacity_choices(ws):
        raise Refused("Select an active capacity.")
    unknown = values.get("mainCategoryId") == REVIEW
    root = None if unknown else ws.category_nodes.get(values.get("mainCategoryId"))
    if not unknown and (not root or root.get("parentId") or root["queryTypeId"] != query_type["id"] or not usable_category(ws, root)):
        raise Refused("Select an active main category.")
    kids = [n for n in ws.category_nodes.where(parentId=root["id"]) if usable_category(ws, n)] if root else []
    child = next((n for n in kids if n["id"] == values.get("childCategoryId")), None)
    if kids and not child:
        raise Refused("Select an active child category.")
    if product and (not product["active"] or product.get("deleted") or product["brand"] not in (BRAND, "Both brands")):
        raise Refused("Select an active product for this brand.")
    received_ms = _received(values.get("received"), ws.now)
    received = values["received"] + "+05:30"

    node = child or root
    category = category_path(ws, node) if node else "Needs classification"
    subject = node["name"] + (" · " + product["name"] if product else "") if node else f"New {query_type['name'].lower()} · classification needed"
    manager = classification_owner(ws, country) if unknown else None
    if unknown and not manager:
        raise Refused("No eligible classification manager is available. Ask Super Admin to assign one before saving.")

    number = ws.next_id()
    context = {"id": f"DEMO-{number}", "customerId": customer["id"], "brand": BRAND, "country": country}
    parent = check_link(ws, context, user, values.get("relatedId"), values.get("relatedVersion"))
    rows = [dict(r) for r in values.get("questions") or []]
    if not rows:
        raise Refused("Add at least one question.")
    # The main form decides the first question, so the two can never disagree.
    lead = [product["id"]] if product else []
    rows[0].update(queryTypeId=query_type["id"], mainCategoryId=values.get("mainCategoryId"), childCategoryId=child["id"] if child else "", productIds=list(dict.fromkeys([*lead, *(rows[0].get("productIds") or [])])))
    assert_no_repeats(rows)
    questions = prepare_questions(ws, context, user, rows, allow_review=unknown, initial=True)
    attach_proof({"channel": channel["name"], "channelId": channel["id"], "created": ws.now, "received": received}, questions, values.get("proof"), user, ws.now)

    description = values.get("description") or ""
    ticket = {**context, "channel": channel["name"], "channelId": channel["id"], "order": order, "type": query_type["name"], "queryTypeId": query_type["id"], "category": category, "categoryId": node["id"] if node else "CAT-15",
              "productId": product["id"] if product else "", "product": product["name"] if product else "", "sku": product["sku"] if product else "", "capacity": capacity, "subject": subject, "description": description,
              "created": ws.now, "received": received, "recorded": ws.now, "creator": user["name"], "lastEditor": user["name"], "status": "Open", "owner": user["name"], "ownerId": user["id"], "worker": "", "workerId": "", "version": 1,
              "nextAction": "Classify customer issue" if unknown else "Review customer issue", "taskOwner": manager["name"] if manager else user["name"], "due": future(24, from_ms(received_ms)), "resolutionDue": future(CASE_HOURS, from_ms(received_ms)),
              "slaBasis": "Customer receipt · 72 hours", "resolvedAt": None, "events": [], "evidence": [], "test": False}
    if call:
        ticket["pendingCallId"] = call["id"]  # held until the caller is verified and the call is linked
    classify_by = ticket["due"]
    ticket_log(ws, ticket, user, "Created", "Customer history checked. Issue recorded using approved selections.")
    capture_snapshot(ws, ticket)
    ws.tickets.add(ticket, front=number)
    book = TaskBook(ws, user)
    if unknown:
        book.create(ticket_id=ticket["id"], step="classification", title="Classify customer issue", owner_id=manager["id"], due_at=classify_by)
    record_questions(ticket, questions, book)
    ticket_log(ws, ticket, user, "Questions recorded", recorded_summary(questions))
    if market_paused(ws, country):
        route_contact(ws, ticket, None, user, created=True)
    hold_safety(ws, ticket, user, " ".join(x for x in (description, *(q["text"] for q in questions)) if x))
    if parent:
        link_tickets(parent, ticket)
        ticket_log(ws, parent, user, "Ticket linked", f"{ticket['id']} · Separate order or service issue.")
        ticket_log(ws, ticket, user, "Ticket linked", f"{parent['id']} · Same customer conversation, independent service checks.")
    return ticket
