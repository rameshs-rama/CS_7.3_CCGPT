"""Returns from registration to a matched warehouse receipt (reference: rma-waivers.js, operations.js matchParcel, portal.js registerRma, receipt, followReturn).

Only a physical count changes what was received. A waiver, a parcel match or a date check never
does, and nothing here approves a refund. Counts are cumulative and earlier entries stay as they are.
"""
import hashlib

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import canonical, future, js_json, ms, pick, same_json, shown, stamp
from ..workspace import reference_key
from .access import current_user, eligible_user, eligible_users, manager_may_decide, require_action, same_person, user_in_scope
from .admin import admin_log
from .replacements import PATHS, no_return, path_of, submission_issue
from .returns import pending_receipt_check, return_outstanding, waiver_pending
from .revisions import newest, under_review
from .service import return_quantity_issue, service_text
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due
from .waivers import initialise_history, sync_return_work, waiver_snapshot

INSTRUCTIONS = ("Not yet sent", "Confirmed sent", "Delivery failed")
INSPECTIONS = ("Inspected — acceptable", "Damaged — review required")
FOLLOW_UPS = ("Awaiting first scan", "Customer has not replied", "Carrier delivered; receipt unconfirmed", "Instruction delivery failed", "Instructions confirmed sent")
SETTLED_FOLLOW_UPS = ("Review remaining remedy / inspection",)
NO_RMA = "A current approved RMA without a scope hold is required."
CLOSED_TICKET = "Reopen the ticket in the CS workspace before recording new return activity."
_ZONES = {"United Kingdom": "Europe/London", "United States": "America/New_York", "France": "Europe/Paris", "India": "Asia/Kolkata"}


def warehouse_zone(country):
    return _ZONES.get(country, "UTC")


def active_warehouses(ws, user=None):
    return [c["name"] for c in ws.master("Countries") if c["active"] and (not user or user_in_scope(user, {"country": c["name"]}))]


def _digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()[:32]


# ---- registering an RMA --------------------------------------------------------------------

def register_rma(ws, request, user, *, rma, warehouse, tracking, sent, due_at, proof):
    ticket = ws.tickets.get(request["ticketId"])
    user = require_action(ws, user, "logistics", ticket)
    if no_return(request):
        raise Refused("No RMA is required for this arrangement. Open the replacement shipment action.")
    rma, proof = service_text(rma), service_text(proof)
    if not reference_key(rma):
        raise Refused("Enter the RMA reference.")
    if not proof:
        raise Refused("Record meaningful label or evidence reference.")
    if warehouse not in active_warehouses(ws, user):
        raise Refused("Select a warehouse within your operational scope.")
    issue = submission_issue(ws, request) or return_quantity_issue(ws, request)
    if issue:
        raise Refused(issue)
    if request["kind"] not in ("Return", "Replacement") or request["status"] != "Approved" or not request.get("final") or request.get("supersededBy") or ws.returns.where(requestId=request["id"]):
        raise Conflict("Reopen the current approved return scope.")
    validate_due(due_at, ws.now)
    if ws.returns.where(rmaRef=reference_key(rma)):
        raise Refused("This RMA is already registered.")
    if sent not in INSTRUCTIONS:
        raise Refused("Select whether the customer has the return instructions.")
    r = {"rma": rma, "warehouse": warehouse, "tracking": service_text(tracking), "due": due_at, "proof": proof, "registeredAt": ws.now, "id": f"RET-{ws.next_id()}", "requestId": request["id"], "ticketId": ticket["id"],
         "stage": "Instruction delivery failed" if sent == "Delivery failed" else "Awaiting first scan", "ownerId": user["id"], "owner": user["name"], "items": [{**i, "received": 0} for i in request["itemLines"]],
         "sent": sent == "Confirmed sent", "dispatch": "", "waivers": [], "receiptHistory": [], "receiptVersion": 0}
    ws.returns.add(r)
    book = TaskBook(ws, user)
    if request["kind"] == "Replacement" and path_of(request) == PATHS[1]:
        book.transition("request", request["id"], ticket["id"], "fulfil", "Record approved advance replacement shipment", user["id"], due_at, "RMA registered: " + rma)
    else:
        book.finish_source("request", request["id"], "RMA registered: " + rma)
    book.transition("return", r["id"], ticket["id"], "receipt", "Confirm return scan and warehouse receipt", user["id"], due_at, "RMA registered")
    ticket["status"] = "Waiting for return"
    ticket_log(ws, ticket, user, "RMA registered", f"{rma} · {sent}")
    return r


# ---- warehouse receipts --------------------------------------------------------------------

def _receiving(ws, r):
    """A parcel that arrives while a change is undecided still counts against the scope in force.

    This exception covers physical scans only, never a waiver, a dispatch or a payment.
    """
    ticket, request = ws.tickets.get(r["ticketId"]), ws.requests.get(r["requestId"])
    if not ticket or ticket["status"] in ("Resolved", "Closed"):
        raise Refused(CLOSED_TICKET)
    change = newest(ws, request) if request and under_review(ws, request) else None
    held_for_change = change and change["ticketId"] == r["ticketId"] and r.get("hold") == f"Revision {change['revision']} awaits approval"
    if not request or request["status"] != "Approved" or not request.get("final") or (r.get("hold") or request.get("supersededBy")) and not held_for_change:
        raise Refused(NO_RMA)
    return ticket


def receiver(ws, r, user):
    user = require_action(ws, user, "logistics", _receiving(ws, r))
    if not r.get("warehouse") or not user_in_scope(user, {"country": r["warehouse"]}):
        raise Denied("Warehouse receipt permission within this RMA warehouse is required. Ask its authorised logistics team to record the receipt.")
    return user


def _order_date(ws, r):
    ticket = ws.tickets.get(r["ticketId"])
    link = ticket.get("shopifyLink") or {}
    order = ws.orders.get(link.get("orderId"))
    return order["createdAt"] if order and order["storeId"] == link.get("storeId") and order.get("createdAt") else ticket.get("orderCreatedAt") or r.get("orderCreatedAt")


def receipt_window(ws, r, received_at):
    """The arrival time, and whether it is earlier than the RMA. Compared by the minute, as it is typed."""
    order_date, occurred = _order_date(ws, r), stamp(received_at)
    at, cutoff = ms(occurred), ms(r.get("registeredAt") or ws.tickets.get(r["ticketId"]).get("created"))
    if at is None or at > ms(ws.now):
        raise Refused("Receipt time must be valid and cannot be in the future.")
    if r.get("receivedAt") and at < ms(r["receivedAt"]):
        raise Refused("This cumulative receipt cannot predate the previous receipt.")
    if order_date and at < ms(order_date):
        raise Refused("Receipt date cannot predate the order. Check the date or record an unmatched parcel.")
    return occurred, cutoff is not None and at // 60000 < cutoff // 60000, order_date


def _counted(r, quantities, condition, proof):
    """Whole cumulative counts per line, never below an earlier count nor above what is expected."""
    counts = [int(q) if isinstance(q, (int, float)) and not isinstance(q, bool) and q == q // 1 else None for q in quantities]
    if len(counts) != len(r["items"]) or any(q is None or q < i["received"] or q > i["expected"] for q, i in zip(counts, r["items"])) or not any(counts):
        raise Refused("Record valid cumulative physical quantities, with at least one item received.")
    if not service_text(proof) or condition not in INSPECTIONS:
        raise Refused("Record receipt evidence and the inspection outcome for all received items.")
    return counts


def _append(ws, r, user, *, quantities, condition, proof, occurred, recorded_at, note):
    initialise_history(r)
    before = [dict(i) for i in r["items"]]
    for item, quantity in zip(r["items"], quantities):
        item["received"] = quantity
    r.update(condition=condition, proof=proof, receivedAt=occurred, receiptVersion=r["receiptVersion"] + 1, inspectionScope=js_json([pick(i, ("lineId", "received")) for i in r["items"]]))
    r["receiptHistory"].append({"type": "Warehouse receipt / inspection", "at": recorded_at, "receivedAt": occurred, "warehouseTimeZone": warehouse_zone(r["warehouse"]), "note": note, "actorId": user["id"], "actor": user["name"],
                                "before": before, "items": [dict(i) for i in r["items"]], "proof": proof, "condition": condition})
    superseded = [w for w in r.get("waivers") or [] if waiver_pending(w)]
    for w in superseded:
        w["status"] = "Superseded by receipt"
        w["history"].append({"action": "Superseded by receipt", "actorId": user["id"], "actor": user["name"], "at": ws.now, "note": "Receipt or inspection changed. Request a new waiver against the current balance."})
    return superseded


def _finish_receipt(ws, r, user, superseded, *, condition, proof, due_at):
    book, ticket = TaskBook(ws, user), ws.tickets.get(r["ticketId"])
    for w in superseded:
        book.finish_source("waiver", w["id"], "Receipt or inspection changed; submit a fresh waiver", "cancelled")
    if r.get("hold"):
        r["stage"] = "Received during scope review" if all(i["received"] == i["expected"] for i in r["items"]) else "Partial receipt"
    else:
        sync_return_work(ws, r, user, due_at, "Warehouse receipt and inspection recorded")
    gone = " · Pending waiver superseded: " + ", ".join(w["id"] for w in superseded) if superseded else ""
    ticket_log(ws, ticket, user, "Warehouse receipt", f"{r['rma']} · {r['stage']} · {condition} · Evidence: {proof}{gone}")


def _record_receipt(ws, r, user, *, quantities, condition, proof, received_at, due_at):
    user = receiver(ws, r, user)
    if pending_receipt_check(r):
        raise Refused("Review the pending early arrival before recording another receipt.")
    counts, proof = _counted(r, quantities, condition, proof), service_text(proof)
    occurred, early, _ = receipt_window(ws, r, received_at)
    if early:
        raise Refused("Receipt predates registration. Correct the date or request supervisor review. Quantities are unchanged.")
    superseded = _append(ws, r, user, quantities=counts, condition=condition, proof=proof, occurred=occurred, recorded_at=ws.now, note="")
    _finish_receipt(ws, r, user, superseded, condition=condition, proof=proof, due_at=due_at)
    return r


def receipt_scope(r):
    """The lines a warehouse count belongs to. A form opened for other lines may not be saved."""
    return _digest([[i["lineId"], i["productId"], i["expected"]] for i in r["items"]])


def save_receipt(ws, r, user, *, baseline, scope, review, reference, owner_id, **count):
    """The count goes to a supervisor when its arrival is earlier than the RMA and the person asks for that review."""
    validate_due(count["due_at"], ws.now)
    if (r.get("receiptVersion") or 0) != baseline:
        raise Conflict("Another receipt was recorded. Check the latest quantities.")
    if scope != receipt_scope(r):
        raise Conflict("The approved return items changed. Reopen the return and count against the current items.")
    if review and receipt_window(ws, r, count["received_at"])[1]:
        return _queue_check(ws, r, user, reference=reference, owner_id=owner_id, **count)
    _record_receipt(ws, r, user, **count)


# ---- arrivals before registration -----------------------------------------------------------

def supervisors(ws, r, user):
    """Managers of this market and warehouse other than the person who counted the parcel."""
    ticket = ws.tickets.get(r["ticketId"])
    return [u for u in ws.users if eligible_user(ws, u, "read", ticket) and manager_may_decide(u, ticket) and user_in_scope(u, {"country": r.get("warehouse")}) and not same_person(ws, u["id"], user["id"])]


def check_token(entry):
    return _digest(entry)


def _queue_check(ws, r, user, *, quantities, condition, proof, received_at, reference, owner_id, due_at):
    user, ticket = receiver(ws, r, user), ws.tickets.get(r["ticketId"])
    if pending_receipt_check(r):
        raise Refused("A receipt is already awaiting a supervisor check.")
    counts, proof, reference = _counted(r, quantities, condition, proof), service_text(proof), service_text(reference)
    occurred, early, order_date = receipt_window(ws, r, received_at)
    if not early:
        raise Refused("This scan is within the receipt window. Save it as a normal receipt.")
    if not reference:
        raise Refused("Record a tracking or parcel reference to match this early arrival.")
    if owner_id not in [u["id"] for u in supervisors(ws, r, user)]:
        raise Refused("Choose another in-scope supervisor to check this historical parcel.")
    entry = {"status": "Pending", "actor": user["name"], "actorId": user["id"], "at": ws.now, "receivedAt": occurred, "warehouseTimeZone": warehouse_zone(r["warehouse"]), "reference": reference, "proof": proof,
             "quantities": counts, "condition": condition, "ownerId": owner_id, "due": stamp(due_at), "scope": waiver_snapshot(r), "orderDate": order_date or None}
    r.setdefault("dateChecks", []).append(entry)
    TaskBook(ws, user).create(ticket_id=ticket["id"], source_type="return", source_id=r["id"], step="date-check", title="Check early arrival · " + r["rma"], owner_id=owner_id, due_at=entry["due"])
    ticket_log(ws, ticket, user, "Receipt awaiting match", f"{r['rma']} · {reference} · {shown(occurred)} · {proof}")
    return entry


def decide_receipt_check(ws, r, user, *, token, result, note, order_date=""):
    """Another supervisor compares the parcel with the order. Only a match counts the items."""
    ticket, user, entry = _receiving(ws, r), current_user(ws, user), pending_receipt_check(r)
    if not entry or token != check_token(entry):
        raise Conflict("Open the current receipt exception.")
    if user["id"] not in [u["id"] for u in supervisors(ws, r, {"id": entry["actorId"]})]:
        raise Denied("A different in-scope supervisor must decide this receipt exception.")
    note = service_text(note)
    if not note or result not in ("Match", "Reject"):
        raise Refused("Record the supervisor decision and matching evidence.")
    superseded = []
    if result == "Match":
        _, _, source = receipt_window(ws, r, entry["receivedAt"])
        purchase = source or entry.get("orderDate") or order_date and stamp(order_date)
        if not purchase or ms(purchase) is None or ms(purchase) > ms(entry["receivedAt"]):
            raise Refused("Verify an order date on or before the physical receipt. Reject an impossible date.")
        if not same_json(entry["scope"], waiver_snapshot(r)):
            raise Refused("The RMA changed. Reject this exception and capture the current quantities.")
        counts = _counted(r, entry["quantities"], entry["condition"], entry["proof"])
        counted_by = receiver(ws, r, ws.users.get(entry["actorId"]))
        superseded = _append(ws, r, counted_by, quantities=counts, condition=entry["condition"], proof=entry["proof"], occurred=entry["receivedAt"], recorded_at=entry["at"],
                             note=f"Historical match authorised by {user['name']} · {entry['reference']} · {note}")
        entry["orderDate"] = purchase
    entry.update(status="Matched" if result == "Match" else "Rejected", decidedAt=ws.now, decidedById=user["id"], decidedBy=user["name"], note=note)
    book = TaskBook(ws, user)
    for task in ws.tasks.where(sourceType="return", sourceId=r["id"], step="date-check", status="open"):
        book.finish(task, f"Receipt {entry['status']} · {note}")
    ticket_log(ws, ticket, user, "Receipt date check", f"{entry['reference']} · {entry['status']} · {note}")
    if entry["status"] == "Matched":
        # The review may come after its own deadline. The next follow-up still needs a time ahead.
        due = entry["due"] if ms(entry["due"]) > ms(ws.now) else future(24, ws.now)
        _finish_receipt(ws, r, user, superseded, condition=entry["condition"], proof=entry["proof"], due_at=due)
    return entry


# ---- follow-up and unmatched parcels --------------------------------------------------------

def follow_up_results(r):
    return FOLLOW_UPS if return_outstanding(r) else SETTLED_FOLLOW_UPS


def follow_return(ws, r, user, *, revision, tracking, result, owner_id, due_at, note):
    ticket = ws.tickets.get(r["ticketId"])
    if pending_receipt_check(r):
        raise Refused("Avoid missing-item reminders until a supervisor matches this parcel. Continue necessary customer updates from the ticket.")
    user = require_action(ws, user, "logistics" if eligible_user(ws, user, "logistics", ticket) else "work", ticket)
    if revision != ws.returns.revision(r):
        raise Conflict("This return changed. Check its current balance and owner before saving the follow-up.")
    validate_due(due_at, ws.now)
    note = service_text(note)
    if not note:
        raise Refused("Record evidence or the customer update.")
    if owner_id not in [u["id"] for u in eligible_users(ws, "logistics", ticket)]:
        raise Refused("Choose an eligible logistics owner for this country.")
    if result not in follow_up_results(r):
        raise Refused("Select the follow-up result.")
    r["tracking"] = service_text(tracking)
    if result == "Instructions confirmed sent":
        r["sent"] = True
    if return_outstanding(r):
        if not any(i["received"] for i in r["items"]):
            r["stage"] = result
        TaskBook(ws, user).transition("return", r["id"], ticket["id"], "receipt", result, owner_id, due_at, note)
    else:
        r["ownerId"] = owner_id
        sync_return_work(ws, r, user, due_at, note)
    ticket_log(ws, ticket, user, "Return follow-up", f"{result}: {note}")
    return r


def record_parcel(ws, user, *, reference, received_at, warehouse, due_at, proof):
    """A parcel nobody can identify yet. It confirms no receipt and releases no refund."""
    user = require_action(ws, user, "logistics", {"country": warehouse, "status": "Open"})
    if warehouse not in active_warehouses(ws):
        raise Refused("Choose an active warehouse.")
    validate_due(due_at, ws.now)
    reference, proof = service_text(reference), service_text(proof)
    if not reference:
        raise Refused("Record the parcel reference.")
    if not proof:
        raise Refused("Record the receipt evidence.")
    at = ms(stamp(received_at))
    if at is None or at > ms(ws.now):
        raise Refused("Actual arrival cannot be in the future.")
    parcel = {"reference": reference, "receivedAt": stamp(received_at), "warehouse": warehouse, "due": due_at, "proof": proof, "id": f"UNMATCHED-{ws.next_id()}", "status": "Unmatched", "warehouseTimeZone": warehouse_zone(warehouse),
              "recordedAt": ws.now, "ownerId": user["id"], "owner": user["name"]}
    ws.unmatched.add(parcel)
    TaskBook(ws, user).create(source_type="parcel", source_id=parcel["id"], title="Match unidentified parcel to an RMA", owner_id=user["id"], due_at=due_at)
    admin_log(ws, user, f"{parcel['id']}: parcel {reference} at {warehouse}; owner {user['name']}; due {due_at}; evidence {proof}")
    return parcel


def parcel_token(p):
    return _digest([p.get(k) or "" for k in ("id", "version", "status", "returnId", "rma", "reference", "warehouse", "receivedAt", "proof")])


def find_parcel(ws, parcel_id):
    found = ws.unmatched.get(parcel_id)
    if not found:
        raise NotFound("Open an existing unmatched parcel.")
    return found


def _open_rma(ws, r):
    request = ws.requests.get(r["requestId"])
    return request["status"] == "Approved" and request.get("final") and not request.get("supersededBy") and not r.get("hold")


def matching_returns(ws, user, parcel):
    """Current RMAs of this warehouse that this person may handle."""
    found = []
    for r in ws.returns:
        ticket = ws.tickets.get(r["ticketId"])
        if r.get("warehouse") == parcel["warehouse"] and ticket["status"] not in ("Resolved", "Closed") and eligible_user(ws, user, "logistics", ticket) and _open_rma(ws, r):
            found.append(r)
    return found


def match_parcel(ws, parcel, user, *, token, return_id, evidence):
    user = require_action(ws, user, "logistics", {"country": parcel["warehouse"], "status": "Open"})
    if token != parcel_token(parcel) or parcel["status"] != "Unmatched" or parcel.get("returnId") or parcel.get("rma"):
        raise Conflict("This parcel changed or was already linked. Refresh the parcel before matching.")
    r = ws.returns.get(return_id)
    if not r or r.get("warehouse") != parcel["warehouse"]:
        raise Refused("Select an eligible RMA for this warehouse.")
    if not _open_rma(ws, r):
        raise Refused("Choose a current approved RMA without a scope hold.")
    ticket = ws.tickets.get(r["ticketId"])
    user = require_action(ws, user, "logistics", ticket)
    evidence = service_text(evidence)
    if not evidence:
        raise Refused("Record matching evidence and a valid time.")
    event = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "parcelId": parcel["id"], **pick(parcel, ("reference", "warehouse", "receivedAt", "recordedAt")), "proof": parcel.get("proof") or "", "evidence": evidence, "returnId": r["id"], "rma": r["rma"]}
    parcel["matchHistory"] = [*(parcel.get("matchHistory") or []), event]
    parcel.update(status="Linked", returnId=r["id"], rma=r["rma"], version=(parcel.get("version") or 0) + 1, matchedAt=ws.now)
    r["parcelMatches"] = [*(r.get("parcelMatches") or []), dict(event)]
    TaskBook(ws, user).finish_source("parcel", parcel["id"], "Identity matched to " + r["rma"])
    ticket_log(ws, ticket, user, "Parcel matched", f"{parcel['id']} linked to {r['rma']}: {evidence}")
    return r
