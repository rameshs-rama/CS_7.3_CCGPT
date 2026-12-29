"""Replacement arrangements and remedies (reference: replacements.js, MD-08)."""
from ..js import js_json, pick, same_json
from .returns import inspection_satisfied, return_outstanding

PATHS = ("Return first, then replace", "Replace now, return later", "Replace without a return")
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
