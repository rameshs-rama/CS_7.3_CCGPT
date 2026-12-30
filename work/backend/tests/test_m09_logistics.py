"""M09 Logistics through the API: the acceptance exercise, who may do what, stale screens, retries and people acting at once."""
import json
import random

import pytest
from sqlalchemy import text as sql

from phoenix.domain import disputes, logistics
from phoenix.domain.finance import cents
from phoenix.domain.replacements import PATHS
from phoenix.errors import Refused
from phoenix.workspace import SPECS, reference_key
from test_m06_tickets import ist, stored, version
from test_m07_requests import FREE, change, decide, exception, ready, record, request, together

GOOD, OTHER = "Inspected — acceptable", "DEMO-806"
OPEN_TASK = "SELECT data FROM tasks WHERE data->>'sourceId'=:i AND data->>'status'='open'"


def approved(desk, ticket=FREE, kind="Return", **more):
    brinda = ready(desk, "U3", ticket)
    r = exception(desk, brinda, ticket, **more)["id"] if kind == "exempt" else request(desk, brinda, ticket, kind=kind, condition={"Return": "Warehouse receipt required", "Cancellation": "Confirm warehouse stop"}.get(kind, more.pop("condition", PATHS[0])),
                                                                                    **more)["id"]
    decide(desk.person("U4"), r)
    return r


def rma(desk, request_id, reference="RMA-9001", expect=200, person="U6", key=None, **more):
    body = {"rma": reference, "warehouse": "United Kingdom", "tracking": "", "sent": "Confirmed sent", "due": ist(24), "proof": "Label L-1", **more}
    return desk.person(person).post(f"/requests/{request_id}/returns", body, expect=expect, key=key)


def scope_of(desk, return_id):
    return logistics.receipt_scope(desk.one("SELECT data FROM returns WHERE id=:i", i=return_id)["data"])


def receipt(desk, return_id, count=(1,), expect=200, person="U6", **more):
    baseline = desk.one("SELECT data FROM returns WHERE id=:i", i=return_id)["data"]["receiptVersion"]
    return desk.person(person).post(f"/returns/{return_id}/receipts", {"baseline": baseline, "scope": scope_of(desk, return_id), "quantities": list(count), "receivedAt": ist(0), "condition": GOOD, "proof": "Photo 1", "due": ist(24), **more}, expect=expect)


def refund_form(person, ticket=FREE, previous=""):
    return person.get(f"/tickets/{ticket}/refund-form" + (f"?previous={previous}" if previous else ""))


def ask(desk, ticket=FREE, goods=125, person="U3", expect=200, key=None, form=None, **more):
    who = desk.person(person)
    form = form or refund_form(who, ticket)
    body = {"ticketVersion": form["ticketVersion"], "checkedOrder": True, "requestId": form["requests"][0]["id"] if form["requests"] else "", "currency": form["currency"], "ledgerId": (form["ledger"] or {}).get("id", ""),
            "ledgerVersion": (form["ledger"] or {}).get("version"), "goods": goods, "shipping": 0, "reason": "Agreed", "evidence": "Receipt R-1", "approverId": "U5", **more}
    return who.post(f"/tickets/{ticket}/refunds", body, expect=expect, key=key)


def refund(desk, refund_id):
    return desk.one("SELECT data FROM refunds WHERE id=:i", i=refund_id)["data"]


def source(desk, refund_id, goods=162, expect=200, person="U7", **more):
    return desk.person(person).post(f"/refunds/{refund_id}/payment-source", {"version": refund(desk, refund_id)["version"], "goods": goods, "shipping": 0, "proof": "PAY-SECRET-7", **more}, expect=expect)


def rule(desk, refund_id, decision="Approve", expect=200, person="U5", **more):
    who = desk.person(person)
    token = who.get(f"/refunds/{refund_id}/forms/decide")["token"] if expect == 200 else desk.person("U5").get(f"/refunds/{refund_id}/forms/decide")["token"]
    return who.post(f"/refunds/{refund_id}/decision", {"token": token, "decision": decision, "note": "Checked", "checkedBalance": True, **more}, expect=expect)


def pay(desk, refund_id, amount=125, reference="PP-1", result="Succeeded", expect=200, person="U7", key=None, **more):
    return desk.person(person).post(f"/refunds/{refund_id}/attempts", {"version": refund(desk, refund_id)["version"], "amount": amount, "result": result, "reference": reference, "proof": "Provider page", "ownerId": "U7", "due": ist(48), **more}, expect=expect, key=key)


def owed(desk, ticket=FREE, goods=125):
    """An authorised refund whose returned item arrived in good condition."""
    q = approved(desk, ticket)
    receipt(desk, rma(desk, q, "RMA-" + ticket)["id"])
    r = ask(desk, ticket, goods)["id"]
    source(desk, r)
    rule(desk, r)
    return q, r


# ---- the acceptance exercise ----

def test_a_claimed_shipment_without_warehouse_evidence_releases_nothing(desk):
    q = approved(desk)
    ret = rma(desk, q)["id"]
    form = desk.person("U6").get(f"/returns/{ret}/forms/follow-up")
    desk.person("U6").post(f"/returns/{ret}/follow-ups", {"revision": form["revision"], "tracking": "RM1", "result": "Carrier delivered; receipt unconfirmed", "ownerId": "U6", "due": ist(24), "note": "Customer sent a post office slip"})
    seen = desk.person("U3").get(f"/returns/{ret}")
    assert seen["balance"][0]["received"] == 0 and seen["stage"] == "Carrier delivered; receipt unconfirmed"
    r = ask(desk)["id"]
    source(desk, r)
    rule(desk, r)
    assert "Physical quantities still missing" in desk.person("U3").get(f"/refunds/{r}")["panel"]["hold"]
    assert "Physical quantities still missing" in pay(desk, r, expect=422)["error"]["message"]
    assert not refund(desk, r).get("attempts") and not desk.person("U7").get(f"/refunds/{r}")["may"]["attempt"]


def test_a_partial_waiver_stops_collection_and_not_the_money_rule(desk):
    q = approved(desk, items=[{"productId": "SKU-1", "expected": 2}])
    ret = rma(desk, q)["id"]
    receipt(desk, ret)
    form = desk.person("U3").get(f"/returns/{ret}")
    w = desk.person("U3").post(f"/returns/{ret}/waivers", {"version": form["form"]["version"], "lines": [{"lineId": form["balance"][0]["lineId"], "quantity": 1}], "reason": "Lost in post", "evidence": "Claim C-1", "ownerId": "U4", "due": ist(24)})["id"]
    shown = desk.person("U4").get(f"/waivers/{w}")
    desk.person("U4").post(f"/waivers/{w}/decision", {"token": shown["token"], "result": "Approve", "note": "Agreed", "confirmed": True, "ownerId": "U3", "due": ist(24)})
    balance = desk.person("U3").get(f"/returns/{ret}")["balance"][0]
    assert (balance["received"], balance["waived"], balance["remaining"]) == (1, 1, 0)
    r = ask(desk)["id"]
    source(desk, r)
    rule(desk, r)
    assert "A return waiver alone cannot release funds" in pay(desk, r, expect=422)["error"]["message"]


def linked(desk, ticket, order="1001"):
    """A ticket whose Shopify order was verified. The paid total of UK order 1001 is £162."""
    o = next(x["data"] for x in desk.rows("SELECT data FROM store_orders") if x["data"]["name"].strip("#") == order and "uk" in x["data"]["storeId"])
    line = next(i for i in o["lines"] if i.get("portalProductId") == "SKU-1")
    change(desk, "tickets", ticket, order="#" + order, customerId=o["customer"]["portalCustomerId"], productId="SKU-1", workerId=None, worker="", shopifyLink={
        "storeId": o["storeId"], "orderId": o["id"], "orderName": o["name"], "lineId": line["id"], "productId": line.get("productId"), "portalProductId": "SKU-1", "handle": line.get("handle"), "sourceDomain": o["sourceDomain"], "verifiedAt": ist(0), "identityEvidence": "Checked by phone", "sourceCustomerId": o["customer"]["id"], "portalCustomerId": o["customer"]["portalCustomerId"],
        "sourceVersion": o["version"], "caseProductId": "SKU-1", "snapshot": {"line": line}})


@pytest.mark.parametrize("name", ["#1001", "1001"])
def test_399_is_refused_however_the_order_is_written(desk, name):
    linked(desk, FREE)
    change(desk, "tickets", FREE, order=name)
    r = ask(desk, goods=399, requestId="")["id"]
    assert "exceed" in rule(desk, r, expect=422)["error"]["message"]
    assert refund(desk, r)["status"] == "Pending decision"
    linked(desk, OTHER)
    change(desk, "tickets", OTHER, order="1001", shopifyLink=None)  # typed on a second ticket, without the store
    ready(desk, "U3", OTHER)
    assert "matches a Shopify order" in desk.person("U3").call("GET", f"/tickets/{OTHER}/refund-form", expect=422).json()["error"]["message"]


def test_125_is_paid_once_after_a_valid_return(desk):
    q, r = owed(desk)
    at = refund(desk, r)["version"]
    assert pay(desk, r, key="pay-once", version=at)["id"] == pay(desk, r, key="pay-once", version=at)["id"]
    assert "exceeds" in pay(desk, r, 1, "PP-2", expect=422)["error"]["message"]
    assert refund(desk, r)["paid"] == 125 and len(desk.rows("SELECT 1 FROM payment_attempts WHERE refund_id=:r", r=r)) == 1
    assert refund_form(desk.person("U3")) == {"open": r}  # nothing further to promise on this order
    tasks = desk.rows(OPEN_TASK, i=r)
    assert [t["data"]["step"] for t in tasks] == ["customer-update"] and tasks[0]["data"]["ownerId"] == "U3"


def test_125_is_paid_once_after_a_valid_cancellation(desk):
    q = approved(desk, kind="Cancellation")
    r = ask(desk)["id"]
    source(desk, r)
    rule(desk, r)
    assert "Confirm the warehouse stop" in pay(desk, r, expect=422)["error"]["message"]
    form = desk.person("U6").get(f"/requests/{q}/forms/cancellation")
    body = {"token": form["token"], "stop": "Stopped before dispatch", "cancel": "Confirmed cancelled", "refundTreatment": "Refund required", "proof": "WMS note 12", "due": ist(24)}
    assert desk.person("U6").post(f"/requests/{q}/cancellation-checks", body)["done"]
    assert "changed" in desk.person("U6").refused(f"/requests/{q}/cancellation-checks", body, status=409)
    pay(desk, r)
    assert "exceeds" in pay(desk, r, 125, "PP-2", expect=422)["error"]["message"]
    assert refund(desk, r)["paid"] == 125


def test_125_is_paid_once_beside_a_valid_replacement(desk):
    """The returned item of a replacement arrived. The agreed money follows once, and so does the shipment."""
    q = approved(desk, kind="Replacement", condition=PATHS[0], out=[{"productId": "SKU-1", "expected": 1}])
    desk.person("U6").refused(f"/requests/{q}/dispatch", {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True})
    receipt(desk, rma(desk, q)["id"])
    r = ask(desk)["id"]
    source(desk, r)
    rule(desk, r)
    pay(desk, r)
    assert "exceeds" in pay(desk, r, 1, "PP-2", expect=422)["error"]["message"]
    desk.person("U6").post(f"/requests/{q}/dispatch", {"reference": "TRK-1", "proof": "Slip", "due": ist(48), "destination": True})
    assert record(desk, q)["shipment"]["reference"] == "TRK-1" and refund(desk, r)["paid"] == 125


# ---- people acting at once ----

def test_one_replacement_leaves_the_warehouse_once(desk):
    for n in range(3):
        ticket = ("DEMO-800", "DEMO-806", "DEMO-812")[n]
        change(desk, "tickets", ticket, order=f"UK-80{n}", shopifyLink=None)
        q = approved(desk, ticket, "exempt")
        body = lambda ref: {"reference": ref, "proof": "Slip", "due": ist(48), "destination": True}  # noqa: E731
        ravi, boss = desk.person("U6"), desk.person("U1")
        codes = together(lambda: ravi.call("POST", f"/requests/{q}/dispatch", body(f"A{n}")).status_code, lambda: boss.call("POST", f"/requests/{q}/dispatch", body(f"B{n}")).status_code)
        assert sorted(codes) == [200, 422], codes
        saved = record(desk, q)
        assert [h["action"] for h in saved["history"]].count("Dispatched") == 1 and [h["action"] for h in saved["history"]].count("Dispatch refused") == 1


def test_one_shipment_number_belongs_to_one_replacement(desk):
    a = approved(desk, "DEMO-800", "exempt")
    change(desk, "tickets", OTHER, order="UK-777", shopifyLink=None)
    b = approved(desk, OTHER, "exempt")
    send = lambda q, ref: desk.person("U6").call("POST", f"/requests/{q}/dispatch", {"reference": ref, "proof": "Slip", "due": ist(48), "destination": True})  # noqa: E731
    replies = together(lambda: send(a, "TRK-9"), lambda: send(b, " trk-9 "))
    assert sorted(x.status_code for x in replies) in ([200, 422], [200, 409])
    assert sum(bool(record(desk, q).get("shipment")) for q in (a, b)) == 1
    done = a if record(desk, a).get("shipment") else b
    assert send(done, record(desk, done)["shipment"]["reference"]).json()["already"] is True


def test_two_payments_at_once_never_exceed_one_balance(desk):
    for n, ticket in enumerate(("DEMO-800", "DEMO-806")):
        change(desk, "tickets", ticket, order=f"UK-81{n}", shopifyLink=None)
        _, r = owed(desk, ticket)
        at = refund(desk, r)["version"]
        body = lambda ref, version=at: {"version": version, "amount": 125, "result": "Succeeded", "reference": ref, "proof": "Page", "ownerId": "U7", "due": ist(48)}  # noqa: E731
        vijay, boss = desk.person("U7"), desk.person("U1")
        codes = together(lambda: vijay.call("POST", f"/refunds/{r}/attempts", body(f"X{n}")).status_code, lambda: boss.call("POST", f"/refunds/{r}/attempts", body(f"Y{n}")).status_code)
        assert sorted(codes) == [200, 409], codes
        assert refund(desk, r)["paid"] == 125 and len(desk.rows("SELECT 1 FROM payment_attempts WHERE refund_id=:r", r=r)) == 1


def test_a_receipt_and_a_waiver_decision_at_once_leave_one_truth(desk):
    for ticket in ("DEMO-800", "DEMO-806"):
        q = approved(desk, ticket)
        ret = rma(desk, q, "RMA-" + ticket)["id"]
        form = desk.person("U3").get(f"/returns/{ret}")
        w = desk.person("U3").post(f"/returns/{ret}/waivers", {"version": form["form"]["version"], "lines": [{"lineId": form["balance"][0]["lineId"], "quantity": 1}], "reason": "Lost", "evidence": "Claim", "ownerId": "U4", "due": ist(24)})["id"]
        token = desk.person("U4").get(f"/waivers/{w}")["token"]
        naveen, ravi = desk.person("U4"), desk.person("U6")
        together(lambda: naveen.call("POST", f"/waivers/{w}/decision", {"token": token, "result": "Approve", "note": "ok", "confirmed": True, "ownerId": "U3", "due": ist(24)}),
                 lambda: ravi.call("POST", f"/returns/{ret}/receipts", {"baseline": 0, "scope": scope_of(desk, ret), "quantities": [1], "receivedAt": ist(0), "condition": GOOD, "proof": "Photo", "due": ist(24)}, expect=200))
        saved = desk.one("SELECT data FROM returns WHERE id=:i", i=ret)["data"]
        balance = naveen.get(f"/returns/{ret}")["balance"][0]
        assert saved["items"][0]["received"] == 1 and naveen.get(f"/waivers/{w}")["status"] in ("Superseded by receipt", "Approved")
        assert balance["received"] + balance["waived"] + balance["remaining"] == 1  # never counted twice


def test_two_refund_requests_at_once_open_one_ledger(desk):
    change(desk, "tickets", OTHER, customerId=stored(desk, FREE)["customerId"], country=stored(desk, FREE)["country"], brand=stored(desk, FREE)["brand"], order="UK 810", shopifyLink=None)
    change(desk, "tickets", FREE, order="#uk 810", shopifyLink=None)
    ready(desk), ready(desk, "U2", OTHER)
    forms = {t: refund_form(desk.person(p), t) for t, p in ((FREE, "U3"), (OTHER, "U2"))}
    replies = together(lambda: ask_raw(desk, FREE, "U3", forms[FREE]), lambda: ask_raw(desk, OTHER, "U2", forms[OTHER]))
    assert sorted(x.status_code for x in replies)[0] == 200 and sorted(x.status_code for x in replies)[1] in (409, 422)
    assert len(desk.rows("SELECT 1 FROM refund_ledgers WHERE id LIKE 'LEDGER-RF-%' AND id<>'LEDGER-RF-410'")) == 1


def ask_raw(desk, ticket, person, form):
    return desk.person(person).call("POST", f"/tickets/{ticket}/refunds", {"ticketVersion": form["ticketVersion"], "checkedOrder": True, "currency": form["currency"], "goods": 50, "shipping": 0, "reason": "Agreed", "evidence": "R-1", "approverId": "U5"})


def test_a_retry_records_everything_once(desk):
    q = approved(desk)
    assert len({rma(desk, q, key="rma-1")["id"] for _ in range(3)}) == 1
    boss, ravi = desk.person("U1"), desk.person("U6")
    parcel = {"reference": "BOX 1", "receivedAt": ist(-1), "warehouse": "United Kingdom", "due": ist(24), "proof": "Photo"}
    assert len({ravi.post("/parcels", parcel, key="parcel-1")["id"] for _ in range(3)}) == 1
    r = ask(desk, key="refund-1", form=refund_form(desk.person("U3")))["id"]
    source(desk, r), rule(desk, r)
    assert len(desk.rows("SELECT 1 FROM refunds WHERE ticket_id=:t", t=FREE)) == 1 and boss


def test_access_removed_in_the_middle_of_work_stops_the_save(desk):
    _, r = owed(desk)
    vijay = desk.person("U7")
    form = vijay.get(f"/refunds/{r}/forms/attempt")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE user_roles SET role_id='logistics' WHERE user_id='U7' AND valid_to IS NULL"))
    body = {"version": form["version"], "amount": 125, "result": "Succeeded", "reference": "PP-1", "proof": "Page", "ownerId": "U1", "due": ist(48)}
    assert vijay.refused(f"/refunds/{r}/attempts", body, status=403)
    assert not vijay.get(f"/refunds/{r}")["may"]["attempt"]
    assert not desk.rows("SELECT 1 FROM payment_attempts WHERE refund_id=:r", r=r)


# ---- who may do what ----

def test_only_logistics_of_the_market_handles_goods(desk):
    q = approved(desk)
    for u in ("U2", "U3", "U4", "U5", "U7", "U-DEVELOPER"):
        rma(desk, q, person=u, expect=403)
        assert desk.person(u).call("GET", f"/requests/{q}/forms/rma").status_code == 403
        assert desk.person(u).call("GET", f"/requests/{q}/forms/dispatch").status_code == 403
        assert desk.person(u).call("GET", "/parcels").status_code == 403
    ret = rma(desk, q)["id"]
    for u in ("U2", "U3", "U5", "U7"):
        receipt(desk, ret, person=u, expect=403)
        assert desk.person(u).call("GET", f"/returns/{ret}/forms/receipt").status_code == 403
    change(desk, "users", "U6", scope="United States")
    receipt(desk, ret, expect=403)
    seen = desk.person("U6").get(f"/returns/{ret}")
    assert not any(seen["may"][k] for k in ("receive", "follow", "dispatch"))
    change(desk, "users", "U6", scope="United Kingdom")
    receipt(desk, ret)
    assert desk.person("U3").get(f"/returns/{ret}")["may"] == {"waive": False, "receive": False, "follow": True, "dispatch": False, "review": False}


def test_money_needs_a_requester_a_manager_and_finance(desk):
    _, r = owed(desk)
    form = {"version": refund(desk, r)["version"], "amount": 125, "result": "Succeeded", "reference": "P", "proof": "P", "ownerId": "U7", "due": ist(24)}
    for u in ("U2", "U3", "U4", "U5", "U6"):
        assert "permission" in desk.person(u).refused(f"/refunds/{r}/attempts", form, status=403).lower()
    assert desk.person("U-DEVELOPER").call("GET", f"/refunds/{r}").status_code == 403
    for path in ("/refunds", "/disputes", "/returns", "/replacements", "/payment-checks", "/refund-tickets"):
        assert desk.person("U-DEVELOPER").call("GET", path).status_code == 403, path
        assert desk.person("U3").call("GET", path).status_code == 200, path
    assert desk.person("U6").call("GET", f"/tickets/{FREE}/refund-form").status_code == 403


def test_the_person_who_asked_never_approves_the_money(desk):
    approved(desk)
    change(desk, "tickets", FREE, workerId="U5", worker="Divya")
    assert "Self-approval" in ask(desk, person="U5", approverId="U5", expect=422)["error"]["message"]
    r = ask(desk, person="U5", approverId="U4")["id"]
    source(desk, r)
    change(desk, "users", "U4", personId="P5"), change(desk, "users", "U5", personId="P5")
    boss = desk.person("U1").get(f"/refunds/{r}/forms/decide")
    for u in ("U4", "U5"):  # the second account of the same person
        assert not desk.person(u).get(f"/refunds/{r}")["may"]["decide"]
        desk.person(u).refused(f"/refunds/{r}/decision", {"token": boss["token"], "decision": "Approve", "note": "ok", "checkedBalance": True})
    assert refund(desk, r)["status"] == "Pending decision"
    rule(desk, r, person="U1")


def test_a_stale_decision_is_refused(desk):
    approved(desk)
    r = ask(desk)["id"]
    old = desk.person("U5").get(f"/refunds/{r}/forms/decide")["token"]
    source(desk, r)
    assert desk.person("U5").refused(f"/refunds/{r}/decision", {"token": old, "decision": "Approve", "note": "ok", "checkedBalance": True}, status=409)
    source(desk, r, expect=409, version=1)


def test_payment_evidence_stays_with_the_people_who_work_with_it(desk):
    _, r = owed(desk)
    for u in ("U4", "U5", "U7", "U1"):
        assert "PAY-SECRET-7" in str(desk.person(u).get(f"/refunds/{r}")), u
        assert desk.person(u).get("/refunds?q=PAY-SECRET-7")["total"] == (1 if u != "U-X" else 0)
    for u in ("U2", "U3", "U6"):
        seen = desk.person(u).get(f"/refunds/{r}")
        assert "PAY-SECRET-7" not in str(seen) and seen["panel"]["source"]["proof"] == "Kept with Finance" and seen["balance"]["total"] == 125
        assert desk.person(u).get("/refunds?q=PAY-SECRET-7")["total"] == 0
        assert desk.person(u).get("/refunds?q=" + r)["total"] == 1
        assert "PAY-SECRET-7" not in str(desk.person(u).get(f"/tickets/{FREE}"))


# ---- disputes and Finance's own check ----

def report(desk, ticket=FREE):
    """The customer writes that they opened a chargeback (MD-07)."""
    brinda = desk.person("U3") if stored(desk, ticket).get("workerId") == "U3" else ready(desk, "U3", ticket)
    brinda.post(f"/tickets/{ticket}/activity", {"version": version(desk, ticket), "kind": "Customer reply received", "text": "Customer says: I opened a chargeback. Is the leaking unit safe to use?", "at": ist(0), "taskId": ""})
    return next(t["data"] for t in desk.rows("SELECT data FROM tasks WHERE data->>'step'='verify-payment' AND data->>'ticketId'=:t", t=ticket))


def verified(desk, task_id, result, person="U7", expect=200, **more):
    now = desk.one("SELECT data FROM tasks WHERE id=:i", i=task_id)["data"]
    body = {"version": now["paymentReview"]["version"], "ticketVersion": version(desk, now["ticketId"]), "result": result, "proof": "BANK-REF-55", "confirmed": True, "amount": 100, "currency": "GBP", "paymentReference": "CAPTURE-77", "provider": "PayPal",
            "externalReference": "CB-1", "providerDeadline": ist(100), "nextCheck": ist(1), **more}
    return desk.person(person).post(f"/payment-checks/{task_id}/verification", body, expect=expect)


def test_a_report_holds_the_money_until_finance_finds_no_dispute(desk):
    _, r = owed(desk)
    task = report(desk)
    assert "Finance must verify the reported payment dispute" in pay(desk, r, expect=422)["error"]["message"]
    assert [x["id"] for x in desk.person("U3").get("/payment-checks")["rows"]] == [task["id"]]
    for u in ("U2", "U3", "U4", "U5", "U6"):
        verified(desk, task["id"], "No dispute found", person=u, expect=403)
    assert verified(desk, task["id"], "No dispute found", confirmed=False, expect=422)
    assert verified(desk, task["id"], "No dispute found")["disputeId"] is None
    assert not desk.rows("SELECT 1 FROM disputes WHERE ticket_id=:t", t=FREE)
    for u in ("U3", "U6"):  # the check is visible, what Finance saw is not
        assert "BANK-REF-55" not in str(desk.person(u).get(f"/tickets/{FREE}")) + str(desk.person(u).get("/tasks/" + task["id"]))
    assert "Evidence kept with Finance" in str(desk.person("U3").get(f"/tickets/{FREE}")["events"])
    assert desk.one("SELECT data FROM tasks WHERE id=:i", i=task["id"])["data"]["paymentReview"]["proof"] == "BANK-REF-55"
    assert not refund(desk, r).get("attempts")  # a cleared check pays nothing by itself
    pay(desk, r)


def test_a_confirmed_dispute_keeps_the_hold_and_its_payment_reference_private(desk):
    _, r = owed(desk)
    task = report(desk)
    d = verified(desk, task["id"], "Register confirmed dispute")["disputeId"]
    assert "Finance must reconcile" in pay(desk, r, expect=422)["error"]["message"]
    for u, sees in (("U7", True), ("U5", True), ("U3", False), ("U6", False)):
        seen = desk.person(u).get(f"/disputes/{d}")
        assert ("CAPTURE-77" in str(seen)) is sees and ("BANK-REF-55" in str(seen)) is sees, u
        assert desk.person(u).get("/disputes?q=CAPTURE-77")["total"] == int(sees)
        assert seen["amount"] == 100 and seen["externalReference"] == "CB-1" and seen["may"]["update"] is (u == "U7")
    verified(desk, task["id"], "Register confirmed dispute", expect=409)


def update(desk, dispute_id, result, person="U7", expect=200, **more):
    now = desk.one("SELECT data FROM disputes WHERE id=:i", i=dispute_id)["data"]
    return desk.person(person).post(f"/disputes/{dispute_id}/updates", {"version": now.get("version") or 1, "result": result, "proof": "Provider mail", "notes": "Checked", "nextCheck": ist(24), **more}, expect=expect)


def test_a_bank_credit_is_used_before_any_new_money(desk):
    _, r = owed(desk)
    vijay = desk.person("U7")
    d = vijay.post(f"/tickets/{FREE}/disputes", {"provider": "PayPal", "kind": "Chargeback", "externalReference": "CB-2", "providerDeadline": ist(200), "ownerId": "U7", "nextCheck": ist(24), "proof": "Notice", "notes": "Duplicate charge"})["id"]
    first = desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"]["providerDeadline"]
    update(desk, d, disputes.SUBMITTED, eventId="E-1")
    update(desk, d, disputes.SUBMITTED, eventId="E-1")  # the same receipt again
    assert "locked" in update(desk, d, disputes.SUBMITTED, eventId="E-2", expect=422)["error"]["message"]
    update(desk, d, disputes.CLOSED, settlement="Customer credited", bankCredit=100, currency="GBP")
    saved = desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"]
    assert saved["providerDeadline"] == first and saved["submissionIds"] == ["E-1"]
    assert "A bank credit is available" in pay(desk, r, expect=422)["error"]["message"]
    seen = vijay.get(f"/refunds/{r}")
    assert seen["may"]["credit"] and not seen["may"]["attempt"]
    form = vijay.get(f"/refunds/{r}/forms/credit")
    body = {"version": form["version"], "disputeId": d, "amount": 100, "proof": "Bank letter"}
    vijay.post(f"/refunds/{r}/bank-credits", body)
    assert vijay.refused(f"/refunds/{r}/bank-credits", body, status=409)
    assert "exceeds" in pay(desk, r, 100, expect=422)["error"]["message"]
    pay(desk, r, 25)
    assert refund(desk, r)["paid"] == 125


# ---- arrivals, parcels and details ----

def test_an_early_arrival_waits_for_another_supervisor(desk):
    ret = rma(desk, approved(desk))["id"]
    early = {"receivedAt": ist(-2), "reference": "RM-1", "ownerId": "U4"}
    assert "predates registration" in receipt(desk, ret, expect=422, **early)["error"]["message"]
    assert receipt(desk, ret, review=True, **early)["matching"]
    seen = desk.person("U4").get(f"/returns/{ret}")
    assert seen["matching"] and seen["balance"][0]["received"] == 0 and seen["may"]["review"] and not seen["may"]["receive"]
    assert not desk.person("U6").get(f"/returns/{ret}")["may"]["review"]
    form = desk.person("U4").get(f"/returns/{ret}/forms/date-check")
    body = {"token": form["token"], "result": "Match", "note": "Carrier scan agrees", "orderDate": ist(-48)}
    assert desk.person("U6").call("POST", f"/returns/{ret}/date-checks/decision", body).status_code == 403
    assert desk.person("U4").refused(f"/returns/{ret}/date-checks/decision", {**body, "orderDate": ist(-1)})  # bought after it arrived
    desk.person("U4").post(f"/returns/{ret}/date-checks/decision", body)
    assert desk.person("U4").get(f"/returns/{ret}")["balance"][0]["received"] == 1
    assert desk.person("U4").refused(f"/returns/{ret}/date-checks/decision", body, status=409)


def test_a_parcel_is_matched_before_anything_is_received(desk):
    ravi = desk.person("U6")
    p = ravi.post("/parcels", {"reference": "BOX 9", "receivedAt": ist(-1), "warehouse": "United Kingdom", "due": ist(24), "proof": "Photo"})["id"]
    assert ravi.get("/parcels")["waiting"] >= 1
    ret = rma(desk, approved(desk))["id"]
    form = ravi.get(f"/parcels/{p}/forms/match")
    assert ret in [x["id"] for x in form["returns"]] and "RET-104" in [x["id"] for x in form["returns"]]
    body = {"token": form["token"], "returnId": ret, "evidence": "Name on label"}
    ravi.post(f"/parcels/{p}/match", body)
    assert ravi.refused(f"/parcels/{p}/match", body, status=409)
    assert ravi.get(f"/returns/{ret}")["balance"][0]["received"] == 0
    assert ravi.get(f"/returns/{ret}/forms/receipt")["reference"] == "BOX 9"
    assert not desk.rows(OPEN_TASK, i=p)


@pytest.mark.parametrize("values,message", [
    ({"quantities": [2]}, "valid cumulative"), ({"quantities": [0]}, "valid cumulative"), ({"quantities": []}, "valid cumulative"), ({"quantities": [1, 1]}, "valid cumulative"), ({"condition": "Fine"}, "inspection outcome"),
    ({"proof": "\u200b"}, "receipt evidence"), ({"receivedAt": ist(1)}, "future"), ({"receivedAt": "soon"}, "Receipt time"), ({"due": ist(-1)}, "future"), ({"quantities": [1.5]}, "integer|whole|valid"), ({"quantities": ["1"]}, "integer|valid")])
def test_a_receipt_is_checked_on_the_server(desk, values, message):
    reply = receipt(desk, rma(desk, approved(desk))["id"], **{"count": values.pop("quantities", (1,))}, expect=422, **values)["error"]
    assert any(m in str(reply) for m in message.split("|")), reply


def test_an_rma_and_its_warehouse_are_checked(desk):
    q = approved(desk)
    assert "Enter the RMA" in rma(desk, q, " \u200b", expect=422)["error"]["message"]
    assert "already registered" in rma(desk, q, " rma-7001", expect=422)["error"]["message"]
    assert "warehouse" in rma(desk, q, warehouse="Atlantis", expect=422)["error"]["message"]
    rma(desk, q)
    assert desk.person("U6").get(f"/requests/{q}/forms/rma") == {"returnId": desk.one("SELECT id FROM returns WHERE request_id=:q", q=q)["id"]}
    rma(desk, q, "RMA-2", expect=409)


def test_the_lists_open_for_every_reader_and_search_their_own_words(desk):
    for u in ("U1", "U2", "U3", "U4", "U5", "U6", "U7"):
        who = desk.person(u)
        assert {r["id"] for r in who.get("/returns")["rows"]} >= {"RET-104", "RET-611"} and [r["id"] for r in who.get("/returns?q=RMA-7003")["rows"]] == ["RET-611"]
        assert "AR-208" in [r["id"] for r in who.get("/replacements")["rows"]]
        assert "RF-410" in [r["id"] for r in who.get("/refunds")["rows"]] and "DIS-702" in [r["id"] for r in who.get("/disputes")["rows"]]
        for path in ("/refunds/RF-410", "/disputes/DIS-702", "/returns/RET-104"):
            assert who.get(path)
    for path in ("/refunds/NOPE", "/disputes/NOPE", "/returns/NOPE", "/refunds/RF-410/forms/nope"):
        assert desk.person("U1").call("GET", path).status_code == 404, path


def test_the_imported_unknown_attempt_blocks_and_can_be_settled(desk):
    vijay = desk.person("U7")
    seen = vijay.get("/refunds/RF-410")
    assert seen["balance"]["reserved"] == 72 and not seen["may"]["attempt"] and not seen["may"]["revise"]
    form = vijay.get("/refunds/RF-410/forms/result")
    body = {"version": form["version"], "result": "Failed", "reference": "", "proof": "Provider report", "ownerId": "U7", "due": ist(24)}
    vijay.post("/refunds/RF-410/attempts/ATT-021/result", body)
    assert vijay.refused("/refunds/RF-410/attempts/ATT-021/result", {**body, "version": body["version"] + 1, "result": "Succeeded"})
    after = vijay.get("/refunds/RF-410")
    assert after["balance"]["reserved"] == 0 and after["may"]["revise"]


def test_the_lookups_in_the_database_match_the_application(desk):
    rng = random.Random(9)
    word = lambda: "".join(rng.choice("aZ09-# \u200b\u2011\uff11\u00ad\u00a0\u3164\u2800\ufe0f\u2043\u034f\u2066\U000e0041") for _ in range(rng.randint(0, 6)))  # noqa: E731
    columns = (("returns", "RET-104", "returns", {"rma": "rmaRef", "dispatch": "dispatchRef"}, {"rmaRef": "rma_ref", "dispatchRef": "dispatch_ref"}), ("disputes", "DIS-702", "disputes", {"orderReference": "orderRef", "externalReference": "externalRef"}, {"orderRef": "order_ref", "externalRef": "external_ref"}),
               ("refunds", "RF-410", "refunds", {"order": "orderRef"}, {"orderRef": "order_ref"}))
    for _ in range(80):
        for table, key, spec, fields, stored_as in columns:
            values = {f: word() for f in fields}
            change(desk, table, key, **values)
            row = desk.one(f"SELECT * FROM {table} WHERE id=:i", i=key)
            for field, name in fields.items():
                assert (row[stored_as[name]] or "") == reference_key(values[field]), (table, field, values[field])
        words = [word() for _ in range(4)]
        change(desk, "tickets", FREE, order=words[0], shopifyLink={"orderName": words[1]}, shopifyHistory=[{"before": {"orderName": words[2]}, "after": {"orderName": words[3]}}, {"before": None, "after": None}])
        row = desk.one("SELECT purchase_refs, data FROM tickets WHERE id=:i", i=FREE)
        for each in {reference_key(w) for w in words}:
            assert SPECS["tickets"].matches(row["data"], "purchaseRefs", each) is (each in row["purchase_refs"]) if each else True
        assert set(row["purchase_refs"]) == {reference_key(w) for w in words} - {""}


# ---- findings of the independent check ----

def test_a_count_for_other_items_is_not_saved_after_the_scope_changed(desk):
    brinda = ready(desk)
    first = request(desk, brinda)["id"]
    decide(desk.person("U4"), first)
    ret = rma(desk, first)["id"]
    opened = scope_of(desk, ret)
    second = request(desk, brinda, previousId=first, items=[{"productId": "SKU-2", "expected": 1}])["id"]
    decide(desk.person("U4"), second)
    assert "return items changed" in receipt(desk, ret, scope=opened, expect=409)["error"]["message"]
    seen = desk.person("U6").get(f"/returns/{ret}")
    assert seen["balance"][0]["received"] == 0 and not seen["receipts"]
    receipt(desk, ret, scope="", expect=409)
    receipt(desk, ret, scope=desk.person("U6").get(f"/returns/{ret}/forms/receipt")["scope"])


def test_payment_evidence_stays_private_when_it_is_repeated(desk):
    dispute = verified(desk, report(desk)["id"], "Register confirmed dispute")["disputeId"]
    form = desk.one("SELECT data FROM disputes WHERE id=:i", i=dispute)["data"]
    private = [form["paymentReference"], form["proof"]]
    update(desk, dispute, "Evidence pack draft", notes=form["notes"], proof=form["proof"])
    update(desk, dispute, "Evidence actually submitted", notes="Sent " + form["paymentReference"], proof="Mail 7", eventId=form["proof"])
    for user in ("U2", "U3", "U6"):
        person = desk.person(user)
        pages = [json.dumps(person.get(p)) for p in (f"/disputes/{dispute}", f"/tickets/{FREE}", "/disputes", "/tasks")]
        for word in private:
            assert word and not any(word in page for page in pages), (user, word)
            assert person.get("/disputes", q=word)["total"] == 0 and person.get("/tickets", q=word)["total"] == 0
    assert "Mail 7" in json.dumps(desk.person("U3").get(f"/disputes/{dispute}"))
    assert private[0] in json.dumps(desk.person("U5").get(f"/disputes/{dispute}"))


def test_a_revision_does_not_make_the_payment_proof_searchable(desk):
    _, money = owed(desk)
    proof = refund(desk, money)["authorization"]["sourceEvidence"]["source"]["proof"]
    finds = lambda user: desk.person(user).get("/refunds", q=proof)["total"]  # noqa: E731
    form = refund_form(desk.person("U3"), previous=money)
    desk.person("U3").post(f"/refunds/{money}/revisions", {"ticketVersion": form["ticketVersion"], "version": form["previous"]["version"], "checkedOrder": True, "requestId": refund(desk, money)["requestId"], "goods": 130, "shipping": 0,
                                                            "reason": "More", "evidence": "Receipt", "managerId": "U5", "approverId": "U5", "route": "Standard"})
    assert finds("U7") == 1 and [finds(u) for u in ("U2", "U3", "U6")] == [0, 0, 0]
    rule(desk, money, "Reject")
    assert finds("U7") == 1 and [finds(u) for u in ("U2", "U3", "U6")] == [0, 0, 0]


@pytest.mark.parametrize("amount", [1e308, 10**400, 1e15, 100000000.01])
def test_an_impossible_amount_is_refused(amount):
    with pytest.raises(Refused):
        cents(amount)
    assert cents(100000000) == 10**10
