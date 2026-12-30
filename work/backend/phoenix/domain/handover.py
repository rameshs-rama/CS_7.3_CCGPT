"""Who is working on a ticket right now, and how that changes hands (reference: work-handover.js).

The assigned owner and every deadline stay as they are, whoever is working.
"""
from ..errors import Conflict, Denied, Refused
from ..js import written
from .access import eligible_user, manager_may_decide, require_action
from .tickets import ticket_log

TRANSFER_REASONS = ("Colleague unavailable", "Urgent customer request", "Dispatch deadline", "Shift handover")
CLAIM_CHANGED = "This work claim changed. Reopen the ticket and review the current worker."


def claim(ws, ticket, user, *, version, start):
    """Start or stop working. Only one person holds a ticket; the version check settles a tie."""
    user = require_action(ws, user, "work", ticket)
    mine = ticket.get("workerId") == user["id"]
    if ticket["version"] != version or start == mine:
        raise Conflict(CLAIM_CHANGED)
    if (ticket.get("worker") or ticket.get("workerId")) and not mine:
        raise Conflict(f"{ticket.get('worker') or 'A colleague'} is working on this ticket. Request a takeover to continue.")
    if ticket.get("handover"):
        raise Refused("Accept or decline the takeover request first.")
    ticket.pop("workNotice", None)
    ticket.update(worker=user["name"] if start else "", workerId=user["id"] if start else "")
    ticket_log(ws, ticket, user, "Working now", f"{user['name']} started working." if start else "Stopped working.")


def transfer_worker(ws, ticket, user, *, action, version, successor_id=None, reason=None):
    user, before = require_action(ws, user, "work", ticket), ticket.get("workerId") or ""
    if version != ticket["version"]:
        raise Conflict("The case changed. Review its latest activity before handing over.")
    if not ticket.get("worker") and not before:
        raise Refused("No worker is active. Open the ticket to start work.")
    active, current = user["id"] == before, ticket.get("handover")
    following, target = before, (current or {}).get("toId")
    if action == "Request":
        if active or current:
            raise Refused("Review the current takeover request first.")
        target, note = user["id"], "Requested by the next available agent"
        ticket["handover"] = {"fromId": before, "toId": target, "at": ws.now, "reason": note}
    elif action == "Supervisor transfer":
        note = written(reason)
        if not manager_may_decide(user, ticket) or not note:
            raise Denied("An in-scope manager and a transfer reason are required.")
        if successor_id == before or not eligible_user(ws, ws.users.get(successor_id), "work", ticket):
            raise Refused("Choose an eligible different agent.")
        target = following = successor_id
    else:
        if not current or current["fromId"] != before:
            raise Refused("This request is no longer current.")
        if action == "Withdraw" and user["id"] == target:
            note = "Requester withdrew"
        elif action == "Decline" and active:
            note = "Current agent retained work"
        elif action == "Accept" and active:
            if not eligible_user(ws, ws.users.get(target), "work", ticket):
                raise Refused("The requesting agent is no longer eligible. Decline or transfer to an eligible agent.")
            following, note = target, "Current agent released the case"
        else:
            raise Denied("Only the current agent may release this work.")
    event = {"action": action, "fromId": before, "requestedBy": (current or {}).get("toId") or target, "toId": target, "activeId": following, "actorId": user["id"], "reason": note, "at": ws.now}
    ticket.setdefault("handoverHistory", []).append(event)
    if following != before:
        ticket.update(workerId=following, worker=ws.users.get(following)["name"])
    if action != "Request":
        ticket.pop("handover", None)
    ticket["workNotice"] = {"recipients": [x for x in dict.fromkeys((before, (current or {}).get("toId"), target)) if x and x != user["id"]], "text": f"{action} · {user['name']} · {note}"}
    named = lambda user_id: (ws.users.get(user_id) or {}).get("name") or "Needs reassignment"  # noqa: E731
    ticket_log(ws, ticket, user, "Work handover", f"{action} · {named(before)} to {named(target)} · {note} · Current worker: {ticket['worker']}")
    return event
