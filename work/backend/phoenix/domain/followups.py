"""Promises to a customer, managed by hand (reference: portal.js follow-ups, question-workspace.js, MD-03)."""
from ..errors import Conflict, Denied, Refused
from ..js import ist_local, ms, stamp, trim
from .access import assert_commitment_editor, can, eligible_user, has_grant, require_action, task_owner_eligible, user_in_scope
from .classification import completion_issue
from .concerns import hold_safety, incoming
from .email import classify_email, latest_inbound
from .evidence import ANSWERS, answer_evidence
from .intake import attach_proof, email_intake
from .questions import assert_no_repeats, check_question_access, prepare_questions, record_questions, recorded_summary
from .returns import pending_receipt_check
from .tasks import TaskBook
from .tickets import question_summary, ticket_log
from .timing import check_answer_time, future_time, historical_proof, outside_proof

TITLES = ("Contact customer", "Check customer response", "Share troubleshooting steps", "Confirm delivery with customer", "Confirm refund update", "Review unresolved issue")
OUTCOMES = ("Customer contacted", "Customer reply reviewed", "Troubleshooting shared", "Issue reviewed")
FIXED = ("verify-payment", "email-escalation")
STALE_TASK = "This follow-up changed. Reopen it and review its owner and deadline."


def task_version(task):
    """Every change by a person adds a history entry, so their number identifies what the screen showed.
    A deadline that passes is recorded by the desk itself and must not make an open form out of date."""
    return sum(h["action"] != "Deadline missed" for h in task["history"])


def _current(task, version):
    if task_version(task) != version:
        raise Conflict(STALE_TASK)


def may_manage_task(ws, user, task):
    ticket = ws.tickets.get(task.get("ticketId"))
    inside = not ticket or user_in_scope(user, ticket)
    return (task["step"] not in FIXED and can(ws, user, "read") and task["status"] == "open" and inside
            and (task["ownerId"] == user["id"] or has_grant(ws, user, "assign") or "super" in user["roles"]))


def may_complete_task(ws, user, task):
    return task["sourceType"] == "ticket" and task["status"] == "open" and task["step"] not in ("email-initial-classification", "email-escalation") and can(ws, user, "work")


def add_followup(ws, ticket, user, *, version, title, owner_id, due_at):
    user = require_action(ws, user, "work", ticket)
    assert_commitment_editor(ticket, user)
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review the latest activity before adding a follow-up.")
    if title not in TITLES:
        raise Refused("Choose the next action from the list.")
    try:
        due = future_time(due_at, ws.now)
    except Refused as error:
        raise Refused("Choose a future deadline in IST.") from error
    if not eligible_user(ws, ws.users.get(owner_id), "work", ticket):
        raise Refused("Select an active CS owner in this country scope.")
    task = TaskBook(ws, user).create(ticket_id=ticket["id"], source_id=f"FOLLOWUP-{ws.next_id('record')}", title=title, owner_id=owner_id, due_at=due)
    ticket_log(ws, ticket, user, "Follow-up added", f"{task['id']}: {title}")
    return task


def change_task(ws, task, user, *, version, owner_id, due_at, reason):
    """Move the commitment to another person or time. The first deadline and any miss stay recorded."""
    if not may_manage_task(ws, user, task):
        raise Denied("Your current role cannot manage this task.")
    _current(task, version)
    if not task_owner_eligible(ws, ws.users.get(owner_id), task):
        raise Refused("Select an active, eligible owner for this task and country.")
    at = ms(stamp(due_at))
    if task["sourceType"] == "dispute" and task["step"] == "evidence" and (at is None or at // 60000 != ms(task["dueAt"]) // 60000):
        raise Refused("The provider submission deadline stays fixed. Change the reminder or owner instead.")
    if task.get("recoveryDueAt") and due_at == ist_local(task["recoveryDueAt"]):
        due_at = task["dueAt"]  # an owner-only change keeps the agreed recovery time
    TaskBook(ws, user).revise(task, owner_id=owner_id, due_at=due_at, reason=reason)
    if task["sourceType"] == "return" and task["step"] == "date-check":
        check = pending_receipt_check(ws.returns.get(task["sourceId"]))
        if check:
            check.update(ownerId=task["ownerId"], due=task["dueAt"])
    ticket = ws.tickets.get(task.get("ticketId"))
    if ticket:
        ticket_log(ws, ticket, user, "Task changed", f"{task['id']}: {reason}")


def snooze_task(ws, task, user, *, version, minutes=None, at=None):
    """Only the person reminded can move the reminder. The deadline never moves."""
    if task["ownerId"] != user["id"] or not can(ws, user, "read"):
        raise Denied("Snooze another person’s reminder is not allowed for your current role.")
    _current(task, version)
    if at is not None:
        try:
            minutes = (ms(future_time(at, ws.now)) - ms(ws.now)) / 60000
        except Refused as error:
            raise Refused("Choose a future deadline in IST.") from error
    TaskBook(ws, user).snooze(task, minutes or 15)


def _question(ticket, question_id):
    return next((q for q in ticket.get("questions") or [] if q["id"] == question_id), None)


def outside_evidence_offered(ws, ticket, question):
    """With no email in the desk, the person records where the answer was really given."""
    return bool(question) and not any(m["direction"] == "inbound" for m in ws.messages.where(ticketId=ticket["id"]))


def complete_task(ws, task, user, *, version, outcome, note, confirmed, contact_at=None, reference=None):
    if not may_complete_task(ws, user, task):
        raise Denied("Complete follow-up is not allowed for your current role.")
    ticket = ws.tickets.get(task["ticketId"])
    _current(task, version)
    question = _question(ticket, task["questionId"]) if task.get("questionId") else None
    if question and question["categoryId"] == "CAT-15":
        raise Refused("Ask a manager to classify this question first.")
    issue = completion_issue(task, ticket)
    if issue:
        raise Refused(issue)
    user = require_action(ws, user, "work", ticket)
    if ticket.get("workerId") != user["id"]:
        raise Denied("Open the ticket and Start working before completing a CS action.")
    if outcome not in (ANSWERS if question else OUTCOMES):
        raise Refused("Choose the completed outcome.")
    note = trim(note)
    if not note:
        raise Refused("Record meaningful evidence of the completed action.")
    if confirmed is not True:
        raise Refused("Confirm that this action has been completed.")
    proof, offered = None, outside_evidence_offered(ws, ticket, question)
    if question:
        external = {"contactAt": contact_at, "reference": reference, "manualEmail": email_intake(ticket), "confirmed": True} if offered else None
        proof = answer_evidence(ws, ticket["id"], outcome, question, external)
    link = f" · {proof['kind']} · {proof['channel']} · {proof['at']} · {proof['reference']}" if proof else ""
    if proof and offered:
        check_answer_time(proof, [question])
    TaskBook(ws, user).finish(task, f"{outcome}: {note}{link}", "completed", proof["at"] if proof and offered else ws.now)
    ticket_log(ws, ticket, user, "Follow-up completed", f"{task['id']}: {note}{link}")


def waiting_questions(ws, ticket):
    """Questions that can be answered now, with the follow-up that holds each one."""
    held = ((q, ws.tasks.get(q.get("taskId"))) for q in ticket.get("questions") or [] if q["status"] == "Follow-up" and q["categoryId"] != "CAT-15")
    return [(q, t) for q, t in held if t and t["status"] == "open" and t.get("questionId") == q["id"] and t["ticketId"] == ticket["id"]]


def answer_several(ws, ticket, user, *, version, question_ids, note, confirmed, proof=None):
    """One reply that answered several questions. Each question and its own follow-up is settled."""
    user, note, ids = check_question_access(ws, ticket, user, version), trim(note), list(dict.fromkeys(question_ids or []))
    if not ids or not note or confirmed is not True:
        raise Refused("Select answered questions and record the outcome.")
    chosen = [(q, t) for q, t in waiting_questions(ws, ticket) if q["id"] in ids]
    if len(chosen) != len(ids):
        raise Refused("Review the latest question statuses.")
    for q, _ in chosen:
        answer_evidence(ws, ticket["id"], "", q)
    checked, detail = None, note
    if email_intake(ticket) and not ticket.get("email"):
        proof = proof or {}
        if not trim(proof.get("reference")):
            raise Refused("Enter the reply reference for the answered questions or select Follow-up.")
        at = ist_local(ws.now) if proof.get("at") is None else proof["at"]
        given = outside_proof({"reference": proof["reference"], "contactAt": at, "channel": proof.get("channel"), "confirmed": True}, ticket["received"], ws.now)
        checked = check_answer_time(historical_proof(ticket, proof.get("historicalReason"), given, "Immediate reply recorded"), [q for q, _ in chosen])
        detail = " · ".join((note, checked["channel"], checked["at"], checked["reference"]))
    book = TaskBook(ws, user)
    for _, task in chosen:
        book.finish(task, detail, "completed", checked["at"] if checked else ws.now)
    ticket_log(ws, ticket, user, "Questions answered", ", ".join(ids) + " · " + detail)


def question_message(ws, ticket, user, message_id=""):
    """The email these questions come from: the one the person chose, or the latest."""
    if not message_id:
        return latest_inbound(ws, ticket["id"]) if ticket.get("email") else None
    message = next((m for m in incoming(ws, ticket["id"]) if m["id"] == message_id), None)
    if not message or not can(ws, user, "emailSend"):
        raise Refused("Review the selected email before capturing questions.")
    return message


def add_questions(ws, ticket, user, *, version, rows, proof=None, message_id="", call_id=""):
    """Questions on the same contact, linked to the email or call they came from. The first one classifies a new email."""
    user = check_question_access(ws, ticket, user, version)
    initial = bool((ticket.get("email") or {}).get("initialClassification"))
    if initial and (call_id or not can(ws, user, "emailSend")):
        raise Refused("Complete the incoming email classification with an authorised agent first.")
    if call_id and message_id:
        raise Refused("Review the selected email before capturing questions.")
    message = None if call_id else question_message(ws, ticket, user, message_id)
    prepared = prepare_questions(ws, ticket, user, rows, initial=initial, call_id=call_id, message_id=message["id"] if message else "")
    assert_no_repeats(rows)
    if not message and not call_id:
        attach_proof(ticket, prepared, proof, user, ws.now)
    if initial:
        first = rows[0]
        classify_email(ws, ticket["id"], user, version=version, query_type_id=first.get("queryTypeId"), main_category_id=first.get("mainCategoryId"), child_category_id=first.get("childCategoryId") or "",
                       product_id=next(iter(first.get("productIds") or []), ""))
    record_questions(ticket, prepared, TaskBook(ws, user))
    ticket_log(ws, ticket, user, "Questions recorded", recorded_summary(prepared))
    reported = trim(" ".join(q["text"] for q in prepared if q["text"]))
    known = message and message.get("escalation") and reported in message["text"] or any(m.get("escalation") and reported in m["text"] for m in ticket.get("pendingContacts") or [])
    if reported and not known:
        hold_safety(ws, ticket, user, reported, ws.now)
    return question_summary(ticket)
