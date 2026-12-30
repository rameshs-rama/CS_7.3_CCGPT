"""Payment disputes as recorded by staff (reference: disputes.js, MD-06). Nothing is sent to a provider.

History entries are append-only and carry a copy of the record before and after each change.
"""
import copy
import re

from ..errors import Conflict, Refused
from ..js import from_ms, ms, stamp, trim, written
from ..workspace import reference_key
from .access import eligible_user, eligible_users, require_action
from .finance import cents
from .payments import pending_payment_check
from .refunds import validate_credit
from .service import service_text
from .tasks import TaskBook
from .tickets import ticket_log

CLOSED = "Provider confirmed closed"
DRAFT, SUBMITTED = "Evidence pack draft", "Evidence actually submitted"
UPDATES = (DRAFT, SUBMITTED, CLOSED)
KINDS = ("Chargeback", "Inquiry", "Reported - verify")
PROVIDERS = ("Shopify Payments", "PayPal", "Bank / card provider", "Other")
SETTLEMENTS = ("No bank credit", "Customer credited")
CREDITED = SETTLEMENTS[1]
MAX_CREDIT = 100000000 * 100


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


def _check_time(value, now):
    at = ms(stamp(value))
    if at is None or at <= ms(now):
        raise Refused("Choose a future internal follow-up time.")
    return stamp(value)


def _before_deadline(next_check, provider_deadline, now):
    limit = ms(provider_deadline)
    if limit is not None and limit > ms(now) and ms(next_check) > limit:
        raise Refused("The evidence check must be no later than the provider deadline.")


def _owner(ws, user_id, grant, ticket):
    user = ws.users.get(user_id)
    if not eligible_user(ws, user, grant, ticket):
        raise Refused("Choose an active owner with the required access in this country.")
    return user


def _next_number(ws):
    """The first free DIS-M number. Disputes are never removed, so the used ones have no gaps."""
    low, high = 1, 1
    while ws.disputes.get(f"DIS-M-{high}"):
        low, high = high + 1, high * 2
    while low < high:
        middle = (low + high) // 2
        low, high = (middle + 1, high) if ws.disputes.get(f"DIS-M-{middle}") else (low, middle)
    return low


def create_dispute(ws, user, ticket_id, *, external_reference, provider, kind, provider_deadline, owner_id, next_check, notes, proof, review_task_id=None):
    """A case a payment provider really opened, with the provider's own deadline. It submits nothing."""
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise Refused("Link the dispute to an existing ticket.")
    user, now = require_action(ws, user, "dispute", ticket), from_ms(ms(ws.now))
    pending = pending_payment_check(ws, ticket)
    if pending and pending["id"] != review_task_id:
        raise Refused(f"Open Verify payment against {pending['id']} to check the report before registration.")
    reference, provider, notes, proof = (service_text(v) for v in (external_reference, provider, notes, proof))
    if not reference_key(reference) or not notes or not proof:
        raise Refused("Record the provider reference, case notes and supporting evidence.")
    deadline = stamp(provider_deadline)
    if ms(deadline) is None:
        raise Refused("Record the actual provider deadline.")
    if any(reference_key(d.get("provider")) == reference_key(provider) for d in ws.disputes.where(externalRef=reference_key(reference))):
        raise Refused("This provider dispute reference is already recorded.")
    if kind not in KINDS:
        raise Refused("Select chargeback, inquiry or reported dispute.")
    assigned, due = _owner(ws, owner_id, "dispute", ticket), _check_time(next_check, now)
    _before_deadline(due, deadline, now)
    link = ticket.get("shopifyLink") or {}
    if link.get("invalidatedAt"):
        link = {}
    purchase = {k: v for k, v in (("sourceOrderId", link.get("orderId")), ("storeId", link.get("storeId"))) if v is not None}
    d = {"id": f"DIS-M-{_next_number(ws)}", "ticketId": ticket["id"], "kind": kind, "brand": ticket["brand"], "country": ticket["country"], **purchase, "orderReference": ticket.get("order") or link.get("orderName") or "",
         "externalReference": reference, "provider": provider, "providerDeadline": deadline, "ownerId": assigned["id"], "owner": assigned["name"], "due": deadline, "nextCheck": due, "status": "Evidence needed",
         "proof": proof, "notes": notes, "submitted": False, "version": 1, "createdAt": now, "createdBy": user["id"], "history": [], "synthetic": True}
    dispute_event(d, user, "Dispute registered", None, now, now, proof=proof, notes=notes)
    ws.disputes.add(d)
    task = TaskBook(ws, user).create(ticket_id=ticket["id"], source_type="dispute", source_id=d["id"], step="evidence", title="Prepare dispute evidence before provider deadline", owner_id=assigned["id"], due_at=deadline)
    task["remindAt"] = due
    return d


def private_words(ws, d):
    """What Finance wrote while checking the original payment. It names the payment and stays with the people who work with it."""
    checked = any((t.get("paymentReview") or {}).get("disputeId") == d["id"] and t["paymentReview"]["status"] == "Register confirmed dispute" for t in ws.tasks.where(step="verify-payment"))
    history = d.get("history") or []
    entries = [h for n, h in enumerate(history) if h["action"] == "Payment verified" or checked and n == 0]
    return {w for w in (d.get("paymentReference"), d.get("providerPaymentId"), *(h.get(k) for h in entries for k in ("notes", "proof"))) if w}


def repeats_private(text, words):
    """The text is one of those words or quotes one. Very short ones count only when nothing else is said, plain words only as whole words."""
    said = str(text or "").casefold()
    quoted = lambda w: w in said if re.search(r"\d", w) else re.search(rf"(?<!\w){re.escape(w)}(?!\w)", said)  # noqa: E731
    return any(said == w.casefold() or len(w) > 3 and quoted(w.casefold()) for w in words)


def shared_notes(ws, d, notes):
    """The same notes for a history that every reader sees."""
    return "Notes kept with Finance" if repeats_private(notes, private_words(ws, d)) else notes


def register_dispute(ws, user, ticket_id, **values):
    d = create_dispute(ws, user, ticket_id, **values)
    ticket_log(ws, ws.tickets.get(ticket_id), user, "Dispute registered", f"{d['id']} · {d['provider']} · {d['externalReference']}")
    return d


def _repeated_submission(d, user, now, actual, *, event_id, receipt, proof, notes, allow_revision):
    """The same receipt again changes nothing. A new one needs a provider that accepted another submission."""
    if not event_id or receipt in (d.get("submissionIds") or ()):
        dispute_event(d, user, "Duplicate confirmation ignored", dispute_snapshot(d), now, actual, eventId=receipt, proof=proof, notes=notes)
        return True
    if "shopify" in (d.get("provider") or "").lower() or allow_revision is not True:
        raise Refused("The original submission is locked. Record a revision only when a provider accepted another submission.")
    if ms(actual) < ms(d.get("latestSubmissionAt") or d["submittedAt"]):
        raise Refused("A later provider revision cannot predate the first submission.")
    return False


def _closing_credit(ws, d, actual, *, settlement, bank_credit, currency, captured_amount, external_reference):
    if settlement not in SETTLEMENTS:
        raise Refused("Confirm the bank outcome before releasing the payment hold.")
    amount = 0
    if settlement == CREDITED:
        try:
            amount = cents(bank_credit)
        except Refused:
            amount = 0
        if not 0 < amount <= MAX_CREDIT:
            raise Refused("Record the actual amount the bank credited in the original payment currency.")
    if d.get("submittedAt") and ms(actual) < ms(d.get("latestSubmissionAt") or d["submittedAt"]):
        raise Refused("The provider closure cannot predate a confirmed submission.")
    reference = d.get("externalReference") or service_text(external_reference)
    if not d.get("externalReference") and reference_key(reference) and any(x is not d for x in ws.disputes.where(externalRef=reference_key(reference))):
        raise Refused("This dispute reference is already recorded.")
    if settlement != CREDITED:
        return {}, 0
    if d.get("paymentReference") and d.get("currency") and currency and currency != d["currency"]:
        raise Refused("Check the verified payment currency before recording a credit.")
    if d.get("amount") and amount > cents(d["amount"]):
        raise Refused("The credit exceeds the amount confirmed on this dispute. Reconcile the provider evidence.")
    return {**validate_credit(ws, {**d, "externalReference": reference}, amount / 100, currency=currency, captured_amount=captured_amount), "externalReference": reference}, amount / 100


def update_dispute(ws, dispute_id, user, *, version, result, proof, notes, next_check, occurred_at="", owner_id="", event_id="", allow_revision=False, settlement="", bank_credit=None, currency="", captured_amount=None, external_reference=""):
    """What the provider confirmed. The provider's deadline never moves and closing needs the bank's real outcome."""
    d = ws.disputes.get(dispute_id)
    ticket = ws.tickets.get(d["ticketId"]) if d else None
    if not ticket:
        raise Refused("Open an existing linked dispute.")
    user, now = require_action(ws, user, "dispute", ticket), from_ms(ms(ws.now))
    if version != (d.get("version") or 1):
        raise Conflict("This dispute changed. Reopen the latest record.")
    if d["status"] == CLOSED:
        raise Refused("The provider outcome is already closed. Record the customer update separately.")
    proof, notes, event_id = service_text(proof), service_text(notes), service_text(event_id)
    if result not in UPDATES or not proof or not notes:
        raise Refused("Select an update and record its evidence and notes.")
    if d.get("submitted") and result == DRAFT:
        raise Refused("Submitted evidence cannot be changed back to a draft.")
    actual, due, closing, receipt = event_time(occurred_at, now), _check_time(next_check, now), result == CLOSED, event_id or proof
    if result == SUBMITTED and d.get("submitted") and _repeated_submission(d, user, now, actual, event_id=event_id, receipt=receipt, proof=proof, notes=notes, allow_revision=allow_revision):
        return d
    credit, amount = _closing_credit(ws, d, actual, settlement=settlement, bank_credit=bank_credit, currency=currency, captured_amount=captured_amount, external_reference=external_reference) if closing else ({}, 0)
    if result == DRAFT:
        _before_deadline(due, d.get("providerDeadline"), now)
    if closing:
        pool = eligible_users(ws, "work", ticket)
        assigned = _owner(ws, next((u["id"] for u in pool if "cs" in u["roles"]), pool[0]["id"] if pool else ""), "work", ticket)
    else:
        assigned = _owner(ws, owner_id or d.get("ownerId"), "dispute", ticket)
    before = dispute_snapshot(d)
    d.update(status=CLOSED if closing else "Submitted; awaiting decision" if result == SUBMITTED else "Draft prepared", proof=proof, notes=notes, version=(d.get("version") or 1) + 1, ownerId=assigned["id"], owner=assigned["name"],
             due=d.get("providerDeadline") if result == DRAFT else due, nextCheck=due, updatedAt=now)
    if result == SUBMITTED:
        d.update(submitted=True, submittedAt=d.get("submittedAt") or actual, latestSubmissionAt=actual, lastProviderUpdate=actual, submissionIds=[*(d.get("submissionIds") or []), receipt])
    if closing:
        d.update(**credit, settlement=settlement, bankCredit=amount, lastProviderUpdate=actual, providerClosedAt=actual, customerNotice=None)
    dispute_event(d, user, result, before, now, actual, eventId=receipt, proof=proof, notes=notes)
    _next_dispute_step(ws, d, user, ticket, result, assigned, due, actual, notes)
    return d


def _next_dispute_step(ws, d, user, ticket, result, assigned, due, actual, notes):
    book, common = TaskBook(ws, user), {"ticket_id": ticket["id"], "source_type": "dispute", "source_id": d["id"], "owner_id": assigned["id"]}
    if result == DRAFT:
        task = book.create(step="evidence", title="Complete and submit dispute evidence", due_at=d["providerDeadline"], **common)
        if task["ownerId"] != assigned["id"]:
            book.revise(task, owner_id=assigned["id"], due_at=task["dueAt"], reason=shared_notes(ws, d, notes))
        task["remindAt"] = due
        book.event(task, "Evidence draft updated", nextCheck=due, providerDeadline=d["providerDeadline"])
        book.sync(ticket["id"])
        return
    for task in [t for t in book.open(ticket["id"]) if t["sourceType"] == "dispute" and t["sourceId"] == d["id"]]:
        book.finish(task, result, "completed", actual)
    book.create(step="customer-update" if result == CLOSED else "provider-result", title="Inform customer of the dispute outcome" if result == CLOSED else "Check the external dispute outcome", due_at=due, **common)


def save_dispute_update(ws, dispute_id, user, **values):
    d = update_dispute(ws, dispute_id, user, **values)
    ticket_log(ws, ws.tickets.get(d["ticketId"]), user, "Dispute update", f"{d['id']}: {d['status']}. {shared_notes(ws, d, service_text(values['notes']))}")
    return d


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
    if not written(evidence):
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
    records = [*ws.disputes.where(ticketId=ticket_id), *(ws.disputes.get(i) for i in linked)]
    if any(d["status"] != CLOSED for d in records):
        return "A payment dispute is still unresolved. Record the actual provider outcome before resolving."
    if any(not d.get("customerNotice") for d in records):
        return "Record the customer update for every closed dispute before resolving."
    return ""
