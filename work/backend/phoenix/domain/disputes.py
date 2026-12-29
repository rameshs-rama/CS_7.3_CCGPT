"""Payment disputes as recorded by staff (reference: disputes.js, MD-06). Nothing is sent to a provider.

History entries are append-only and carry a copy of the record before and after each change.
"""
import copy

from ..errors import Refused
from ..js import from_ms, ms, stamp, trim
from .access import require_action
from .tasks import TaskBook

CLOSED = "Provider confirmed closed"


def dispute_snapshot(d):
    keep = lambda key, blank: d.get(key) or blank  # noqa: E731
    return copy.deepcopy({
        "status": d["status"], "proof": keep("proof", ""), "notes": keep("notes", ""), "submitted": bool(d.get("submitted")), **{k: keep(k, None) for k in ("submittedAt", "providerClosedAt", "customerNotice")},
        "ownerId": keep("ownerId", ""), **{k: keep(k, None) for k in ("due", "nextCheck", "providerDeadline", "latestSubmissionAt", "lastProviderUpdate", "settlement")}, "bankCredit": keep("bankCredit", 0),
        **({k: d[k] for k in ("providerPaymentId", "currency", "capturedAmount") if k in d} if d.get("providerPaymentId") else {})})


def dispute_event(d, user, action, before, at, occurred_at, **extra):
    d.setdefault("history", []).append(copy.deepcopy({"action": action, "actorId": user["id"], "actor": user["name"], "at": at, "recordedAt": at, "occurredAt": occurred_at, "before": before, "after": dispute_snapshot(d), **extra}))


def event_time(value, now):
    at = ms(stamp(value or now))
    if at is None or at > ms(now):
        raise Refused("The event time must be valid and cannot be in the future.")
    return stamp(value or now)


def record_customer_notice(ws, dispute_id, user, *, evidence, occurred_at):
    """The customer was told the provider's decision. This is separate from the decision itself."""
    d = ws.disputes.get(dispute_id)
    ticket = ws.tickets.get(d["ticketId"]) if d else None
    if not ticket:
        raise Refused("Open an existing linked dispute.")
    user = require_action(ws, user, "work", ticket)
    now = from_ms(ms(ws.now))
    if d["status"] != CLOSED:
        raise Refused("Record the provider outcome before the final customer update.")
    if d.get("customerNotice"):
        raise Refused("The final customer update is already recorded.")
    if not trim(evidence):
        raise Refused("Record evidence of the customer update.")
    actual = event_time(occurred_at, now)
    if d.get("providerClosedAt") and ms(actual) < ms(d["providerClosedAt"]):
        raise Refused("The customer update cannot predate the provider outcome.")
    before = dispute_snapshot(d)
    d["customerNotice"] = {"at": actual, "recordedAt": now, "actorId": user["id"], "actor": user["name"], "evidence": trim(evidence)}
    d["version"] = (d.get("version") or 1) + 1
    dispute_event(d, user, "Customer informed", before, now, actual, evidence=trim(evidence))
    book = TaskBook(ws, user)
    for task in [t for t in book.open(ticket["id"]) if t["sourceType"] == "dispute" and t["sourceId"] == d["id"]]:
        book.finish(task, "Customer informed of the provider outcome", "completed", actual)
    return d


def dispute_resolution_issue(ws, ticket_id):
    reviews = [t for t in ws.tasks.where(step="verify-payment") if ticket_id in (t.get("paymentReview") or {}).get("ticketIds", ())]
    if any(t["status"] != "completed" or not t["paymentReview"].get("verifiedBy") for t in reviews):
        return "Finance must verify the reported payment dispute before resolving."
    linked = [t["paymentReview"]["disputeId"] for t in reviews if t["paymentReview"].get("disputeId")]
    if any(not ws.disputes.get(i) for i in linked):
        return "Check the linked dispute record before resolving."
    records = [d for d in ws.disputes if d["ticketId"] == ticket_id or d["id"] in linked]
    if any(d["status"] != CLOSED for d in records):
        return "A payment dispute is still unresolved. Record the actual provider outcome before resolving."
    if any(not d.get("customerNotice") for d in records):
        return "Record the customer update for every closed dispute before resolving."
    return ""
