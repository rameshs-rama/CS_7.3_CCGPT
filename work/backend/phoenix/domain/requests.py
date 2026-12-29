"""Cancellations, returns and replacements: asked for by CS, decided by a manager (reference: portal.js requestService, saveDecision, answerRequest).

Approval and what actually happens in the warehouse are recorded separately. A revision never
erases an earlier decision, a received item or an executed cancellation.
"""
from ..errors import Conflict, Denied, NotFound, Refused
from ..js import ms, trim
from .access import approvers, eligible_user, eligible_users, exception_askers, has_grant, manager_may_decide, preferred_owner, role_names
from .cancellations import cancellation_executed
from .replacements import (PATHS, approve_scope, assert_service_decision, no_return, path_of, refuse_self_review, scope_key, self_review, submission_issue,
                           validate_replacement_scope, waiver_approved)
from .reservations import QUEUE, independent_managers, link_duplicate, replacement_event, replacement_plan, route_no_return
from .returns import return_outstanding
from .service import assert_service_worker, return_quantity_issue, service_identity, service_text, whole
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due
from .waivers import cs_owner, sync_return_work

KINDS = ("Return", "Replacement", "Cancellation")
CONDITIONS = {"Replacement": PATHS, "Cancellation": ("Confirm warehouse stop",), "Return": ("Warehouse receipt required",)}
RESULTS = {"Approve": "Approved", "Reject": "Rejected", "Need information": "Need information"}
CHANGED = "This request changed. Open its current revision and review the order again."


def find_request(ws, request_id):
    found = ws.requests.get(request_id)
    if not found:
        raise NotFound("Request not found.")
    return found


def label_lines(lines):
    return " + ".join(f"{i['expected']} × {i['name']} ({i['sku']})" for i in lines or [])


def fixed_obligation(request):
    """Something already happened under this request. More items need a request of their own."""
    return bool(request) and bool(cancellation_executed(request) or request.get("refundTreatment") == "Refund required" or request.get("shipment") or request.get("confirmation"))


def checked_lines(ws, lines, brand, previous=()):
    if not lines:
        raise Refused("Select at least one product and quantity.")
    used, checked = set(), []
    for line in lines:
        product = ws.products.get(line["productId"])
        kept = next((i for i in previous or [] if i["lineId"] == line["lineId"] and i["productId"] == line["productId"]), None)
        if not product or not kept and (not product["active"] or product.get("deleted") or product["brand"] not in (brand, "Both brands")):
            raise Refused("Choose an active product for this brand.")
        if product["id"] in used:
            raise Refused("Use one row per product; combine repeated quantities.")
        used.add(product["id"])
        expected = whole(line["expected"], 999)
        if expected is None:
            raise Refused("Quantity must be a whole number from 1 to 999.")
        checked.append({"lineId": line["lineId"], "productId": product["id"], "expected": expected, "name": (kept or {}).get("name") or product["name"], "sku": (kept or {}).get("sku") or product["sku"]})
    return checked


def linked_returns(ws, request):
    """Returns registered under this request or any revision before it."""
    ids = []
    while request and request["id"] not in ids:
        ids.append(request["id"])
        request = ws.requests.get(request.get("previousId"))
    return sorted((r for i in ids for r in ws.returns.where(requestId=i)), key=ws.returns.place)


def validate_revision(ws, previous, lines):
    if previous.get("shipment"):
        raise Refused("A shipment is already recorded. Create a separate service request for further work.")
    if fixed_obligation(previous):
        raise Refused("This request has a recorded outcome or refund promise. Keep it active and create a separate request for additional items.")
    for r in linked_returns(ws, previous):
        if any(c["status"] == "Pending" for c in r.get("dateChecks") or []):
            raise Refused("Review the pending early arrival before revising the return scope.")
        if any(w["status"] in ("Pending decision", "Need information", "Approved") for w in r.get("waivers") or []):
            raise Refused("This RMA has a pending or approved collection waiver. Withdraw an undecided waiver first, or create a separate service request. Receipt and waiver history must stay linked.")
        if r.get("dispatch"):
            raise Refused("A shipment is already recorded. Create a separate service request for further work.")
        for item in r["items"]:
            kept = next((i for i in lines if i["lineId"] == item["lineId"] and i["productId"] == item["productId"]), None)
            if item["received"] > 0 and (not kept or kept["expected"] < item["received"]):
                raise Refused("Keep each received product line and at least its received quantity.")


def next_revision(ws, previous):
    return 1 + max([previous["revision"], *(r["revision"] for r in ws.requests.where(previousId=previous["id"]))]) if previous else 1


def _hold_text(request):
    return f"Revision {request['revision']} awaits approval"


def _hold(ws, r, user, request, action):
    r.setdefault("holdHistory", []).append({"at": ws.now, "actorId": user["id"], "requestId": request["id"], "action": action})


def revision_issue(previous):
    """Why a new revision cannot start from this one, or an empty text."""
    if previous.get("supersededBy") or previous.get("restoredRequestId"):
        return "Open the current request revision before changing scope."
    return "This request has a recorded outcome. Start a separate request for any additional items." if fixed_obligation(previous) else ""


def submit_request(ws, ticket, user, *, version, kind, condition, owner_id, due_at, reason, verified, items, out, exception="", repeat_reason="", repeat_evidence="", prior_request_id="", previous=None):
    if previous:
        if previous["ticketId"] != ticket["id"]:
            raise NotFound("Request not found.")
        issue = revision_issue(previous)
        if issue:
            raise Conflict(CHANGED) if previous.get("supersededBy") else Refused(issue)
    user = assert_service_worker(ws, ticket, user, version)
    order = service_identity(ws, ticket)
    if verified is not True:
        raise Refused("Verify the order, items and quantities for this revision.")
    reason = service_text(reason)
    if not reason:
        raise Refused("Record a meaningful reason for the service request.")
    due, exempt = validate_due(due_at, ws.now), kind == "Replacement" and condition == PATHS[2]
    if not exempt and owner_id not in [u["id"] for u in approvers(ws, ticket)]:
        raise Refused("Select an eligible decision owner.")
    if kind not in KINDS:
        raise Refused("Choose a cancellation, return or replacement.")
    if previous and previous["kind"] != kind:
        raise Refused("Keep this service action when revising. Use a separate request for a different action.")
    before = previous or {}
    lines = [] if exempt else checked_lines(ws, items, ticket["brand"], before.get("itemLines"))
    sent = checked_lines(ws, out, ticket["brand"], before.get("replacementLines")) if kind == "Replacement" else []
    exception = service_text(exception) if exempt else ""
    validate_replacement_scope(ws, kind=kind, condition=condition, inbound=lines, outbound=sent, exception=exception, previous=previous)
    if previous:
        validate_revision(ws, previous, lines)
    if condition not in CONDITIONS[kind]:
        raise Refused("Select the release condition for this action.")
    book = TaskBook(ws, user)
    r = {"id": f"AR-{ws.next_id()}", "ticketId": ticket["id"], "kind": kind, "condition": condition, "itemLines": lines, "replacementLines": sent, "items": label_lines(lines), "exceptionReason": exception, "reason": reason,
         "affectedProduct": {out_key: ticket[key] for out_key, key in (("productId", "productId"), ("name", "product"), ("sku", "sku")) if key in ticket}, "requesterId": user["id"], "approverId": owner_id, "ownerId": owner_id,
         "owner": book.owner(owner_id), "due": due, "orderSnapshot": order, "revision": next_revision(ws, previous), **({"previousId": previous["id"]} if previous else {}), "status": "Pending decision", "final": False}
    issue = return_quantity_issue(ws, r)
    if issue:
        raise Refused(issue)
    if kind == "Replacement":
        r.update(replacement_plan(ws, ticket, r, repeat_reason, repeat_evidence, prior_request_id))
        if exempt:
            owner_id = route_no_return(ws, ticket, r, owner_id)
    r["submittedScope"] = scope_key(r)
    ws.requests.add(r)
    if previous:
        previous["supersededBy"] = r["id"]
        if previous["status"] != "Approved":  # the last approved duties stay in force while managers review a change
            book.finish_source("request", previous["id"], "Superseded by " + r["id"], "cancelled")
        for ret in linked_returns(ws, previous):
            if not ret.get("dispatch"):
                ret["hold"] = _hold_text(r)
                _hold(ws, ret, user, r, ret["hold"])
    for task in ws.tasks.where(sourceType="ticket", sourceId=ticket["id"], step="followup", status="open"):
        book.finish(task, "Service request raised: " + r["id"])
    book.transition("request", r["id"], ticket["id"], "decision", "Escalated · assign independent manager" if r.get("escalatedAt") else f"Decide {kind.lower()} request", owner_id, due, "Request submitted")
    ticket["status"] = "Pending review"
    asked = "No return requested; reason: " + exception if exempt else "Expected back / affected: " + label_lines(lines)
    ticket_log(ws, ticket, user, "Service request", f"{r['id']} revision {r['revision']}: {kind} · {condition}. {asked}{'; Replacement: ' + label_lines(sent) if sent else ''}. {reason}")
    return r


def join_existing(ws, ticket, user, request_id, *, version):
    """The customer reports the same fault again. This ticket points at the request that already covers it."""
    user = assert_service_worker(ws, ticket, user, version)
    found = link_duplicate(ws, ticket, request_id, user)
    ticket_log(ws, ticket, user, "Linked replacement", f"{found['id']} on {found['ticketId']}. Existing decision and quantity retained.")
    return found


def may_decide(ws, user, ticket):
    return has_grant(ws, user, "read") and manager_may_decide(user, ticket)


def open_own_exception(ws, request, user):
    """A manager opened their own no-return request to decide it. The attempt is refused and kept."""
    ticket = ws.tickets.get(request["ticketId"])
    if not may_decide(ws, user, ticket) or not self_review(ws, request, user) or request.get("final") or request.get("supersededBy") or request["status"] != "Pending decision":
        raise Refused("Open the current pending decision request.")
    refuse_self_review(request, user, "Open approval", "You requested this no-return exception. Another eligible manager must decide it. Changing roles cannot approve your own request.")


def _next_step(request):
    kind = request["kind"]
    if request["status"] == "Rejected":
        return "rejection", f"Explain rejected {kind.lower()} request to customer"
    if request["status"] == "Need information":
        return "information", "Provide requested information"
    return "fulfil", ("Confirm warehouse stop and external cancellation" if kind == "Cancellation" else "Record approved replacement shipment — no return required" if no_return(request) else "Register RMA and confirm release conditions")


def decide(ws, request, user, *, token, result, reason, owner_id, due_at, waiver_confirmed=False, repeat_confirmed=False):
    """One decision for one revision. Whoever saves second is told to look again."""
    ticket = ws.tickets.get(request["ticketId"])
    if not may_decide(ws, user, ticket):
        raise Denied("Final decision is not allowed for your current role.")
    if result not in RESULTS:
        raise Refused("Choose a decision.")
    if owner_id not in [u["id"] for u in eligible_users(ws, "logistics" if result == "Approve" else "work", ticket)]:
        raise Refused("The next owner is no longer eligible. Review the decision.")
    reason = service_text(reason)
    if not reason:
        raise Refused("Record the decision note.")
    user = assert_service_decision(ws, request, user, token)
    due, previous = validate_due(due_at, ws.now), ws.requests.get(request.get("previousId"))
    if request.get("escalatedAt"):  # the reviewer became available before the queue was next looked at
        _route(ws, request, None)
    if result == "Approve":
        if previous:
            validate_revision(ws, previous, request["itemLines"])
        approve_scope(ws, request, user, reason=reason, waiver_confirmed=waiver_confirmed is True, repeat_confirmed=repeat_confirmed is True)
    book, status = TaskBook(ws, user), RESULTS[result]
    request.update(decisionVersion=(request.get("decisionVersion") or 0) + 1, status=status, final=result != "Need information", actor=user["name"], actorRole=role_names(ws, user), approverId=user["id"], actorId=user["id"],
                   decisionReason=reason, decidedAt=ws.now, ownerId=owner_id, owner=book.owner(owner_id), due=due)
    affected = [r for r in linked_returns(ws, previous) if not r.get("dispatch")] if previous else []
    if previous and request["final"]:
        _settle_revision(ws, ticket, user, request, previous, affected, book)
    _next_work(ws, ticket, request, owner_id, due, book)
    ticket["status"] = "Pending review" if status == "Need information" else "In progress"
    if request["final"]:
        for ret in affected:
            open_work = ws.tasks.where(sourceType="return", sourceId=ret["id"], status="open")
            if status == "Approved":
                sync_return_work(ws, ret, user, due, "Revised scope approved")
            elif not return_outstanding(ret) or not open_work:
                sync_return_work(ws, ret, user, due, "Previous approved scope restored")
            else:
                ticket["status"] = "Waiting for return"
    exempt = f" No-return exception approved for this request and revision. Reason: {request['exceptionReason']}" if waiver_approved(request) else ""
    ticket_log(ws, ticket, user, "Decision", f"{request['kind']} approval {request['id']} revision {request['revision']}: {status}. {reason}{exempt}")
    return request


def _approved_before(ws, request):
    """The approved scope this chain of undecided changes started from, if there is one."""
    seen = {request["id"]}
    older = ws.requests.get(request.get("previousId"))
    while older and older["id"] not in seen and older["status"] != "Approved":
        seen.add(older["id"])
        older = ws.requests.get(older.get("previousId"))
    return older if older and older["status"] == "Approved" and older.get("supersededBy") in seen else None


def _settle_revision(ws, ticket, user, request, previous, affected, book):
    """An approved change replaces the earlier scope. A rejected one leaves it in force."""
    approved, base = request["status"] == "Approved", _approved_before(ws, request)
    if approved:
        for older in {r["id"]: r for r in (previous, base) if r}.values():
            book.finish_source("request", older["id"], "Replaced by approved revision " + request["id"], "cancelled")
    elif base:
        base.pop("supersededBy")
        base["rejectedRevisionId"] = request["id"]
        request["restoredRequestId"] = base["id"]
        ticket_log(ws, ticket, user, "Amendment rejected", f"{request['id']} rejected. Approved scope {base['id']} remains in effect.")
    for ret in affected:
        if approved:
            received = {(i["lineId"], i["productId"]): i["received"] for i in ret["items"]}
            ret["items"] = [{**i, "received": received.get((i["lineId"], i["productId"]), 0)} for i in request["itemLines"]]
            ret["requestId"] = request["id"]
        if ret.get("hold") == _hold_text(request):
            ret["hold"] = ""
        _hold(ws, ret, user, request, f"{request['status']} amendment. Effective scope {ret['requestId']}")


def _next_work(ws, ticket, request, owner_id, due, book):
    step, title = _next_step(request)
    registered = request["status"] == "Approved" and bool(ws.returns.where(requestId=request["id"]))
    advance = request["kind"] == "Replacement" and path_of(request) == PATHS[1]
    if registered and not advance:
        return book.finish_source("request", request["id"], "Approved revision continues in linked return task")
    return book.transition("request", request["id"], ticket["id"], step, "Record approved advance replacement shipment" if registered else title, owner_id, due, "Decision: " + request["status"])


def decision_owners(ws, request, ticket):
    """Who may decide this request now."""
    return independent_managers(ws, ticket, exception_askers(ws, request)) if no_return(request) else approvers(ws, ticket)


def answer_request(ws, request, user, *, version, answer, owner_id, due_at):
    ticket = ws.tickets.get(request["ticketId"])
    if not eligible_user(ws, user, "work", ticket):
        raise Denied("Provide information within this country is not allowed for your current role.")
    user = assert_service_worker(ws, ticket, user, version)
    issue = submission_issue(ws, request)
    if issue:
        raise Refused(issue)
    if request.get("final") or request.get("supersededBy") or request["status"] != "Need information":
        raise Conflict("This request no longer awaits information.")
    due = validate_due(due_at, ws.now)
    pool = [u["id"] for u in decision_owners(ws, request, ticket)]
    escalate = no_return(request) and not pool  # nobody independent is available: it waits in the queue
    if owner_id not in pool and not escalate:
        raise Refused("Select an eligible independent approver.")
    answer = service_text(answer)
    if not answer:
        raise Refused("Provide the requested information.")
    request.update(reason=f"{request['reason']} | CS response: {answer}", decisionVersion=(request.get("decisionVersion") or 0) + 1, status="Pending decision", approverId="" if escalate else owner_id)
    if escalate:
        owner_id = route_no_return(ws, ticket, request, "")
    TaskBook(ws, user).transition("request", request["id"], ticket["id"], "decision", "Escalated · assign independent manager" if escalate else f"Decide {request['kind'].lower()} request", owner_id, due, "Requested information supplied")
    ticket["status"] = "Pending review"
    ticket_log(ws, ticket, user, "Request information", f"{request['id']}: {answer}")
    return request


def release_escalated(ws, actor=None):
    """An independent manager is available again. Their review keeps the deadline that was promised."""
    for r in ws.requests.where(escalated="yes"):
        if not r.get("final") and not r.get("supersededBy") and r["status"] == "Pending decision":
            _route(ws, r, actor)


def _route(ws, r, actor):
    pool = independent_managers(ws, ws.tickets.get(r["ticketId"]), exception_askers(ws, r))
    task = next(iter(ws.tasks.where(sourceType="request", sourceId=r["id"], step="decision", status="open")), None)
    if not pool or not task:
        return
    owner = next((u for u in pool if u["id"] == r.get("ownerId")), pool[0])
    book = TaskBook(ws, actor)
    if task["ownerId"] != owner["id"]:
        book.revise(task, owner_id=owner["id"], due_at=task["dueAt"], reason="Eligible independent reviewer available")
    task["title"] = "Decide replacement request"
    r.update(escalatedAt=None, approverId=owner["id"])
    book.sync(r["ticketId"])
    replacement_event(ws, r, QUEUE, "Routed after escalation", owner["name"])


def next_owner(ws, result, request, ticket):
    return preferred_owner(ws, "logistics", ticket) if result == "Approve" else cs_owner(ws, request, ticket)


def latest_message(ws, ticket):
    """The customer's last words, from an email or a recorded contact."""
    contact = next((e for e in reversed(ticket.get("events") or []) if e["type"] == "Customer reply received"), None)
    mail = next((m for m in reversed(ws.messages.where(ticketId=ticket["id"])) if m["direction"] == "inbound" and m.get("state") != "Exception"), None)
    if mail and (not contact or (ms(mail.get("recordedAt")) or 0) > (ms(contact.get("recordedAt") or contact["at"]) or 0)):
        return mail["text"]
    return trim((contact or {}).get("text")) or ticket.get("description") or ""
