"""What a cancellation still owes before its ticket can close (reference: cancellations.js)."""
from ..js import js_json, pick, same_json, trim
from .finance import refund_requirement_issue
from .replacements import scope_confirmed
from .returns import inspection_satisfied, return_outstanding, return_waiver_issue

TOO_LATE = "Not possible after dispatch"


def cancellation_scope(r):
    return js_json({**pick(r, ("id", "revision")), **({"items": r["itemLines"]} if "itemLines" in r else {})})


def cancellation_executed(r):
    """The cancellation already took effect, so a later amendment cannot erase it."""
    return bool(r) and r["kind"] == "Cancellation" and r["status"] == "Approved" and (r.get("cancel") == "Confirmed cancelled" or r.get("stop") == "Already dispatched" or (r.get("execution") or {}).get("outcome") == TOO_LATE)


def alternative_issue(ws, r, other_id):
    q = ws.requests.get(other_id) if other_id else None
    if not q or q["id"] == r["id"] or q["ticketId"] != r["ticketId"] or q["kind"] != "Return" or q.get("supersededBy"):
        return "Select a current return request on this same ticket."
    if not all(any(j["productId"] == i["productId"] and j["expected"] >= i["expected"] for j in q["itemLines"]) for i in r.get("itemLines") or []):
        return "The alternative return must cover every cancellation item and quantity."
    return ""


def cancellation_resolution_issue(ws, r):
    issue = refund_requirement_issue(ws, r)
    if issue:
        return issue
    if r.get("stop") == "Stopped before dispatch" and r.get("cancel") == "Confirmed cancelled":
        return ""
    e = r.get("execution") or {}
    if e.get("outcome") != TOO_LATE or not same_json(e.get("scope"), cancellation_scope(r)) or not trim(e.get("proof")):
        return "Confirm warehouse stop and external order cancellation before resolving, or record cancellation not possible and its alternative return."
    issue = alternative_issue(ws, r, e.get("alternativeRequestId"))
    if issue:
        return issue
    q = ws.requests.get(e["alternativeRequestId"])
    if q["status"] != "Approved" or not q.get("final"):
        return "The alternative return still requires manager approval."
    ret = next(iter(ws.returns.where(requestId=q["id"])), None)
    if not ret or return_outstanding(ret) or not inspection_satisfied(ret) or return_waiver_issue(ws, r["ticketId"]) or not scope_confirmed(q):
        return "Complete the linked alternative return, inspection or waiver, and confirmed remedy before retiring the cancellation obligation."
    return ""
