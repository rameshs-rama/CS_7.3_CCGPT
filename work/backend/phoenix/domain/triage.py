"""Safety and payment referrals (reference: triage.js, MD-06, MD-07).

A customer's report is evidence of a report, never of a provider dispute, and no system action
ever declares a cause. Finance checks payment reports separately from the safety decision.
"""
from ..js import future, ms
from .access import eligible_user, person_id, terminal
from .markets import service_log
from .payments import order_of, same_payment
from .signals import safety_evidence
from .tasks import TaskBook

OUTCOME_DUE, OUTCOME_RECORDED, MANAGER_REVIEW = "Customer outcome due", "Outcome recorded", "Manager review"


def reference_of(message):
    return message.get("key") or message["id"]


def reopen_ticket(ticket):
    if not terminal(ticket):
        return False
    if ticket.get("resolvedAt"):
        ticket["previousResolutions"] = [*(ticket.get("previousResolutions") or []), ticket["resolvedAt"]]
    ticket["resolvedAt"] = None
    return True


def keep_urgent_open(ws, ticket, user):
    ticket["priority"] = "High"
    if reopen_ticket(ticket):
        ticket["status"] = "Open"
        service_log(ws, ticket, user, "Urgent case reopened", "Previous resolution retained. New customer evidence needs review.")


def safety_record(ws, ticket, message, user, task):
    keep_urgent_open(ws, ticket, user)
    detail = {**safety_evidence(ticket, message), "evidenceId": reference_of(message), "triageStatus": MANAGER_REVIEW}
    message["escalation"].update(detail)
    task["safetyReview"] = {**detail, "raisedBy": user["id"], "at": ws.now}


def safety_decision(task, message):
    if not task.get("safetyReview"):
        return
    escalation = message["escalation"]
    escalation["triageStatus"] = OUTCOME_DUE
    task["safetyReview"].update({k: escalation[k] for k in ("decision", "reason", "reviewedAt", "reviewedBy")}, triageStatus=OUTCOME_DUE)


def safety_outcome(ws, message, proof):
    """What the customer was actually told, after the manager's decision."""
    escalation = (message or {}).get("escalation") or {}
    if escalation.get("kind") != "Safety" or not escalation.get("reviewedBy"):
        return
    task = ws.tasks.get(escalation["taskId"])
    if not task or not task.get("safetyReview"):
        return
    escalation["triageStatus"] = OUTCOME_RECORDED
    task["safetyReview"].update(triageStatus=OUTCOME_RECORDED, customerOutcome={
        "actorId": proof["actorId"], "at": proof["at"], "recordedAt": proof.get("recordedAt") or proof["at"], "channel": proof.get("channel") or "Email", "reference": proof.get("reference") or proof.get("id")})


def open_payment_reviews(ws):
    return ws.tasks.where(step="verify-payment", status="open")


def may_verify(ws, task, user):
    """An authorised Finance reviewer who neither owns nor decided the related safety case."""
    actor, review = ws.users.get((user or {}).get("id")), task["paymentReview"]
    if not actor or not all(ws.tickets.get(i) and eligible_user(ws, actor, "dispute", ws.tickets.get(i)) for i in review["ticketIds"]):
        return False
    me = person_id(actor)
    involved = {i for t in (ws.tasks.get(i) for i in review["safetyTaskIds"]) if t for i in (t["ownerId"], (t.get("safetyReview") or {}).get("reviewedBy")) if i}
    return not any(person_id(ws.users.get(i) or {"id": i}) == me for i in involved)


def assign_finance(ws, task):
    review = task["paymentReview"]
    eligible = [u for u in ws.users if may_verify(ws, task, u)]
    owner = next((u for u in eligible if "finance" in u["roles"]), eligible[0] if eligible else None)
    backup = next((u for u in ws.users if u is not owner and "super" in u["roles"] and u["status"] == "Active"), None)
    old, workflow = task["ownerId"], {"at": ws.now, "actorId": "system", "actor": "Workflow"}
    owner_id, backup_id = owner["id"] if owner else "", backup["id"] if backup else ""
    if old and old != owner_id:
        TaskBook(ws).check([task])  # a missed deadline stays with the person who held it, even when the work moves now
    if old != owner_id or task.get("backupId") != backup_id:
        task.update(ownerId=owner_id, backupId=backup_id)
    if old != owner_id:
        review["version"] += 1
        task["history"].append({**workflow, "action": "Finance review routed", "fromId": old, "toId": owner_id})
    if (not owner_id or ms(ws.now) > ms(task["dueAt"])) and not review.get("escalatedAt"):
        review["escalatedAt"] = ws.now
        task["history"].append({**workflow, "action": "Finance review escalated", "reason": "Internal verification check overdue." if owner_id else "No separate eligible Finance owner. Restore eligible access."})


def check_payment_reviews(ws):
    for task in open_payment_reviews(ws):
        assign_finance(ws, task)


def refer_payment(ws, ticket, message, user):
    """One Finance check per payment, however many tickets report it. No dispute is created here."""
    keep_urgent_open(ws, ticket, user)
    book = TaskBook(ws, user)
    task = next((t for t in open_payment_reviews(ws) if ticket["id"] in t["paymentReview"]["ticketIds"] or same_payment(ws, t["paymentReview"], ticket)
                 or same_payment(ws, ws.tickets.get(t["ticketId"]), ticket)), None)
    if not task:
        number, link = ws.next_id("task"), ticket.get("shopifyLink") or {}
        task = book.create(ticket_id=ticket["id"], source_type="dispute", step="verify-payment", source_id=f"VERIFY-{number}", number=number, owner_id="", due_at=future(1, ws.now),
                           title="Urgent · Finance to verify bank dispute and actual provider deadline")
        purchase = {} if link.get("invalidatedAt") else {k: v for k, v in (("sourceOrderId", link.get("orderId")), ("storeId", link.get("storeId"))) if v is not None}
        task["paymentReview"] = {"ticketId": ticket["id"], "ticketIds": [], "status": "Verify payment", "orderReference": order_of(ticket), "brand": ticket["brand"], "country": ticket["country"], **purchase,
                                 "safetyTaskIds": [], "evidenceIds": [], "nextCheck": task["dueAt"], "providerDeadline": None, "version": 0, "history": []}
        task["remindAt"] = ws.now
    review, key, escalation = task["paymentReview"], reference_of(message), message.get("escalation") or {}
    if key in review["evidenceIds"]:
        return task
    if ticket["id"] not in review["ticketIds"]:
        review["ticketIds"].append(ticket["id"])
    if escalation.get("kind") == "Safety" and escalation["taskId"] not in review["safetyTaskIds"]:
        review["safetyTaskIds"].append(escalation["taskId"])
    review["version"] += 1
    review["evidenceIds"].append(key)
    message["paymentReviewTaskId"] = task["id"]
    assign_finance(ws, task)
    review["history"].append({"at": ws.now, "actorId": user["id"], "action": "Verification requested", "evidenceId": key, "ticketId": ticket["id"], "ownerId": task["ownerId"]})
    book.sync(task["ticketId"])
    service_log(ws, ticket, user, "Finance review requested",
                f"{task['id']} · {book.owner(task['ownerId']) if task['ownerId'] else 'No eligible owner. Escalated to Super Admin.'} · Report only. Hold related refunds until verified. No provider deadline assumed.")
    return task
