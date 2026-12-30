"""Customer messages that need a person's decision or outcome (reference: email-outcomes.js, manual-intake.js).

Emails and manually recorded updates follow one path: a serious message is held for a manager in
that market, then the actual reply to the customer is recorded. Nothing here answers a customer.
"""
import re

from ..errors import Conflict, Refused
from ..js import ms, size, trim, written
from .access import current_user, eligible_user, manager_may_decide, terminal
from .markets import market_row, service_log
from .signals import dispute_signal, review_flags
from .tasks import TaskBook
from .timing import historical_proof, outside_proof
from .triage import refer_payment, safety_decision, safety_outcome, safety_record

DECISIONS = ("Escalation action completed", "Reviewed and cleared")
_COURTESY = re.compile(r"(?:thanks(?: very much)?|thank you(?: very much| for (?:that|your help))?|merci(?: beaucoup)?)\s*[.!]*", re.I | re.ASCII)
_KNOWN_REMEDY = re.compile(r"\b(?:existing|approved|ongoing) (?:return|replacement|refund|cancellation)\b", re.I | re.ASCII)
_PAYMENT_SUBJECT = re.compile(r"\b(?:dispute|refund|chargeback|bank|banque|litige)\b", re.I | re.ASCII)


def incoming(ws, ticket_id):
    return [m for m in ws.messages.where(ticketId=ticket_id) if m["direction"] == "inbound" and m.get("state") != "Exception"]


def notes(ticket):
    return ticket.get("pendingContacts") or []


def _head_note(ticket):
    """The oldest waiting update is the one shown first and it blocks closure."""
    if ticket.get("pendingContacts"):
        ticket["unreviewedContact"] = ticket["pendingContacts"][0]
    else:
        ticket.pop("unreviewedContact", None)


def unanswered_mail(ws, ticket_id):
    return [m for m in incoming(ws, ticket_id) if m.get("requiresOutcome") and not m.get("outcome")]


def pending_escalations(ws, ticket):
    return [m for m in [*unanswered_mail(ws, ticket["id"]), *notes(ticket)] if m.get("escalation") and not m["escalation"].get("reviewedBy")]


def may_review(ws, ticket, user):
    return eligible_user(ws, user, "work", ticket) and manager_may_decide(user, ticket)


def _route(ws, ticket, message, kind, user):
    managers = [u for u in ws.users if may_review(ws, ticket, u)]
    country = market_row(ws, ticket["country"]) or {}
    rotation = (country.get("routing") if country.get("active") is False else None) or {}
    by_id = {u["id"]: u for u in managers}
    ranked = (u for role in ("cm", "head", "super") for u in managers if role in u["roles"] and u["id"] != user["id"])
    # With no eligible manager the hold still stands until one is assigned.
    manager = by_id.get(rotation.get("leadId")) or next(ranked, None) or (managers[0] if managers else None)
    others = [u for u in managers if u is not manager]
    backup = None
    if kind == "Safety":
        backup = next((u for u in others if u["id"] == rotation.get("backupId")), None) or next((u for u in others if "head" in u["roles"]), None) or (others[0] if others else None)
        ticket["priority"] = "High"
    owner_id = manager["id"] if manager else ""
    task = TaskBook(ws, user).create(ticket_id=ticket["id"], source_id=f"{ticket['id']} · {'Note ' if message.get('manual') else 'Mail '}{message['id']}", step="email-escalation",
                                     title=f"{kind} escalation · review customer {'update' if message.get('manual') else 'email'}", owner_id=owner_id, due_at=ws.now)
    message["requiresOutcome"] = True
    if backup:
        task["backupId"] = backup["id"]
    message["escalation"] = {"kind": kind, "ownerId": owner_id, "taskId": task["id"], "at": ws.now, "actorId": user["id"], **({"backupId": backup["id"]} if backup else {})}
    if kind == "Safety":
        safety_record(ws, ticket, message, user, task)
    named = f"{manager['name']} ({owner_id})" + (f" · Backup {backup['name']} ({backup['id']})" if backup else "") if manager else "No eligible manager. Super Admin must assign one."
    service_log(ws, ticket, user, kind + " escalation raised", f"{message['id']} · {task['id']} · {named}")


def screen_message(ws, ticket, message, user, created):
    """Decide what a new message needs: a manager, Finance, an ordinary answer or only an acknowledgement."""
    subject, text = message.get("subject") or "", message["text"]
    flags = review_flags(subject + " " + text)
    if not message.get("manual"):
        message["initialEnquiry"] = bool(created)
    courtesy = not created and not message.get("attachments") and bool(_COURTESY.fullmatch(trim(text)))
    known = any(r["status"] == "Approved" and not r.get("supersededBy") for r in ws.requests.where(ticketId=ticket["id"]))
    # A mention of a remedy already in hand is not a new request.
    new_request = review_flags(_KNOWN_REMEDY.sub("", text))["risky"]
    service = flags["risky"] and (not known or new_request or bool(_PAYMENT_SUBJECT.search(subject)))
    message["requiresOutcome"] = True
    message["courtesyOnly"] = courtesy and not flags["safety"] and not service
    if flags["safety"] or message.get("flaggedByAgent") or service:
        _route(ws, ticket, message, "Safety" if flags["safety"] or message.get("flaggedByAgent") else "Service", user)
    if dispute_signal(subject + " " + text):
        refer_payment(ws, ticket, message, user)


def add_contact(ws, ticket, user, text, occurred_at, force_safety=False):
    message = {"id": f"Update-{ticket['id']}-{ticket['version']}", "text": text, "actorId": user["id"], "at": ws.now, "recordedAt": ws.now, "receivedAt": occurred_at, "subject": "", "manual": True}
    if force_safety:
        message["flaggedByAgent"] = True
    ticket.setdefault("pendingContacts", []).append(message)
    _head_note(ticket)
    screen_message(ws, ticket, message, user, False)
    return message


def hold_safety(ws, ticket, user, text, occurred_at=None):
    """Screen typed details and question notes. True when the case is now held for review."""
    if not review_flags(text)["safety"] and not dispute_signal(text):
        return False
    ticket["priority"] = "High"
    add_contact(ws, ticket, user, text, occurred_at or ticket.get("received") or ws.now)
    return True


def _current(ws, ticket_id, user, values):
    user, ticket = current_user(ws, user), ws.tickets.get(ticket_id)
    if not ticket or not eligible_user(ws, user, "work", ticket):
        raise Refused("This message is outside your support scope.")
    if ticket["version"] != values.get("baseVersion"):
        raise Conflict("Review the latest conversation before continuing.")
    rows = notes(ticket) if values.get("manual") else incoming(ws, ticket_id)
    message = next((m for m in rows if m["id"] == values.get("messageId")), None)
    if not message or message.get("outcome"):
        raise Refused("Open a current incoming message without an outcome.")
    if ms(ws.now) < ms(message["recordedAt"]):
        raise Refused("Check the recorded message time.")
    return ticket, message, user


def _log_proof(ws, ticket, user, message, proof, kind):
    """Listed at the time it happened; the time it was entered is kept beside it."""
    detail = {"at": proof["at"], "emailMessageId": message["id"]}
    if proof.get("historicalReason"):
        detail.update(historicalReason=proof["historicalReason"], historicalReference=proof["reference"])
    service_log(ws, ticket, user, kind, f"{message['id']} · {proof['channel']} · {proof['at']} · {proof['reference']}", **detail)


def _proof(ticket, message, values, kind, now):
    since = (message.get("escalation") or {}).get("reviewedAt") or message["receivedAt"]
    return historical_proof(ticket, values.get("historicalReason"), outside_proof(values, since, now), kind)


def record_contact_outcome(ws, ticket_id, user, values):
    ticket, message, user = _current(ws, ticket_id, user, {**values, "manual": True})
    if ticket.get("workerId") != user["id"] or (ticket.get("unreviewedContact") or {}).get("id") != message["id"] or terminal(ticket):
        raise Refused("Start work and review the next open update first.")
    if message.get("escalation") and not message["escalation"].get("reviewedBy"):
        raise Refused("Ask a manager to record a decision on this update first.")
    proof = _proof(ticket, message, values, "Customer update answered", ws.now)
    _log_proof(ws, ticket, user, message, proof, "Customer update answered")
    safety_outcome(ws, message, {**proof, "actorId": user["id"]})
    ticket["pendingContacts"].pop(0)
    _head_note(ticket)


def flag_concern(ws, ticket_id, user, values):
    ticket, message, user = _current(ws, ticket_id, user, values)
    if message.get("escalation") or values.get("kind") not in ("Safety", "Service"):
        raise Refused("Select an unflagged message and choose a concern.")
    _route(ws, ticket, message, values["kind"], user)
    if message.get("manual"):
        _head_note(ticket)


def record_courtesy(ws, ticket_id, user, values):
    ticket, message, user = _current(ws, ticket_id, user, values)
    reason = written(values.get("reason"))
    if not message.get("courtesyOnly") or message.get("escalation") or message.get("unread") or ticket.get("workerId") != user["id"] or not 5 <= size(reason) <= 250:
        raise Refused("Review this message and confirm a courtesy-only reason before continuing.")
    message["outcome"] = {"kind": "Courtesy only", "actorId": user["id"], "channel": "Email", "at": ws.now, "recordedAt": ws.now, "reference": reason}
    if message.get("manual"):
        ticket["pendingContacts"] = [n for n in ticket["pendingContacts"] if n["id"] != message["id"]]
        _head_note(ticket)
    else:
        ticket["email"]["replyAttention"] = terminal(ticket) and bool(unanswered_mail(ws, ticket_id))
    service_log(ws, ticket, user, "Courtesy acknowledgement", f"{message['id']} · {reason}")


def review_concern(ws, ticket_id, user, values):
    """A manager in this market records the decision. The customer outcome is still owed afterwards."""
    ticket, message, user = _current(ws, ticket_id, user, values)
    if not may_review(ws, ticket, user):
        raise Refused("An in-scope Country Manager, Head of CS or Super Admin must record this decision.")
    initial = message.get("escalation")
    if not initial or initial.get("reviewedBy"):
        raise Refused("Select an open escalation.")
    note, decision = written(values.get("reason")), values.get("decision")
    if decision not in DECISIONS or not 5 <= size(note) <= 2000 or values.get("confirmed") is not True:
        raise Refused("Confirm the decision and record the action or a clear reason for clearance.")
    book = TaskBook(ws, user)
    task = book.get(initial["taskId"])
    if not task or task["ticketId"] != ticket["id"] or task["step"] != "email-escalation" or task["status"] != "open" or ms(ws.now) < ms(initial["at"]):
        raise Refused("Review the latest escalation and its time.")
    if initial["kind"] == "Safety" and any(initial["taskId"] in t["paymentReview"]["safetyTaskIds"] and t["paymentReview"].get("verifiedBy") == user["id"] for t in ws.tasks.where(step="verify-payment")):
        raise Refused("A manager other than the Finance verifier must review this safety concern.")
    message["escalation"] = {**initial, "ownerId": task["ownerId"], "reviewedBy": user["id"], "reviewedAt": ws.now, "decision": decision, "reason": note}
    book.finish(task, f"{decision} · {note}")
    safety_decision(task, message)
    if message.get("manual"):
        _head_note(ticket)
    service_log(ws, ticket, user, initial["kind"] + " escalation reviewed", f"{message['id']} · {task['id']} · {decision} · {note}")


def record_outside_reply(ws, ticket_id, user, values):
    ticket, message, user = _current(ws, ticket_id, user, values)
    if not message.get("requiresOutcome") or ticket.get("workerId") != user["id"] or not eligible_user(ws, user, "emailSend", ticket) or terminal(ticket):
        raise Refused("Open the ticket and start work before recording an outside answer.")
    if message.get("escalation") and not message["escalation"].get("reviewedBy"):
        raise Refused("A manager must review the escalation first.")
    if message.get("unread"):
        raise Refused("Mark the conversation reviewed first.")
    proof = _proof(ticket, message, values, "Outside reply recorded", ws.now)
    message["outcome"] = {**proof, "actorId": user["id"]}
    safety_outcome(ws, message, message["outcome"])
    _log_proof(ws, ticket, user, message, proof, "Outside reply recorded")
    return message["outcome"]


def needs_topic(ticket, message):
    if not message or not message.get("requiresOutcome") or message["direction"] != "inbound" or message.get("state") == "Exception" or message.get("ticketId") != ticket["id"]:
        return False
    if (message.get("outcome") or {}).get("kind") == "Courtesy only":
        return False
    questions = ticket.get("questions") or []
    if message.get("initialEnquiry") and not questions:
        return False
    return not any(q.get("sourceMessageId") == message["id"] or q["id"] == (message.get("topicLink") or {}).get("questionId") for q in questions)


def pending_topics(ws, ticket):
    return [m for m in incoming(ws, ticket["id"]) if needs_topic(ticket, m)] if ticket else []


def link_existing_topic(ws, ticket_id, user, values):
    user, ticket = current_user(ws, user), ws.tickets.get(ticket_id)
    if not ticket or not eligible_user(ws, user, "work", ticket) or not eligible_user(ws, user, "emailSend", ticket) or ticket.get("workerId") != user["id"] or terminal(ticket):
        raise Refused("Start work on this open ticket to record a topic.")
    if values.get("baseVersion") != ticket["version"]:
        raise Conflict("Review the latest conversation before continuing.")
    message = next((m for m in pending_topics(ws, ticket) if m["id"] == values.get("messageId")), None)
    question = next((q for q in ticket.get("questions") or [] if q["id"] == values.get("questionId")), None)
    if not message or not question or message.get("unread") or question.get("sourceMessageId") == message["id"] or values.get("confirmed") is not True:
        raise Refused("Review the message and confirm the existing question it continues.")
    if ms(ws.now) < ms(message["recordedAt"]):
        raise Refused("Check the message time.")
    message["topicLink"] = {"questionId": question["id"], "actorId": user["id"], "at": ws.now}
    question.setdefault("history", []).append({"at": ws.now, "actorId": user["id"], "action": "Email continues this question", "reason": message["id"]})
    service_log(ws, ticket, user, "Email linked to existing question", f"{message['id']} · {question['id']} · Agent confirmed no new topic.")


def bind_reply_outcome(ws, item, proof):
    """Only messages chosen when the reply was queued, with the same review, count as answered."""
    for message in unanswered_mail(ws, item["ticketId"]):
        if message["id"] not in (item.get("respondsTo") or []) or message["mailboxId"] != item["mailboxId"] or message["threadId"] != item["threadId"]:
            continue
        escalation = message.get("escalation")
        if escalation and (not escalation.get("reviewedBy") or escalation["taskId"] not in (item.get("reviewedTaskIds") or [])):
            continue
        message["outcome"] = {**proof}
        safety_outcome(ws, message, message["outcome"])
