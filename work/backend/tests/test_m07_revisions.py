"""Findings of the independent recheck of M07: chains of several changes, spellings nobody can see, and what M09 builds on them."""
import pytest

from test_m07_requests import FREE, change, decide, decision, ist, ready, record, request, stored, twin
from test_m09_logistics import GOOD, OTHER, ask, linked, pay, receipt, rma, rule, source, version

ONE = [{"productId": "SKU-1", "expected": 1}]
NO_RETURN = "Replace without a return"
NAMES = {"U2": "Rithika", "U3": "Brinda", "U4": "Naveen", "U5": "Divya"}


def hand(desk, user, ticket=FREE):
    change(desk, "tickets", ticket, workerId=user, worker=NAMES[user])
    return desk.person(user)


def free(desk, user, ticket=FREE, expect=200, **more):
    """A no-return replacement asked by this person, who becomes the current agent."""
    body = {"version": version(desk, ticket), "kind": "Replacement", "condition": NO_RETURN, "ownerId": "U5", "due": ist(24), "reason": "Fault", "orderVerified": True, "exceptionReason": "Unsafe", "out": ONE, "items": [], **more}
    return hand(desk, user, ticket).post(f"/tickets/{ticket}/requests", body, expect=expect)


def ship(desk, request_id, reference, expect=200):
    return desk.person("U6").post(f"/requests/{request_id}/dispatch", {"reference": reference, "proof": "Slip", "due": ist(48), "destination": True}, expect=expect)


def bought(desk, quantity, *tickets):
    for ticket in tickets:
        linked(desk, ticket)
    order = next(x for x in desk.rows("SELECT id, data FROM store_orders") if x["id"] == "shopify-demo-uk-1001")["data"]
    change(desk, "store_orders", order["id"], lines=[{**line, "quantity": quantity} for line in order["lines"]])


# ---- MD-01 ----

def test_a_rejected_exception_still_counts_when_a_colleague_asks_again(desk):
    first = request(desk, ready(desk), kind="Replacement", condition="Return first, then replace", items=ONE, out=ONE)["id"]
    decide(desk.person("U5"), first)
    decide(desk.person("U5"), free(desk, "U4", previousId=first)["id"], "Reject")
    form = hand(desk, "U3").get(f"/tickets/{FREE}/service-form?previous={first}")
    assert "U4" not in [u["id"] for u in form["independent"]]
    again = free(desk, "U3", previousId=first)["id"]
    assert desk.person("U4").get(f"/requests/{again}")["state"] == "own"
    desk.person("U4").refused(f"/requests/{again}/decision", decision(desk.person("U5"), again), status=403)
    assert decide(desk.person("U5"), again)["status"] == "Approved"


def test_an_earlier_requester_who_turns_out_to_be_the_approver_stops_dispatch(desk):
    first = free(ready(desk, "U4") and desk, "U4")["id"]
    second = free(desk, "U3", previousId=first)["id"]
    decide(desk.person("U5"), second)
    change(desk, "users", "U5", personId="U4")
    assert "different manager" in ship(desk, second, "TRK-1", expect=422)["error"]["message"].lower()


def test_a_later_rejected_change_does_not_undo_an_independent_approval(desk):
    first = free(desk, "U3")["id"]
    decide(desk.person("U5"), first)
    own = free(desk, "U5", previousId=first, ownerId="U4")["id"]
    decide(desk.person("U4"), own, "Reject")
    assert ship(desk, first, "TRK-1")["reference"] == "TRK-1"


# ---- several changes in a row ----

@pytest.mark.parametrize("changes", [1, 2, 3])
@pytest.mark.parametrize("result", ["Approve", "Reject"])
def test_money_can_be_released_after_any_number_of_changes(desk, changes, result):
    brinda = ready(desk)
    kept = last = request(desk, brinda)["id"]
    decide(desk.person("U4"), kept)
    for n in range(changes):
        last = request(desk, brinda, previousId=last, reason=f"Change {n}")["id"]
    decide(desk.person("U4"), last, result)
    if result == "Approve":
        kept = last
    receipt(desk, rma(desk, kept)["id"])
    money = ask(desk, requestId=kept)["id"]
    source(desk, money)
    rule(desk, money)
    pay(desk, money)


def test_money_still_waits_while_a_change_is_open(desk):
    brinda = ready(desk)
    first = request(desk, brinda)["id"]
    decide(desk.person("U4"), first)
    receipt(desk, rma(desk, first)["id"])
    money = ask(desk, requestId=first)["id"]
    source(desk, money)
    kept = record(desk, first)["itemLines"]
    request(desk, brinda, previousId=request(desk, brinda, previousId=first, items=kept)["id"], items=kept)
    rule(desk, money, expect=422)


def test_a_replaced_scope_does_not_use_up_the_purchase(desk):
    bought(desk, 2, FREE, OTHER)
    first = request(desk, ready(desk))["id"]
    decide(desk.person("U4"), first)
    second = request(desk, desk.person("U3"), previousId=first)["id"]
    third = request(desk, desk.person("U3"), previousId=second)["id"]
    decide(desk.person("U4"), third)
    other = request(desk, hand(desk, "U2", OTHER), ticket=OTHER)["id"]
    decide(desk.person("U4"), other)
    assert "already authorised 2" in request(desk, desk.person("U2"), ticket=OTHER, expect=422)["error"]["message"]


def test_a_replaced_scope_does_not_take_its_units_back(desk):
    bought(desk, 2, FREE, OTHER)
    other_unit = {"repeatReason": "Different purchased unit", "repeatEvidence": "Serial 2"}
    both = free(desk, "U3", out=[{"productId": "SKU-1", "expected": 2}])["id"]
    decide(desk.person("U5"), both)
    one = free(desk, "U3", previousId=both)["id"]
    decide(desk.person("U5"), one)
    sibling = free(desk, "U2", OTHER, **other_unit)["id"]
    decide(desk.person("U5"), sibling, repeatConfirmed=True)
    free(desk, "U3", previousId=one, exceptionReason="Other words", **other_unit)
    ship(desk, sibling, "TRK-2")


def test_goods_can_be_received_while_two_changes_are_open(desk):
    brinda = ready(desk)
    first = request(desk, brinda)["id"]
    decide(desk.person("U4"), first)
    held = rma(desk, first)["id"]
    second = request(desk, brinda, previousId=first)["id"]
    third = request(desk, brinda, previousId=second)["id"]
    receipt(desk, held)
    assert [record(desk, r)["revision"] for r in (first, second, third)] == [1, 2, 3]
    decide(desk.person("U4"), third, "Reject")
    seen = desk.person("U6").get(f"/returns/{held}")
    assert not seen["hold"] and seen["balance"][0]["received"] == 1 and seen["receipts"][-1]["condition"] == GOOD
    assert record(desk, request(desk, brinda, previousId=first, items=record(desk, first)["itemLines"])["id"])["revision"] == 4


def test_a_linked_contact_follows_the_request(desk):
    twin(desk)
    first = free(desk, "U3")["id"]
    hand(desk, "U2", OTHER).post(f"/tickets/{OTHER}/linked-requests", {"version": version(desk, OTHER), "requestId": first})
    shown = lambda: desk.person("U2").get(f"/tickets/{OTHER}")["linkedServices"]  # noqa: E731
    second = free(desk, "U3", previousId=first)["id"]
    assert shown() == [{"id": second, "status": "Pending decision", "reference": "Not dispatched"}]
    assert desk.person("U3").get(f"/requests/{second}")["history"]["linked"] == [OTHER]
    decide(desk.person("U5"), second)
    decide(desk.person("U5"), free(desk, "U3", previousId=second)["id"], "Reject")
    ship(desk, second, "TRK-3")
    assert shown() == [{"id": second, "status": "Approved", "reference": "TRK-3"}]


# ---- what nobody can see ----

@pytest.mark.parametrize("written", ["AB-1001\u3164", "AB-1001\u2800", "AB-1001\ufe0f", "AB-1001\u034f", "AB\u20431001", "AB-1001\u200e", "\u2066AB-1001\u2069", "AB\u05be1001", "AB-1001\U000e0031"])
def test_md02_one_order_whatever_is_hidden_in_it(desk, written):
    twin(desk)
    change(desk, "tickets", FREE, order="AB-1001")
    change(desk, "tickets", OTHER, order=written)
    free(desk, "U3")
    assert "Existing replacement" in free(desk, "U2", OTHER, expect=409)["error"]["message"]


@pytest.mark.parametrize("blank", ["\u3164", "\u2800", "\u115f", "\u034f", "\ufe0f", "\u200b\u3164 "])
def test_blank_letters_are_not_evidence(desk, blank):
    twin(desk)
    first = free(desk, "U3")["id"]
    decide(desk.person("U5"), first)
    ship(desk, first, "TRK-1")
    again = {"repeatReason": "Defective replacement", "priorRequestId": first, "expect": 422}
    free(desk, "U3", repeatEvidence=blank, **again)
    free(desk, "U3", repeatEvidence="Photo", reason=blank, **again)
    free(desk, "U3", repeatEvidence="Photo", exceptionReason=blank, **again)
    free(desk, "U3", **{**again, "expect": 200}, repeatEvidence="Photo \u2764\ufe0f")


def test_a_reason_can_keep_growing(desk):
    brinda = ready(desk)
    first = request(desk, brinda, reason="a" * 19000)["id"]
    decide(desk.person("U4"), first, "Need information")
    form = brinda.get(f"/requests/{first}/forms/answer")
    brinda.post(f"/requests/{first}/answer", {"version": form["version"], "answer": "b" * 4000, "ownerId": "U4", "due": ist(24)})
    reason = brinda.get(f"/tickets/{FREE}/service-form?previous={first}")["previous"]["reason"]
    assert len(reason) > 23000 and request(desk, brinda, previousId=first, reason=reason)["revision"] == 2
    assert stored(desk, FREE)["status"] == "Pending review"
