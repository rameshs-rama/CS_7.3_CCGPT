"""Recording what happened on a ticket (reference: portal.js note form, MD-04).

Notes, customer replies, sent updates and verified remedies are separate kinds of evidence. The
desk sends nothing: a sent update is a person's statement that the customer was told elsewhere.
"""
from ..errors import Conflict, Refused
from ..js import ist_local, ms, shown, size, stamp, trim, written
from .access import require_action
from .classification import classification_task, completion_issue
from .concerns import add_contact, hold_safety
from .disputes import record_customer_notice
from .finance import refund_requirement_issue
from .questions import check_question_access
from .replacements import remedy_issue
from .returns import find_waiver
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import manual_activity

NOTE, REPLY, SENT, REMEDY = KINDS = ("Internal note", "Customer reply received", "Customer update sent", "Remedy outcome confirmed")
CUSTOMER_STEPS = ("rejection", "followup", "customer-update", "sample-followup")
OUTDATED = "The ticket changed. Your draft is kept; reopen it and review the latest activity."


def notice_task(task):
    """A follow-up that telling the customer can complete. A question needs its own answer."""
    return not task.get("questionId") and not classification_task(task) and task["step"] in CUSTOMER_STEPS


def notice_label(ws, task):
    """Which promise this is, so two similar follow-ups are never confused."""
    waiver = find_waiver(ws, task["sourceId"]) if task["sourceType"] == "waiver" else None
    request = ws.requests.get(waiver["requestId"] if waiver else task["sourceId"])
    items = " + ".join(f"{i['quantity']} × {i['name']}" for i in waiver["lines"]) if waiver else (request or {}).get("items")
    source = " · ".join(x or "" for x in (waiver["id"], waiver.get("rma"), (request or {}).get("id"))) if waiver else task["sourceId"]
    return " · ".join(str(x) for x in (task["title"], source, f"Rev {request['revision']}" if request else "", items, task["id"], TaskBook(ws).owner(task["ownerId"]), shown(task["dueAt"])) if x)


def _record_reply(ws, ticket, user, text, at, occurrence):
    """Anyone in scope may record what a customer said. It waits for the current worker."""
    message = add_contact(ws, ticket, user, text, at)
    if occurrence.get("historicalReason"):
        message.update({k: occurrence[k] for k in ("historicalReason", "historicalReference")})
    ticket_log(ws, ticket, user, REPLY, text, **occurrence, emailMessageId=message["id"])


def _finish_notice(ws, ticket, user, task, text, at, occurrence):
    book = TaskBook(ws, user)
    if task["sourceType"] == "dispute":
        closed = (ws.disputes.get(task["sourceId"]) or {}).get("providerClosedAt")
        # The form records minutes. Within the closing minute, the closing second is used.
        actual = closed if closed and ist_local(closed) == ist_local(at) and ms(closed) > ms(at) else at
        record_customer_notice(ws, task["sourceId"], user, evidence=text, occurred_at=actual)
        occurrence["at"] = actual
        return
    book.finish(task, "Customer update sent: " + text, "completed", at)
    waiver = find_waiver(ws, task["sourceId"]) if task["sourceType"] == "waiver" else None
    if waiver and waiver["status"] == "Approved":
        waiver["customerNotice"] = {"actorId": user["id"], "actor": user["name"], "occurredAt": at, "recordedAt": ws.now, "evidence": text}
        waiver.setdefault("history", []).append({"action": "Customer notified", **waiver["customerNotice"]})


def record_update(ws, ticket, user, values):
    user = require_action(ws, user, "work", ticket)
    if ticket["version"] != values["version"]:
        raise Conflict(OUTDATED)
    kind, text, at = values.get("kind"), written(values.get("text")), stamp(values.get("at"))
    if kind not in KINDS:
        raise Refused("Choose an update type.")
    if not text:
        raise Refused("Add a brief update.")
    if kind in (SENT, REMEDY) and values.get("confirmed") is not True:
        raise Refused("Confirm the actual sent message or verified remedy.")
    task_id, request_id = values.get("taskId") if kind == SENT else None, values.get("requestId") if kind == REMEDY else None
    occurrence = manual_activity(ticket, at=at, recorded_at=ws.now, kind=kind, task_id=task_id, allow_history=bool(values.get("earlier")), reason=values.get("historicalReason"),
                                 reference=values.get("historicalReference"), corrected_from=stamp(values["correctedFrom"]) if values.get("correctedFrom") else None)
    request, treatment = ws.requests.get(request_id) if request_id else None, values.get("refundTreatment") or ""
    if kind == REMEDY:
        if not request or request["ticketId"] != ticket["id"] or request["kind"] not in ("Return", "Replacement") or request.get("supersededBy") or request["status"] != "Approved":
            raise Refused("Select the current approved request and revision.")
        issue = remedy_issue(ws, request, treatment) or (refund_requirement_issue(ws, request, treatment) if request["kind"] == "Return" else "")
        if issue:
            raise Refused(issue)
    if kind == REPLY:
        return _record_reply(ws, ticket, user, text, at, occurrence)
    if ticket.get("workerId") and ticket["workerId"] != user["id"]:
        raise Conflict(f"{ticket['worker']} is working on this ticket. Request a takeover to record this update.", code="takeover")
    if not ticket.get("workerId"):
        ticket.update(worker=user["name"], workerId=user["id"])
        ticket_log(ws, ticket, user, "Working now", "Started work to record this update.")
    book, prefix = TaskBook(ws, user), ""
    task = book.get(task_id) if task_id else None
    if task_id and (not task or task["status"] != "open" or task["ticketId"] != ticket["id"] or not notice_task(task)):
        raise Refused("Select an open customer follow-up on this ticket.")
    completing = [task] if task else [t for t in book.open(ticket["id"]) if t["sourceType"] == "request" and t["sourceId"] == request["id"] and t["step"] == "remedy"] if request else []
    for t in completing:
        if completion_issue(t, ticket):
            raise Refused(completion_issue(t, ticket))
        if t["coverage"] == "complete" and ms(at) < ms(t["createdAt"]) - 60000:
            raise Refused("The outcome time is earlier than this follow-up. Check Occurred at.")
    if request:
        if request["kind"] == "Return":
            request["refundTreatment"] = treatment
        request["confirmation"] = {"requestId": request["id"], "revision": request["revision"], "actorId": user["id"], "actor": user["name"], "occurredAt": at, "recordedAt": ws.now, "evidence": text}
        for t in completing:
            book.finish(t, "Verified remedy: " + text, "completed", at)
        prefix = f"{request['kind']} {request['id']} revision {request['revision']}: "
    if task:
        _finish_notice(ws, ticket, user, task, text, at, occurrence)
        prefix = notice_label(ws, task) + " — " + prefix
    if kind == NOTE:
        hold_safety(ws, ticket, user, text, at)
    ticket_log(ws, ticket, user, kind, prefix + text, **occurrence)


def flag_safety(ws, ticket, user, *, version, report):
    """A person noticed a safety concern that the screening did not."""
    user, report = require_action(ws, user, "work", ticket), trim(report)
    if ticket["version"] != version or not report or size(report) > 2000:
        raise Conflict("Check the latest ticket and enter the reported concern.")
    add_contact(ws, ticket, user, report, ws.now, force_safety=True)


def separate_conversation(ws, ticket, user, *, version, reason):
    """An incoming call that turned out to be about something else keeps its own open actions."""
    user, reason = check_question_access(ws, ticket, user, version), trim(reason)
    if not reason:
        raise Refused("Explain why the call is unrelated.")
    call = ws.calls.get(ticket.get("pendingCallId")) if ticket.get("pendingCallId") else None
    if not call or call.get("ticketId") or call.get("agentUserId") != user["id"]:
        raise Refused("Review the latest call details.")
    ticket.pop("pendingCallId")
    ticket_log(ws, ticket, user, "Separate conversation", f"{call['id']} · {reason}")
