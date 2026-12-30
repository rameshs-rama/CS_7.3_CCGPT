"""Recording a replacement shipment once (reference: replacements.js dispatchIssue and recordShipment, MD-02).

Every condition of the approval is read again when the shipment is saved. The same shipment sent
twice is one shipment; a second shipment for one approval is refused. Delivery is confirmed later.
"""
from ..errors import Refused
from ..js import pick, same_json
from ..workspace import reference_key
from .access import exception_askers, require_action, same_person
from .replacements import PATHS, approved_scope, no_return, path_of, scope_key, submission_issue, waiver_approved
from .reservations import replacement_event, reservation_issue
from .returns import inspection_satisfied, return_outstanding
from .service import service_text
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due
from .waivers import cs_owner

SENT_ALREADY = "This approved replacement has already been dispatched."


def linked_return(ws, request):
    return next(iter(ws.returns.where(requestId=request["id"])), None)


def dispatch_issue(ws, request):
    """Why this replacement may not leave the warehouse now, or an empty text."""
    if not request or request["kind"] != "Replacement" or request["status"] != "Approved" or not request.get("final") or request.get("supersededBy"):
        return "A current approved replacement request is required."
    ticket = ws.tickets.get(request["ticketId"])
    if not ticket or ticket["status"] in ("Resolved", "Closed"):
        return "Reopen this ticket before recording dispatch."
    if not approved_scope(request):
        return "The scope changed after approval. Submit a new revision for approval."
    issue = submission_issue(ws, request)
    if issue:
        return issue
    if request.get("shipment"):
        return SENT_ALREADY
    issue = reservation_issue(ws, request)
    if issue:
        return issue
    repeat, approval = request.get("repeat"), request.get("repeatApproval") or {}
    if repeat and (not approval.get("actorId") or approval.get("priorShipment") != repeat.get("priorShipment") or approval.get("reason") != repeat.get("reason")):
        return "Recheck the earlier shipment and seek fresh approval."
    if no_return(request):
        decided_by = (request.get("waiver") or {}).get("actorId")
        if decided_by and any(same_person(ws, asker, decided_by) for asker in exception_askers(ws, request)):
            return "A different manager must approve this exception."
        return "" if waiver_approved(request) else "An explicit manager-approved no-return exception is required."
    r = linked_return(ws, request)
    if not r:
        return "Register the RMA first so the return has an owner and a follow-up."
    if r.get("dispatch"):
        return SENT_ALREADY
    if r.get("hold"):
        return "This return scope is on hold."
    if path_of(request) == PATHS[0] and (return_outstanding(r) or not inspection_satisfied(r)):
        return "Receive or obtain a manager waiver for every outstanding item, and record an acceptable inspection of actual receipts before dispatch."
    return ""


def record_shipment(ws, request, user, *, reference, proof, destination, due_at):
    """Returns the shipment and whether it had already been recorded."""
    ticket = ws.tickets.get(request["ticketId"])
    validate_due(due_at, ws.now)
    user = require_action(ws, user, "logistics", ticket)
    reference, proof, sent = service_text(reference), service_text(proof), request.get("shipment")
    if sent and sent["reference"] == reference and sent["proof"] == proof and destination is True and sent["actorId"] == user["id"] and same_json(sent["scope"], scope_key(request)):
        return sent, True
    issue = SENT_ALREADY if sent else dispatch_issue(ws, request)
    if issue:
        raise Refused(issue, record=lambda ws: replacement_event(ws, ws.requests.get(request["id"]), user, "Dispatch refused", issue))
    if not reference_key(reference) or not proof or destination is not True:
        raise Refused("Record the shipment reference, dispatch evidence and destination check.")
    if ws.requests.where(shipmentRef=reference_key(reference)) or ws.returns.where(dispatchRef=reference_key(reference)):
        raise Refused("This shipment reference is already recorded.")
    shipment = {"dispatchKey": f"{request['id']}/{request['revision']}", **({"priorShipment": request["repeat"]["priorShipment"]} if (request.get("repeat") or {}).get("priorShipment") else {}), **pick(request, ("allocation",)),
                "requestId": request["id"], "revision": request["revision"], "scope": scope_key(request), "reference": reference, "proof": proof, "lines": [dict(i) for i in request["replacementLines"]],
                "actorId": user["id"], "actor": user["name"], "at": ws.now}
    request["shipment"] = shipment
    replacement_event(ws, request, user, "Dispatched", reference)
    book, r = TaskBook(ws, user), linked_return(ws, request)
    if r:
        r.update(dispatch=reference, dispatchLines=[dict(i) for i in shipment["lines"]], dispatchEvidence=proof, dispatchedAt=ws.now)
        if not return_outstanding(r) and inspection_satisfied(r):
            book.finish_source("return", r["id"], "Replacement dispatched after receipt")
    owner = cs_owner(ws, request, ticket)
    if not owner:
        raise Refused("Assign an eligible CS owner before recording this dispatch.")
    book.transition("request", request["id"], ticket["id"], "remedy", "Verify replacement delivery and remedy outcome", owner, due_at, "Replacement dispatched")
    ticket_log(ws, ticket, user, "Replacement dispatch", f"{request['id']} revision {request['revision']}: {reference} · {_labels(shipment['lines'])}. Delivery is not yet confirmed.")
    return shipment, False


def _labels(lines):
    return " + ".join(f"{i['expected']} × {i['name']} ({i['sku']})" for i in lines or [])
