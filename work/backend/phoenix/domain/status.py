"""Guarded ticket states (reference: replacements.js resolutionIssue, workflow-access.js, portal.js statusChange).

Closing looks at Finance, disputes, returns, cancellations, calls and email together. Every check
runs again when the change is saved, so an old screen can never close a ticket.
"""
from ..errors import Conflict, Denied, Refused
from ..js import future, written
from .access import TERMINAL, assert_commitment_editor, eligible_user, has_grant, terminal
from .cancellations import cancellation_executed, cancellation_resolution_issue
from .classification import needs_classification
from .disputes import dispute_resolution_issue
from .evidence import call_resolution_issue, mail_resolution_issue
from .finance import refund_requirement_issue, refund_resolution_issue
from .invitations import pause_reviews
from .markets import pending_market
from .replacements import remedy_issue, scope_confirmed
from .returns import return_outstanding, return_waiver_issue
from .tasks import TaskBook
from .tickets import current_requests, ticket_log
from .triage import reopen_ticket

CHOICES = ("Open", "In progress", "Waiting for customer", "Waiting for return", "Waiting for finance", "Resolved", "Closed")  # Pending review is set by the approval steps


def resolution_issue(ws, ticket):
    """The first thing that still stops this ticket from being resolved, or an empty text."""
    ticket_id = ticket["id"]
    if pending_market(ticket):
        return "The archive lead or backup must acknowledge incoming referrals first."
    if ticket.get("unreviewedContact"):
        return "Review the latest incoming customer update before closing."
    if ticket.get("handover"):
        return "Review the pending takeover before closing."
    if (ticket.get("email") or {}).get("unread"):
        return "Open Email conversation, capture any new questions and mark the conversation reviewed before closure."
    if any(q["status"] != "Answered" for q in ticket.get("questions") or []):
        return "Answer every outstanding question before resolving or closing this ticket."
    for check in (mail_resolution_issue, call_resolution_issue, dispute_resolution_issue, refund_resolution_issue):
        issue = check(ws, ticket_id)
        if issue:
            return issue
    if any(return_outstanding(r) for r in ws.returns.where(ticketId=ticket_id)):
        return "The return has outstanding quantities or a scope hold. Record the actual outcome first."
    issue = return_waiver_issue(ws, ticket_id)
    if issue:
        return issue
    requests = current_requests(ws, ticket_id)
    for r in requests:
        if r["kind"] == "Return" and r["status"] == "Approved" and scope_confirmed(r):
            issue = refund_requirement_issue(ws, r)
            if issue:
                return issue
    for r in ws.requests.where(ticketId=ticket_id):
        if r["kind"] == "Cancellation" and r["status"] == "Approved" and (not r.get("supersededBy") or cancellation_executed(r) or r.get("refundTreatment") == "Refund required"):
            issue = cancellation_resolution_issue(ws, r)
            if issue:
                return issue
    if any(not r.get("final") for r in requests):
        return "A service request is still awaiting a decision or information."
    if any(r["kind"] in ("Replacement", "Return") and r["status"] == "Approved" and (not scope_confirmed(r) or remedy_issue(ws, r)) for r in requests):
        return "Verify the remedy for each current approved request and revision."
    # A check that a review invitation was stopped may outlive the ticket.
    if any(t["sourceType"] != "review" or t["step"] != "stop-invitation" for t in ws.tasks.where(ticketId=ticket_id, status="open")):
        return "Complete the outstanding follow-ups before resolving. Open Follow-ups to see the remaining actions."
    return ""


def _validate(ws, user, ticket, status, note):
    if not eligible_user(ws, user, "work", ticket):
        raise Denied("Ticket update permission within this country is required.")
    if status not in CHOICES:
        raise Refused("Choose a supported ticket status.")
    if not note:
        raise Refused("Record a reason for the status change.")
    if terminal(ticket) and status not in TERMINAL and not has_grant(ws, user, "assign"):
        raise Denied("Assign and reopen tickets permission is required to reopen this ticket.")
    if ticket["status"] == "Closed" and status == "Resolved":
        raise Refused("Reopen the ticket before recording a new resolution.")
    if status not in TERMINAL:
        if not terminal(ticket):
            assert_commitment_editor(ticket, user)
        return
    if needs_classification(ticket):
        raise Refused("Ask an authorised manager to classify the customer issue before resolving or closing.")
    if (ticket.get("workerId") or ticket.get("worker")) and ticket.get("workerId") != user["id"]:
        raise Denied("Request takeover from the active agent before resolving or closing.")
    if pending_market(ticket):
        raise Refused("Acknowledge the archive referral before closing.")
    if ticket.get("handover"):
        raise Refused("Review the pending takeover before resolving or closing.")
    if ticket.get("unreviewedContact"):
        raise Refused("Review the latest customer update before resolving or closing.")


def new_closer(ticket, user):
    """Somebody other than the person who resolved it. They read the resolution before closing."""
    return ticket["status"] == "Resolved" and ticket.get("resolvedById") != user["id"]


def prior_resolution(ticket):
    return next((e["text"] for e in reversed(ticket.get("events") or []) if e["type"] == "Status" and str(e.get("text") or "").startswith("Resolved:")), "Review the imported history.")


def change_status(ws, ticket, user, *, version, status, note, confirmed=False, take_closure=False):
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Reopen the status dialog and review the latest information.")
    note, another = written(note), new_closer(ticket, user)
    _validate(ws, user, ticket, status, note)
    if status in TERMINAL:
        issue = resolution_issue(ws, ticket)
        if issue:
            raise Refused(issue)
        if status == "Closed":
            if ticket["status"] != "Resolved" or not confirmed:
                raise Refused("Resolve the ticket first and record customer confirmation or reviewed closure.")
            if another:
                if not take_closure:
                    raise Refused("Review the prior resolution and claim closure before closing.")
                ticket_log(ws, ticket, user, "Closure handover", "Claimed closure after reviewing the prior resolution.")
            ticket["closedById"] = user["id"]
        else:
            if ticket["status"] == "Resolved":
                raise Refused("The ticket is already resolved. Review it before closing or reopening.")
            ticket.update(resolvedAt=ticket.get("resolvedAt") or ws.now, resolvedById=user["id"])
            if not ticket.get("workerId"):
                ticket_log(ws, ticket, user, "Working now", "Claimed the unassigned work for resolution.")
        ticket.pop("workNotice", None)
        if ticket.get("worker"):
            last = ticket["worker"]
            ticket.update(worker="", workerId="")
            ticket_log(ws, ticket, user, "Working now", f"Work ended for {last} on {status.lower()}.")
    elif reopen_ticket(ticket):
        ticket.pop("closedById", None)
        ticket.pop("resolvedById", None)
        TaskBook(ws, user).create(ticket_id=ticket["id"], source_id=f"REOPEN-{ws.next_id('record')}", title="Review reopened customer issue", owner_id=user["id"], due_at=future(24, ws.now))
    ticket["status"] = status
    ticket_log(ws, ticket, user, "Status", f"{status}: {note}")
    if status not in TERMINAL:
        pause_reviews(ws, ticket)


def assign_ticket(ws, ticket, user, *, version, owner_id):
    """The ticket owner changes. Follow-ups keep their own responsible people."""
    if not eligible_user(ws, user, "assign", ticket):
        raise Denied("Your current role and country scope do not permit this action. Ask an eligible team member to continue.")
    if not terminal(ticket):
        assert_commitment_editor(ticket, user)
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Reopen assignment and review the current owner.")
    owner = ws.users.get(owner_id)
    if not eligible_user(ws, owner, "work", ticket):
        raise Refused("Choose an eligible ticket owner.")
    ticket.update(owner=owner["name"], ownerId=owner["id"])
    ticket_log(ws, ticket, user, "Assignment", f"Ticket assigned to {owner['name']}")
