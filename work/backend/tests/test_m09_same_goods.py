"""Findings of the recheck of M09: one refund for the same goods, and text or references that only look valid."""
import pytest
from sqlalchemy import text

from phoenix.domain import disputes
from phoenix.workspace import reference_key
from test_m07_requests import FREE, decide, ist, record, request, stored, version
from test_m07_revisions import hand
from test_m09_logistics import OTHER, approved, ask, owed, pay, receipt, refund, refund_form, report, rma, rule, source, update, verified

RETURN = "Warehouse receipt required"


def checks(desk, cancellation, expect=200, **more):
    ravi = desk.person("U6")
    token = ravi.get(f"/requests/{cancellation}/forms/cancellation")["token"]
    body = {"token": token, "stop": "Already dispatched", "cancel": "Unconfirmed", "refundTreatment": "Refund required", "alternativeRequestId": "", "proof": "Carrier scan", "due": ist(24), **more}
    return ravi.post(f"/requests/{cancellation}/cancellation-checks", body, expect=expect)


def revise(desk, person, old, **more):
    return request(desk, hand(desk, "U3"), previousId=old, items=[{**i, **more} for i in record(desk, old)["itemLines"]], **({} if more else {"reason": "Same scope, clearer reason"}))["id"]


STOPPED = {"stop": "Stopped before dispatch", "cancel": "Confirmed cancelled"}


def test_a_revised_return_is_not_refunded_a_second_time(desk):
    first, r = owed(desk, goods=50)
    pay(desk, r, amount=50)
    second = revise(desk, "U3", first)
    decide(desk.person("U4"), second)
    assert refund_form(desk.person("U3"))["open"] == r  # the form opens the refund there is
    form = refund_form(desk.person("U3"), previous=r)
    again = ask(desk, goods=50, form=form, requestId=second, expect=422)
    assert r in again["error"]["message"]
    # The change itself has a way on: the same allocation follows the new revision, with what was already paid.
    body = {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": second, "goods": 60, "shipping": 0, "reason": "Follows the change", "evidence": "R-1", "approverId": "U5"}
    desk.person("U3").post(f"/refunds/{r}/revisions", body)
    rule(desk, r)
    pay(desk, r, amount=50, reference="PP-2", expect=422)
    pay(desk, r, amount=10, reference="PP-3")
    assert refund(desk, r)["paid"] == 60


def test_a_rejected_refund_leaves_the_goods_free_for_another(desk):
    q = approved(desk)
    receipt(desk, rma(desk, q)["id"])
    rule(desk, ask(desk, goods=50)["id"], "Reject")
    assert ask(desk, goods=40)["id"]


def test_goods_that_came_back_were_not_stopped_before_dispatch(desk):
    late = approved(desk, kind="Cancellation")
    back = request(desk, hand(desk, "U3"))["id"]
    decide(desk.person("U4"), back)
    checks(desk, late, alternativeRequestId=back)
    ret = rma(desk, back)["id"]
    receipt(desk, ret)
    refused = checks(desk, late, expect=422, **STOPPED)
    assert "already received" in refused["error"]["message"]
    checks(desk, late, expect=422, stop="Unconfirmed")
    checks(desk, late, alternativeRequestId=back)  # the same facts may still be recorded again


def test_a_late_cancellation_and_its_return_share_one_refund(desk):
    late = approved(desk, kind="Cancellation")
    back = request(desk, hand(desk, "U3"))["id"]
    decide(desk.person("U4"), back)
    checks(desk, late, alternativeRequestId=back)
    checks(desk, late, **STOPPED)  # corrected before anything came back
    receipt(desk, rma(desk, back)["id"])
    r = ask(desk, goods=50, requestId=back)["id"]
    source(desk, r)
    rule(desk, r)
    pay(desk, r, amount=50)
    assert refund_form(desk.person("U3"))["open"] == r
    form = refund_form(desk.person("U3"), previous=r)
    assert r in ask(desk, goods=50, form=form, requestId=late, expect=422)["error"]["message"]


def test_a_cancellation_holds_other_refunds_while_its_change_is_undecided(desk):
    from test_m07_revisions import bought
    bought(desk, 1, FREE, OTHER)
    first = approved(desk, kind="Cancellation")
    r = ask(desk, OTHER, goods=125, person="U7", requestId="")["id"]
    assert first in rule(desk, r, expect=422)["error"]["message"]
    second = request(desk, hand(desk, "U3"), kind="Cancellation", condition="Confirm warehouse stop", previousId=first, reason="Clearer")["id"]
    assert first in rule(desk, r, expect=422)["error"]["message"]
    decide(desk.person("U4"), second, "Reject")
    assert first in rule(desk, r, expect=422)["error"]["message"]


@pytest.mark.parametrize("blank", ["\u200b", "\u2800", "\u3164 \u200d"])
def test_an_update_nobody_can_read_closes_nothing(desk, blank):
    d = verified(desk, report(desk)["id"], "Register confirmed dispute")["disputeId"]
    update(desk, d, disputes.SUBMITTED, eventId="E-1")
    update(desk, d, disputes.CLOSED, settlement="No bank credit")
    task = next(t["data"] for t in desk.rows("SELECT data FROM tasks WHERE data->>'sourceType'='dispute' AND data->>'status'='open' AND data->>'ticketId'=:t", t=FREE))
    values = {"kind": "Customer update sent", "at": ist(0), "taskId": task["id"], "confirmed": True}
    hand(desk, "U3").post(f"/tickets/{FREE}/activity", {**values, "version": version(desk, FREE), "text": blank}, expect=422)
    desk.person("U5").post(f"/tasks/{task['id']}/changes", {"version": desk.person("U5").get(f"/tasks/{task['id']}")["version"], "ownerId": "U3", "dueAt": ist(20), "reason": blank}, expect=422)
    assert not desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"].get("customerNotice")
    hand(desk, "U3").post(f"/tickets/{FREE}/activity", {**values, "version": version(desk, FREE), "text": "ग्राहक को बताया 👍"})
    assert stored(desk, FREE)


@pytest.mark.parametrize("first, second", [("CB-ΑΣ", "cb-ας"), ("İ-1", "i-1"), ("CB-ΑΣ", "CB-ΑΣ")])
def test_a_reference_in_other_alphabets_is_one_reference(desk, first, second):
    body = {"provider": "PayPal", "kind": "Chargeback", "providerDeadline": ist(200), "ownerId": "U7", "nextCheck": ist(24), "proof": "Notice", "notes": "Duplicate"}
    vijay = desk.person("U7")
    vijay.post(f"/tickets/{FREE}/disputes", {**body, "externalReference": first})
    # A final sigma typed in lower case is another letter for the database and for the desk alike.
    vijay.post(f"/tickets/{FREE}/disputes", {**body, "externalReference": second}, expect=200 if second == "cb-ας" else 422)


def test_the_desk_and_the_database_spell_every_letter_alike(desk):
    letters = [chr(n) for n in range(1, 0x110000) if not 0xD800 <= n < 0xE000]
    parts = ["x".join(letters[n:n + 200]) for n in range(0, len(letters), 200)]
    parts += ["ΑΣ", "ΑΣ Β", "İİ", "ẞß", "ǅ"]
    with desk.engine.connect() as c:
        found = c.execute(text("SELECT reference_key(v) FROM unnest(CAST(:p AS text[])) WITH ORDINALITY AS t(v, n) ORDER BY n"), {"p": parts}).scalars().all()
    assert [a or "" for a in found] == [reference_key(p) for p in parts]


def test_ordinary_words_are_not_mistaken_for_payment_evidence(desk):
    d = verified(desk, report(desk)["id"], "Register confirmed dispute", proof="Mail", paymentReference="Paid")["disputeId"]
    update(desk, d, disputes.DRAFT, notes="Customer was emailed, not yet repaid", proof="Letter")
    assert "not yet repaid" in str(desk.person("U3").get(f"/disputes/{d}"))
    update(desk, d, disputes.DRAFT, notes="It was paid", proof="Letter")
    assert "It was paid" not in str(desk.person("U3").get(f"/disputes/{d}"))
