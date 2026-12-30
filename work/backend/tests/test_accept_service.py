"""Independent acceptance: service requests, returns, replacements, cancellations and refunds (Staff-UAT.csv, M07, M09 and Service S11).

Every case starts from the UK recipe: Rithika records an answered email of Maya's on a UK order and
starts work on the ticket. One unit of SKU-1, no refund due unless the case says otherwise.
"""
from phoenix.background import deadlines
from phoenix.domain.replacements import PATHS
from test_m06_tickets import ist, page, send, start, stored, version
from test_m07_requests import change, decide, decision, record, request, together
from test_m09_logistics import GOOD, ask, pay, receipt, refund, rma, rule

MAYA, UK_1001 = "CUS-104", "shopify-demo-uk-1001"
RETURN_FIRST, RETURN_LATER, NO_RETURN = PATHS
DAMAGED = "Damaged — review required"
STOPPED, SENT, CANCELLED = "Stopped before dispatch", "Already dispatched", "Confirmed cancelled"


# ---- the recipe, step by step --------------------------------------------------------------

def contact(person, order="UK-DESK", channel="Email", expect=200):
    """An answered contact of Maya's. An email answer carries its reply reference."""
    choices = person.get(f"/intake/{MAYA}")["choices"]
    child = next(c for c in choices["categories"] if c["parentId"])
    topic = {"queryTypeId": child["queryTypeId"], "mainCategoryId": child["parentId"], "childCategoryId": child["id"]}
    return person.post("/contacts", {**topic, "customerId": MAYA, "channelId": next(c["id"] for c in choices["channels"] if c["name"] == channel), "capacity": "Not applicable", "order": order, "received": choices["now"],
                                     "questions": [{**topic, "status": "Answered"}], "proof": {"channel": "Email", "at": choices["now"], "reference": "MAIL-TEST-CASE"} if channel == "Email" else None}, expect=expect)


def recipe(desk, order="UK-DESK", user="U2", channel="Email"):
    person = desk.person(user)
    ticket = contact(person, order, channel)["id"]
    start(person, ticket)
    return ticket


def verified_1001(desk):
    """The recipe on #1001 with store, customer and first line verified: one SKU-1, GBP 150 goods + 12 shipping."""
    ticket, person = recipe(desk, "#1001"), desk.person("U2")
    order = person.get(f"/shopify/orders/{UK_1001}", ticket=ticket)
    line = order["lines"][0]
    assert (order["name"], order["store"], line["portalProductId"], line["quantity"]) == ("#1001", "Phoenix UK", "SKU-1", 1)
    person.post(f"/tickets/{ticket}/shopify-link", {"version": order["ticket"]["version"], "storeId": "uk", "orderId": order["id"], "lineId": line["id"], "sourceVersion": order["version"], "customerId": MAYA, "identityConfirmed": True, "productConfirmed": True})
    balance = store_balance(desk)
    assert (balance["goods"], balance["shipping"], balance["remaining"]) == (150, 12, 162)
    return ticket


def store_balance(desk):
    return desk.one("SELECT data FROM store_orders WHERE id=:i", i=UK_1001)["data"]["paymentBalance"]


def units(count=1):
    return [{"productId": "SKU-1", "expected": count}]


def wanted(kind, count=1, path=RETURN_FIRST):
    if kind == "Cancellation":
        return {"kind": kind, "condition": "Confirm warehouse stop", "items": units(count)}
    if kind == "Return":
        return {"kind": kind, "items": units(count)}
    more = {"items": [], "exceptionReason": "Broken product, unsafe to ship"} if path == NO_RETURN else {"items": units(count)}
    return {"kind": kind, "condition": path, "out": units(count), **more}


def asked(desk, ticket, kind="Return", count=1, path=RETURN_FIRST, user="U2", **more):
    return request(desk, desk.person(user), ticket, **{**wanted(kind, count, path), **more})["id"]


def refused_request(desk, ticket, kind="Return", count=1, path=RETURN_FIRST, user="U2", **more):
    """The refusal of a request sent straight to the server. Nothing is stored for it."""
    before = requests_of(desk, ticket)
    body = {"version": version(desk, ticket), "ownerId": "U4", "due": ist(24), "reason": "I received a damaged filter", "orderVerified": True, **{"condition": "Warehouse receipt required", **wanted(kind, count, path)}, **more}
    message = desk.person(user).refused(f"/tickets/{ticket}/requests", body)
    assert requests_of(desk, ticket) == before
    return message


def requests_of(desk, ticket):
    return [r["id"] for r in desk.rows("SELECT id FROM service_requests WHERE ticket_id=:t ORDER BY id", t=ticket)]


def decided(desk, request_id, result="Approve", manager="U4", **more):
    """The manager decides. Logistics tries the same decision before and after, and changes nothing (additional challenge)."""
    body, before = decision(desk.person(manager), request_id, result, **more), record(desk, request_id)
    assert desk.person("U6").refused(f"/requests/{request_id}/decision", body, status=403)
    assert record(desk, request_id) == before
    decide(desk.person(manager), request_id, result, **more)
    after = record(desk, request_id)
    assert after["status"] == {"Approve": "Approved", "Reject": "Rejected"}.get(result, result) and after["actorId"] == manager
    for again in ("Approve", "Reject"):
        assert desk.person("U6").refused(f"/requests/{request_id}/decision", {**body, "result": again}, status=403)
    assert record(desk, request_id) == after and after["revision"] == before["revision"]
    return request_id


def registered(desk, request_id):
    return rma(desk, request_id, "RMA-" + request_id)["id"]


def shipment(reference, **more):
    return {"reference": reference, "proof": "Scanned with carrier", "due": ist(48), "destination": True, **more}


def shipped(desk, request_id, reference):
    """Dispatched once. The identical reference again is the same shipment and another one is refused."""
    ravi = desk.person("U6")
    assert ravi.post(f"/requests/{request_id}/dispatch", shipment(reference)).items() >= {"reference": reference, "already": False}.items()
    assert ravi.post(f"/requests/{request_id}/dispatch", shipment(reference))["already"] is True
    assert "already been dispatched" in ravi.refused(f"/requests/{request_id}/dispatch", shipment(reference + "-B"))
    saved = record(desk, request_id)
    assert saved["shipment"]["reference"] == reference and saved["shipment"]["revision"] == saved["revision"]
    assert [h["action"] for h in saved["history"]].count("Dispatched") == 1


def not_shipped(desk, request_id, reference):
    message = desk.person("U6").refused(f"/requests/{request_id}/dispatch", shipment(reference), status=422)
    assert not record(desk, request_id).get("shipment")
    return message


def remedy(desk, ticket, request_id, treatment="No refund due", expect=200):
    return send(desk.person("U2"), "activity", {"kind": "Remedy outcome confirmed", "text": "Customer confirmed the final resolution", "at": ist(0), "requestId": request_id, "refundTreatment": treatment, "confirmed": True}, ticket, expect=expect)


def notices(desk, ticket):
    """The customer updates that Rithika can still link, as id and label."""
    return {t["id"]: t["label"] for t in page(desk.person("U2"), ticket)["noticeTasks"]}


def told(desk, ticket, about=""):
    """The customer is told about one open promise, named by its label."""
    task = next(i for i, label in notices(desk, ticket).items() if about in label)
    send(desk.person("U2"), "activity", {"kind": "Customer update sent", "text": "Sent the customer notice " + about, "at": ist(0), "taskId": task, "confirmed": True}, ticket)
    assert task not in notices(desk, ticket)


def blocked(desk, ticket):
    """Why the ticket cannot be resolved now. It stays as it was."""
    before = stored(desk, ticket)["status"]
    message = send(desk.person("U2"), "state", {"status": "Resolved", "note": "Customer confirms resolution", "confirmed": True}, ticket, expect=422)["error"]["message"]
    assert stored(desk, ticket)["status"] == before != "Resolved"
    return message


def closed(desk, ticket):
    """Resolved and closed by Rithika, with nothing left to do and both steps in the history."""
    rithika = desk.person("U2")
    for status in ("Resolved", "Closed"):
        send(rithika, "state", {"status": status, "note": "Customer confirms resolution", "confirmed": True}, ticket)
    saved = stored(desk, ticket)
    assert saved["status"] == "Closed" and saved["resolvedById"] == saved["closedById"] == "U2"
    history = [(e["text"].split(":")[0], e["actor"]) for e in page(rithika, ticket)["events"] if e["type"] == "Status"]
    assert sorted(history[:2]) == [("Closed", "Rithika"), ("Resolved", "Rithika")]
    assert not open_tasks(desk, ticket)


def open_tasks(desk, ticket):
    return [r["data"]["title"] for r in desk.rows("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'status'='open'", t=ticket)]


def balance(desk, return_id):
    return [(i["received"], i["waived"], i["remaining"]) for i in desk.person("U2").get(f"/returns/{return_id}")["balance"]]


def waiver_asked(desk, return_id, quantity=1):
    rithika, seen = desk.person("U2"), desk.person("U2").get(f"/returns/{return_id}")
    return rithika.post(f"/returns/{return_id}/waivers", {"version": seen["form"]["version"], "lines": [{"lineId": seen["balance"][0]["lineId"], "quantity": quantity}], "reason": "Faulty item cannot be shipped safely", "evidence": "Customer photos", "ownerId": "U4", "due": ist(24)})["id"]


def waiver_form(desk, waiver_id, result="Approve"):
    return {"token": desk.person("U4").get(f"/waivers/{waiver_id}")["token"], "result": result, "note": "Checked against the photos", "confirmed": True, "ownerId": "U2", "due": ist(24)}


def waived(desk, return_id, quantity=1):
    """Asked by CS and confirmed by Naveen. Logistics cannot confirm it."""
    waiver = waiver_asked(desk, return_id, quantity)
    body = waiver_form(desk, waiver)
    desk.person("U6").refused(f"/waivers/{waiver}/decision", body, status=403)
    assert "Explicitly approve" in desk.person("U4").refused(f"/waivers/{waiver}/decision", {**body, "confirmed": False})
    assert desk.person("U4").post(f"/waivers/{waiver}/decision", body)["status"] == "Approved"
    return waiver


def cancellation(desk, request_id, stop, cancel, treatment="No refund due", alternative="", proof="Verified with the shop, reference C-42", expect=200):
    ravi = desk.person("U6")
    token = ravi.get(f"/requests/{request_id}/forms/cancellation")["token"]
    return ravi.post(f"/requests/{request_id}/cancellation-checks", {"token": token, "stop": stop, "cancel": cancel, "refundTreatment": treatment, "alternativeRequestId": alternative, "proof": proof, "due": ist(24)}, expect=expect)


def money(desk, ticket, request_id="", goods=125, **more):
    """A standard refund asked by Rithika and approved by Naveen."""
    r = ask(desk, ticket, goods, person="U2", requestId=request_id, approverId="U4", evidence="Invoice A", **more)["id"]
    rule(desk, r, person="U4")
    saved = refund(desk, r)
    assert saved["status"] == "Approved" and saved["release"]["type"] == "Standard" and saved["requestId"] == request_id
    return r


def held(desk, refund_id, reference, words):
    """Finance sees the hold, has no payment action and cannot record one, however often the same reference is tried."""
    seen = desk.person("U7").get(f"/refunds/{refund_id}")
    assert words in seen["panel"]["hold"] and not seen["may"]["attempt"]
    amount = refund(desk, refund_id)["goods"]
    for _ in range(2):
        assert words in pay(desk, refund_id, amount, reference, expect=422)["error"]["message"]
    unpaid(desk, refund_id)


def unpaid(desk, refund_id):
    saved = refund(desk, refund_id)
    assert saved["paid"] == 0 and saved["status"] == "Approved" and not attempts(desk, refund_id)


def attempts(desk, refund_id):
    return [(a["amount"], a["reference"], a["result"]) for a in (r["data"] for r in desk.rows("SELECT data FROM payment_attempts WHERE refund_id=:r", r=refund_id))]


def paid_once(desk, refund_id, amount, reference):
    """The money is recorded once. The identical provider reference cannot settle it again."""
    pay(desk, refund_id, amount, reference)
    assert "already recorded" in pay(desk, refund_id, amount, reference, expect=422)["error"]["message"]
    assert "already recorded" in pay(desk, refund_id, 1, " " + reference.lower() + " ", expect=422)["error"]["message"]
    assert refund(desk, refund_id)["paid"] == amount and attempts(desk, refund_id) == [(amount, reference, "Succeeded")]


# ---- M07 Ticket Requests -------------------------------------------------------------------

def test_uat_f05_own_no_return_replacement_needs_another_person(desk):
    """F05 · A no-return replacement needs one approval by another person: the requester is refused under any role, session or account, it is routed to or waits for an eligible manager, and only the current approved revision leaves, once."""
    naveen, ravi = desk.person("U4"), desk.person("U6")
    ticket = recipe(desk, "SELF77", "U4", "Call")
    form = naveen.get(f"/tickets/{ticket}/service-form")
    assert {u["id"] for u in form["independent"]} == {"U1", "U5"} and form["independentId"] in ("U1", "U5")
    assert "different eligible" in refused_request(desk, ticket, "Replacement", path=NO_RETURN, user="U4", ownerId="U4")
    r = asked(desk, ticket, "Replacement", path=NO_RETURN, user="U4", ownerId="U5")
    body = decision(desk.person("U5"), r)
    # The same person: same session, new sign-in, wider role, second account.
    assert "different eligible manager" in naveen.refused(f"/requests/{r}/decision", body, status=403)
    assert "different eligible manager" in desk.person("U4", fresh=True).refused(f"/requests/{r}/decision", body, status=403)
    boss = desk.person("U1")
    account = next(u for u in boss.get("/admin/users")["users"] if u["id"] == "U4")
    boss.call("PUT", "/admin/users/U4", {**{k: account[k] for k in ("revision", "name", "email", "scope", "status")}, "roles": ["head", "cs"]}, expect=200)
    assert "different eligible manager" in desk.person("U4", fresh=True).refused(f"/requests/{r}/decision", body, status=403)
    change(desk, "users", "U4", personId="P-NAVEEN"), change(desk, "users", "U5", personId="P-NAVEEN")
    assert "different eligible manager" in desk.person("U5").refused(f"/requests/{r}/decision", body, status=403)
    change(desk, "users", "U5", personId="P-DIVYA")
    assert ravi.refused(f"/requests/{r}/decision", body, status=403)
    assert record(desk, r)["status"] == "Pending decision" and record(desk, r)["requesterId"] == "U4"
    assert "approved replacement request is required" in not_shipped(desk, r, "SELF-REPLACE")
    # Two eligible managers at the same moment leave one approval.
    codes = together(lambda: desk.person("U5").call("POST", f"/requests/{r}/decision", body).status_code, lambda: boss.call("POST", f"/requests/{r}/decision", body).status_code)
    saved = record(desk, r)
    assert sorted(codes) == [200, 409] and saved["status"] == "Approved" and saved["decisionVersion"] == 1
    assert saved["waiver"]["actorId"] in ("U1", "U5") and saved["waiver"]["actorId"] != saved["requesterId"]
    # A newer revision takes the place of the approved one.
    second = asked(desk, ticket, "Replacement", path=NO_RETURN, user="U4", ownerId="U5", previousId=r)
    assert not_shipped(desk, r, "SELF-REPLACE") and not_shipped(desk, second, "SELF-REPLACE")
    decide(desk.person("U5"), second)
    assert not_shipped(desk, r, "SELF-REPLACE")
    shipped(desk, second, "SELF-REPLACE")
    # Nobody else is available: it waits, escalated, and still cannot be approved by the requester.
    other = recipe(desk, "SELF78", "U4", "Call")
    for u in ("U1", "U5"):
        change(desk, "users", u, status="Inactive")
    waiting = asked(desk, other, "Replacement", path=NO_RETURN, user="U4", ownerId="")
    deadlines.route_escalated_requests()
    saved = record(desk, waiting)
    assert saved["status"] == "Pending decision" and saved["escalatedAt"] and not saved["ownerId"] and desk.person("U4").get(f"/requests/{waiting}")["owner"].startswith("Escalated")
    assert open_tasks(desk, other) == ["Escalated · assign independent manager"]


def test_uat_f08_a_second_contact_never_ships_the_same_unit_twice(desk):
    """F08 · One purchased unit is reserved and leaves once, however many tickets ask and even at the same moment. The duplicate sees the earlier shipment and joins it; a genuine repeat needs evidence and a fresh approval that acknowledges the first shipment."""
    rithika, naveen, ravi = desk.person("U2"), desk.person("U4"), desk.person("U6")
    tickets = [verified_1001(desk), verified_1001(desk)]
    bodies = [{"version": version(desk, t), "ownerId": "U4", "due": ist(24), "reason": "Damaged", "orderVerified": True, **wanted("Replacement", path=NO_RETURN)} for t in tickets]
    codes = together(*[lambda t=t, b=b: rithika.call("POST", f"/tickets/{t}/requests", b).status_code for t, b in zip(tickets, bodies)])
    first_ticket, second_ticket = sorted(tickets, key=lambda t: not requests_of(desk, t))
    assert sorted(codes) == [200, 409] and len(requests_of(desk, first_ticket)) == 1 and not requests_of(desk, second_ticket)
    shipments = lambda: sorted(r["data"]["shipment"]["reference"] for r in desk.rows("SELECT data FROM service_requests WHERE data->'shipment'->>'reference' LIKE 'DUP-%'"))  # noqa: E731
    prior = lambda: [(p["id"], p["ticketId"], p["status"], p["reference"]) for p in rithika.get(f"/tickets/{second_ticket}/service-form")["prior"]]  # noqa: E731
    first = requests_of(desk, first_ticket)[0]
    # While the first is open, approved and shipped the duplicate is stopped and shown what exists.
    for step, state, reference in ((None, "Pending decision", None), (lambda: decided(desk, first), "Approved", None), (lambda: shipped(desk, first, "DUP-1"), "Approved", "DUP-1")):
        step and step()
        assert prior() == [(first, first_ticket, state, reference)]
        assert "Existing replacement found" in refused_request(desk, second_ticket, "Replacement", path=NO_RETURN)
    rithika.post(f"/tickets/{second_ticket}/linked-requests", {"version": version(desk, second_ticket), "requestId": first})
    linked = page(rithika, second_ticket)["linkedServices"]
    assert [(x["id"], x["reference"]) for x in linked] == [(first, "DUP-1")] and shipments() == ["DUP-1"]
    # A second real fault: evidence, the first shipment, and a manager who acknowledges it.
    repeat = {"repeatReason": "Defective replacement", "priorRequestId": first}
    assert "evidence" in refused_request(desk, second_ticket, "Replacement", path=NO_RETURN, **repeat)
    assert "earlier shipment" in refused_request(desk, second_ticket, "Replacement", path=NO_RETURN, repeatReason="Defective replacement", repeatEvidence="Photo of the second fault")
    second = asked(desk, second_ticket, "Replacement", path=NO_RETURN, repeatEvidence="Photo of the second fault", **repeat)
    assert [(q["id"], q["reference"]) for q in naveen.get(f"/requests/{second}")["history"]["others"]] == [(first, "DUP-1")]
    assert not_shipped(desk, second, "DUP-2")
    assert "Acknowledge the earlier replacement" in naveen.refused(f"/requests/{second}/decision", decision(naveen, second))
    decided(desk, second, repeatConfirmed=True)
    assert record(desk, second)["repeatApproval"]["priorShipment"] == "DUP-1" and record(desk, second)["repeatApproval"]["actorId"] == "U4"
    assert "already recorded" in not_shipped(desk, second, "DUP-1")
    # Two people send it at the same moment: one shipment.
    boss = desk.person("U1")
    codes = together(lambda: ravi.call("POST", f"/requests/{second}/dispatch", shipment("DUP-2")).status_code, lambda: boss.call("POST", f"/requests/{second}/dispatch", shipment("DUP-3")).status_code)
    assert sorted(codes) == [200, 422] and len(shipments()) == 2 and record(desk, second)["shipment"]["priorShipment"] == "DUP-1"


def test_uat_service_s01_return_first_ships_after_inspection(desk):
    """Service S01 · Return first: no dispatch before the RMA, before the receipt or while the item is damaged. After an acceptable inspection it ships and the ticket closes."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Replacement"))
    assert "Register the RMA" in not_shipped(desk, r, "SHIP1")
    ret = registered(desk, r)
    assert "inspection" in not_shipped(desk, r, "SHIP1")
    receipt(desk, ret, condition=DAMAGED)
    assert "inspection" in not_shipped(desk, r, "SHIP1")
    receipt(desk, ret, condition=GOOD, proof="Second inspection")
    shipped(desk, r, "SHIP1")
    assert "Verify the remedy" in blocked(desk, ticket)
    remedy(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s02_replace_now_waits_for_the_return(desk):
    """Service S02 · Replace now, return later: it ships before the return and the customer may confirm, but the ticket is only resolved once the item is back."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Replacement", path=RETURN_LATER))
    ret = registered(desk, r)
    assert balance(desk, ret) == [(0, 0, 1)]
    shipped(desk, r, "SHIP2")
    remedy(desk, ticket, r)
    assert "return" in blocked(desk, ticket)
    receipt(desk, ret)
    closed(desk, ticket)


def test_uat_service_s03_no_return_needs_explicit_assent(desk):
    """Service S03 · A question from the manager is answered with photos, approval without the explicit exception is refused, and the approved exception ships without an RMA and closes."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Replacement", path=NO_RETURN), "Need information")
    rithika, naveen = desk.person("U2"), desk.person("U4")
    form = rithika.get(f"/requests/{r}/forms/answer")
    rithika.post(f"/requests/{r}/answer", {"version": form["version"], "answer": "Customer sent photos of the broken component", "ownerId": form["ownerId"], "due": ist(24)})
    assert "photos of the broken component" in naveen.get(f"/requests/{r}")["reason"]
    assert "Explicitly approve" in naveen.refused(f"/requests/{r}/decision", decision(naveen, r, waiverConfirmed=False), status=422)
    assert record(desk, r)["status"] == "Pending decision" and not record(desk, r).get("waiver")
    assert not_shipped(desk, r, "SHIP3")
    decided(desk, r)
    waiver = record(desk, r)["waiver"]
    assert (waiver["actorId"], waiver["revision"], waiver["reason"]) == ("U4", 1, "Broken product, unsafe to ship")
    shipped(desk, r, "SHIP3")
    assert not desk.rows("SELECT 1 FROM returns WHERE request_id=:r", r=r)
    remedy(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s04_waived_balance_needs_the_customer_notice(desk):
    """Service S04 · Two expected, one received, one waived by the manager: that allows dispatch, and the ticket is only resolved after the customer is told the waived quantity."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Replacement", 2))
    ret = registered(desk, r)
    receipt(desk, ret, (1,))
    assert not_shipped(desk, r, "SHIP4")
    waiver = waived(desk, ret)
    assert balance(desk, ret) == [(1, 1, 0)]  # the waiver never counts as received
    shipped(desk, r, "SHIP4")
    remedy(desk, ticket, r)
    assert "waiver" in blocked(desk, ticket)
    told(desk, ticket, waiver)
    closed(desk, ticket)


def test_uat_service_s05_cancellation_before_dispatch(desk):
    """Service S05 · Already dispatched and Confirmed cancelled contradict each other and are refused. A confirmed stop without a refund due closes after the customer is told."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Cancellation"))
    before = record(desk, r)
    assert "Already dispatched" in cancellation(desk, r, SENT, CANCELLED, expect=422)["error"]["message"]
    assert record(desk, r) == before and blocked(desk, ticket)
    assert cancellation(desk, r, STOPPED, CANCELLED)["done"]
    saved = record(desk, r)
    assert (saved["stop"], saved["cancel"], saved["refundTreatment"]) == (STOPPED, CANCELLED, "No refund due") and "C-42" in saved["proof"]
    assert "follow-ups" in blocked(desk, ticket)
    told(desk, ticket, "cancellation")
    closed(desk, ticket)


def test_uat_service_s06_late_cancellation_ends_with_a_linked_return(desk):
    """Service S06 · An order that already left keeps the ticket open until a separate approved return is received, linked to the cancellation and the customer is told."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Cancellation"))
    assert not cancellation(desk, r, SENT, "Unconfirmed")["done"]
    assert "Select a current return request" in blocked(desk, ticket)
    back = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, back)
    receipt(desk, ret)
    remedy(desk, ticket, back)
    assert "return" in blocked(desk, ticket)  # not linked yet
    assert cancellation(desk, r, SENT, "Unconfirmed", alternative=back)["done"]
    assert record(desk, r)["execution"]["alternativeRequestId"] == back and record(desk, r)["cancel"] == "Unconfirmed"
    assert "follow-ups" in blocked(desk, ticket)
    told(desk, ticket, "cancellation")
    closed(desk, ticket)


def test_uat_service_s07_corrected_order_needs_a_fresh_request(desk):
    """Service S07 · After the order is corrected the pending request shows both orders and cannot be decided. Only a revision verified against the new order is approved, shipped and closed."""
    ticket, rithika, ramesh, naveen = recipe(desk), desk.person("U2"), desk.person("U1"), desk.person("U4")
    r = asked(desk, ticket, "Replacement", path=NO_RETURN)
    body = decision(naveen, r)
    c = rithika.post("/corrections", {"field": "order", "customerId": MAYA, "ticketId": ticket, "after": "UK-MISMATCH", "source": "Customer confirmation", "reason": "Customer gave the correct order", "baseVersion": version(desk, ticket)})["id"]
    assert ramesh.post(f"/corrections/{c}/decision", {"result": "Approve", "note": "Confirmed correction", "stage": "Pending review", "reviewedById": "U1"})["status"] == "Approved"
    seen = naveen.get(f"/requests/{r}")
    assert (seen["order"], seen["currentOrder"], seen["state"]) == ("UK-DESK", "UK-MISMATCH", "changed") and "Check the order" in seen["issue"]
    assert "order or affected item changed" in naveen.refused(f"/requests/{r}/decision", body)
    assert naveen.call("GET", f"/requests/{r}/forms/decision").status_code == 403 and not_shipped(desk, r, "SHIP-7")
    assert "Verify the order" in refused_request(desk, ticket, "Replacement", path=NO_RETURN, previousId=r, orderVerified=False)
    revised = decided(desk, asked(desk, ticket, "Replacement", path=NO_RETURN, previousId=r, reason="Correct order and product rechecked"))
    assert record(desk, revised)["revision"] == 2 and not_shipped(desk, r, "SHIP-7")
    shipped(desk, revised, "SHIP-7")
    remedy(desk, ticket, revised)
    closed(desk, ticket)
    assert [naveen.get(f"/requests/{i}")["order"] for i in (r, revised)] == ["UK-DESK", "UK-MISMATCH"] and page(rithika, ticket)["order"] == "UK-MISMATCH"


def smaller(desk, ticket, request_id):
    """A verified revision of a return from two units to the one that arrived. The line keeps its identity."""
    line = record(desk, request_id)["itemLines"][0]
    return asked(desk, ticket, "Return", previousId=request_id, items=[{"lineId": line["lineId"], "productId": "SKU-1", "expected": 1}], reason="Customer keeps the second item")


def test_uat_service_s08_reduced_return_leaves_no_release_task(desk):
    """Service S08 · A return of two is revised to the one received and approved again. After the outcome is confirmed the ticket closes without a leftover release task."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Return", 2))
    ret = registered(desk, r)
    receipt(desk, ret, (1,))
    assert balance(desk, ret) == [(1, 0, 1)]
    revised = decided(desk, smaller(desk, ticket, r))
    assert balance(desk, ret) == [(1, 0, 0)] and desk.person("U2").get(f"/returns/{ret}")["requestId"] == revised
    remedy(desk, ticket, revised)
    assert open_tasks(desk, ticket) == []
    closed(desk, ticket)


def test_uat_service_s10_rejection_is_told_before_closing(desk):
    """Service S10 · A rejected return keeps the ticket open until its own rejection notice was sent."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Return"), "Reject")
    assert "follow-ups" in blocked(desk, ticket)
    assert ["rejected" in label and r in label for label in notices(desk, ticket).values()] == [True]
    told(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s14_an_empty_reason_is_not_a_reason(desk):
    """Service S14 · A reason of spaces or of invisible characters only is refused and stores nothing."""
    ticket = recipe(desk)
    for blank in ("    ", "\u200b\u200d", " \u200b \u200d "):
        assert "meaningful reason" in refused_request(desk, ticket, reason=blank)
    assert requests_of(desk, ticket) == []
    decided(desk, asked(desk, ticket, reason="Product cracked"))


def test_uat_service_s15_a_blank_order_never_ships(desk):
    """Service S15 · An order of spaces is refused at intake. An enquiry may be saved without an order, and then supports no replacement."""
    ticket = recipe(desk, "")
    assert stored(desk, ticket).get("order") in ("", None)
    assert "valid order number" in refused_request(desk, ticket, "Replacement", path=NO_RETURN)
    change(desk, "tickets", ticket, order="   ")  # an imported ticket may hold spaces
    assert "valid order number" in refused_request(desk, ticket, "Replacement", path=NO_RETURN)
    # With no request there is nothing Logistics could decide or send.
    assert requests_of(desk, ticket) == [] and desk.person("U6").refused(f"/tickets/{ticket}/requests", {"version": version(desk, ticket), "due": ist(24), **wanted("Replacement", path=NO_RETURN)}, status=403)
    count = lambda: desk.one("SELECT count(*) n FROM tickets")["n"]  # noqa: E731
    before = count()
    assert "order number" in contact(desk.person("U2"), "   ", expect=422)["error"]["message"] and count() == before


def test_uat_service_s16_a_rejected_change_keeps_the_original_return(desk):
    """Service S16 · A rejected change from two to one leaves the original return of two in force, so the final item is received under the original RMA."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Return", 2))
    ret = registered(desk, r)
    receipt(desk, ret, (1,))
    revised = decided(desk, smaller(desk, ticket, r), "Reject")
    seen = desk.person("U6").get(f"/returns/{ret}")
    assert seen["requestId"] == r and seen["rma"] == "RMA-" + r and not seen["hold"] and balance(desk, ret) == [(1, 0, 1)]
    assert not record(desk, r).get("supersededBy") and record(desk, r)["status"] == "Approved"
    told(desk, ticket, revised)
    assert "outstanding" in blocked(desk, ticket)
    receipt(desk, ret, (2,), proof="Final parcel arrived")
    assert balance(desk, ret) == [(2, 0, 0)]
    remedy(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s18_only_managers_see_the_decision(desk):
    """Service S18 · Rithika, Brinda, Logistics and Finance see that the decision is awaited, get no decision form and cannot decide. On screen: the words Awaiting decision."""
    ticket = recipe(desk)
    r = asked(desk, ticket, "Replacement", path=NO_RETURN)
    body, before = decision(desk.person("U4"), r), record(desk, r)
    for u in ("U2", "U3", "U6", "U7"):
        seen = desk.person(u).get(f"/requests/{r}")
        assert (seen["status"], seen["state"]) == ("Pending decision", "waiting"), u
        assert desk.person(u).call("GET", f"/requests/{r}/forms/decision").status_code == 403, u
        for result in ("Approve", "Reject", "Need information"):
            desk.person(u).refused(f"/requests/{r}/decision", {**body, "result": result}, status=403)
    assert record(desk, r) == before
    assert desk.person("U4").get(f"/requests/{r}")["state"] == "decide"


def test_uat_service_s19_a_refund_promise_survives_a_later_rejection(desk):
    """Service S19 · A completed cancellation with a refund due keeps that duty after a second request is rejected. It cannot be changed to No refund due and resolution stays blocked."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Cancellation"))
    cancellation(desk, r, STOPPED, CANCELLED, "Refund required")
    assert "refund authorisation" in blocked(desk, ticket)
    assert "separate request" in refused_request(desk, ticket, "Cancellation", 2, previousId=r)  # no revision of a completed outcome
    done = record(desk, r)
    other = decided(desk, asked(desk, ticket, "Cancellation", 2, reason="Additional items"), "Reject")
    told(desk, ticket, other)
    assert "refund authorisation" in blocked(desk, ticket)
    assert "refund promise cannot be removed" in cancellation(desk, r, STOPPED, CANCELLED, "No refund due", expect=422)["error"]["message"]
    assert record(desk, r) == done and done["refundTreatment"] == "Refund required"
    assert "refund authorisation" in blocked(desk, ticket)


def test_uat_service_s22_a_receipt_ends_a_waiver_under_clarification(desk):
    """Service S22 · The missing unit arrives while the manager waits for information about its waiver: the receipt supersedes the waiver and the ticket closes."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Return", 2))
    ret = registered(desk, r)
    receipt(desk, ret, (1,))
    w = waiver_asked(desk, ret)
    assert desk.person("U4").post(f"/waivers/{w}/decision", waiver_form(desk, w, "Need information"))["status"] == "Need information"
    asked_token = desk.person("U2").get(f"/waivers/{w}")["token"]
    receipt(desk, ret, (2,))
    assert desk.person("U2").get(f"/waivers/{w}")["status"] == "Superseded by receipt" and balance(desk, ret) == [(2, 0, 0)]
    assert desk.person("U2").refused(f"/waivers/{w}/answer", {"token": asked_token, "note": "Address is clear now", "ownerId": "U4", "due": ist(24)})
    remedy(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s23_a_receipt_ends_an_undecided_waiver(desk):
    """Service S23 · A waiver nobody decided is superseded once the second unit arrives. Neither the form opened before nor a new one can approve it."""
    ticket, naveen = recipe(desk), desk.person("U4")
    r = decided(desk, asked(desk, ticket, "Return", 2))
    ret = registered(desk, r)
    receipt(desk, ret, (1,))
    w = waiver_asked(desk, ret)
    earlier = waiver_form(desk, w)
    receipt(desk, ret, (2,))
    assert [(x["id"], x["status"]) for x in desk.person("U2").get(f"/returns/{ret}")["waivers"]] == [(w, "Superseded by receipt")]
    assert naveen.refused(f"/waivers/{w}/decision", earlier) and naveen.refused(f"/waivers/{w}/decision", waiver_form(desk, w))
    assert balance(desk, ret) == [(2, 0, 0)] and naveen.get(f"/waivers/{w}")["status"] == "Superseded by receipt"
    remedy(desk, ticket, r)
    closed(desk, ticket)


def test_uat_service_s24_two_rejections_have_two_notices(desk):
    """Service S24 · Two rejected returns offer two notices, each naming its own request and task. Sending one leaves the other, and both are needed to close."""
    ticket = recipe(desk)
    first = decided(desk, asked(desk, ticket, "Return"), "Reject")
    second = decided(desk, asked(desk, ticket, "Return", 2, reason="The second product also needs a return"), "Reject")
    offered = notices(desk, ticket)
    assert len(offered) == len(set(offered.values())) == 2 and all(i in label for i, label in offered.items())
    assert [sum(r in label for label in offered.values()) for r in (first, second)] == [1, 1]
    told(desk, ticket, first)
    assert list(notices(desk, ticket).items()) == [(i, label) for i, label in offered.items() if second in label]
    assert "follow-ups" in blocked(desk, ticket)
    told(desk, ticket, second)
    closed(desk, ticket)


def test_uat_service_s25_two_waivers_have_two_notices(desk):
    """Service S25 · Two waived returns on one ticket offer two notices, each naming its own RMA and task. A notice settles only its own waiver."""
    ticket = recipe(desk)
    pairs = []
    for reason in ("Damaged filter", "Another product in this order"):
        r = decided(desk, asked(desk, ticket, "Return", reason=reason))
        ret = registered(desk, r)
        pairs.append((r, ret, waived(desk, ret)))
    (first, ret1, w1), (second, ret2, w2) = pairs
    notified = lambda: [desk.person("U2").get(f"/waivers/{w}")["notified"] for w in (w1, w2)]  # noqa: E731
    offered = notices(desk, ticket)
    assert len(offered) == len(set(offered.values())) == 2 and all(i in label for i, label in offered.items())
    assert [sum("RMA-" + r in label for label in offered.values()) for r in (first, second)] == [1, 1] and notified() == [False, False]
    told(desk, ticket, "RMA-" + second)
    assert list(notices(desk, ticket).items()) == [(i, label) for i, label in offered.items() if "RMA-" + first in label] and notified() == [False, True]
    assert "waiver" in blocked(desk, ticket)
    told(desk, ticket, "RMA-" + first)
    assert notified() == [True, True] and balance(desk, ret1) == balance(desk, ret2) == [(0, 1, 0)]
    remedy(desk, ticket, first)
    assert "remedy" in blocked(desk, ticket)
    remedy(desk, ticket, second)
    closed(desk, ticket)


# ---- M06 All Tickets -----------------------------------------------------------------------

def test_uat_service_s11_no_service_request_before_the_takeover_is_accepted(desk):
    """Service S11 · Rithika stays the working agent until they accept. Only then can Brinda ask for the cancellation."""
    ticket, rithika, brinda = recipe(desk), desk.person("U2"), desk.person("U3")
    at_work = lambda: (stored(desk, ticket)["workerId"], stored(desk, ticket)["worker"])  # noqa: E731
    assert "takeover from Rithika" in refused_request(desk, ticket, "Cancellation", user="U3")
    assert "is working on this ticket" in send(brinda, "work", {"start": True}, ticket, expect=409)["error"]["message"]
    assert at_work() == ("U2", "Rithika")
    send(brinda, "handovers", {"action": "Request"}, ticket)
    assert at_work() == ("U2", "Rithika") and page(rithika, ticket)["handover"]["to"] == "Brinda"
    assert refused_request(desk, ticket, "Cancellation", user="U3")
    send(brinda, "handovers", {"action": "Accept"}, ticket, expect=403)
    assert at_work() == ("U2", "Rithika")
    send(rithika, "handovers", {"action": "Accept"}, ticket)
    assert at_work() == ("U3", "Brinda")
    assert "takeover from Brinda" in refused_request(desk, ticket, "Cancellation")
    r = asked(desk, ticket, "Cancellation", user="U3")
    assert record(desk, r)["requesterId"] == "U3" and record(desk, r)["status"] == "Pending decision"
    assert [(h["action"], h["actorId"], h["activeId"]) for h in stored(desk, ticket)["handoverHistory"]] == [("Request", "U3", "U2"), ("Accept", "U2", "U3")]
    seen = [(e["type"], e["actor"]) for e in page(rithika, ticket)["events"]]
    assert ("Service request", "Brinda") in seen and ("Service request", "Rithika") not in seen and all(e["at"] and e["recordedAt"] for e in page(rithika, ticket)["events"])


# ---- M09 Logistics: refunds ----------------------------------------------------------------

def test_uat_f01_refund_waits_for_the_returned_item(desk):
    """F01 · An approved £125 for an approved return stays on hold while nothing was received. After an acceptable receipt it is paid once."""
    ticket = verified_1001(desk)
    q = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, q)
    r = money(desk, ticket, q)
    held(desk, r, "P-0", "Physical quantities still missing")
    assert balance(desk, ret) == [(0, 0, 1)]
    receipt(desk, ret, condition=DAMAGED)
    held(desk, r, "P-0", "acceptable warehouse inspection")
    receipt(desk, ret, proof="Second inspection")
    paid_once(desk, r, 125, "P-0")


def test_uat_f02_refund_beside_a_replacement_waits_for_the_returned_item(desk):
    """F02 · An approved £125 beside a return-first replacement stays on hold before the inspection, although it is authorised."""
    ticket = verified_1001(desk)
    q = decided(desk, asked(desk, ticket, "Replacement"))
    ret = registered(desk, q)
    r = money(desk, ticket, q)
    held(desk, r, "P-1", "Physical quantities still missing")
    assert balance(desk, ret) == [(0, 0, 1)]
    receipt(desk, ret)
    paid_once(desk, r, 125, "P-1")


def test_uat_f03_refund_waits_for_the_confirmed_cancellation(desk):
    """F03 · An approved £125 for a cancellation stays on hold until the warehouse stop and the cancellation are both confirmed."""
    ticket = verified_1001(desk)
    q = decided(desk, asked(desk, ticket, "Cancellation"))
    r = money(desk, ticket, q)
    held(desk, r, "P-2", "Confirm the warehouse stop")
    cancellation(desk, q, STOPPED, "Unconfirmed", "Refund required")
    held(desk, r, "P-2", "Confirm the warehouse stop")
    cancellation(desk, q, STOPPED, CANCELLED, "Refund required")
    paid_once(desk, r, 125, "P-2")


def test_uat_f04_a_refund_cannot_predate_the_purchase(desk):
    """F04 · A successful refund dated 3 February 1999, before the purchase, is refused with a pointer to Finance reconciliation. Nothing is paid."""
    ticket = verified_1001(desk)
    r = money(desk, ticket, goods=25)
    for when in ("1999-02-03T14:00", "2026-12-17T14:00"):  # long before, and minutes before the order of 17 December 14:30 IST
        message = pay(desk, r, 25, "DATE-EARLY", occurredAt=when, expect=422)["error"]["message"]
        assert "cannot predate the purchase" in message and "reconciliation" in message
    unpaid(desk, r)
    paid_once(desk, r, 25, "DATE-EARLY")


def test_uat_f06_a_typed_order_number_meets_the_verified_payment(desk):
    """F06 · Order 1001 typed by hand is recognised as the verified #1001: £399 is held before any allocation exists, against the £162 that was really paid."""
    first = verified_1001(desk)
    rithika, count = desk.person("U2"), lambda: desk.one("SELECT count(*) n FROM refunds")["n"]
    before = count()
    for written in ("1001", "#1001"):
        ticket = recipe(desk, written)
        assert "matches a Shopify order" in rithika.call("GET", f"/tickets/{ticket}/refund-form", expect=422).json()["error"]["message"]
        body = {"ticketVersion": version(desk, ticket), "checkedOrder": True, "currency": "GBP", "goods": 399, "shipping": 0, "reason": "Refund this order in full", "evidence": "Invoice A", "approverId": "U4"}
        assert "Verify the Shopify" in rithika.refused(f"/tickets/{ticket}/refunds", body, status=422)
        assert not desk.rows("SELECT 1 FROM refunds WHERE ticket_id=:t", t=ticket)
    assert count() == before and store_balance(desk)["remaining"] == 162
    # On the verified ticket the amount above the payment is not approved either.
    r = ask(desk, first, 399, person="U2", approverId="U4")["id"]
    assert "exceed" in rule(desk, r, person="U4", expect=422)["error"]["message"] and refund(desk, r)["status"] == "Pending decision"
    rule(desk, r, "Reject", person="U4")
    paid_once(desk, money(desk, first), 125, "PROVIDER-1001")


def test_uat_f07_one_unit_is_returned_once(desk):
    """F07 · The unit of #1001 was already returned. The same return on a second ticket stops before a request or an RMA exists."""
    first = verified_1001(desk)
    q = decided(desk, asked(desk, first, "Return"))
    ret = registered(desk, q)
    receipt(desk, ret)
    second = verified_1001(desk)
    message = refused_request(desk, second, reason="Sent the same filter again")
    assert "Purchased 1, already authorised 1" in message and "existing RMAs" in message
    typed = recipe(desk, "1001")  # the same order without the store link
    assert "Verify the Shopify order" in refused_request(desk, typed)
    on_order = desk.rows("SELECT id FROM returns WHERE ticket_id IN (:a,:b,:c)", a=first, b=second, c=typed)
    assert [x["id"] for x in on_order] == [ret] and balance(desk, ret) == [(1, 0, 0)]
    # The identical warehouse reference registers nothing new.
    rma(desk, q, "RMA-" + q, expect=409)
    assert "valid cumulative" in receipt(desk, ret, (2,), expect=422)["error"]["message"]


def test_uat_f09_a_bank_credit_fits_what_is_left_after_reservations(desk):
    """F09 · With £125 reserved of £162, a £38 bank credit on a second ticket is refused. The case stays open and the reservation stands. £37 would fit."""
    ticket, vijay = verified_1001(desk), desk.person("U7")
    r = money(desk, ticket)
    pay(desk, r, 125, "HOLD-125", "Pending")
    other = recipe(desk, "1001")
    case = {"provider": "PayPal", "kind": "Chargeback", "externalReference": "MONEY-TEST", "providerDeadline": ist(144), "ownerId": "U7", "nextCheck": ist(24), "proof": "Provider notification", "notes": "Bank closed by credit"}
    d = vijay.post(f"/tickets/{other}/disputes", case)["id"]
    stored_case = lambda: desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"]  # noqa: E731
    before = stored_case()
    close = lambda amount: {"version": stored_case()["version"], "result": "Provider confirmed closed", "settlement": "Customer credited", "bankCredit": amount, "currency": "GBP", "capturedAmount": 162, "proof": "Bank evidence", "notes": "Bank credit", "nextCheck": ist(24)}  # noqa: E731
    assert "exceed" in vijay.refused(f"/disputes/{d}/updates", close(38), status=422)
    assert stored_case() == before and not before.get("bankCredit")
    reserved = lambda: vijay.get(f"/refunds/{r}")["ledger"]["reserved"]  # noqa: E731
    assert reserved() == 125
    # The identical provider references again.
    assert pay(desk, r, 125, "HOLD-125", expect=422)["error"]["message"] and "already recorded" in vijay.refused(f"/tickets/{other}/disputes", case)
    assert reserved() == 125 and attempts(desk, r) == [(125, "HOLD-125", "Pending")]
    vijay.post(f"/disputes/{d}/updates", close(37))
    assert stored_case()["bankCredit"] == 37 and reserved() == 125


def test_uat_f10_dispatched_and_cancelled_exclude_each_other(desk):
    """F10 · Already dispatched together with Confirmed cancelled is refused, before and after the dispatch was recorded. Nothing of it is stored."""
    ticket = recipe(desk)
    r = decided(desk, asked(desk, ticket, "Cancellation"))
    for _ in range(2):
        before = record(desk, r)
        for _ in range(2):  # the identical warehouse reference does not get it through the second time
            assert "Already dispatched" in cancellation(desk, r, SENT, CANCELLED, proof="Warehouse reports shipped WMS-9", expect=422)["error"]["message"]
        assert record(desk, r) == before and before.get("cancel") != CANCELLED
        assert blocked(desk, ticket)
        assert not cancellation(desk, r, SENT, "Unconfirmed", proof="Warehouse reports shipped WMS-9")["done"]
    assert (record(desk, r)["stop"], record(desk, r)["cancel"]) == (SENT, "Unconfirmed")


def settled(desk, kind, release):
    """From the request to the closed ticket: held, released by the warehouse, paid once, told and closed."""
    ticket = verified_1001(desk)
    q = decided(desk, asked(desk, ticket, kind))
    ret = registered(desk, q) if kind != "Cancellation" else None
    r = money(desk, ticket, q)
    held(desk, r, "PAID-" + kind, "Confirm the warehouse stop" if kind == "Cancellation" else "Physical quantities still missing")
    release(q, ret)
    assert blocked(desk, ticket)
    paid_once(desk, r, 125, "PAID-" + kind)
    if kind == "Cancellation":
        told(desk, ticket, "cancellation")
    else:
        remedy(desk, ticket, q, "Refund required")
    assert "follow-ups" in blocked(desk, ticket)  # the customer has not heard about the refund yet
    told(desk, ticket, "Confirm refund")
    closed(desk, ticket)
    assert pay(desk, r, 125, "PAID-" + kind, expect=422) and pay(desk, r, 125, "PAID-AGAIN", expect=422)
    assert refund(desk, r)["paid"] == 125 and attempts(desk, r) == [(125, "PAID-" + kind, "Succeeded")]
    told_about = [t["data"]["status"] for t in desk.rows("SELECT data FROM tasks WHERE data->>'sourceId'=:r AND data->>'step'='customer-update'", r=r)]
    assert told_about == ["completed"]
    return ticket, q


def test_uat_fin_cancellation_from_request_to_closure(desk):
    """FIN-Cancellation · No payment before the stop and cancellation are confirmed, then one of £125, the customer is told and the ticket closes."""
    settled(desk, "Cancellation", lambda q, _: cancellation(desk, q, STOPPED, CANCELLED, "Refund required"))


def test_uat_fin_replacement_from_request_to_closure(desk):
    """FIN-Replacement · No payment before the item is received and inspected, then one of £125 beside one shipment, the customer is told and the ticket closes."""
    def release(q, ret):
        assert not_shipped(desk, q, "SHIP-V74-REPLACEMENT")
        receipt(desk, ret)
        shipped(desk, q, "SHIP-V74-REPLACEMENT")
    settled(desk, "Replacement", release)


def test_uat_fin_return_from_request_to_closure(desk):
    """FIN-Return · No payment before the item is received and inspected, then one of £125, the customer is told and the ticket closes."""
    settled(desk, "Return", lambda _, ret: receipt(desk, ret))


# ---- M09 Logistics: warehouse --------------------------------------------------------------

def follow_up(desk, return_id, result, note, user="U2", tracking=""):
    form = desk.person(user).get(f"/returns/{return_id}/forms/follow-up")
    assert result in form["results"]
    desk.person(user).post(f"/returns/{return_id}/follow-ups", {"revision": form["revision"], "tracking": tracking, "result": result, "ownerId": "U6", "due": ist(24), "note": note})


def same_rma_refused(desk, request_id):
    """The identical warehouse reference makes no second return."""
    rma(desk, request_id, "RMA-" + request_id, expect=409)
    assert len(desk.rows("SELECT 1 FROM returns WHERE request_id=:r", r=request_id)) == 1


def test_uat_service_s09_carrier_proof_is_not_a_receipt(desk):
    """Service S09 · Tracking that says delivered leaves the item outstanding. The warehouse receipt closes the case, and a repeated receipt counts nothing twice."""
    ticket = recipe(desk)
    q = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, q)
    follow_up(desk, ret, "Carrier delivered; receipt unconfirmed", "Customer supplied tracking proof only", tracking="TRK-0909")
    seen = desk.person("U2").get(f"/returns/{ret}")
    assert (seen["tracking"], seen["stage"]) == ("TRK-0909", "Carrier delivered; receipt unconfirmed") and balance(desk, ret) == [(0, 0, 1)]
    assert "outstanding" in blocked(desk, ticket)
    assert "Settle the return balance" in remedy(desk, ticket, q, expect=422)["error"]["message"]
    receipt(desk, ret, proof="TRK-0909 scanned")
    receipt(desk, ret, (2,), proof="TRK-0909 scanned", expect=422)
    same_rma_refused(desk, q)
    assert balance(desk, ret) == [(1, 0, 0)]
    remedy(desk, ticket, q)
    closed(desk, ticket)


def test_uat_service_s12_late_damage_after_a_waiver_still_blocks(desk):
    """Service S12 · The waived unit arrives late and damaged. That stops the dispatch, waiver or not, until an acceptable inspection. Closure also needs the quantity notice."""
    ticket = recipe(desk)
    q = decided(desk, asked(desk, ticket, "Replacement", 2))
    ret = registered(desk, q)
    receipt(desk, ret, (1,))
    waiver = waived(desk, ret)
    assert balance(desk, ret) == [(1, 1, 0)]
    receipt(desk, ret, (2,), condition=DAMAGED)
    assert balance(desk, ret) == [(2, 0, 0)]  # what really arrived counts
    assert "inspection" in not_shipped(desk, q, "SHIP12")
    receipt(desk, ret, (2,), proof="Inspection cleared")
    shipped(desk, q, "SHIP12")
    same_rma_refused(desk, q)
    remedy(desk, ticket, q)
    assert "waiver" in blocked(desk, ticket)
    told(desk, ticket, waiver)
    closed(desk, ticket)


def test_uat_service_s13_a_receipt_cannot_predate_the_request(desk):
    """Service S13 · One item received on 1 January 2000 for an RMA of today is refused and counts nothing."""
    ticket = recipe(desk)
    q = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, q)
    for _ in range(2):  # the same scan again
        assert "predates registration" in receipt(desk, ret, receivedAt="2000-01-01T01:05", proof="Scanned barcode", expect=422)["error"]["message"]
    seen = desk.person("U6").get(f"/returns/{ret}")
    assert balance(desk, ret) == [(0, 0, 1)] and not seen["receipts"] and not seen["dateChecks"]
    assert "outstanding" in blocked(desk, ticket)
    same_rma_refused(desk, q)


def test_uat_service_s17_a_matched_parcel_is_not_received(desk):
    """Service S17 · Matching parcel PARCEL-17 to the RMA leaves 0 of 1 received and the ticket open. Only the physical scan counts."""
    ticket, ravi = recipe(desk), desk.person("U6")
    q = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, q)
    parcel = ravi.post("/parcels", {"reference": "PARCEL-17", "receivedAt": ist(0), "warehouse": "United Kingdom", "due": ist(24), "proof": "Warehouse evidence"})["id"]
    form = ravi.get(f"/parcels/{parcel}/forms/match")
    assert ret in [x["id"] for x in form["returns"]]
    body = {"token": form["token"], "returnId": ret, "evidence": "Customer label and order match"}
    ravi.post(f"/parcels/{parcel}/match", body)
    ravi.refused(f"/parcels/{parcel}/match", body, status=409)  # the identical parcel again
    row = next(r for r in ravi.get("/returns", q="RMA-" + q)["rows"] if r["id"] == ret)
    assert (row["received"], row["expected"]) == (0, 1) and "outstanding" in blocked(desk, ticket)
    receipt(desk, ret, proof="PARCEL-17 scanned")
    assert balance(desk, ret) == [(1, 0, 0)]
    remedy(desk, ticket, q)
    closed(desk, ticket)


def test_uat_service_s20_cs_sees_the_approval_and_logistics_ships(desk):
    """Service S20 · Rithika sees who approved the exception but cannot dispatch. Logistics ships SHIP-20 once and the ticket closes."""
    ticket, rithika = recipe(desk), desk.person("U2")
    q = decided(desk, asked(desk, ticket, "Replacement", path=NO_RETURN), manager="U5")
    seen = rithika.get(f"/requests/{q}")
    assert seen["noReturn"] and seen["exempted"]["by"] == "Divya" and seen["exempted"]["at"] and not seen["may"]["logistics"]
    assert rithika.call("GET", f"/requests/{q}/forms/dispatch").status_code == 403
    assert rithika.refused(f"/requests/{q}/dispatch", shipment("SHIP-20"), status=403) and not record(desk, q).get("shipment")
    assert not next(r for r in rithika.get("/replacements", q=q)["rows"] if r["id"] == q)["mayDispatch"]
    assert desk.person("U6").get(f"/requests/{q}")["may"]["logistics"]
    shipped(desk, q, "SHIP-20")
    remedy(desk, ticket, q)
    closed(desk, ticket)


def test_uat_service_s21_a_failed_delivery_stays_visible(desk):
    """Service S21 · Instructions were sent and then bounced: the failure shows on the return and in the history beside the sent attempt, and the ticket cannot be resolved."""
    ticket = recipe(desk)
    q = decided(desk, asked(desk, ticket, "Return"))
    ret = registered(desk, q)
    assert desk.person("U2").get(f"/returns/{ret}")["sent"]
    follow_up(desk, ret, "Instruction delivery failed", "Customer message bounced", user="U6")
    for u in ("U2", "U6"):
        seen = desk.person(u).get(f"/returns/{ret}")
        assert seen["stage"] == "Instruction delivery failed" and seen["sent"] and seen["task"]["owner"]
    texts = [e["text"] for e in page(desk.person("U2"), ticket)["events"]]
    assert any("Customer message bounced" in t for t in texts) and any("Confirmed sent" in t for t in texts)
    assert open_tasks(desk, ticket) == ["Instruction delivery failed"] and "outstanding" in blocked(desk, ticket)
    same_rma_refused(desk, q)
