"""Three rules the owner settled on 30 December 2026. The approved demo allowed all three.

1. Waiving a whole return needs a second person.
2. No more may be sent out than was bought, with or without a return.
3. Two refunds of one payment cannot rest on different original amounts.
"""
import pytest

from phoenix.domain.replacements import PATHS, scope_key
from phoenix.domain.reservations import NOT_COUNTED, ONE_ONLY, OTHER_UNIT, REPEAT_TOO_MANY, TOO_MANY, USED_BEFORE
from test_m06_tickets import ist, stored
from test_m07_requests import FREE, ask_waiver, change, decide, ready, record, request, together, waiver_body
from test_m07_revisions import hand
from test_m09_logistics import OTHER, approved, ask, linked, pay, receipt, refund, refund_form, rma, rule, source

ORDER = "UK-900"
sku = lambda n, count=1: {"productId": f"SKU-{n}", "expected": count}  # noqa: E731


# ---- 1. a whole return is never waived by the person who asked ----

def return_of(desk, *lines, kind="Return", path=None):
    more = {"kind": kind, "condition": path, "out": [sku(1)]} if path else {}
    return rma(desk, approved(desk, items=list(lines), **more))["id"]


def waive(desk, who, ret, counts=None, owner="U5", expect=200):
    rows = who.get(f"/returns/{ret}")["balance"]
    counts = counts or [i["remaining"] for i in rows]
    reply = ask_waiver(desk, who, ret, expect, ownerId=owner, lines=[{"lineId": i["lineId"], "quantity": n} for i, n in zip(rows, counts)])
    return reply["id"] if expect == 200 else reply["error"]["message"]


def saved_waiver(desk, waiver):
    return desk.one("SELECT data FROM return_waivers WHERE id=:i", i=waiver)["data"]


@pytest.mark.parametrize("path", [None, PATHS[0], PATHS[1]])
@pytest.mark.parametrize("result", ["Approve", "Reject", "Need information"])
def test_the_asker_cannot_decide_and_a_colleague_can(desk, path, result):
    ret = return_of(desk, sku(1), kind="Replacement" if path else "Return", path=path)
    naveen, divya = hand(desk, "U4"), desk.person("U5")
    assert "Choose another manager" in waive(desk, naveen, ret, owner="U4", expect=422)
    assert {u["id"] for u in naveen.get(f"/returns/{ret}")["form"]["independent"]} == {u["id"] for u in naveen.get(f"/returns/{ret}")["form"]["owners"]} - {"U4"}
    w = waive(desk, naveen, ret)
    shown = naveen.get(f"/waivers/{w}")
    assert shown["own"] and not shown["may"]["decide"] and shown["may"]["withdraw"]
    open_form = waiver_body(divya, w, result=result, ownerId="U3")
    assert "different eligible manager" in naveen.refused(f"/waivers/{w}/decision", open_form, status=403)
    kept = saved_waiver(desk, w)
    assert kept["status"] == "Pending decision" and [h["actorId"] for h in kept["history"] if h["action"] == "Self-review refused"] == ["U4"]
    # The refused attempt does not disturb the colleague who already had the waiver open.
    assert divya.post(f"/waivers/{w}/decision", open_form)["status"] == {"Approve": "Approved", "Reject": "Rejected"}.get(result, result)


def test_an_attempt_on_a_waiver_leaves_no_shipment(desk):
    """Return first, then replace: without the second person nothing may leave the warehouse."""
    ret = return_of(desk, sku(1), kind="Replacement", path=PATHS[0])
    q = desk.one("SELECT data FROM returns WHERE id=:i", i=ret)["data"]["requestId"]
    naveen = hand(desk, "U4")
    w = waive(desk, naveen, ret)
    naveen.refused(f"/waivers/{w}/decision", waiver_body(desk.person("U5"), w), status=403)
    send = {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True}
    assert "manager waiver for every outstanding item" in desk.person("U6").refused(f"/requests/{q}/dispatch", send)
    desk.person("U5").post(f"/waivers/{w}/decision", waiver_body(desk.person("U5"), w))
    desk.person("U6").post(f"/requests/{q}/dispatch", send)


def test_two_halves_are_still_a_whole_return(desk):
    ret = return_of(desk, sku(1, 2))
    naveen = hand(desk, "U4")
    half = waive(desk, naveen, ret, [1], owner="U4")  # a part may still be decided by the person who asked: one is due back
    naveen.post(f"/waivers/{half}/decision", waiver_body(naveen, half))
    assert "Choose another manager" in waive(desk, naveen, ret, owner="U4", expect=422)
    rest = waive(desk, desk.person("U6"), ret, owner="U5")  # a colleague asks for the rest: the first asker still cannot decide it
    naveen.refused(f"/waivers/{rest}/decision", waiver_body(desk.person("U5"), rest), status=403)
    desk.person("U5").post(f"/waivers/{rest}/decision", waiver_body(desk.person("U5"), rest))
    assert not any(i["remaining"] for i in naveen.get(f"/returns/{ret}")["balance"])


def test_the_rest_of_a_return_that_partly_arrived_is_not_a_whole_return(desk):
    ret = return_of(desk, sku(1, 2))
    receipt(desk, ret)
    naveen = hand(desk, "U4")
    w = waive(desk, naveen, ret, owner="U4")
    assert naveen.post(f"/waivers/{w}/decision", waiver_body(naveen, w))["status"] == "Approved"


def test_one_line_of_several_is_not_a_whole_return(desk):
    ret = return_of(desk, sku(1), sku(2))
    naveen = hand(desk, "U4")
    w = waive(desk, naveen, ret, [1, 0], owner="U4")
    assert naveen.post(f"/waivers/{w}/decision", waiver_body(naveen, w))["status"] == "Approved"


def test_a_second_account_of_the_same_person_is_the_same_person(desk):
    ret = return_of(desk, sku(1))
    naveen = hand(desk, "U4")
    w = waive(desk, naveen, ret)
    divya = desk.person("U5")
    body = waiver_body(divya, w)
    change(desk, "users", "U5", personId="U4")
    assert "different eligible manager" in divya.refused(f"/waivers/{w}/decision", body, status=403)
    assert desk.person("U1").post(f"/waivers/{w}/decision", waiver_body(desk.person("U1"), w))["status"] == "Approved"


def test_the_follow_up_and_the_answer_go_to_somebody_else(desk):
    ret = return_of(desk, sku(1))
    naveen, divya = hand(desk, "U4"), desk.person("U5")
    w = waive(desk, naveen, ret)
    task = desk.one("SELECT id, data FROM tasks WHERE data->>'sourceType'='waiver' AND data->>'sourceId'=:w AND data->>'status'='open'", w=w)
    people = {u["id"] for u in divya.get(f"/tasks/{task['id']}")["people"]}
    assert "U5" in people and "U4" not in people
    divya.post(f"/waivers/{w}/decision", waiver_body(divya, w, result="Need information", ownerId="U3"))
    brinda = desk.person("U3")
    seen = brinda.get(f"/waivers/{w}")
    assert "U4" not in {u["id"] for u in seen["form"]["owners"]}
    answer = {"token": seen["token"], "note": "Letter", "ownerId": "U4", "due": ist(24)}
    assert "Choose another manager" in brinda.refused(f"/waivers/{w}/answer", answer)
    brinda.post(f"/waivers/{w}/answer", {**answer, "ownerId": "U5"})


def test_asker_and_colleague_at_once_leave_the_colleagues_decision(desk):
    ret = return_of(desk, sku(1))
    naveen, divya = hand(desk, "U4"), desk.person("U5")
    w = waive(desk, naveen, ret)
    body = waiver_body(divya, w)
    codes = together(lambda: naveen.call("POST", f"/waivers/{w}/decision", body).status_code, lambda: divya.call("POST", f"/waivers/{w}/decision", body).status_code)
    assert codes[1] == 200 and codes[0] in (403, 409)
    assert saved_waiver(desk, w)["actorId"] == "U5"


# ---- 2. no more goes out than was bought ----

def replace(desk, back, out, path=PATHS[0], ticket=FREE, expect=200, **more):
    return request(desk, hand(desk, "U3", ticket), ticket, expect, kind="Replacement", condition=path, items=back, out=out, **more)


def buy(desk, ticket=FREE, count=4):
    """The verified order line holds this many of SKU-1."""
    linked(desk, ticket)
    order = desk.one("SELECT data FROM store_orders WHERE id=:i", i=stored(desk, ticket)["shopifyLink"]["orderId"])["data"]
    for line in order["lines"]:
        if line.get("portalProductId") == "SKU-1":
            line["quantity"] = count
    change(desk, "store_orders", order["id"], lines=order["lines"])


@pytest.mark.parametrize("path", PATHS[:2])
def test_one_back_and_fifty_out_is_refused(desk, path):
    buy(desk)
    before = desk.one("SELECT count(*) n FROM service_requests")["n"]
    assert replace(desk, [sku(1)], [sku(1, 50)], path, expect=422)["error"]["message"] == TOO_MANY
    assert replace(desk, [sku(1)], [sku(1, 5)], path, expect=422)["error"]["message"] == TOO_MANY
    assert desk.one("SELECT count(*) n FROM service_requests")["n"] == before
    kept = record(desk, replace(desk, [sku(1)], [sku(1, 4)], path)["id"])
    assert kept["allocation"][0]["units"] == [1, 2, 3, 4]  # what goes out beyond the return is reserved as well


def test_all_products_that_go_out_count_together(desk):
    buy(desk, count=2)
    assert replace(desk, [sku(1)], [sku(2, 3)], expect=422)["error"]["message"] == TOO_MANY
    assert replace(desk, [sku(1)], [sku(1), sku(2, 3)], expect=422)["error"]["message"] == TOO_MANY
    assert replace(desk, [sku(1)], [sku(1), sku(2), sku(4)], expect=422)["error"]["message"] == TOO_MANY
    kept = record(desk, replace(desk, [sku(1)], [sku(1), sku(2)])["id"])
    assert kept["allocation"][0]["units"] == [1, 2]


def test_two_requests_together_cannot_send_more_than_was_bought(desk):
    buy(desk, count=3)
    replace(desk, [sku(1)], [sku(1, 2)])
    other = {"repeatReason": OTHER_UNIT, "repeatEvidence": "Photo of the second unit"}
    assert "No further unreserved units" in replace(desk, [sku(1)], [sku(1, 2)], expect=422, **other)["error"]["message"]
    kept = record(desk, replace(desk, [sku(1)], [sku(1)], **other)["id"])
    assert kept["allocation"][0]["units"] == [3]


def test_without_a_verified_order_no_more_goes_out_than_comes_back(desk):
    change(desk, "tickets", FREE, order=ORDER, shopifyLink=None)
    assert replace(desk, [sku(1)], [sku(1, 2)], expect=422)["error"]["message"] == NOT_COUNTED
    assert replace(desk, [sku(1)], [sku(2, 2)], expect=422)["error"]["message"] == NOT_COUNTED
    assert replace(desk, [sku(1, 2)], [sku(1, 2), sku(2)], expect=422)["error"]["message"] == NOT_COUNTED
    assert replace(desk, [sku(1), sku(2)], [sku(1, 2)])["id"]  # two come back and two go out


@pytest.mark.parametrize("path,reason", [(PATHS[0], "Defective replacement"), (PATHS[1], "Lost shipment")])
def test_a_repeat_sends_no_more_than_comes_back_with_it(desk, path, reason):
    buy(desk)

    def sent(back, out, n, prior=None, expect=200):
        more = {"repeatReason": reason, "repeatEvidence": "Photo", "priorRequestId": prior} if prior else {}
        made = replace(desk, [sku(1, back)], [sku(1, out)], path, expect=expect, **more)
        if expect != 200:
            return made["error"]["message"]
        decide(desk.person("U4"), made["id"], repeatConfirmed=bool(prior))
        receipt(desk, rma(desk, made["id"], f"RMA-{n}")["id"], quantities=[back])
        desk.person("U6").post(f"/requests/{made['id']}/dispatch", {"reference": f"TRK-{n}", "proof": "Slip", "due": ist(48), "destination": True})
        return made["id"]
    first = sent(1, 4, 1)
    assert sent(1, 4, 2, first, 422) == sent(1, 2, 2, first, 422) == REPEAT_TOO_MANY
    assert record(desk, sent(1, 1, 2, first))["repeat"]["priorRequestId"] == first


def test_the_bought_quantity_is_read_again_at_approval_and_dispatch(desk):
    buy(desk)
    q = replace(desk, [sku(1)], [sku(1, 3)])["id"]
    buy(desk, count=2)
    change(desk, "tickets", FREE, shopifyLink=stored(desk, FREE)["shopifyLink"], workerId="U3", worker="Brinda")
    naveen = desk.person("U4")
    assert TOO_MANY in decide(naveen, q, expect=422)["error"]["message"]
    assert record(desk, q)["status"] == "Pending decision"
    buy(desk, count=4)
    decide(naveen, q)
    receipt(desk, rma(desk, q)["id"])
    buy(desk, count=2)
    send = {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True}
    assert TOO_MANY in desk.person("U6").refused(f"/requests/{q}/dispatch", send)
    buy(desk, count=4)
    desk.person("U6").post(f"/requests/{q}/dispatch", send)


def test_an_approval_from_before_the_rule_is_stopped_at_dispatch(desk):
    """The demo reserved only the unit coming back. Such an approval may still be stored."""
    buy(desk)
    q = replace(desk, [sku(1)], [sku(1, 2)])["id"]
    decide(desk.person("U4"), q)
    receipt(desk, rma(desk, q)["id"])
    old = record(desk, q)
    old["replacementLines"][0]["expected"] = 50
    old["allocation"][0].update(units=[1], quantity=1)
    scope = scope_key(old)
    change(desk, "service_requests", q, replacementLines=old["replacementLines"], allocation=old["allocation"], submittedScope=scope, approvedScope=scope)
    assert TOO_MANY in desk.person("U6").refused(f"/requests/{q}/dispatch", {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True})


def test_two_askers_at_once_cannot_both_reserve_the_extra_units(desk):
    buy(desk, count=2)
    buy(desk, OTHER, count=2)
    forms = {t: ready(desk, u, t).get(f"/tickets/{t}/service-form") for t, u in ((FREE, "U3"), (OTHER, "U2"))}
    body = lambda t: {"version": forms[t]["version"], "kind": "Replacement", "condition": PATHS[0], "ownerId": "U5", "due": ist(24), "reason": "Fault", "orderVerified": True, "items": [sku(1)], "out": [sku(1, 2)]}  # noqa: E731
    codes = together(lambda: desk.person("U3").call("POST", f"/tickets/{FREE}/requests", body(FREE)).status_code, lambda: desk.person("U2").call("POST", f"/tickets/{OTHER}/requests", body(OTHER)).status_code)
    assert codes.count(200) == 1, codes


# ---- the same limit without a return ----

def without_return(desk, *out, ticket=FREE, expect=200, **more):
    made = replace(desk, [], list(out), PATHS[2], ticket=ticket, expect=expect, exceptionReason="Unsafe to post back", **more)
    return made["id"] if expect == 200 else made["error"]["message"]


def set_lines(desk, **counts):
    """The verified order holds these products and quantities, for example S1=2."""
    linked(desk, FREE)
    order = desk.one("SELECT data FROM store_orders WHERE id=:i", i=stored(desk, FREE)["shopifyLink"]["orderId"])["data"]
    first = next(x for x in order["lines"] if x.get("portalProductId") == "SKU-1")
    lines = [{**first, "id": first["id"] if k == "S1" else f"{first['id']}-{k}", "portalProductId": "SKU-" + k[1:], "quantity": n} for k, n in counts.items()]
    change(desk, "store_orders", order["id"], lines=lines)


def test_without_a_return_all_products_count_together(desk):
    set_lines(desk, S1=2)
    before = desk.one("SELECT count(*) n FROM service_requests")["n"]
    for out in ([sku(1), sku(2, 50)], [sku(1), sku(2, 2)], [sku(1), sku(2), sku(4)], [sku(1, 3)], [sku(2, 3)]):
        assert without_return(desk, *out, expect=422) == TOO_MANY
    assert desk.one("SELECT count(*) n FROM service_requests")["n"] == before
    kept = record(desk, without_return(desk, sku(1), sku(2)))
    assert [x["units"] for x in kept["allocation"]] == [[1, 2]]


def test_without_a_return_two_purchased_products_each_use_their_own_purchase(desk):
    set_lines(desk, S1=1, S4=2)
    assert without_return(desk, sku(1), sku(4, 3), expect=422) == TOO_MANY
    assert without_return(desk, sku(1), sku(4), sku(2, 2), expect=422) == TOO_MANY
    kept = record(desk, without_return(desk, sku(1), sku(4, 2)))
    assert [(x["productId"], x["units"]) for x in kept["allocation"]] == [("SKU-1", [1]), ("SKU-4", [1, 2])]


def test_without_a_return_two_requests_cannot_send_the_same_units(desk):
    set_lines(desk, S1=2, S4=1)
    first = without_return(desk, sku(1), sku(4))
    again = {"repeatReason": OTHER_UNIT, "repeatEvidence": "Photo of the second unit"}
    assert "No further unreserved units" in without_return(desk, sku(1), sku(4), expect=422, **again)
    assert "No further unreserved units" in replace(desk, [sku(4)], [sku(4)], expect=422, **again)["error"]["message"]
    second = record(desk, without_return(desk, sku(1), **again))
    assert second["allocation"][0]["units"] == [2] and second["id"] != first


def test_without_a_return_and_without_a_verified_order_one_unit_goes_out(desk):
    change(desk, "tickets", FREE, order=ORDER, shopifyLink=None)
    for out in ([sku(1, 50)], [sku(1, 2)], [sku(2, 2)], [sku(1), sku(2)]):
        assert without_return(desk, *out, expect=422) == ONE_ONLY
    assert without_return(desk, sku(1))


def test_without_a_return_the_limit_is_read_again_at_approval_and_dispatch(desk):
    buy(desk, count=2)
    q = without_return(desk, sku(1), sku(2))
    buy(desk, count=1)
    change(desk, "tickets", FREE, shopifyLink=stored(desk, FREE)["shopifyLink"], workerId="U3", worker="Brinda")
    assert TOO_MANY in decide(desk.person("U4"), q, expect=422)["error"]["message"]
    buy(desk, count=2)
    decide(desk.person("U4"), q)
    buy(desk, count=1)
    send = {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True}
    assert TOO_MANY in desk.person("U6").refused(f"/requests/{q}/dispatch", send)
    buy(desk, count=2)
    desk.person("U6").post(f"/requests/{q}/dispatch", send)


def unverified(desk, *tickets):
    same = {k: stored(desk, FREE)[k] for k in ("customerId", "country", "brand")}
    for ticket in tickets:
        change(desk, "tickets", ticket, order=ORDER, shopifyLink=None, productId=None, **same)


def sent_out(desk, request_id, reference="TRK-1"):
    decide(desk.person("U4"), request_id, repeatConfirmed=True)
    desk.person("U6").post(f"/requests/{request_id}/dispatch", {"reference": reference, "proof": "Slip", "due": ist(48), "destination": True})


def test_without_a_verified_order_an_exchange_does_not_use_the_unit_that_goes_without_a_return(desk):
    unverified(desk, FREE)
    replace(desk, [sku(1)], [sku(1)])
    assert without_return(desk, sku(4))


def test_without_a_verified_order_a_wrongly_sent_product_can_be_put_right_once(desk):
    unverified(desk, FREE)
    first = without_return(desk, sku(1))
    sent_out(desk, first)
    wrong = {"repeatReason": "Incorrect product", "repeatEvidence": "Photo of the label", "priorRequestId": first}
    second = without_return(desk, sku(2), **wrong)
    assert record(desk, second)["repeat"]["priorRequestId"] == first
    sent_out(desk, second, "TRK-2")
    assert "A repeat already exists" in without_return(desk, sku(4), expect=409, **wrong)


@pytest.mark.parametrize("bought", [1, 2])
def test_a_unit_sent_before_the_order_was_verified_still_counts(desk, bought):
    """It went out as a product that is not on the order."""
    set_lines(desk, S1=bought)
    verified = {k: stored(desk, FREE).get(k) for k in ("order", "shopifyLink", "productId")}
    change(desk, "tickets", FREE, shopifyLink=None, productId=None)
    sent_out(desk, without_return(desk, sku(2)))
    change(desk, "tickets", FREE, **verified)
    if bought == 1:
        assert without_return(desk, sku(1), expect=422) == USED_BEFORE
        assert replace(desk, [sku(1)], [sku(1)], expect=422)["error"]["message"] == USED_BEFORE
    else:
        without_return(desk, sku(1))
        assert without_return(desk, sku(1), expect=422, repeatReason=OTHER_UNIT, repeatEvidence="Photo") == USED_BEFORE


def test_a_repeat_is_not_dispatched_when_the_order_no_longer_covers_its_units(desk):
    set_lines(desk, S1=2, S4=2)
    without_return(desk, sku(1), sku(4))
    second = without_return(desk, sku(1), sku(4), repeatReason=OTHER_UNIT, repeatEvidence="Photo")
    sent_out(desk, second)
    again = without_return(desk, sku(1), sku(4), repeatReason="Lost shipment", repeatEvidence="Carrier claim", priorRequestId=second)
    decide(desk.person("U4"), again, repeatConfirmed=True)
    set_lines(desk, S1=2, S4=1)
    assert "The reserved units changed" in desk.person("U6").refused(f"/requests/{again}/dispatch", {"reference": "TRK-2", "proof": "Slip", "due": ist(48), "destination": True})


def test_without_a_verified_order_one_unit_goes_out_over_all_requests(desk):
    """Neither another product nor another ticket on the same typed order gives a second unit."""
    unverified(desk, FREE, OTHER)
    first = without_return(desk, sku(1))
    assert "Existing replacement found" in without_return(desk, sku(2), expect=409)
    assert "Existing replacement found" in without_return(desk, sku(4), ticket=OTHER, expect=409)
    assert "Verify the Shopify purchase quantity" in without_return(desk, sku(2), expect=422, repeatReason=OTHER_UNIT, repeatEvidence="Photo")
    change(desk, "tickets", OTHER, customerId="CUS-208")
    assert "Another customer record has this order" in without_return(desk, sku(4), ticket=OTHER, expect=422)
    decide(desk.person("U4"), first, "Reject")
    assert without_return(desk, sku(2))


def test_without_a_return_a_product_bought_on_two_lines_counts_in_full(desk):
    set_lines(desk, S1=1, S4=1)
    order = desk.one("SELECT data FROM store_orders WHERE id=:i", i=stored(desk, FREE)["shopifyLink"]["orderId"])["data"]
    change(desk, "store_orders", order["id"], lines=[*order["lines"], {**order["lines"][1], "id": "LINE-AGAIN"}])
    assert without_return(desk, sku(1), sku(4, 3), expect=422) == TOO_MANY
    kept = record(desk, without_return(desk, sku(1), sku(4, 2)))
    assert [(x["productId"], x["quantity"]) for x in kept["allocation"]] == [("SKU-1", 1), ("SKU-4", 1), ("SKU-4", 1)]


def test_without_a_return_an_order_edit_that_still_covers_the_units_does_not_stop_dispatch(desk):
    set_lines(desk, S1=2, S4=3)
    q = without_return(desk, sku(1), sku(4, 2))
    decide(desk.person("U4"), q)
    send = {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True}
    set_lines(desk, S1=2, S4=1)
    assert desk.person("U6").refused(f"/requests/{q}/dispatch", send)
    set_lines(desk, S1=2, S4=2)
    desk.person("U6").post(f"/requests/{q}/dispatch", send)


# ---- 3. one payment, one original amount ----

def shared(desk, second="#uk-900"):
    """Two customers, one typed order number, a returned item each."""
    first = stored(desk, FREE)
    change(desk, "tickets", FREE, order=ORDER, shopifyLink=None)
    change(desk, "tickets", OTHER, order=second, shopifyLink=None, customerId="CUS-208", country=first["country"], brand=first["brand"])
    assert stored(desk, OTHER)["customerId"] != first["customerId"]
    for n, ticket in enumerate((FREE, OTHER)):
        receipt(desk, rma(desk, approved(desk, ticket), f"RMA-90{n}")["id"])


def correct(desk, refund_id, amount, ticket, goods):
    """Finance asks to correct the original payment. The refund itself stays the same."""
    form = refund_form(desk.person("U7"), ticket, refund_id)
    desk.person("U7").post(f"/refunds/{refund_id}/revisions", {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": form["previous"]["requestId"], "goods": goods,
                                                               "shipping": 0, "reason": "Provider shows another payment", "evidence": "Provider page", "approverId": "U5"})
    source(desk, refund_id, amount)
    rule(desk, refund_id)


def differing(desk):
    shared(desk)
    a = ask(desk, goods=100)["id"]
    source(desk, a, 162)
    rule(desk, a)
    pay(desk, a, 100, "PP-1")
    b = ask(desk, OTHER, goods=50)["id"]
    source(desk, b, 500)
    return a, b


def test_the_second_refund_is_held_and_corrected(desk):
    a, b = differing(desk)
    assert "records a different original payment" in rule(desk, b, expect=422)["error"]["message"] and a in rule(desk, b, expect=422)["error"]["message"]
    assert refund(desk, b)["status"] == "Pending decision" and not desk.rows("SELECT 1 FROM payment_attempts WHERE refund_id=:b", b=b)
    finance = desk.person("U7")
    seen = finance.get(f"/refunds/{b}")
    assert a in seen["panel"]["hold"] and [x["id"] for x in seen["differs"]] == [a] and [x["id"] for x in finance.get(f"/refunds/{a}")["differs"]] == [b]
    assert next(x for x in finance.get("/refunds", q=b)["rows"])["note"] == "Original payment to settle"
    task = desk.one("SELECT data FROM tasks WHERE data->>'sourceType'='refund' AND data->>'sourceId'=:b AND data->>'status'='open'", b=b)["data"]
    assert task["ownerId"] == "U7" and a in task["title"]
    source(desk, b, 162)  # Finance finds the first amount right
    rule(desk, b)
    pay(desk, b, 50, "PP-2")
    assert refund(desk, b)["paid"] == 50 and not finance.get(f"/refunds/{b}")["differs"]


def test_the_first_amount_was_wrong(desk):
    """The first refund is already paid in full. Its evidence can still be corrected, by two people, without changing the refund."""
    a, b = differing(desk)
    correct(desk, a, 500, FREE, 100)
    assert refund(desk, a)["paid"] == 100 and refund(desk, a)["status"] == "Approved"
    rule(desk, b)
    pay(desk, b, 50, "PP-2")
    assert refund(desk, b)["paid"] == 50


def test_a_mere_proposal_does_not_hold_the_first_refund(desk):
    shared(desk)
    a, b = ask(desk, goods=100)["id"], None
    source(desk, a, 162)
    rule(desk, a)
    b = ask(desk, OTHER, goods=50)["id"]
    source(desk, b, 500)
    pay(desk, a, 100, "PP-1")
    assert refund(desk, a)["paid"] == 100
    rule(desk, b, "Reject")
    assert not desk.person("U7").get(f"/refunds/{a}")["differs"]


def test_a_rejected_correction_never_releases_the_other_refund(desk):
    a, b = differing(desk)
    source(desk, b, 162)
    rule(desk, b)
    finance = desk.person("U7")
    form = refund_form(finance, OTHER, b)
    finance.post(f"/refunds/{b}/revisions", {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": form["previous"]["requestId"], "goods": 60, "shipping": 0,
                                             "reason": "More agreed", "evidence": "R", "approverId": "U5"})
    source(desk, b, 500)
    assert "different original payment" in rule(desk, b, expect=422)["error"]["message"]
    rule(desk, b, "Reject")
    pay(desk, b, 50, "PP-2")  # the earlier approval on 162 stands again
    assert refund(desk, b)["paid"] == 50


def test_two_accepted_amounts_from_before_the_rule_release_no_further_money(desk):
    a, b = differing(desk)
    source(desk, b, 162)
    rule(desk, b)
    ledger = refund(desk, b)["ledgerId"]
    kept = desk.one("SELECT data FROM refund_ledgers WHERE id=:i", i=ledger)["data"]["manualBalance"]
    change(desk, "refund_ledgers", ledger, manualBalance={**kept, "goods": 500, "remaining": 500})
    assert "different original payment" in pay(desk, b, 50, "PP-2", expect=422)["error"]["message"]
    assert not desk.person("U7").get(f"/refunds/{b}")["may"]["attempt"]
    correct(desk, b, 162, OTHER, 50)
    pay(desk, b, 50, "PP-2")


def test_two_approvals_at_once_accept_one_amount(desk):
    shared(desk)
    a, b = ask(desk, goods=100)["id"], ask(desk, OTHER, goods=50)["id"]
    source(desk, a, 162), source(desk, b, 500)
    divya, asha = desk.person("U5"), desk.person("U1")
    body = {r: {"token": divya.get(f"/refunds/{r}/forms/decide")["token"], "decision": "Approve", "note": "Checked", "checkedBalance": True} for r in (a, b)}
    codes = together(lambda: divya.call("POST", f"/refunds/{a}/decision", body[a]).status_code, lambda: asha.call("POST", f"/refunds/{b}/decision", body[b]).status_code)
    assert sorted(codes) in ([200, 422], [200, 409]), codes
    assert sorted(refund(desk, r)["status"] for r in (a, b)) == ["Approved", "Pending decision"]


def test_an_equal_amount_split_another_way_is_no_conflict(desk):
    shared(desk)
    a = ask(desk, goods=100)["id"]
    source(desk, a, 162)
    rule(desk, a)
    b = ask(desk, OTHER, goods=50)["id"]
    source(desk, b, 150, shipping=12)
    rule(desk, b)
    pay(desk, b, 50, "PP-2")


def test_another_order_number_is_another_payment(desk):
    shared(desk, "UK-901")
    for r, amount in ((ask(desk, goods=100)["id"], 162), (ask(desk, OTHER, goods=50)["id"], 500)):
        source(desk, r, amount)
        rule(desk, r)
        pay(desk, r, 50, "PP-" + r)
        assert not desk.person("U7").get(f"/refunds/{r}")["differs"]


def test_a_refund_without_any_difference_still_needs_a_real_change(desk):
    shared(desk)
    a = ask(desk, goods=100)["id"]
    source(desk, a, 162)
    rule(desk, a)
    form = refund_form(desk.person("U7"), FREE, a)
    body = {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": form["previous"]["requestId"], "goods": 100, "shipping": 0, "reason": "Again", "evidence": "R", "approverId": "U5"}
    assert "Change the amount" in desk.person("U7").refused(f"/refunds/{a}/revisions", body)


def accepted(desk, refund_id):
    return desk.one("SELECT data FROM refund_ledgers WHERE id=:i", i=refund(desk, refund_id)["ledgerId"])["data"]["manualBalance"]["goods"]


def work_of(desk, refund_id):
    return desk.one("SELECT data FROM tasks WHERE data->>'sourceType'='refund' AND data->>'sourceId'=:i AND data->>'status'='open'", i=refund_id)["data"]


def propose(desk, refund_id, ticket, goods, amount):
    """A correction Finance has asked for and nobody has approved."""
    finance = desk.person("U7")
    form = refund_form(finance, ticket, refund_id)
    finance.post(f"/refunds/{refund_id}/revisions", {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": form["previous"]["requestId"], "goods": goods, "shipping": 0,
                                                     "reason": "Provider shows another amount", "evidence": "R", "approverId": "U5"})
    source(desk, refund_id, amount)


def test_a_correction_nobody_approved_releases_nothing(desk):
    a, b = differing(desk)
    propose(desk, a, FREE, 100, 500)
    assert "different original payment" in rule(desk, b, expect=422)["error"]["message"]
    rule(desk, a, "Reject")
    assert accepted(desk, a) == 162 and refund(desk, b)["status"] == "Pending decision"


def test_no_bank_credit_is_used_while_accepted_amounts_differ(desk):
    a, b = differing(desk)
    source(desk, b, 162)
    rule(desk, b)
    ledger = refund(desk, b)["ledgerId"]
    kept = desk.one("SELECT data FROM refund_ledgers WHERE id=:i", i=ledger)["data"]["manualBalance"]
    change(desk, "refund_ledgers", ledger, manualBalance={**kept, "goods": 500, "remaining": 500})
    body = {"version": refund(desk, b)["version"], "disputeId": "DIS-1", "amount": 30, "proof": "Bank letter"}
    assert "different original payment" in desk.person("U7").refused(f"/refunds/{b}/bank-credits", body)
    assert refund(desk, b)["paid"] == 0


def test_two_accepted_amounts_can_both_be_put_right(desk):
    """Two refunds rest on 162. A third customer's receipt shows the true 500."""
    shared(desk)
    a, b = ask(desk, goods=100)["id"], ask(desk, OTHER, goods=50)["id"]
    for r, amount in ((a, 100), (b, 50)):
        source(desk, r, 162)
        rule(desk, r)
        pay(desk, r, amount, "PP-" + r)
    third = "DEMO-812"
    change(desk, "tickets", third, order=ORDER, shopifyLink=None, customerId="CUS-520", country=stored(desk, FREE)["country"], brand=stored(desk, FREE)["brand"])
    receipt(desk, rma(desk, approved(desk, third), "RMA-905")["id"])
    c = ask(desk, third, goods=40)["id"]
    source(desk, c, 500)
    held = lambda r: "different original payment" in rule(desk, r, expect=422)["error"]["message"]  # noqa: E731
    assert held(c)
    propose(desk, a, FREE, 100, 500)
    assert held(a)  # the second one still says 162
    propose(desk, b, OTHER, 50, 500)
    assert held(c)
    rule(desk, a)
    assert held(c)
    rule(desk, b)
    rule(desk, c)
    pay(desk, c, 40, "PP-C")
    assert {accepted(desk, r) for r in (a, b, c)} == {500}


def test_a_correction_is_possible_while_the_other_goods_never_come_back(desk):
    change(desk, "tickets", FREE, order=ORDER, shopifyLink=None)
    change(desk, "tickets", OTHER, order=ORDER, shopifyLink=None, customerId="CUS-208")
    receipt(desk, rma(desk, approved(desk, FREE), "RMA-900")["id"])
    a = ask(desk, goods=100)["id"]
    source(desk, a, 162)
    rule(desk, a)
    pay(desk, a, 60, "PP-1")
    ret = rma(desk, approved(desk, OTHER), "RMA-901")["id"]
    w = waive(desk, desk.person("U6"), ret)
    desk.person("U5").post(f"/waivers/{w}/decision", waiver_body(desk.person("U5"), w))
    b = ask(desk, OTHER, goods=50, route="Discretionary early refund", routeProof="Collection waived")["id"]
    source(desk, b, 500)
    rule(desk, b, expect=422, earlyApproved=True)
    propose(desk, a, FREE, 101, 500)
    assert "outstanding return" in rule(desk, a, expect=422)["error"]["message"]  # more money is no mere correction
    rule(desk, a, "Reject")
    correct(desk, a, 500, FREE, 100)
    assert "outstanding return" in pay(desk, a, 40, "PP-2", expect=422)["error"]["message"]  # and the goods still hold its next payment
    rule(desk, b, earlyApproved=True)
    pay(desk, b, 50, "PP-3")


def test_only_the_amounts_are_compared(desk):
    """A wrong currency on a typed order cannot be corrected here, so it holds nobody for good."""
    shared(desk)
    a = ask(desk, goods=100, currency="USD")["id"]
    source(desk, a, 162)
    rule(desk, a)
    b = ask(desk, OTHER, goods=50, currency="GBP")["id"]
    source(desk, b, 500)
    assert "different original payment" in rule(desk, b, expect=422)["error"]["message"]
    correct(desk, a, 500, FREE, 100)
    rule(desk, b)
    pay(desk, b, 50, "PP-2")


def test_the_follow_up_goes_where_the_next_step_is(desk):
    shared(desk)
    b = ask(desk, OTHER, goods=50)["id"]
    source(desk, b, 500)
    assert (work_of(desk, b)["step"], work_of(desk, b)["ownerId"]) == ("decision", "U5")
    a = ask(desk, goods=100)["id"]
    source(desk, a, 162)
    rule(desk, a)
    task = work_of(desk, b)
    assert (task["step"], task["ownerId"]) == ("reconcile", "U7") and task["title"].endswith(f"Settle the original payment with {a}")
    correct(desk, a, 500, FREE, 100)
    task = work_of(desk, b)
    assert (task["step"], task["ownerId"], task["title"]) == ("decision", "U5", "Decide refund authorisation")
    rule(desk, b)


def test_a_moved_follow_up_leaves_the_ticket_and_reaches_an_active_manager(desk):
    a, b = differing(desk)
    change(desk, "tickets", OTHER, status="Waiting for customer")
    change(desk, "users", "U5", status="Inactive")
    finance = desk.person("U7")
    form = refund_form(finance, FREE, a)
    finance.post(f"/refunds/{a}/revisions", {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": form["previous"]["requestId"], "goods": 100, "shipping": 0,
                                             "reason": "Provider shows another amount", "evidence": "R", "approverId": "U4"})
    source(desk, a, 500)
    before = stored(desk, OTHER)
    naveen = desk.person("U4")
    naveen.post(f"/refunds/{a}/decision", {"token": naveen.get(f"/refunds/{a}/forms/decide")["token"], "decision": "Approve", "note": "Checked", "checkedBalance": True})
    task, after = work_of(desk, b), stored(desk, OTHER)
    assert task["step"] == "decision" and task["ownerId"] in ("U1", "U4")
    assert after["status"] == "Waiting for customer" and after["version"] == before["version"] + 1
    assert any(a in e["text"] and b in e["text"] for e in desk.person("U3").get(f"/tickets/{OTHER}")["events"])


def test_the_follow_up_names_the_refund_that_still_differs(desk):
    a, b = differing(desk)
    change(desk, "tickets", "DEMO-812", order=ORDER, shopifyLink=None, customerId="CUS-520", country=stored(desk, FREE)["country"], brand=stored(desk, FREE)["brand"])
    receipt(desk, rma(desk, approved(desk, "DEMO-812"), "RMA-905")["id"])
    c = ask(desk, "DEMO-812", goods=10)["id"]
    source(desk, c, 162)
    rule(desk, c)
    propose(desk, c, "DEMO-812", 10, 500)
    propose(desk, a, FREE, 100, 500)
    rule(desk, a)
    assert work_of(desk, b)["title"].endswith(c)
    rule(desk, c)
    assert work_of(desk, b)["step"] == "decision"


def test_an_answer_without_any_manager_left_is_refused_on_a_held_refund_too(desk):
    a, b = differing(desk)
    rule(desk, b, "Need information")
    for user in ("U1", "U4", "U5"):
        change(desk, "users", user, status="Inactive")
    before = refund(desk, b)
    said = desk.person("U3").call("POST", f"/refunds/{b}/answer", {"version": before["version"], "note": "Photo"})
    assert said.status_code == 422 and "eligible owner" in said.text, said.text
    assert refund(desk, b) == before
