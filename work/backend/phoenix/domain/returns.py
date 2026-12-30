"""Return balances, waivers and inspections (reference: rma-waivers.js, MD-01).

A waiver never changes what the warehouse physically received.
"""
from ..js import js_json, pick, same_json

WAIVER_WAITING = ("Pending decision", "Need information")


def return_scope(r):
    return js_json({**pick(r, ("id", "requestId")), "items": [pick(i, ("lineId", "productId", "expected")) for i in r["items"]]})


def _receipt_scope(r):
    return js_json([pick(i, ("lineId", "received")) for i in r["items"]])


def pending_receipt_check(r):
    return next((c for c in (r or {}).get("dateChecks") or [] if c["status"] == "Pending"), None)


def waiver_pending(waiver):
    return waiver["status"] in WAIVER_WAITING


def _applies(r, waiver):
    return waiver["status"] == "Approved" and same_json(waiver.get("scope"), return_scope(r)) and bool(waiver.get("actorId")) and bool(waiver.get("decidedAt"))


def return_balance(r):
    """What is still owed on every line after receipts and approved waivers."""
    waivers = [w for w in r.get("waivers") or [] if _applies(r, w)]
    rows = []
    for item in r["items"]:
        approved = sum(next((x["quantity"] for x in w["lines"] if x["lineId"] == item["lineId"]), 0) for w in waivers)
        waived = min(approved, max(0, item["expected"] - item["received"]))
        rows.append({**item, "approvedWaived": approved, "waived": waived, "remaining": max(0, item["expected"] - item["received"] - waived)})
    return rows


def ends_return(r, waiver):
    """With this waiver nothing of the return would ever arrive: not one item was received and none stays due."""
    asked = {x["lineId"]: x["quantity"] for x in waiver["lines"]}
    return not any(i["received"] > 0 for i in r["items"]) and all(i["remaining"] <= asked.get(i["lineId"], 0) for i in return_balance(r))


def waiver_askers(r, waiver):
    """Everyone who asked for a part of what is waived. Two halves asked for apart are still one whole return."""
    return [w.get("requesterId") for w in [waiver, *(w for w in r.get("waivers") or [] if w is not waiver and _applies(r, w))]]


def return_outstanding(r):
    return bool(pending_receipt_check(r)) or bool(r.get("hold")) or any(i["remaining"] > 0 for i in return_balance(r))


def inspection_satisfied(r):
    """Nothing arrived, or exactly what arrived was inspected and found acceptable."""
    if not any(i["received"] > 0 for i in r["items"]):
        return True
    return r.get("condition") == "Inspected — acceptable" and (not r.get("inspectionScope") or same_json(r["inspectionScope"], _receipt_scope(r)))


def return_waiver_issue(ws, ticket_id):
    returns = ws.returns.where(ticketId=ticket_id)
    waivers = [(r, w) for r in returns for w in r.get("waivers") or []]
    if any(waiver_pending(w) for _, w in waivers):
        return "A return waiver is still awaiting a decision or information."
    if any(w["status"] == "Approved" and (not same_json(w.get("scope"), return_scope(r)) or not w.get("customerNotice")) for r, w in waivers):
        return "Review the approved return waiver and record the customer update before resolving."
    if any(not inspection_satisfied(r) for r in returns):
        return "Complete an acceptable inspection of the items actually received before resolving."
    return ""


def find_waiver(ws, waiver_id):
    return next((w for r in ws.returns for w in r.get("waivers") or [] if w["id"] == waiver_id), None)
