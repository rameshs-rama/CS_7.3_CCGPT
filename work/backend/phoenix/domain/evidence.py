"""Proof that a customer was actually answered (reference: email-resolution.js, cloudtalk-v7.js).

A local sending attempt never counts as contact. Only an accepted reply or recorded outside
evidence settles an enquiry.
"""
from ..errors import Refused
from ..js import trim
from .concerns import incoming, pending_escalations, pending_topics, unanswered_mail
from .timing import check_answer_time, outside_proof

ANSWERS = {"Answered by email": "Email", "Answered by phone": "Phone", "Answered in chat": "Chat", "Answer shared with customer": "In person"}
CALL_ACTIVE = ("Agent ringing", "Customer ringing", "In progress", "Incoming ringing", "Outcome unknown")


def pending_reply(ws, ticket_id):
    """The latest reply on this ticket when it was neither accepted nor replaced by verified contact."""
    last = next(reversed(ws.outbox.where(ticketId=ticket_id)), None)
    if not last or last["status"] == "Accepted" or any(h.get("action") == "Alternative contact confirmed" and h.get("actorId") and h.get("channel") and trim(h.get("evidence")) for h in last.get("history") or []):
        return None
    return last


def mail_resolution_issue(ws, ticket_id):
    last = pending_reply(ws, ticket_id)
    if last:
        return f"Reply {last['id']} is {last['status'].lower()}. Check the email outbox, retry a failed reply or record verified alternative contact in Email conversation."
    ticket = ws.tickets.get(ticket_id)
    if pending_escalations(ws, ticket):
        return "Open Email conversation. A manager must record the escalation decision before closure."
    if unanswered_mail(ws, ticket_id):
        return "Open Email conversation. Each customer enquiry needs an accepted reply or recorded outside contact. Acknowledgements alone are insufficient."
    if pending_topics(ws, ticket):
        return "Open Email conversation. Record each new question, link an existing question or confirm a courtesy message before closing."
    return ""


def answer_evidence(ws, ticket_id, method="", question=None, external=None):
    """The contact that proves an answer, or a refusal that says what is missing."""
    outbox, by_email = ws.outbox.where(ticketId=ticket_id), method == "Answered by email"
    last, inbound = next(reversed(outbox), None), incoming(ws, ticket_id)
    source = (question or {}).get("sourceMessageId")
    message = next((m for m in inbound if m["id"] == source), None) if source else next((m for m in reversed(inbound) if m.get("requiresOutcome")), None)
    outcome = (message or {}).get("outcome")
    if by_email and last and last["status"] != "Accepted" and (outcome or {}).get("channel") != "Email":
        raise Refused("The latest email is not accepted. Check the outbox or record the actual alternative channel.")
    if pending_reply(ws, ticket_id):
        raise Refused(mail_resolution_issue(ws, ticket_id))
    if source and not message:
        raise Refused("Review the original customer email before recording an answer.")
    if message and message.get("requiresOutcome") and not outcome:
        raise Refused("No accepted reply for this message. In Email conversation send the answer or record an outside reply with channel, time and reference.")
    if external and not inbound and (by_email or external.get("manualEmail")):
        proof = outside_proof({**external, "channel": ANSWERS.get(method)}, ws.tickets.get(ticket_id).get("received"), ws.now)
        return check_answer_time(proof, [question]) if question else proof
    if by_email and (outcome or {}).get("channel") != "Email":
        raise Refused("No accepted email reply. Check the actual contact channel or record an outside email first.")
    if method in ("Answered by phone", "Answered in chat") and outcome and outcome["channel"] != ANSWERS[method]:
        raise Refused("Select the actual contact channel recorded in Email conversation.")
    # An earlier email outcome cannot settle a question added later in another contact.
    if question and not source and outcome:
        if by_email:
            check_answer_time(outcome, [question])
        elif question.get("sourceCallId"):
            return None
    return outcome


def call_resolution_issue(ws, ticket_id):
    if (ws.tickets.get(ticket_id) or {}).get("pendingCallId"):
        return "Review and link the incoming call or record why this ticket is unrelated before resolution."
    for c in ws.calls.where(ticketId=ticket_id):
        if c["status"] in CALL_ACTIVE:
            return f"Call {c['id']} is active or its outcome is unknown. Reconcile it before resolution."
        if not c.get("disposition"):
            return f"Record the disposition for call {c['id']} before resolution."
        if c.get("followupRequired") and not c.get("followupCompletedAt"):
            return f"Complete or hand over the follow-up for call {c['id']} before resolution."
    return ""
