"""Finance's own check of a reported payment dispute (reference: triage.js verifyPayment, MD-06, MD-07).

A report holds the payment. Only a separate, authorised Finance reviewer with provider evidence can
clear that hold or tie it to a real provider case. The person who owned or decided the safety case
of the same report cannot be that reviewer.
"""
import copy

from ..errors import Conflict, Denied, Refused
from ..js import js_json, ms, stamp
from .access import eligible_user, require_action
from .disputes import CLOSED, create_dispute
from .finance import cents
from .markets import service_log
from .payments import disputes_of, order_of, same_payment
from .refunds import credit_evidence
from .service import service_text
from .tasks import TaskBook
from .triage import may_verify

NO_DISPUTE, LINK, REGISTER = RESULTS = ("No dispute found", "Link existing dispute", "Register confirmed dispute")
CURRENCY = {"United States": "USD", "United Kingdom": "GBP", "France": "EUR"}


def matching_disputes(ws, task):
    review, ticket = task["paymentReview"], ws.tickets.get(task["ticketId"])
    found = {d["id"]: d for d in [*(d for i in review["ticketIds"] for d in ws.disputes.where(ticketId=i)), *disputes_of(ws, review), *disputes_of(ws, ticket)]}
    return sorted(found.values(), key=lambda d: ws.disputes.place(d) or float("inf"))


def _confirmed_amount(ws, review, ticket, *, currency, amount, payment_reference):
    """The disputed amount must belong to the one original order behind every linked report."""
    value, payment, currency = cents(amount), credit_evidence(ws, ticket), str(currency or "").upper()
    if not order_of(ticket) or review.get("orderReference") and not same_payment(ws, review, ticket) or any(not same_payment(ws, ticket, ws.tickets.get(i)) for i in review["ticketIds"]):
        raise Refused("Verify the same original order on the linked tickets before confirming a dispute.")
    if (not payment_reference or len(payment_reference) > 150 or value <= 0 or currency != (payment["currency"] or CURRENCY.get(ticket["country"]))
            or payment["capturedAmount"] and value > cents(payment["capturedAmount"])):
        raise Refused("Check the payment reference, currency and disputed amount against the original payment.")
    return currency, value


def _existing(ws, user, ticket, related, dispute_id, *, currency, value, payment_reference):
    d = next((x for x in related if x["id"] == dispute_id), None)
    source = ws.tickets.get(d["ticketId"]) if d else None
    if not source or not same_payment(ws, d, ticket) or not eligible_user(ws, user, "dispute", source) or ms(d.get("providerDeadline")) is None or d.get("kind") == "Reported - verify" or not d.get("externalReference"):
        raise Refused("Select a verified matching dispute with its original provider reference and deadline.")
    if d.get("amount") and cents(d["amount"]) != value or d.get("currency") and d["currency"] != currency or d.get("paymentReference") and d["paymentReference"] != payment_reference:
        raise Refused("The payment details differ from the existing dispute. Reconcile them before linking.")
    return d


def _dispute_for(ws, task, user, ticket, related, proof, values):
    payment_reference = service_text(values.get("payment_reference"))
    currency, value = _confirmed_amount(ws, task["paymentReview"], ticket, currency=values.get("currency"), amount=values.get("amount"), payment_reference=payment_reference)
    if values["result"] == LINK:
        d = _existing(ws, user, ticket, related, values.get("dispute_id"), currency=currency, value=value, payment_reference=payment_reference)
    else:
        if any(x["status"] != CLOSED for x in related):
            raise Refused("An existing dispute needs checking. Link its original provider record.")
        if not service_text(values.get("provider")) or not values.get("provider_deadline") or ms(stamp(values["provider_deadline"])) is None:
            raise Refused("Record the actual deadline from the provider.")
        d = create_dispute(ws, user, ticket["id"], external_reference=values.get("external_reference"), provider=values["provider"], kind="Chargeback", provider_deadline=values["provider_deadline"], owner_id=user["id"],
                           next_check=values.get("next_check"), notes=f"Finance verified {currency} {js_json(value / 100)} against {payment_reference}", proof=proof, review_task_id=task["id"])
    amount = value / 100
    d.update(paymentReference=payment_reference, currency=currency, amount=amount, version=(d.get("version") or 1) + 1)
    d.setdefault("history", []).append({"at": ws.now, "recordedAt": ws.now, "occurredAt": ws.now, "actor": user["name"], "actorId": user["id"], "action": "Payment verified", "proof": proof,
                                        "notes": f"{currency} {js_json(amount)} · {payment_reference} · {task['id']}"})
    task["paymentReview"].update(orderReference=order_of(ticket), disputeId=d["id"], externalReference=d["externalReference"], providerDeadline=d["providerDeadline"], paymentReference=payment_reference, currency=currency, amount=amount)
    return d


def verify_payment(ws, task_id, user, *, version, ticket_version, result, proof, confirmed, **values):
    task = ws.tasks.get(task_id)
    review = (task or {}).get("paymentReview")
    ticket = ws.tickets.get(task["ticketId"]) if review else None
    if not ticket or task["status"] != "open" or review["version"] != version or ticket["version"] != ticket_version:
        raise Conflict("This review changed. Open the latest Finance task.")
    user = require_action(ws, user, "dispute", ticket)
    if not may_verify(ws, task, user):
        raise Denied("A separate authorised Finance reviewer must verify this payment.")
    proof = service_text(proof)
    if not 3 <= len(proof) <= 250 or confirmed is not True or result not in RESULTS:
        raise Refused("Confirm the provider check, select its outcome and record a meaningful evidence reference.")
    if ms(ws.now) < ms(task["createdAt"]):
        raise Refused("Check the Finance review time.")
    related, d = matching_disputes(ws, task), None
    if result != NO_DISPUTE:
        d = _dispute_for(ws, task, user, ticket, related, proof, {**values, "result": result})
    elif any(x["status"] != CLOSED for x in related):
        raise Refused("A matching open dispute is already recorded. Check the provider evidence before linking.")
    review.update(status=result, checkedAt=ws.now, verifiedBy=user["id"], proof=proof, version=review["version"] + 1)
    review["history"].append(copy.deepcopy({"at": ws.now, "actorId": user["id"], "action": result, "proof": proof, **({"disputeId": d["id"], "providerDeadline": d["providerDeadline"]} if d else {})}))
    # The evidence reference stays with Finance. Anyone who can read the ticket sees only that the check was made.
    outcome = d["id"] if d else "Evidence kept with Finance"
    TaskBook(ws, user).finish(task, f"{result} · {outcome}")
    for ticket_id in review["ticketIds"]:
        service_log(ws, ws.tickets.get(ticket_id), user, "Finance review completed", f"{task['id']} · {result} · {outcome} · No money transferred.")
    return d
