"""Who may change a customer commitment right now (reference: work-handover.js)."""
from ..errors import Conflict, Denied, Refused
from .access import require_action


def assert_service_worker(ws, ticket, user, version):
    """A service decision is separate from the right to change the customer commitment."""
    current = require_action(ws, user, "work", ticket)
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review the latest customer instructions and existing requests before continuing.")
    if (ticket.get("worker") or ticket.get("workerId")) and ticket.get("workerId") != current["id"]:
        raise Denied(f"Request takeover from {ticket.get('worker') or 'the current agent'} before changing this service request.")
    if ticket.get("handover"):
        raise Refused("Review the pending takeover before making a new customer commitment.")
    if ticket.get("unreviewedContact"):
        raise Refused("Review the latest customer update on this ticket first.")
    return current
