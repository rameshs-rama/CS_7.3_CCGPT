"""Asking to stop collecting items that are still owed back (reference: rma-waivers.js, portal.js syncReturnWork).

A waiver needs its own manager decision. It never marks anything received, refunded or delivered.
"""
import hashlib

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import js_json, ms, pick, same_json, stamp
from .access import approvers, current_user, eligible_user, eligible_users, manager_may_decide, own_whole_waiver, preferred_owner
from .replacements import scope_confirmed
from .returns import _applies, find_waiver, inspection_satisfied, pending_receipt_check, return_balance, return_outstanding, return_scope, waiver_pending
from .service import assert_service_worker, service_text, whole
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due

RESULTS = {"Approve": "Approved", "Reject": "Rejected", "Need information": "Need information"}
NO_ACCESS = "CS or Logistics permission within this country is required"
SELF_REVIEW = "Self-review refused"
SECOND_PERSON = "Nothing would come back under this waiver, so a different eligible manager must decide it."


def waiver_snapshot(r):
    """Everything on the return that the request for a waiver was based on."""
    approved = [pick(w, ("id", "lines")) for w in r.get("waivers") or [] if _applies(r, w)]
    return js_json({"scope": return_scope(r), "received": [i["received"] for i in r["items"]], "receiptVersion": r.get("receiptVersion") or 0, "condition": r.get("condition") or "", "hold": r.get("hold") or "", "approved": approved})


def waiver_token(w):
    return hashlib.sha256(js_json([w.get("version") or 1, w["status"], w["scope"], w["snapshot"], len([h for h in w.get("history") or [] if h["action"] != SELF_REVIEW])]).encode()).hexdigest()[:32]


def find_return(ws, return_id):
    found = ws.returns.get(return_id)
    if not found:
        raise NotFound("Return not found.")
    return found


def waiver_context(ws, waiver_id):
    w = find_waiver(ws, waiver_id)
    if not w:
        raise NotFound("Waiver not found.")
    return w, ws.returns.get(w["returnId"]), ws.tickets.get(w["ticketId"])


def _current(ws, r):
    ticket, request = ws.tickets.get(r["ticketId"]), ws.requests.get(r["requestId"])
    if ticket["status"] in ("Resolved", "Closed"):
        raise Refused("Reopen the ticket in the CS workspace before recording new return activity.")
    if request["status"] != "Approved" or not request.get("final") or r.get("hold") or request.get("supersededBy"):
        raise Refused("A current approved RMA without a scope hold is required.")
    return ticket, request


def may_ask(ws, user, ticket):
    return eligible_user(ws, user, "work", ticket) or eligible_user(ws, user, "logistics", ticket)


def _manager(ws, user, ticket):
    return eligible_user(ws, user, "read", ticket) and manager_may_decide(user, ticket)


def decision_owners(ws, r, waiver, ticket):
    """Who may decide this waiver. A waiver of the whole return is never decided by somebody who asked for it."""
    return [u for u in approvers(ws, ticket) if not own_whole_waiver(ws, r, waiver, u)]


def _second_person(ws, r, waiver, owner_id):
    if own_whole_waiver(ws, r, waiver, ws.users.get(owner_id)):
        raise Refused(SECOND_PERSON + " Choose another manager.")


def next_owners(ws, result, ticket):
    """Who continues after the decision: CS tells the customer, CS or Logistics supplies missing information."""
    return [u for u in ws.users if eligible_user(ws, u, "work", ticket) or result == "Need information" and eligible_user(ws, u, "logistics", ticket)]


def cs_owner(ws, request, ticket):
    pool = [u["id"] for u in eligible_users(ws, "work", ticket)]
    return next((i for i in (request.get("requesterId"), ticket.get("ownerId")) if i in pool), pool[0] if pool else "")


def initialise_history(r):
    if r.get("receiptHistory") is None:
        r["receiptHistory"] = [{"type": "Imported snapshot", "at": None, "actor": None, "note": "Earlier receipt event history is unavailable.", "items": [dict(i) for i in r["items"]],
                                "proof": r.get("proof") or "", "condition": r.get("condition") or "Not recorded", "receivedAt": r.get("receivedAt")}]
    r["receiptVersion"] = r.get("receiptVersion") or 0


def request_waiver(ws, r, user, *, version, lines, reason, evidence, owner_id, due_at):
    ticket = ws.tickets.get(r["ticketId"])
    if not eligible_user(ws, user, "logistics", ticket):
        assert_service_worker(ws, ticket, user, version)
    elif ticket["version"] != version:
        raise Conflict("The ticket changed. Review the current return balance before asking for a waiver.")
    if pending_receipt_check(r):
        raise Refused("Review the pending early arrival before requesting a collection waiver.")
    ticket, request = _current(ws, r)
    user = current_user(ws, user)
    if not may_ask(ws, user, ticket):
        raise Denied(NO_ACCESS + " to request a waiver.")
    if any(waiver_pending(w) for w in r.get("waivers") or []):
        raise Refused("An undecided waiver already exists. Review or withdraw it first.")
    reason, evidence = service_text(reason), service_text(evidence)
    if not reason or not evidence:
        raise Refused("Record the collection waiver reason and supporting evidence.")
    if owner_id not in [u["id"] for u in approvers(ws, ticket)] or not _manager(ws, ws.users.get(owner_id), ticket):
        raise Refused("Select an eligible manager to decide this waiver.")
    try:
        due = validate_due(due_at, ws.now)
    except Refused as error:
        raise Refused("Choose a future decision deadline.") from error
    balance, seen, selected = {i["lineId"]: i for i in return_balance(r)}, set(), []
    for line in lines:
        item, quantity = balance.get(line["lineId"]), 0 if line["quantity"] == 0 else whole(line["quantity"])
        if not item or item["lineId"] in seen or quantity is None or quantity > item["remaining"]:
            raise Refused("Waive only whole quantities still due back on each existing line.")
        seen.add(item["lineId"])
        if quantity:
            selected.append({**pick(item, ("lineId", "productId", "name", "sku")), "quantity": quantity, "expected": item["expected"], "received": item["received"], "remainingAtRequest": item["remaining"]})
    if not selected:
        raise Refused("Select at least one outstanding item to waive.")
    _second_person(ws, r, {"lines": selected, "requesterId": user["id"]}, owner_id)
    initialise_history(r)
    w = {"id": f"WV-{ws.next_id()}", "returnId": r["id"], "rma": r["rma"], "ticketId": r["ticketId"], "requestId": request["id"], "revision": request["revision"], "scope": return_scope(r), "snapshot": waiver_snapshot(r),
         "lines": selected, "reason": reason, "evidence": evidence, "requesterId": user["id"], "requestedBy": user["name"], "requestedAt": ws.now, "ownerId": owner_id, "dueAt": due, "status": "Pending decision",
         "history": [{"action": "Requested", "actorId": user["id"], "actor": user["name"], "at": ws.now, "reason": reason, "evidence": evidence}]}
    r.setdefault("waivers", []).append(w)
    TaskBook(ws, user).create(ticket_id=ticket["id"], source_type="waiver", source_id=w["id"], step="decision", title=f"Decide remaining return waiver · {r['rma']}", owner_id=owner_id, due_at=due)
    ticket_log(ws, ticket, user, "Return waiver requested", f"{w['id']} · {r['rma']}: {', '.join(str(i['quantity']) + ' × ' + i['sku'] for i in selected)}. {reason}")
    return w


def _event(ws, w, user, action, note, **more):
    w["version"] = (w.get("version") or 1) + 1
    w["history"].append({"action": action, "actorId": user["id"], "actor": user["name"], **more, "at": ws.now, "note": note})


def _refused(ws, waiver_id, user):
    """The attempt stays on the waiver. It does not disturb a colleague who has the waiver open."""
    find_waiver(ws, waiver_id)["history"].append({"action": SELF_REVIEW, "actorId": user["id"], "actor": user["name"], "roles": list(user["roles"]), "at": ws.now, "note": SECOND_PERSON})


def decide_waiver(ws, waiver_id, user, *, token, result, note, confirmed, owner_id, due_at):
    w, r, ticket = waiver_context(ws, waiver_id)
    ticket, request = _current(ws, r)
    user = current_user(ws, user)
    if pending_receipt_check(r):
        raise Refused("Review the pending early arrival before deciding this waiver.")
    if not _manager(ws, user, ticket):
        raise Denied("An eligible Country Manager, Head of CS or Super Admin must decide this waiver.")
    due = validate_due(due_at, ws.now)
    if owner_id not in [u["id"] for u in next_owners(ws, result, ticket)]:
        raise Refused("Choose an eligible next task owner.")
    if token != waiver_token(w):
        raise Conflict("The waiver information changed. Reopen and review the latest response before deciding.")
    if w["status"] != "Pending decision":
        raise Conflict("Open the current pending waiver.")
    note = service_text(note)
    if result not in RESULTS or not note:
        raise Refused("Choose a decision and record a decision note.")
    if not same_json(w["scope"], return_scope(r)) or not same_json(w["snapshot"], waiver_snapshot(r)) or w["requestId"] != request["id"] or w["revision"] != request["revision"]:
        raise Refused("The return changed since this waiver was requested. Withdraw it and submit a fresh request using the current quantities.")
    if result == "Approve" and confirmed is not True:
        raise Refused("Explicitly approve waiving collection of the quantities shown.")
    if own_whole_waiver(ws, r, w, user):
        raise Denied(SECOND_PERSON + " The request stays pending.", record=lambda ws: _refused(ws, waiver_id, user))
    w["status"] = RESULTS[result]
    _event(ws, w, user, w["status"], note, roles=list(user["roles"]))
    if result != "Need information":
        w.update(actorId=user["id"], actor=user["name"], roles=list(user["roles"]), decidedAt=ws.now, decisionNote=note)
    step, title = {"Approved": ("customer-update", "Tell customer which return quantities are waived"), "Need information": ("information", "Provide information for return waiver"),
                   "Rejected": ("rejection", "Explain rejected return waiver to customer")}[w["status"]]
    TaskBook(ws, user).transition("waiver", w["id"], ticket["id"], step, title, owner_id, due, "Waiver decision: " + w["status"])
    if w["status"] == "Approved":
        sync_return_work(ws, r, user, due, "Collection waived by " + w["id"], waiver=True)
    ticket_log(ws, ticket, user, "Return waiver decision", f"{w['id']}: {w['status']}. {note}. Original physical receipts retained.")
    return w


def answer_waiver(ws, waiver_id, user, *, token, note, owner_id, due_at):
    w, r, ticket = waiver_context(ws, waiver_id)
    ticket, request = _current(ws, r)
    user = current_user(ws, user)
    if not may_ask(ws, user, ticket):
        raise Denied(NO_ACCESS + ".")
    if token != waiver_token(w) or w["status"] != "Need information":
        raise Conflict("This waiver is not awaiting information.")
    if not same_json(w["snapshot"], waiver_snapshot(r)) or w["revision"] != request["revision"]:
        raise Refused("The return changed. Withdraw this request and submit a fresh waiver.")
    note, due = service_text(note), ms(stamp(due_at))
    if not note or not _manager(ws, ws.users.get(owner_id), ticket) or due is None or due <= ms(ws.now):
        raise Refused("Record the information, an eligible decision owner and a future deadline.")
    _second_person(ws, r, w, owner_id)
    w.update(status="Pending decision", ownerId=owner_id, dueAt=stamp(due_at))
    _event(ws, w, user, "Information supplied", note)
    TaskBook(ws, user).transition("waiver", w["id"], ticket["id"], "decision", f"Decide remaining return waiver · {r['rma']}", owner_id, due_at, "Information supplied: " + note)
    ticket_log(ws, ticket, user, "Waiver information", f"{w['id']}: {note}")
    return w


def withdraw_waiver(ws, waiver_id, user, *, token, note):
    w, r, ticket = waiver_context(ws, waiver_id)
    if pending_receipt_check(r):
        raise Refused("Review the pending early arrival before requesting a collection waiver.")
    ticket, _ = _current(ws, r)
    user = current_user(ws, user)
    if not may_ask(ws, user, ticket) and not _manager(ws, user, ticket):
        raise Denied("CS, Logistics or manager authority within this country is required.")
    note = service_text(note)
    if token != waiver_token(w):
        raise Conflict("The waiver information changed. Reopen and review the latest response before deciding.")
    if not waiver_pending(w) or not note:
        raise Refused("Only an undecided waiver can be withdrawn, with a reason.")
    w["status"] = "Withdrawn"
    _event(ws, w, user, "Withdrawn", note)
    TaskBook(ws, user).finish_source("waiver", w["id"], note, "cancelled")
    ticket_log(ws, ticket, user, "Waiver withdrawn", f"{w['id']}: {note}")
    return w


def sync_return_work(ws, r, user, due, reason, waiver=False):
    """Bring the return's stage and its next follow-up in line with what is still owed, received and inspected."""
    ticket, request, book = ws.tickets.get(r["ticketId"]), ws.requests.get(r["requestId"]), TaskBook(ws, user)
    outstanding, inspected = return_outstanding(r), inspection_satisfied(r)
    owner = r["ownerId"] if r.get("ownerId") in [u["id"] for u in eligible_users(ws, "logistics", ticket)] else preferred_owner(ws, "logistics", ticket)
    if outstanding:
        r["stage"] = "Partial receipt" if any(i["received"] for i in r["items"]) else "Awaiting receipt"
    else:
        r["stage"] = "Inspection required" if not inspected else "Collection settled with waiver" if any(i["waived"] for i in return_balance(r)) else "Matched receipt"
    ticket["status"] = "Waiting for return" if any(return_outstanding(x) for x in ws.returns.where(ticketId=ticket["id"])) else "In progress"
    steps = lambda step: ws.tasks.where(sourceType="return", sourceId=r["id"], step=step, status="open")  # noqa: E731
    asked = lambda step: ws.tasks.where(sourceType="request", sourceId=request["id"], step=step, status="open")  # noqa: E731

    def end(step, status="completed"):
        for task in steps(step):
            book.finish(task, reason, status)

    if outstanding:
        if not (waiver and steps("receipt")):
            book.transition("return", r["id"], ticket["id"], "receipt", "Follow up remaining return quantities", owner, due, reason)
        return
    end("receipt", "cancelled" if waiver else "completed")
    if not inspected:
        book.transition("return", r["id"], ticket["id"], "inspection", "Inspect physically received items", owner, due, reason)
        return
    end("inspection")
    if request["kind"] == "Replacement" and not (request.get("shipment") or r.get("dispatch")):
        if not asked("fulfil"):
            book.transition("return", r["id"], ticket["id"], "release", "Record approved replacement dispatch", owner, due, reason)
        return
    end("release")
    if request["kind"] != "Replacement" and not scope_confirmed(request) and not asked("remedy"):
        book.transition("request", request["id"], ticket["id"], "remedy", "Verify agreed return remedy with customer / finance", cs_owner(ws, request, ticket), due, reason)
