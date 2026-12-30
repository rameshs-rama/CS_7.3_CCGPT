"""Customer questions on a ticket (reference: questions.js).

Every question is recorded on its own, including those answered straight away. A pending question
is held by one follow-up, due at the earlier of the case deadline and the promise made (MD-03).
"""
import json

from ..errors import Conflict, Denied, Refused
from ..js import ms, size, written
from .access import eligible_user, require_action
from .catalog import capture_snapshot, category_path, usable_category
from .timing import future_time

REVIEW = "__review"


def check_question_access(ws, ticket, user, version):
    current = require_action(ws, user, "work", ticket)
    if ticket.get("workerId") != current["id"]:
        raise Denied("Select Start working on this ticket first.")
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review the latest questions before saving.")
    return current


def assert_no_repeats(rows):
    """The same topic and products twice needs a confirmation that the customer asked separately."""
    seen = set()
    for row in rows:
        key = json.dumps([row.get("queryTypeId"), row.get("mainCategoryId"), row.get("childCategoryId") or "", sorted(row.get("productIds") or [])])
        if key in seen and row.get("separate") is not True:
            raise Refused("Check the repeated question and product before saving.", code="repeated_question")
        seen.add(key)


def _prepare(ws, ticket, actor, row, *, first, number, allow_review, initial, call_id, message_id):
    query_type = ws.master("Query Types").get(row.get("queryTypeId"))
    if not query_type or not query_type["active"] or query_type.get("deleted"):
        raise Refused("Select an active query type.")
    main = ws.category_nodes.get(row.get("mainCategoryId"))
    review = initial and first and allow_review and row.get("mainCategoryId") == REVIEW
    if not review and (not main or main.get("parentId") or main["queryTypeId"] != query_type["id"] or not usable_category(ws, main)):
        raise Refused("Choose a main category under this query type.")
    kids = [] if review else [n for n in ws.category_nodes.where(parentId=main["id"]) if usable_category(ws, n)]
    node = next((n for n in kids if n["id"] == row.get("childCategoryId")), None) if kids else main
    if not review and (not node or not kids and row.get("childCategoryId")):
        raise Refused("Choose a valid child category.")
    ids = list(dict.fromkeys(row.get("productIds") or []))
    products = [ws.products.get(i) for i in ids]
    if any(not p or not p["active"] or p.get("deleted") or p["brand"] not in (ticket["brand"], "Both brands") for p in products):
        raise Refused("Choose active products for this brand.")
    text = written(row.get("text"))
    if size(text) > 500:
        raise Refused("Keep the optional question under 501 characters.")
    if row.get("status") not in ("Follow-up", "Answered"):
        raise Refused("Choose a valid outcome.")
    immediate = row["status"] == "Answered"
    owner_id = actor["id"] if immediate else row.get("ownerId")
    if not eligible_user(ws, ws.users.get(owner_id), "work", ticket):
        raise Refused("Choose an eligible agent for this market.")
    question = {"id": f"{ticket['id']}-Q{number}", "type": query_type["name"], "queryTypeId": query_type["id"], "categoryId": "CAT-15" if review else node["id"],
                "category": "Needs classification" if review else category_path(ws, node), "primary": initial and first, "productIds": ids, "productNames": [p["name"] for p in products],
                "text": text, "status": row["status"], "ownerId": owner_id, "dueAt": "" if immediate else future_time(row.get("dueAt"), ws.now), "taskId": "", "createdAt": ws.now, "createdById": actor["id"],
                "answeredAt": ws.now if immediate else "", "answeredById": actor["id"] if immediate else "", "immediate": immediate,
                "origin": "Email suggestion" if message_id and row.get("origin") == "Email suggestion" else "CloudTalk" if call_id else "Manual", "sourceMessageId": message_id, "sourceCallId": call_id,
                "history": [{"at": ws.now, "actorId": actor["id"], "action": "Answered immediately" if immediate else "Follow-up requested", "reason": text}]}
    capture_snapshot(ws, question)
    return question


def check_call(ws, ticket, user, call_id):
    call = ws.calls.get(call_id)
    if not call or call.get("ticketId") != ticket["id"] or call.get("agentUserId") != user["id"]:
        raise Refused("Check the linked call before continuing.")


def prepare_questions(ws, ticket, user, rows, *, allow_review=False, initial=False, call_id="", message_id=""):
    """Validate every question before anything is saved."""
    actor = require_action(ws, user, "work", ticket)
    if not rows:
        raise Refused("Add at least one question.")
    if call_id:
        check_call(ws, ticket, actor, call_id)
    prepared, held = [], len(ticket.get("questions") or [])
    for index, row in enumerate(rows):
        number = held + index + 1
        try:
            prepared.append(_prepare(ws, ticket, actor, row, first=index == 0, number=number, allow_review=allow_review, initial=initial, call_id=call_id, message_id=message_id))
        except Refused as error:
            raise Refused(f"Question {number} · {error.message}", details={"question": index}) from error
    return prepared


def record_questions(ticket, prepared, book):
    """Add the questions and one follow-up for each pending answer."""
    ticket["contactId"] = ticket.get("contactId") or ticket["id"]
    questions = ticket.setdefault("questions", [])
    for q in prepared:
        questions.append(q)
        if q["status"] == "Answered":
            continue
        # The earlier deadline stands even when a late ticket arrives with a new promise.
        q["questionDueAt"] = q["dueAt"]
        if ms(ticket.get("resolutionDue")) is not None:
            q["caseDueAt"] = ticket["resolutionDue"]
            if ms(q["caseDueAt"]) < ms(q["dueAt"]):
                q["dueAt"] = q["caseDueAt"]
            if ms(q["dueAt"]) < ms(q["createdAt"]) < ms(q["questionDueAt"]):
                q["recoveryDueAt"] = q["questionDueAt"]
        task = book.create(ticket_id=ticket["id"], source_id=q["id"], title=f"Answer Q{len(questions)} · {q['category'].split(' > ')[-1]}", owner_id=q["ownerId"], due_at=q["dueAt"], created_at=q["createdAt"])
        task.update(questionId=q["id"], questionDueAt=q["questionDueAt"], caseDueAt=q.get("caseDueAt") or "", recoveryDueAt=q.get("recoveryDueAt") or "")
        q["taskId"] = task["id"]
        if task.get("firstMissedAt"):
            task["remindAt"] = q["createdAt"]
            book.event(task, "Overdue on entry · owner alerted", ownerId=q["ownerId"], deadline=task["firstMissedAt"], questionDueAt=q["questionDueAt"], recoveryDueAt=q.get("recoveryDueAt") or "")
    book.sync(ticket["id"])


def recorded_summary(questions):
    return " | ".join(f"{q['id']} · {q['category']} · {'Answered immediately' if q['immediate'] else 'Follow-up ' + q['taskId']}" for q in questions)


def update_primary_question(ws, ticket, before, reason, actor_id):
    """Keep the first question in step with a corrected ticket classification."""
    q = next((x for x in ticket.get("questions") or [] if x.get("primary")), None)
    if not q:
        return
    prior = {"categoryId": q["categoryId"], "productIds": list(q["productIds"]), "category": q["category"]}
    names = dict(zip(q["productIds"], q["productNames"]))
    others = [i for i in q["productIds"] if i not in (before.get("productId"), ticket.get("productId"))]
    lead = [ticket["productId"]] if ticket.get("productId") else []
    q.update(category=ticket["category"], categoryId=ticket["categoryId"], type=ticket["type"], queryTypeId=ticket["queryTypeId"], productIds=lead + others, productNames=([ticket["product"]] if lead else []) + [names[i] for i in others])
    q["history"].append({"at": ws.now, "actorId": actor_id, "action": "Primary classification corrected", "reason": reason, "before": prior,
                         "after": {"categoryId": q["categoryId"], "category": q["category"], "productIds": list(q["productIds"])}})
    task = ws.tasks.get(q["taskId"])
    if task and task["status"] == "open":
        task["title"] = "Answer Q1 · " + q["category"].split(" > ")[-1]


def check_link(ws, ticket, user, related_id, version):
    if not related_id:
        return None
    parent = ws.tickets.get(related_id)
    if not parent or parent["customerId"] != ticket["customerId"] or parent["country"] != ticket["country"] or parent.get("test"):
        raise Refused("Linked tickets must be for the same customer and market. Return to the original ticket.")
    check_question_access(ws, parent, user, version)
    return parent


def link_tickets(parent, ticket):
    ticket["contactId"] = parent["contactId"] = parent.get("contactId") or parent["id"]
    parent["relatedTicketIds"] = list(dict.fromkeys([*(parent.get("relatedTicketIds") or []), ticket["id"]]))
    ticket["relatedTicketIds"] = [parent["id"]]


def pending_question(ws, task):
    """The question behind a follow-up, or None for other work."""
    if not task.get("questionId"):
        return None, None
    ticket = ws.tickets.get(task["ticketId"])
    question = next((q for q in (ticket or {}).get("questions") or [] if q["id"] == task["questionId"]), None)
    if not question or question.get("taskId") != task["id"] or question["status"] != "Follow-up":
        raise Refused("Check the question and linked follow-up before continuing.")
    return ticket, question


def question_revised(ws, task, actor, owner_id, due_at, reason):
    ticket, question = pending_question(ws, task)
    if not question:
        return
    require_action(ws, actor, "work", ticket)
    if not eligible_user(ws, ws.users.get(owner_id), "work", ticket):
        raise Refused("Choose an eligible agent for this market.")
    question["history"].append({"at": ws.now, "actorId": actor["id"], "action": "Follow-up changed", "reason": reason, "before": {"ownerId": question["ownerId"], "dueAt": question["dueAt"]}, "after": {"ownerId": owner_id, "dueAt": due_at}})
    question.update(ownerId=owner_id, dueAt=due_at)


def question_answered(ws, task, actor, reason, status, at):
    ticket, question = pending_question(ws, task)
    if not question:
        return
    check_question_access(ws, ticket, actor, ticket["version"])
    if question["categoryId"] == "CAT-15":
        raise Refused("Ask a manager to classify this question first.")
    if status != "completed" or not written(reason):
        raise Refused("Record the answer before finishing this question.")
    question.update(status="Answered", answeredAt=at, answeredById=actor["id"])
    question["history"].append({"at": at, "actorId": actor["id"], "action": "Answered", "reason": reason})
