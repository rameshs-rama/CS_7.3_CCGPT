"""What the warehouse and the store actually did about a cancellation, and what it still owes (reference: cancellations.js).

An approval is a decision, not an outcome. An order that already left keeps its approval and
points to the separate return that replaces it.
"""
import copy
import hashlib

from ..errors import Conflict, Refused
from ..js import canonical, js_json, pick, same_json, trim
from .access import require_action
from .finance import refund_requirement_issue
from .replacements import scope_confirmed
from .returns import inspection_satisfied, return_outstanding, return_waiver_issue
from .revisions import alternatives, same_service
from .service import service_identity_issue, service_text
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due
from .waivers import cs_owner

TOO_LATE = "Not possible after dispatch"
STOPS = ("Unconfirmed", "Stopped before dispatch", "Already dispatched")
CANCELS = ("Unconfirmed", "Confirmed cancelled")
TREATMENTS = ("No refund due", "Refund required")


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


def _came_back(ws, r):
    """The alternative return whose goods arrived or whose refund exists. Such a parcel cannot have been stopped."""
    for named in alternatives(ws, r):
        for q in same_service(ws, named).values():
            if q["kind"] == "Return" and (any(i["received"] for x in ws.returns.where(requestId=q["id"]) for i in x["items"]) or any(f["status"] != "Rejected" for f in ws.refunds.where(requestId=q["id"]))):
                return q
    return None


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


def cancellation_token(r):
    """The checks this person was shown. A second person's outcome makes it out of date."""
    shown = [cancellation_scope(r), r["status"], bool(r.get("final")), r.get("supersededBy") or "", r.get("executionVersion") or 0, r.get("stop") or "", r.get("cancel") or "", r.get("execution")]
    return hashlib.sha256(canonical(shown).encode()).hexdigest()[:32]


def record_cancellation(ws, r, user, *, token, stop, cancel, treatment, alternative_id, proof, due_at):
    """Record the outcome outside the desk. Returns whether nothing but the customer update is left."""
    ticket = ws.tickets.get(r["ticketId"])
    validate_due(due_at, ws.now)
    if ticket["status"] in ("Closed", "Resolved"):
        raise Refused("Reopen the ticket before recording cancellation checks.")
    user = require_action(ws, user, "logistics", ticket)
    if r["kind"] != "Cancellation" or r["status"] != "Approved" or not r.get("final") or r.get("supersededBy"):
        raise Refused("A current approved cancellation is required.")
    if token != cancellation_token(r):
        raise Conflict("The cancellation checks changed. Reopen the current outcome before saving.")
    issue = service_identity_issue(ws, r) if r.get("orderSnapshot") else ""
    if issue:
        raise Refused(issue)
    if stop not in STOPS or cancel not in CANCELS:
        raise Refused("Select valid external outcomes.")
    proof = service_text(proof)
    if not proof:
        raise Refused("Record meaningful external evidence for these checks.")
    dispatched = stop == "Already dispatched"
    if dispatched and cancel == "Confirmed cancelled":
        raise Refused("Already dispatched: record cancellation not possible and link a separate return approval.")
    if alternative_id and not dispatched:
        raise Refused("An alternative return applies only when cancellation was not possible after dispatch.")
    issue = alternative_issue(ws, r, alternative_id) if alternative_id else ""
    if issue:
        raise Refused(issue)
    if treatment and treatment not in TREATMENTS:
        raise Refused("Review refund eligibility and select a refund treatment.")
    if r.get("stop") == "Stopped before dispatch" and r.get("cancel") == "Confirmed cancelled" and (stop, cancel) != (r["stop"], r["cancel"]):
        raise Refused("A completed cancellation cannot be reversed here. Keep the original outcome and raise a separate request.")
    if r.get("stop") == "Already dispatched" and not dispatched:
        came_back = _came_back(ws, r)
        if came_back:
            raise Refused(f"The alternative return {came_back['id']} was already received or refunded, so this order did leave. Keep Already dispatched.")
    if r.get("refundTreatment") == "Refund required" and treatment and treatment != "Refund required":
        raise Refused("A recorded refund promise cannot be removed. Complete the linked refund through Finance.")
    keep = lambda key: {key: r[key]} if key in r else {}  # noqa: E731
    r["executionVersion"] = (r.get("executionVersion") or 0) + 1
    chosen = treatment or r.get("refundTreatment")
    r.setdefault("executionHistory", []).append({
        "at": ws.now, "actorId": user["id"], "actor": user["name"], "version": r["executionVersion"], "before": {**keep("stop"), **keep("cancel"), **keep("refundTreatment"), "execution": copy.deepcopy(r.get("execution")) or None},
        "stop": stop, "cancel": cancel, **({"refundTreatment": chosen} if chosen else {}), "proof": proof, "alternativeRequestId": alternative_id or ""})
    r.update(stop=stop, cancel=cancel, proof=proof)
    if treatment:
        r["refundTreatment"] = treatment
    r["execution"] = {"outcome": TOO_LATE, "scope": cancellation_scope(r), "alternativeRequestId": alternative_id or "", "proof": proof, "actorId": user["id"], "actor": user["name"], "at": ws.now} if dispatched else None
    done = not cancellation_resolution_issue(ws, r)
    if done:
        step, title = "customer-update", "Confirm cancellation fallback and completed return with customer" if r["execution"] else "Confirm cancellation and refund eligibility with customer"
    elif dispatched:
        step, title = "alternative", "Complete linked return, then review cancellation checks" if alternative_id else "Request separate return approval"
    else:
        step, title = "fulfil", "Confirm warehouse stop and external cancellation"
    owner = cs_owner(ws, r, ticket) if done or dispatched else user["id"]
    if not owner:
        raise Refused("Assign an eligible CS owner before recording these checks.")
    TaskBook(ws, user).transition("request", r["id"], ticket["id"], step, title, owner, due_at, "Cancellation execution recorded")
    ticket_log(ws, ticket, user, "Cancellation checks", f"{stop}; {cancel}. {'Alternative ' + alternative_id + '. ' if alternative_id else ''}{proof}")
    return done
