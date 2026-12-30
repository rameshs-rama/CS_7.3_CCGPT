"""The finance forms of Logistics: each saves one ledger change, its next follow-up and its line in the ticket history."""
from ..errors import Refused
from ..js import js_json, ms, stamp
from . import refunds
from .access import current_user, eligible_user, eligible_users
from .finance import refund_balance
from .service import assert_service_worker, service_text
from .tasks import TaskBook
from .tickets import ticket_log
from .timing import validate_due


def _worker(ws, ticket, user, version):
    """CS asks from the ticket they hold. Finance asks from Logistics without holding the ticket."""
    user = current_user(ws, user)
    if eligible_user(ws, user, "work", ticket) and not eligible_user(ws, user, "finance", ticket):
        assert_service_worker(ws, ticket, user, version)


def _submitted(ws, r, user, reason):
    refunds.refund_work(ws, r, user, "Refund allocation / scope submitted")
    ticket_log(ws, ws.tickets.get(r["ticketId"]), user, "Refund authorisation",
               f"{r['id']}: {r['currency']} {js_json(refund_balance(r)['total'])} for this ticket; proposed shared order cap {js_json(r['proposedOrderCap'])}. {service_text(reason)}")
    return r


def _checked(checked_order):
    if checked_order is not True:
        raise Refused("Check the requested items and evidence.")


def _pass_on(ws, r, user):
    for x in refunds.pass_on(ws, r, user):
        ticket_log(ws, ws.tickets.get(x["ticketId"]), user, "Refund follow-up", f"{x['id']}: original payment checked with {r['id']}")


def submit_request(ws, user, ticket_id, *, ticket_version, checked_order, **values):
    _checked(checked_order)
    ticket = ws.tickets.get(ticket_id)
    if ticket:
        _worker(ws, ticket, user, ticket_version)
    return _submitted(ws, refunds.request_refund(ws, user, ticket_id, **values), user, values["reason"])


def submit_revision(ws, r, user, *, ticket_version, checked_order, **values):
    _checked(checked_order)
    _worker(ws, ws.tickets.get(r["ticketId"]), user, ticket_version)
    return _submitted(ws, refunds.revise_refund(ws, r, user, **values), user, values["reason"])


def decide(ws, r, user, *, decision, note, **values):
    refunds.decide_refund(ws, r, user, decision=decision, note=note, **values)
    refunds.refund_work(ws, r, user, "Refund decision: " + decision)
    _pass_on(ws, r, user)
    ticket_log(ws, ws.tickets.get(r["ticketId"]), user, "Refund decision", f"{r['id']}: {decision}; {service_text(note)}")
    return r


def answer(ws, r, user, *, version, note):
    refunds.answer_refund(ws, r, user, version=version, note=note)
    refunds.refund_work(ws, r, user, "Refund information supplied")
    ticket_log(ws, ws.tickets.get(r["ticketId"]), user, "Refund information", f"{r['id']}: {service_text(note)}")
    return r


def record_source(ws, r, user, **values):
    refunds.verify_source(ws, r, user, **values)
    refunds.refund_work(ws, r, user, "Finance balance verified")
    _pass_on(ws, r, user)
    ticket_log(ws, ws.tickets.get(r["ticketId"]), user, "Payment evidence", f"{r['id']} · verified ceiling {r['currency']} {r['proposedBalance']['remaining']:.2f}")
    return r


def record_result(ws, r, user, *, attempt_id="", owner_id, due_at, amount=None, conflict_checked=False, **values):
    """One external attempt or later news about it, with the person who reconciles it next."""
    validate_due(due_at, ws.now)
    ticket = ws.tickets.get(r["ticketId"])
    if owner_id not in [u["id"] for u in eligible_users(ws, "finance", ticket)]:
        raise Refused("Choose an active eligible Finance owner.")
    if attempt_id:
        saved = refunds.update_attempt(ws, r, attempt_id, user, conflict_checked=conflict_checked, **values)
    else:
        saved = refunds.record_attempt(ws, r, user, amount=amount, **values)
    saved.update(owner=ws.users.get(owner_id)["name"], due=stamp(due_at))
    if (r.get("attempt") or {}).get("id") == saved["id"]:
        r["attempt"].update(owner=saved["owner"], due=saved["due"])
    refunds.refund_work(ws, r, user, "External refund result: " + saved["result"])
    task = next((t for t in ws.tasks.where(sourceType="refund", sourceId=r["id"], step="reconcile", status="open")), None)
    if task:
        clock = (r.get("release") or {}).get("dueBy")
        next_check = task["dueAt"] if clock and ms(stamp(due_at)) > ms(clock) else due_at
        TaskBook(ws, user).revise(task, owner_id=owner_id, due_at=next_check, reason="Reconciliation responsibility recorded")
    ticket_log(ws, ticket, user, "Refund result", f"{saved['id']}: {'Evidence awaiting verification' if saved.get('awaitingVerification') else saved['result']} · {service_text(values['proof'])}")
    return saved


def use_bank_credit(ws, r, user, **values):
    attempt = refunds.apply_bank_credit(ws, r, user, **values)
    refunds.refund_work(ws, r, user, "Existing bank credit applied")
    ticket_log(ws, ws.tickets.get(r["ticketId"]), user, "Bank credit", f"{attempt['id']} · {attempt['creditDisputeId']} · {r['currency']} {js_json(attempt['amount'])}")
    return attempt
