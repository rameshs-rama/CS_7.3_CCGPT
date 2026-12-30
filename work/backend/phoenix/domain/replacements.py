"""Replacement arrangements and remedies (reference: replacements.js, MD-08)."""
import hashlib
import json

from ..errors import Conflict, Denied, Refused
from ..js import canonical, js_json, pick, same_json, written
from .access import NO_RETURN, exception_askers, manager_may_decide, require_action, same_person
from .reservations import replacement_event, reservation_issue
from .returns import inspection_satisfied, return_outstanding
from .service import return_quantity_issue, service_identity, service_identity_issue

PATHS = ("Return first, then replace", "Replace now, return later", NO_RETURN)
_EARLIER_NAMES = {"Approved advance replacement": PATHS[1], "Warehouse receipt required": PATHS[0]}


def path_of(request):
    return _EARLIER_NAMES.get(request.get("condition"), request.get("condition"))


def no_return(request):
    return request["kind"] == "Replacement" and path_of(request) == PATHS[2]


def scope_key(request):
    renamed = {out: request[key] for out, key in (("inbound", "itemLines"), ("outbound", "replacementLines"), ("orderSnapshot", "orderSnapshot")) if key in request}
    path = path_of(request)
    return js_json({**pick(request, ("id", "revision", "kind")), **({"path": path} if path is not None else {}), **renamed, "exception": request.get("exceptionReason") or "", **pick(request, ("requesterId", "allocation", "repeat"))})


def approved_scope(request):
    return same_json(request.get("approvedScope"), scope_key(request))


def waiver_approved(request):
    """A no-return exception counts only for this revision, approved by somebody other than its requester."""
    w = request.get("waiver") or {}
    return (no_return(request) and request["status"] == "Approved" and bool(request.get("final")) and not request.get("supersededBy") and w.get("requestId") == request["id"] and w.get("revision") == request["revision"]
            and same_json(w.get("scope"), scope_key(request)) and bool(w.get("actorId")) and request.get("requesterId") != w["actorId"] and bool(w.get("at")) and bool(w.get("reason")))


def scope_confirmed(request):
    c = request.get("confirmation") or {}
    return c.get("requestId") == request["id"] and c.get("revision") == request["revision"]


def remedy_issue(ws, request, treatment=None):
    """Why the remedy for this approved request cannot be confirmed yet."""
    if not request or request.get("supersededBy") or request["status"] != "Approved" or not request.get("final"):
        return "Select the current approved request and revision."
    treatment = request.get("refundTreatment") if treatment is None else treatment
    if request["kind"] == "Return" and request.get("refundTreatment") == "Refund required" and treatment != "Refund required":
        return "A recorded refund promise cannot be removed. Complete the linked refund through Finance."
    ret = next(iter(ws.returns.where(requestId=request["id"])), None)
    if request["kind"] != "Replacement":
        return "" if ret and not return_outstanding(ret) and inspection_satisfied(ret) else "Settle the return balance by receipt or manager waiver, and inspect actual receipts before confirming this remedy."
    if not approved_scope(request):
        return "The replacement scope changed after approval."
    if no_return(request) and not waiver_approved(request):
        return "The no-return exception must be approved for this exact scope."
    if not no_return(request) and (not ret or ret.get("hold")):
        return "Register the required RMA and clear any scope hold first."
    s = request.get("shipment") or {}
    if s.get("requestId") != request["id"] or s.get("revision") != request["revision"] or not same_json(s.get("scope"), scope_key(request)):
        return "Record the approved replacement dispatch before confirming delivery."
    return ""


def validate_replacement_scope(ws, *, kind, condition, inbound, outbound, exception, previous):
    if kind != "Replacement":
        return
    path = _EARLIER_NAMES.get(condition, condition)
    if path not in PATHS:
        raise Refused("Choose a replacement arrangement.")
    if not outbound:
        raise Refused("Select the replacement products and quantities to send.")
    if path != PATHS[2]:
        if not inbound:
            raise Refused("Select the products and quantities expected back.")
        return
    if not written(exception):
        raise Refused("Explain why the customer does not need to return the faulty item.")
    if inbound:
        raise Refused("A no-return request must not include items expected back.")
    while previous:  # a new request never quietly removes a return that is already owed
        if ws.returns.where(requestId=previous["id"]):
            raise Refused("An RMA already exists for this request. Open that return and choose Request remaining return waiver to preserve its receipt and approval history.")
        previous = ws.requests.get(previous.get("previousId"))


def submission_issue(ws, request):
    """Why the submitted request no longer describes the current order and items, or an empty text."""
    issue = service_identity_issue(ws, request)
    if not issue and request.get("submittedScope") and not same_json(request["submittedScope"], scope_key(request)):
        return "The submitted items or quantities changed. Verify the items and submit a new revision."
    return issue


def decision_token(request):
    """What the reviewer was shown. Any change to the scope or the decision state makes it out of date."""
    shown = [json.loads(scope_key(request)), request["revision"], request["status"], bool(request.get("final")), request.get("supersededBy") or "", request.get("decisionVersion") or 0]
    return hashlib.sha256(canonical(shown).encode()).hexdigest()[:32]


def self_review(ws, request, user):
    """A person who asked for this no-return exception, under any role or account. A colleague's revision does not change that."""
    return no_return(request) and (not ws.users.get(request.get("requesterId")) or any(same_person(ws, asker, user["id"]) for asker in exception_askers(ws, request)))


def refuse_self_review(request, user, detail, message):
    """The attempt itself is kept on the request."""
    raise Denied(message, record=lambda ws: replacement_event(ws, ws.requests.get(request["id"]), user, "Self-review refused", detail))


def assert_service_decision(ws, request, user, token):
    ticket = ws.tickets.get(request["ticketId"])
    user = require_action(ws, user, "read", ticket)
    if not manager_may_decide(user, ticket):
        raise Denied("An eligible Country Manager, Head of CS or Super Admin must approve this request.")
    if self_review(ws, request, user):
        refuse_self_review(request, user, "Different staff member required", "No-return exceptions require a different eligible manager. This request stays pending for independent review.")
    if token != decision_token(request):
        raise Conflict("This request changed since the decision form opened. Review the current revision and decision state.")
    issue = submission_issue(ws, request)
    if issue:
        raise Refused(issue)
    if request["status"] != "Pending decision" or request.get("final") or request.get("supersededBy"):
        raise Conflict("Open the current pending decision request.")
    return user


def approve_scope(ws, request, user, *, reason, waiver_confirmed, repeat_confirmed):
    """Every condition of an approval, on current records. The caller has already checked the person."""
    issue = return_quantity_issue(ws, request)
    if issue:
        raise Refused(issue)
    validate_replacement_scope(ws, kind=request["kind"], condition=request["condition"], inbound=request.get("itemLines"), outbound=request.get("replacementLines"), exception=request.get("exceptionReason"), previous=ws.requests.get(request.get("previousId")))
    exception, repeat = no_return(request), request.get("repeat")
    if exception and not waiver_confirmed:
        raise Refused("Explicitly approve the no-return exception for this request and revision.")
    issue = reservation_issue(ws, request)
    if issue:
        raise Refused(issue, record=lambda ws: replacement_event(ws, ws.requests.get(request["id"]), user, "Reservation refused", issue))
    if repeat and not repeat_confirmed:
        raise Refused("Acknowledge the earlier replacement, quantity and evidence before approving.")
    if repeat:
        request["repeatApproval"] = {"actorId": user["id"], "at": ws.now, **pick(repeat, ("priorShipment", "reason"))}
    if not request.get("orderSnapshot"):
        request["orderSnapshot"] = service_identity(ws, ws.tickets.get(request["ticketId"]))
    request["approvedScope"] = scope_key(request)
    if request["kind"] == "Replacement":
        replacement_event(ws, request, user, "Approved replacement", reason)
    if exception:
        request["waiver"] = {"requestId": request["id"], "revision": request["revision"], "scope": request["approvedScope"], "actorId": user["id"], "actor": user["name"], "roles": list(user["roles"]),
                             "at": ws.now, "reason": request["exceptionReason"], "decisionNote": reason}
