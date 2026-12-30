"""Returns, receipts, parcels, shipments and cancellation outcomes run side by side with the approved code."""
import random

import pytest

import portal
from phoenix.domain import cancellations, dispatch, logistics
from phoenix.domain.replacements import PATHS
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m06_tickets_parity import find, ist
from test_m07_requests_parity import all_waivers, ask_waiver, begin, both, decide, decide_waiver, last, line, submit

GOOD, BAD = logistics.INSPECTIONS


def local(value):
    return from_ms(ms(value) + 19800000)[:16]


def register(pair, request_id, rma="RMA-9001", warehouse="United Kingdom", tracking="", sent="Not yet sent", due=600, proof="Label L-1"):
    values = {"rma": rma, "warehouse": warehouse, "tracking": tracking, "sent": sent, "due": ist(due), "proof": proof}
    return both(pair, portal.REGISTER_RMA, lambda ws, u, i: logistics.register_rma(ws, ws.requests.get(request_id), u, rma=rma, warehouse=warehouse, tracking=tracking, sent=sent, due_at=ist(due), proof=proof), {"id": request_id, "values": values})


def receive(pair, return_id, counts, condition=GOOD, proof="Photo P-1", at=None, due=900, early=False, reference="PARCEL-1", owner="U4"):
    at = at or local(pair.now)
    values = {**{f"qty{n}": str(q) for n, q in enumerate(counts)}, "condition": condition, "proof": proof, "receivedAt": at, "due": ist(due), "reference": reference, "ownerId": owner, **({"reviewEarly": "on"} if early else {})}

    def py(ws, u, i):
        r = ws.returns.get(return_id)
        logistics.save_receipt(ws, r, u, baseline=r.get("receiptVersion") or 0, scope=logistics.receipt_scope(r), quantities=counts, condition=condition, proof=proof, received_at=at, due_at=ist(due), review=early, reference=reference, owner_id=owner)
    return both(pair, portal.RECEIPT, py, {"id": return_id, "values": values})


def review(pair, return_id, result="Match", note="Carrier confirmed", order_date=""):
    def py(ws, u, i):
        r = ws.returns.get(return_id)
        entry = logistics.pending_receipt_check(r)
        return logistics.decide_receipt_check(ws, r, u, token=entry and logistics.check_token(entry), result=result, note=note, order_date=order_date)
    return both(pair, portal.REVIEW_DATE, py, {"id": return_id, "values": {"result": result, "note": note, **({"orderDate": order_date} if order_date else {})}})


def follow(pair, return_id, result, owner="U6", tracking="TRK-7", note="Customer called", due=900):
    values = {"tracking": tracking, "result": result, "ownerId": owner, "due": ist(due), "note": note}
    return both(pair, portal.FOLLOW_RETURN, lambda ws, u, i: logistics.follow_return(ws, ws.returns.get(return_id), u, revision=ws.returns.revision(ws.returns.get(return_id)), tracking=tracking, result=result, owner_id=owner, due_at=ist(due), note=note),
                {"id": return_id, "values": values})


def parcel(pair, reference="BOX-1", warehouse="United Kingdom", at=None, due=600, proof="Dock photo"):
    values = {"reference": reference, "receivedAt": at or local(pair.now), "warehouse": warehouse, "due": ist(due), "proof": proof}
    return both(pair, portal.RECORD_PARCEL, lambda ws, u, i: logistics.record_parcel(ws, u, reference=reference, received_at=values["receivedAt"], warehouse=warehouse, due_at=ist(due), proof=proof), {"values": values})


def match(pair, parcel_id, return_id, evidence="Name on the box"):
    r = find(pair, "returns", return_id)
    return both(pair, portal.MATCH_PARCEL, lambda ws, u, i: logistics.match_parcel(ws, ws.unmatched.get(parcel_id), u, token=logistics.parcel_token(ws.unmatched.get(parcel_id)), return_id=return_id, evidence=evidence),
                {"id": parcel_id, "values": {"rma": r["rma"], "evidence": evidence}})


def ship(pair, request_id, reference="TRK-900", proof="Photo of the parcel", destination=True, due=2000):
    values = {"shipment": reference, "proof": proof, "due": ist(due), **({"destination": "on"} if destination else {})}
    return both(pair, portal.DISPATCH, lambda ws, u, i: dispatch.record_shipment(ws, ws.requests.get(request_id), u, reference=reference, proof=proof, destination=destination, due_at=ist(due)), {"id": request_id, "values": values})


def cancel(pair, request_id, stop="Unconfirmed", state="Unconfirmed", treatment="No refund due", other="", proof="Warehouse mail", due=900):
    values = {"stop": stop, "cancel": state, "refundTreatment": treatment, "alternativeRequestId": other, "proof": proof, "due": ist(due)}

    def py(ws, u, i):
        r = ws.requests.get(request_id)
        return cancellations.record_cancellation(ws, r, u, token=cancellations.cancellation_token(r), stop=stop, cancel=state, treatment=treatment, alternative_id=other, proof=proof, due_at=ist(due))
    return both(pair, portal.CANCELLATION, py, {"id": request_id, "values": values})


def approved(pair, kind="Return", condition=None, ticket="DEMO-800", **more):
    begin(pair.acting("U3"), ticket)
    if kind == "Replacement" and condition == PATHS[2]:
        more.setdefault("exception", "Unsafe to post")
    assert submit(pair, ticket, kind, condition, **more) is None
    request_id = last(pair)["id"]
    assert decide(pair.acting("U5"), request_id) is None
    pair.acting("U6")
    return request_id


def test_return_from_registration_to_receipt(pair):
    q = approved(pair)
    assert register(pair, q, proof=" ") == "Record meaningful label or evidence reference."
    assert register(pair, q, rma="rma-7001") == "This RMA is already registered."
    assert register(pair, q, due=-5)
    assert register(pair, q, sent="Confirmed sent") is None
    r = pair.state["returns"][-1]
    assert follow(pair, r["id"], "Customer has not replied") is None
    pair.at("2026-12-29T09:30:00.000Z")
    assert receive(pair, r["id"], [0]).startswith("Record valid cumulative")
    assert receive(pair, r["id"], [2]).startswith("Record valid cumulative")
    assert receive(pair, r["id"], [1], proof=" ").startswith("Record receipt evidence")
    assert receive(pair, r["id"], [1], BAD) is None
    assert receive(pair, r["id"], [1], GOOD) is None
    assert find(pair, "returns", r["id"])["stage"] == "Matched receipt"


def test_partial_receipt_replaces_an_open_waiver(pair):
    assert ask_waiver(pair.acting("U6"), "RET-104", [1, 1]) is None
    assert receive(pair, "RET-104", [1, 0]) is None
    assert all_waivers(pair)[-1]["status"] == "Superseded by receipt"
    assert ask_waiver(pair, "RET-104", [0, 1]) is None
    assert decide_waiver(pair.acting("U4"), all_waivers(pair)[-1]["id"]) is None
    assert receive(pair.acting("U6"), "RET-104", [1, 1]) is None  # a late arrival after a waiver is still counted


@pytest.mark.parametrize("result", ["Match", "Reject"])
def test_an_arrival_before_registration(pair, result):
    q = approved(pair)
    pair.at("2026-12-29T09:20:00.000Z")
    register(pair, q)
    r = pair.state["returns"][-1]["id"]
    before = local("2026-12-29T09:10:00.000Z")
    assert receive(pair, r, [1], at=before).startswith("Receipt predates registration")
    assert receive(pair, r, [1], at=before, early=True, reference=" ").startswith("Record a tracking")
    assert receive(pair, r, [1], at=before, early=True, owner="U6").startswith("Choose another")
    assert receive(pair, r, [1], at=before, early=True) is None
    assert receive(pair, r, [1], at=before)
    assert review(pair, r)  # the person who counted it
    assert review(pair.acting("U4"), r, result, note=" ").startswith("Record the supervisor")
    if result == "Match" and not find(pair, "tickets", "DEMO-800").get("shopifyLink"):
        assert review(pair, r, result).startswith("Verify an order date")
    assert review(pair, r, result, order_date="2026-12-01T10:00" if result == "Match" else "") is None


def test_a_parcel_is_matched_once(pair):
    pair.acting("U6")
    assert parcel(pair, " ") == "Record the parcel reference."
    assert parcel(pair, at=ist(5)) == "Actual arrival cannot be in the future."
    assert parcel(pair) is None
    p = pair.state["unmatched"][-1]["id"]
    assert match(pair, p, "RET-104", " ")
    assert match(pair, p, "RET-104") is None
    assert match(pair, p, "RET-611").startswith("This parcel changed")


@pytest.mark.parametrize("path", PATHS)
def test_a_shipment_waits_for_its_arrangement(pair, path):
    q = approved(pair, "Replacement", path, out=[line(line_id="LINE-B")])
    if path != PATHS[2]:
        assert ship(pair, q).startswith("Register the RMA first")
        register(pair, q)
    if path == PATHS[0]:
        assert ship(pair, q).startswith("Receive or obtain")
        r = pair.state["returns"][-1]["id"]
        assert receive(pair, r, [1], BAD) is None
        assert ship(pair, q).startswith("Receive or obtain")
        assert receive(pair, r, [1]) is None
    assert ship(pair, q, destination=False).startswith("Record the shipment reference")
    assert ship(pair, q) is None
    assert [h["action"] for h in last(pair)["history"]].count("Dispatched") == 1


def test_cancelled_before_dispatch(pair):
    q = approved(pair, "Cancellation")
    assert cancel(pair, q, proof=" ").startswith("Record meaningful")
    assert cancel(pair, q) is None
    assert cancel(pair, q, "Already dispatched", "Confirmed cancelled").startswith("Already dispatched")
    assert cancel(pair, q, "Stopped before dispatch", "Unconfirmed", "Refund required") is None
    assert cancel(pair, q, "Stopped before dispatch", "Confirmed cancelled", "No refund due").startswith("A recorded refund promise")
    assert cancel(pair, q, "Stopped before dispatch", "Confirmed cancelled", "Refund required") is None
    assert cancel(pair, q, "Already dispatched", "Unconfirmed", "Refund required").startswith("A completed cancellation")


def test_cancelled_too_late(pair):
    q = approved(pair, "Cancellation")
    assert cancel(pair, q, "Already dispatched") is None
    begin(pair.acting("U3"), "DEMO-800")
    submit(pair, "DEMO-800", "Return")
    other = last(pair)["id"]
    assert cancel(pair.acting("U6"), q, "Stopped before dispatch", other=other).startswith("An alternative return")
    assert cancel(pair, q, "Already dispatched", other=other) is None
    decide(pair.acting("U5"), other)
    register(pair.acting("U6"), other)
    receive(pair, pair.state["returns"][-1]["id"], [1])
    assert cancel(pair, q, "Already dispatched", other=other) is None


def settle(pair, rng, n):
    """One warehouse or CS step on a random record, mostly sensible."""
    now, roll = pair.now, rng.random()
    rows, returns = [r for r in pair.state["requests"] if not r.get("supersededBy")], pair.state["returns"]
    if roll < 0.2:
        ticket = rng.choice(["DEMO-800", "DEMO-806", "DEMO-104", "DEMO-803"])
        holder = find(pair, "tickets", ticket).get("workerId")
        begin(pair.acting(holder or rng.choice(["U2", "U3"])), ticket)
        previous = rng.choice([None, None, *[r for r in rows if r["ticketId"] == ticket and not r.get("restoredRequestId")]])
        kind = previous["kind"] if previous else rng.choice(["Return", "Replacement", "Replacement", "Cancellation"])
        condition = rng.choice(PATHS) if kind == "Replacement" else None
        return "submit", submit(pair, ticket, kind, condition, "U5", [line(expected=rng.choice([1, 2, 3]), line_id=f"L{n}")], [line(line_id=f"O{n}")], exception="Unsafe", repeat="Different purchased unit", proof="Photo", previous=previous and previous["id"])
    waiting = [r for r in rows if r["status"] == "Pending decision"]
    if roll < 0.38 and waiting:
        result = rng.choice(["Approve", "Approve", "Approve", "Reject"])
        return "decide", decide(pair.acting(rng.choice(["U5", "U1"])), rng.choice(waiting)["id"], result, "U6" if result == "Approve" else "U3")
    pair.acting(rng.choice(["U6", "U6", "U6", "U1", "U5", "U3", "U4"]))
    ready = [r for r in rows if r["status"] == "Approved"]
    if roll < 0.52 and ready:
        q = rng.choice(ready)
        if any(r["requestId"] == q["id"] for r in returns) or q["kind"] == "Cancellation":
            return "none", None
        return "register", register(pair, q["id"], rng.choice([f"RMA-{n}", f"RMA-{n}", "RMA-7001"]), rng.choice(["United Kingdom", "United Kingdom", "United States", "Atlantis"]), sent=rng.choice(logistics.INSTRUCTIONS), due=ahead(pair))
    if roll < 0.7:
        r = rng.choice(returns)
        counts = [rng.randint(i["received"], i["expected"]) if rng.random() < 0.95 else i["expected"] + 1 for i in r["items"]]
        at = rng.choice([local(now), local(now), local(from_ms(ms(now) - rng.choice([1, 30, 200, 90000]) * 60000)), local(from_ms(ms(now) + 3600000))])
        return "receive", receive(pair, r["id"], counts, rng.choice([GOOD, GOOD, BAD, ""]), at=at, due=ahead(pair), early=rng.random() < 0.7, owner=rng.choice(["U4", "U5", "U1", "U6"]))
    checked = [r for r in returns if logistics.pending_receipt_check(r)]
    if roll < 0.78 and checked:
        pair.acting(rng.choice(["U4", "U5", "U1", pair.user_id]))
        r = rng.choice(checked)
        entry = logistics.pending_receipt_check(r)
        if ms(entry["due"]) <= ms(now):
            return "none", None  # documented difference: a late review is still possible here
        return "review", review(pair, r["id"], rng.choice(["Match", "Match", "Reject"]), order_date=rng.choice(["2026-11-01T10:00", "2027-01-01T10:00", ""]))
    if roll < 0.85:
        r = rng.choice(returns)
        choices = logistics.follow_up_results(r)
        settled = choices is logistics.SETTLED_FOLLOW_UPS
        return "follow", follow(pair, r["id"], rng.choice(choices), r["ownerId"] if settled else rng.choice(["U6", "U1", "U3"]), due=ahead(pair))
    shippable = [r for r in ready if r["kind"] == "Replacement" and not r.get("shipment")]
    if roll < 0.93 and shippable:
        return "ship", ship(pair, rng.choice(shippable)["id"], rng.choice([f"TRK-{n}", f"TRK-{n}", "TRK-1", "trk-1"]), due=ahead(pair))
    stops = [r for r in ready if r["kind"] == "Cancellation"]
    if roll < 0.97 and stops:
        q = rng.choice(stops)
        other = rng.choice(["", *[r["id"] for r in rows if r["kind"] == "Return"]])
        return "cancel", cancel(pair, q["id"], rng.choice(cancellations.STOPS), rng.choice(cancellations.CANCELS), rng.choice(["", *cancellations.TREATMENTS]), other, due=ahead(pair))
    r = rng.choice(returns)
    if logistics.pending_receipt_check(r):
        return "none", None  # the page hides this button; the desk also refuses it
    return "waiver", ask_waiver(pair, r["id"], [max(0, i["expected"] - i["received"]) for i in r["items"]], "U5", due=ahead(pair))


def ahead(pair):
    """Minutes from the start of the test to a day after the present step."""
    return (ms(pair.now) - ms(ANCHOR)) // 60000 + 1440


@pytest.mark.parametrize("seed", range(24))
def test_random_order_of_warehouse_work(pair, seed):
    rng, done = random.Random(9000 + seed), {}
    for n in range(45):
        pair.at(from_ms(ms(ANCHOR) + n * rng.choice([1, 1, 1]) * 11 * 60000))
        try:
            name, result = settle(pair, rng, n)
        except AssertionError as error:
            raise AssertionError(f"seed {seed} step {n} as {pair.user_id}: {error}") from error
        done[name, result is None] = done.get((name, result is None), 0) + 1
    print(sorted(done.items()))
