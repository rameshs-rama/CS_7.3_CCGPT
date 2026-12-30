"""Correcting what a ticket is about (reference: cs-records.js classifyTicketRecord)."""
import copy

from ..errors import Conflict, Denied, Refused
from ..js import future, written
from .access import eligible_user, has_grant, manager_may_decide, terminal
from .catalog import capture_snapshot, category_path, usable_category
from .orders import invalidate_link
from .questions import update_primary_question
from .tasks import TaskBook
from .tickets import ticket_log

FIELDS = ("type", "queryTypeId", "category", "categoryId", "productId", "product", "sku", "capacity")
REQUIRED = "Classify the ticket using Edit classification before completing this action. A customer update does not classify the issue."


def needs_classification(ticket):
    return bool(ticket) and (ticket.get("categoryId") == "CAT-15" or ticket.get("category") == "Needs classification")


def classification_task(task):
    return bool(task) and (task.get("step") == "classification" or task.get("title") == "Classify customer issue")


def completion_issue(task, ticket):
    """Telling the customer something does not decide what the ticket is about."""
    return REQUIRED if classification_task(task) and needs_classification(ticket) else ""


def may_classify(ws, user, ticket):
    return manager_may_decide(user, ticket) and has_grant(ws, user, "read") and has_grant(ws, user, "work")


def classify(ws, ticket, user, *, version, reason, query_type_id, main_category_id, child_category_id=None, product_id=None):
    if not may_classify(ws, user, ticket):
        raise Denied("A Country Manager for this market, Head of CS or Super Admin with ticket access must classify this ticket.")
    if (ticket.get("email") or {}).get("initialClassification"):
        raise Refused("Use Review email questions before correcting this ticket’s classification.")
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Reopen classification and review the latest values.")
    reason = written(reason)
    if not reason:
        raise Refused("Record why the classification is changing.")
    query = ws.master("Query Types").get(query_type_id)
    if not query or not query["active"]:
        raise Refused("Select an active query type.")
    main = ws.category_nodes.get(main_category_id)
    if not main or main.get("parentId") or main["queryTypeId"] != query["id"] or not usable_category(ws, main):
        raise Refused("Select an active main category for this query type.")
    children = [n for n in ws.category_nodes.where(parentId=main["id"]) if usable_category(ws, n)]
    node = next((n for n in children if n["id"] == child_category_id), None) if children else main
    if not node:
        raise Refused("Select an active child category for this main category.")
    product_id = product_id or ""
    product, changed = ws.products.get(product_id), product_id != (ticket.get("productId") or "")
    if changed and product_id and (not product or product.get("deleted") or not product["active"] or product["brand"] not in (ticket["brand"], "Both brands")):
        raise Refused("Select an active product for this brand.")
    if changed and any(r["status"] == "Approved" for r in ws.requests.where(ticketId=ticket["id"])):
        raise Refused("Keep the ticket product linked to its approved service scope. Review the service request before changing the affected product.")
    before = {k: ticket.get(k) or "" for k in FIELDS}
    shown = lambda key, name: ((product or {}).get(name) or "") if changed else before[key]  # noqa: E731
    after = {"type": query["name"], "queryTypeId": query["id"], "category": category_path(ws, node), "categoryId": node["id"], "productId": product_id, "product": shown("product", "name"), "sku": shown("sku", "sku"), "capacity": shown("capacity", "capacity")}
    if before == after:
        raise Refused("Select a changed classification or product before saving.")
    unknown, before_snapshot = needs_classification(ticket), copy.deepcopy(capture_snapshot(ws, ticket, legacy=True))
    ticket.update(after)
    if changed and ticket.get("shopifyLink"):
        invalidate_link(ws, ticket, user, "Affected product changed through approved classification: " + reason)
    after_snapshot = copy.deepcopy(capture_snapshot(ws, ticket, replace=True))
    if unknown:
        ticket["subject"] = node["name"] + (" · " + product["name"] if product else "")
    change = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "reason": reason, "before": before, "after": after, "beforeSnapshot": before_snapshot, "afterSnapshot": after_snapshot}
    ticket.setdefault("classificationHistory", []).append(change)
    update_primary_question(ws, ticket, before, reason, user["id"])
    book = TaskBook(ws, user)
    for task in book.open(ticket["id"]):
        if classification_task(task):
            book.finish(task, f"Classified as {ticket['category']}. {reason}")
    ticket_log(ws, ticket, user, "Classification changed", f"{before['category'] or 'Not recorded'} → {after['category']}; product {before['sku'] or 'Not recorded'} → {after['sku'] or 'Not recorded'}. {reason}")
    if not terminal(ticket) and not ticket.get("questions") and not book.open(ticket["id"]):
        # Something must still bring a colleague back to the customer.
        able = [u for u in ws.users if eligible_user(ws, u, "work", ticket)]
        owner = next((u for wanted in (ticket.get("ownerId"), user["id"]) for u in able if u["id"] == wanted), able[0] if able else None)
        if owner:
            book.create(ticket_id=ticket["id"], source_id=f"CLASSIFIED-{ws.next_id('record')}", title="Review customer issue", owner_id=owner["id"], due_at=future(24, ws.now))
    return change
