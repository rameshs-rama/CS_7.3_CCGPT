"""M07 Ticket Requests through the API: MD-01, MD-02, who may do what, stale screens, retries and people acting at once."""
import random
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.background import deadlines
from phoenix.domain.replacements import PATHS
from phoenix.domain.reservations import OTHER_UNIT
from phoenix.workspace import SPECS, reference_key
from test_m06_tickets import ist, page, start, stored, version

FREE = "DEMO-800"  # a synthetic ticket nobody works on


def request(desk, person, ticket=FREE, expect=200, key=None, **more):
    form = person.get(f"/tickets/{ticket}/service-form") if expect == 200 else {"version": version(desk, ticket), "managerId": "U4"}
    body = {"version": form["version"], "kind": "Return", "condition": "Warehouse receipt required", "ownerId": form["managerId"], "due": ist(24), "reason": "Fault confirmed", "orderVerified": True,
            "items": [{"productId": "SKU-1", "expected": 1}], "out": [], **more}
    return person.post(f"/tickets/{ticket}/requests", body, expect=expect, key=key)


def exception(desk, person, ticket=FREE, owner="U4", expect=200, **more):
    return request(desk, person, ticket, expect, kind="Replacement", condition=PATHS[2], ownerId=owner, items=[], exceptionReason="Unsafe to post back", **{"out": [{"productId": "SKU-1", "expected": 1}], **more})


def decision(person, request_id, result="Approve", **more):
    form = person.get(f"/requests/{request_id}/forms/decision")
    return {"token": form["token"], "result": result, "reason": "Evidence checked", "ownerId": form["logisticsOwner" if result == "Approve" else "workOwner"], "due": ist(24), "waiverConfirmed": True, **more}


def decide(person, request_id, result="Approve", expect=200, **more):
    return person.post(f"/requests/{request_id}/decision", decision(person, request_id, result, **more), expect=expect)


def record(desk, request_id):
    return desk.one("SELECT data FROM service_requests WHERE id=:i", i=request_id)["data"]


def change(desk, table, key, **values):
    """A record another module will write later."""
    import json
    with desk.engine.begin() as conn:
        conn.execute(sql(f"UPDATE {table} SET data = data || CAST(:v AS jsonb), row_version = row_version + 1 WHERE id = :i"), {"v": json.dumps(values), "i": key})


def ready(desk, user="U3", ticket=FREE):
    person = desk.person(user)
    start(person, ticket)
    return person


def together(*calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(c) for c in calls]]


# ---- MD-01: independent decision on a no-return replacement ----

def test_md01_requester_cannot_decide_own_exception_and_the_attempt_is_kept(desk):
    naveen = ready(desk, "U4")
    r = exception(desk, naveen, owner="U5")["id"]
    assert naveen.get(f"/requests/{r}")["state"] == "own"
    assert "another eligible manager" in naveen.refused(f"/requests/{r}/self-review", status=403).lower()
    body = {**decision(desk.person("U5"), r)}
    assert "different eligible manager" in naveen.refused(f"/requests/{r}/decision", body, status=403)
    saved = record(desk, r)
    assert saved["status"] == "Pending decision" and [h["action"] for h in saved["history"]].count("Self-review refused") == 2
    assert {t["id"] for t in desk.person("U4").get("/tickets/" + FREE)["tasks"]} == {t["id"] for t in desk.person("U5").get("/tickets/" + FREE)["tasks"]}


def test_md01_a_role_change_does_not_make_it_independent(desk):
    naveen = ready(desk, "U4")
    r = exception(desk, naveen, owner="U5")["id"]
    body = decision(desk.person("U5"), r)
    boss = desk.person("U1")
    form = next(u for u in boss.get("/admin/users")["users"] if u["id"] == "U4")
    boss.call("PUT", "/admin/users/U4", {"revision": form["revision"], "name": "N. Kumar", "email": form["email"], "roles": ["head", "cs"], "scope": "All markets", "status": "Active"}, expect=200)
    assert "different eligible manager" in desk.person("U4", fresh=True).refused(f"/requests/{r}/decision", body, status=403)
    change(desk, "users", "U5", personId="P4")  # a second account of the same person
    change(desk, "users", "U4", personId="P4")
    assert "different eligible manager" in desk.person("U5").refused(f"/requests/{r}/decision", body, status=403)


def test_md01_a_colleagues_revision_does_not_let_the_first_requester_decide(desk):
    naveen = ready(desk, "U4")
    first = exception(desk, naveen, owner="U5")["id"]
    change(desk, "tickets", FREE, workerId="U3", worker="Brinda")
    brinda = desk.person("U3")
    form = brinda.get(f"/tickets/{FREE}/service-form?previous={first}")
    assert "U4" not in [u["id"] for u in form["independent"]] and "U5" in [u["id"] for u in form["independent"]]
    assert exception(desk, brinda, owner="U4", expect=422, previousId=first)["error"]["message"].startswith("Choose a different eligible")
    second = exception(desk, brinda, owner="U5", previousId=first)["id"]
    body = decision(desk.person("U5"), second)
    assert naveen.get(f"/requests/{second}")["state"] == "own"
    assert "different eligible manager" in naveen.refused(f"/requests/{second}/decision", body, status=403)
    assert decide(desk.person("U5"), second)["status"] == "Approved"


def test_md01_an_answer_with_no_independent_manager_left_waits_in_the_queue(desk):
    naveen = ready(desk, "U4")
    r = exception(desk, naveen, owner="U5")["id"]
    decide(desk.person("U5"), r, "Need information")
    for u in ("U1", "U5"):
        change(desk, "users", u, status="Inactive")
    form = naveen.get(f"/requests/{r}/forms/answer")
    assert form["owners"] == []
    naveen.post(f"/requests/{r}/answer", {"version": form["version"], "answer": "Photo added", "ownerId": "", "due": ist(24)})
    assert naveen.get(f"/requests/{r}")["owner"].startswith("Escalated")
    change(desk, "users", "U5", status="Active")
    assert decide(desk.person("U5"), r)["status"] == "Approved"  # before the queue was looked at again
    saved = record(desk, r)
    assert not saved["escalatedAt"] and [h["action"] for h in saved["history"]][-2:] == ["Routed after escalation", "Approved replacement"]
    assert not desk.person("U5").get(f"/requests/{r}")["history"]["escalated"]


def test_md01_one_eligible_approval_is_enough(desk):
    r = exception(desk, ready(desk))["id"]
    assert decide(desk.person("U4"), r)["status"] == "Approved"
    saved = record(desk, r)
    assert saved["waiver"]["actorId"] == "U4" and saved["waiver"]["revision"] == 1 and saved["final"]
    assert not desk.rows("SELECT 1 FROM returns WHERE request_id=:i", i=r)


def test_md01_without_an_independent_manager_it_waits_and_keeps_its_deadline(desk):
    naveen = ready(desk, "U4")
    for u in ("U1", "U5"):
        change(desk, "users", u, status="Inactive")
    result = exception(desk, naveen, owner="")
    r = result["id"]
    assert result["escalated"] and record(desk, r)["ownerId"] == ""
    due = record(desk, r)["due"]
    deadlines.route_escalated_requests()
    assert record(desk, r)["escalatedAt"]
    change(desk, "users", "U5", status="Active")
    deadlines.route_escalated_requests()
    saved, task = record(desk, r), desk.one("SELECT data FROM tasks WHERE data->>'sourceId'=:i", i=r)["data"]
    assert saved["escalatedAt"] is None and saved["approverId"] == task["ownerId"] == "U5" and saved["due"] == due == task["dueAt"]
    assert saved["history"][-1]["action"] == "Routed after escalation"
    before = desk.one("SELECT count(*) n FROM audit_log")["n"]
    deadlines.route_escalated_requests()
    assert desk.one("SELECT count(*) n FROM audit_log")["n"] == before
    decide(desk.person("U5"), r)


def test_md01_two_managers_at_once_leave_one_decision(desk):
    r = exception(desk, ready(desk))["id"]
    naveen, divya = desk.person("U4"), desk.person("U5")
    a, b = decision(naveen, r), decision(divya, r, "Reject")
    codes = together(lambda: naveen.call("POST", f"/requests/{r}/decision", a).status_code, lambda: divya.call("POST", f"/requests/{r}/decision", b).status_code)
    assert sorted(codes) == [200, 409]
    saved = record(desk, r)
    assert saved["decisionVersion"] == 1 and len(desk.rows("SELECT 1 FROM tasks WHERE data->>'sourceId'=:i AND data->>'status'='open'", i=r)) == 1


# ---- MD-02: one reservation for one purchased unit ----

def twin(desk, order="uk-801x"):
    """A second ticket of the same customer about the same order, written differently."""
    source = stored(desk)
    other = "DEMO-806"
    change(desk, "tickets", other, customerId=stored(desk, FREE)["customerId"], country=stored(desk, FREE)["country"], brand=source["brand"], order=order, productId="SKU-1", shopifyLink=None, workerId=None, worker="")
    change(desk, "tickets", FREE, order="#" + order.upper(), productId="SKU-1", shopifyLink=None)
    return other


def test_md02_a_duplicate_contact_joins_the_existing_request(desk):
    other = twin(desk)
    first = exception(desk, ready(desk))["id"]
    rithika = ready(desk, "U2", other)
    form = rithika.get(f"/tickets/{other}/service-form")
    assert [p["id"] for p in form["prior"]] == [first]
    assert "Existing replacement found" in rithika.refused(f"/tickets/{other}/requests", {"version": form["version"], "kind": "Replacement", "condition": PATHS[2], "ownerId": "U4", "due": ist(24), "reason": "Same fault", "orderVerified": True,
                                                                                              "exceptionReason": "Unsafe", "out": [{"productId": "SKU-1", "expected": 1}]}, status=409)
    for _ in range(2):
        rithika.post(f"/tickets/{other}/linked-requests", {"version": version(desk, other), "requestId": first})
    assert [x["ticketId"] for x in record(desk, first)["linkedContacts"]] == [other]
    assert page(rithika, other)["linkedServices"][0]["id"] == first


def test_md02_two_tickets_asking_at_once_reserve_one_unit(desk):
    for round_ in range(4):
        order = f"uk-9{round_}"
        other = twin(desk, order)
        with desk.engine.begin() as conn:
            conn.execute(sql("DELETE FROM service_requests WHERE ticket_id IN (:a,:b)"), {"a": FREE, "b": other})
        brinda, rithika = ready(desk), ready(desk, "U2", other)
        body = lambda t: {"version": version(desk, t), "kind": "Replacement", "condition": PATHS[2], "ownerId": "U4", "due": ist(24), "reason": "Fault", "orderVerified": True, "exceptionReason": "Unsafe",  # noqa: E731
                          "out": [{"productId": "SKU-1", "expected": 1}]}
        a, b = body(FREE), body(other)
        codes = together(lambda: brinda.call("POST", f"/tickets/{FREE}/requests", a).status_code, lambda: rithika.call("POST", f"/tickets/{other}/requests", b).status_code)
        assert sorted(codes) == [200, 409], codes
        assert len(desk.rows("SELECT 1 FROM service_requests WHERE order_ref=:o", o=order)) == 1
        change(desk, "tickets", FREE, workerId=None, worker="")


def test_md02_a_repeat_needs_the_earlier_shipment_proof_and_a_fresh_acknowledgement(desk):
    twin(desk)
    brinda = ready(desk)
    first = exception(desk, brinda)["id"]
    decide(desk.person("U4"), first)
    change(desk, "service_requests", first, shipment={"reference": "TRK-1", "scope": record(desk, first)["approvedScope"], "revision": 1})
    more = {"repeatReason": "Defective replacement", "priorRequestId": first}
    assert "evidence" in exception(desk, brinda, expect=422, **more)["error"]["message"]
    second = exception(desk, brinda, repeatEvidence="Photo 2", **more)["id"]
    manager = desk.person("U4")
    assert "Acknowledge" in manager.refused(f"/requests/{second}/decision", decision(manager, second))
    decide(manager, second, repeatConfirmed=True)
    assert record(desk, second)["repeatApproval"]["priorShipment"] == "TRK-1"
    assert "already exists" in exception(desk, brinda, expect=409, repeatEvidence="Photo 3", **more)["error"]["message"]
    assert "Verify the Shopify purchase quantity" in exception(desk, brinda, expect=422, repeatReason=OTHER_UNIT, repeatEvidence="Unit 2")["error"]["message"]


def test_md02_the_same_number_in_another_store_is_another_order(desk):
    twin(desk, "1001")
    exception(desk, ready(desk))
    us = "DEMO-309"
    change(desk, "tickets", us, order="1001", productId="SKU-1", shopifyLink=None, workerId=None, worker="", status="In progress")
    assert exception(desk, ready(desk, "U3", us), us, owner="U5")["id"]


@pytest.mark.parametrize("left,right", [("#1001", "# 1001"), ("1001", "##1001"), ("1001", "\uff11\uff10\uff10\uff11"), ("UK-801", "uk\u2011801"), ("UK-801", "#UK - 801")])
def test_md02_one_order_written_differently_is_still_one_order(desk, left, right):
    other = twin(desk)
    change(desk, "tickets", FREE, order=left)
    change(desk, "tickets", other, order=right)
    exception(desk, ready(desk))
    assert "Existing replacement found" in exception(desk, ready(desk, "U2", other), other, expect=409)["error"]["message"]


def test_md02_a_unit_stays_reserved_while_a_change_is_undecided(desk):
    other = twin(desk)
    brinda = ready(desk)
    first = exception(desk, brinda)["id"]
    decide(desk.person("U4"), first)
    second = exception(desk, brinda, previousId=first, out=[{"productId": "SKU-4", "expected": 1}])["id"]
    rithika = ready(desk, "U2", other)
    assert "Existing replacement found" in exception(desk, rithika, other, expect=409)["error"]["message"]
    third = exception(desk, brinda, previousId=second, out=[{"productId": "SKU-2", "expected": 1}])["id"]
    assert exception(desk, rithika, other, expect=409)
    decide(desk.person("U4"), third, "Reject")  # two undecided changes later, the approved scope is back in force
    saved = record(desk, first)
    assert not saved.get("supersededBy") and saved["rejectedRevisionId"] == third and record(desk, third)["restoredRequestId"] == first
    assert brinda.get(f"/requests/{third}")["state"] == "restored" and brinda.get(f"/requests/{first}")["state"] == "final"


def test_text_nobody_can_see_is_not_evidence(desk):
    ravi, form = desk.person("U6"), desk.person("U6").get("/returns/RET-611")
    body = {"version": form["form"]["version"], "lines": [{"lineId": i["lineId"], "quantity": i["remaining"]} for i in form["balance"]], "reason": "Lost", "evidence": "\u200b", "ownerId": "U4", "due": ist(24)}
    assert "reason and supporting evidence" in ravi.refused("/returns/RET-611/waivers", body)
    ravi.post("/returns/RET-611/waivers", {**body, "evidence": "Claim C-1"})


def test_a_revision_accepts_the_long_reason_it_was_given(desk):
    brinda = ready(desk)
    r = request(desk, brinda, reason="a" * 3500)["id"]
    decide(desk.person("U4"), r, "Need information")
    form = brinda.get(f"/requests/{r}/forms/answer")
    brinda.post(f"/requests/{r}/answer", {"version": form["version"], "answer": "b" * 2000, "ownerId": form["ownerId"], "due": ist(24)})
    shown = brinda.get(f"/tickets/{FREE}/service-form?previous={r}")["previous"]
    assert len(shown["reason"]) > 5000 and request(desk, brinda, previousId=r, reason=shown["reason"])["revision"] == 2


def test_the_order_lookup_in_the_database_matches_the_application(desk):
    rng, spaces = random.Random(4), " \t\n\u00a0\ufeff\u2003\u3000"
    for n in range(150):
        value = "".join(rng.choice(spaces) for _ in range(rng.randint(0, 2))) + rng.choice(["#", "", "##", "# ", "\uff03"]) + "".join(rng.choice("aZ09-\u212a \u200b\u2011\uff11\uff23\u00ad\u3164\u2800\ufe0f\u2043\u034f\u2066\U000e0041") for _ in range(rng.randint(0, 5))) + rng.choice(["", " ", "\u00a0"])
        change(desk, "service_requests", "AR-104", orderSnapshot={"order": value, "orderId": ""})
        change(desk, "tickets", "DEMO-104", shopifyLink={"orderName": value, **({"invalidatedAt": "2026-01-01"} if n % 5 == 0 else {})})
        found, linked = desk.one("SELECT order_ref FROM service_requests WHERE id='AR-104'")["order_ref"], desk.one("SELECT linked_order FROM tickets WHERE id='DEMO-104'")["linked_order"]
        key = reference_key(value)
        if key.isascii():
            assert (found or "") == key, repr(value)
            assert (linked or "") == (SPECS["tickets"].derived["linkedOrder"][1](stored(desk, "DEMO-104")) or ""), repr(value)
        else:
            assert not (found or "").isascii()


# ---- requests, revisions and answers ----

def test_who_may_ask_decide_and_answer(desk):
    brinda = ready(desk)
    form = brinda.get(f"/tickets/{FREE}/service-form")
    body = {"version": form["version"], "kind": "Return", "condition": "Warehouse receipt required", "ownerId": "U4", "due": ist(24), "reason": "Fault", "orderVerified": True, "items": [{"productId": "SKU-1", "expected": 1}]}
    for u in ("U6", "U7", "U-DEVELOPER"):
        assert desk.person(u).refused(f"/tickets/{FREE}/requests", body, status=403)
        assert desk.person(u).call("GET", f"/tickets/{FREE}/service-form").status_code == 403
    assert desk.person("U2").refused(f"/tickets/{FREE}/requests", body)  # somebody else is working on it
    r = brinda.post(f"/tickets/{FREE}/requests", body)["id"]
    good = decision(desk.person("U4"), r)
    for u in ("U2", "U3", "U6", "U7", "U-DEVELOPER"):
        assert desk.person(u).refused(f"/requests/{r}/decision", good, status=403)
        assert desk.person(u).call("GET", f"/requests/{r}/forms/decision").status_code == 403
    assert desk.person("U-DEVELOPER").call("GET", f"/requests/{r}").status_code == 403
    assert desk.person("U-DEVELOPER").call("GET", "/requests").status_code == 403
    decide(desk.person("U4"), r, "Need information")
    assert desk.person("U6").call("GET", f"/requests/{r}/forms/answer").status_code == 403
    asked = brinda.get(f"/requests/{r}/forms/answer")
    answer = {"version": asked["version"], "answer": "Photo attached", "ownerId": "U4", "due": ist(24)}
    assert desk.person("U2").refused(f"/requests/{r}/answer", answer)
    assert brinda.post(f"/requests/{r}/answer", answer)["status"] == "Pending decision"
    assert brinda.refused(f"/requests/{r}/answer", {**answer, "version": version(desk, FREE)}, status=409)


def test_a_manager_of_another_market_cannot_decide(desk):
    change(desk, "tickets", "DEMO-309", workerId=None, worker="", status="In progress")
    r = request(desk, ready(desk, "U3", "DEMO-309"), "DEMO-309", ownerId="U5", items=[{"productId": "SKU-3", "expected": 1}])["id"]
    assert desk.person("U4").get(f"/requests/{r}")["state"] == "waiting"
    assert desk.person("U4").refused(f"/requests/{r}/decision", decision(desk.person("U5"), r), status=403)


def test_a_retry_makes_one_request_and_a_stale_form_none(desk):
    brinda = ready(desk)
    stale = version(desk, FREE)
    form = {"version": stale, "kind": "Return", "condition": "Warehouse receipt required", "ownerId": "U4", "due": ist(24), "reason": "Fault", "orderVerified": True, "items": [{"productId": "SKU-1", "expected": 1}]}
    replies = [brinda.post(f"/tickets/{FREE}/requests", form, key="same-request-1") for _ in range(3)]
    assert len({r["id"] for r in replies}) == 1 and len(desk.rows("SELECT 1 FROM service_requests WHERE ticket_id=:t", t=FREE)) == 1
    assert brinda.refused(f"/tickets/{FREE}/requests", form, status=409)


@pytest.mark.parametrize("change_,message", [
    ({"orderVerified": False}, "Verify the order"), ({"reason": "\u200b "}, "meaningful reason"), ({"due": ist(-1)}, "future deadline"), ({"due": "soon"}, "future deadline"), ({"ownerId": "U3"}, "eligible decision owner"),
    ({"kind": "Gift"}, "Choose a cancellation"), ({"condition": PATHS[0]}, "release condition"), ({"items": []}, "at least one product"), ({"items": [{"productId": "NOPE", "expected": 1}]}, "active product"),
    ({"items": [{"productId": "SKU-1", "expected": 1.5}]}, "whole number"), ({"items": [{"productId": "SKU-1", "expected": 1000}]}, "whole number"), ({"items": [{"productId": "SKU-1"}]}, "whole number"),
    ({"items": [{"productId": "SKU-1", "expected": 1}] * 2}, "one row per product"), ({"kind": "Replacement", "condition": PATHS[0]}, "to send|at least one product"),
])
def test_every_field_is_checked_on_the_server(desk, change_, message):
    reply = request(desk, ready(desk), expect=422, **change_)["error"]["message"]
    assert any(m in reply for m in message.split("|")), reply
    assert not desk.rows("SELECT 1 FROM service_requests WHERE ticket_id=:t", t=FREE)


def test_a_line_identity_cannot_be_invented(desk):
    r = request(desk, ready(desk), items=[{"lineId": "AR-104-L0", "productId": "SKU-1", "expected": 1}])["id"]
    assert record(desk, r)["itemLines"][0]["lineId"].startswith("LINE-")
    assert record(desk, r)["itemLines"][0]["sku"] != "SKU-0"


def test_a_revision_holds_the_return_until_it_is_decided(desk):
    brinda = ready(desk, "U3", "DEMO-104") if stored(desk, "DEMO-104").get("workerId") != "U3" else desk.person("U3")
    old = record(desk, "AR-104")
    lines = [{k: i[k] for k in ("lineId", "productId", "expected")} for i in old["itemLines"]]
    form = brinda.get("/tickets/DEMO-104/service-form", previous="AR-104")
    assert form["previous"]["revision"] == 2 and form["previous"]["itemLines"][0]["lineId"] == lines[0]["lineId"]
    new = request(desk, brinda, "DEMO-104", previousId="AR-104", items=[*lines, {"productId": "SKU-2", "expected": 1}])["id"]
    assert record(desk, new)["itemLines"][0]["lineId"] == lines[0]["lineId"] and record(desk, new)["revision"] == 2
    held = brinda.get("/returns/RET-104")
    assert held["hold"] == "Revision 2 awaits approval"
    assert brinda.get("/requests/AR-104")["state"] == "superseded"
    decide(desk.person("U4"), new, "Reject")
    assert brinda.get("/returns/RET-104")["hold"] == "" and brinda.get(f"/requests/{new}")["state"] == "restored"
    assert brinda.get("/requests/AR-104")["state"] == "final"
    assert brinda.call("GET", "/tickets/DEMO-104/service-form", previous=new).status_code == 422  # the rejected change is not a base for another one
    assert "current request revision" in request(desk, brinda, "DEMO-104", 422, previousId=new, items=lines)["error"]["message"]
    assert brinda.call("GET", f"/tickets/{FREE}/service-form", previous="AR-104").status_code == 404


def test_a_changed_order_must_be_checked_again(desk):
    brinda = ready(desk)
    r = request(desk, brinda)["id"]
    form = decision(desk.person("U4"), r)
    change(desk, "tickets", FREE, order="UK-OTHER")
    seen = desk.person("U4").get(f"/requests/{r}")
    assert seen["state"] == "changed" and "new revision" in seen["issue"]
    assert "new revision" in desk.person("U4").refused(f"/requests/{r}/decision", form)


def test_lists_search_and_pages(desk):
    person = desk.person("U7")
    everything = person.get("/requests")
    assert everything["total"] == desk.one("SELECT count(*) n FROM service_requests")["n"]
    assert [r["id"] for r in person.get("/requests", q="AR-208")["rows"]] == ["AR-208"]
    assert {r["ticketId"] for r in person.get("/requests", ticket="DEMO-104")["rows"]} == {"DEMO-104"}
    assert person.get("/requests", q="nothing like this")["total"] == 0
    assert person.call("GET", "/requests/NOPE").status_code == 404 and person.call("GET", "/waivers/NOPE").status_code == 404 and person.call("GET", "/returns/NOPE").status_code == 404


# ---- return waivers ----

def ask_waiver(desk, person, ret="RET-611", expect=200, **more):
    detail = person.get(f"/returns/{ret}")
    body = {"version": version(desk, detail["ticketId"]), "lines": [{"lineId": i["lineId"], "quantity": i["remaining"]} for i in detail["balance"]], "reason": "Lost", "evidence": "Claim C-1", "ownerId": "U4", "due": ist(24), **more}
    return person.post(f"/returns/{ret}/waivers", body, expect=expect)


def waiver_body(person, waiver_id, **more):
    seen = person.get(f"/waivers/{waiver_id}")
    return {"token": seen["token"], "result": "Approve", "note": "Checked", "confirmed": True, "ownerId": "U3", "due": ist(24), **more}


def test_waiver_from_request_to_decision(desk):
    ravi, naveen = desk.person("U6"), desk.person("U4")
    before = ravi.get("/returns/RET-611")
    w = ask_waiver(desk, ravi)["id"]
    assert ask_waiver(desk, ravi, expect=422)["error"]["message"].startswith("An undecided waiver")
    for u in ("U2", "U3", "U6", "U7"):
        assert desk.person(u).refused(f"/waivers/{w}/decision", waiver_body(naveen, w), status=403)
    assert naveen.refused(f"/waivers/{w}/decision", waiver_body(naveen, w, confirmed=False)).startswith("Explicitly approve")
    naveen.post(f"/waivers/{w}/decision", waiver_body(naveen, w, result="Need information", ownerId="U6"))
    old = waiver_body(naveen, w)
    ravi.post(f"/waivers/{w}/answer", {"token": ravi.get(f"/waivers/{w}")["token"], "note": "Letter", "ownerId": "U4", "due": ist(24)})
    assert naveen.refused(f"/waivers/{w}/decision", old, status=409)
    naveen.post(f"/waivers/{w}/decision", waiver_body(naveen, w))
    after = ravi.get("/returns/RET-611")
    assert [i["received"] for i in after["balance"]] == [i["received"] for i in before["balance"]] and not any(i["remaining"] for i in after["balance"])
    assert ravi.get("/waivers", q=w)["rows"][0]["status"] == "Approved"
    assert ravi.refused(f"/waivers/{w}/withdrawal", {"token": ravi.get(f"/waivers/{w}")["token"], "note": "Found"})


def test_a_receipt_after_the_request_stops_the_waiver(desk):
    ravi, naveen = desk.person("U6"), desk.person("U4")
    w = ask_waiver(desk, ravi)["id"]
    body = waiver_body(naveen, w)
    items = desk.one("SELECT data FROM returns WHERE id='RET-611'")["data"]["items"]
    for i in items:
        i["received"] = i["expected"]
    change(desk, "returns", "RET-611", items=items, receiptVersion=2)
    assert "return changed" in naveen.refused(f"/waivers/{w}/decision", body)
    ravi.post(f"/waivers/{w}/withdrawal", {"token": ravi.get(f"/waivers/{w}")["token"], "note": "It arrived"})
    assert ravi.get(f"/waivers/{w}")["status"] == "Withdrawn"


def test_two_waiver_decisions_at_once_leave_one(desk):
    w = ask_waiver(desk, desk.person("U6"))["id"]
    naveen, divya = desk.person("U4"), desk.person("U5")
    a, b = waiver_body(naveen, w), waiver_body(divya, w, result="Reject")
    codes = together(lambda: naveen.call("POST", f"/waivers/{w}/decision", a).status_code, lambda: divya.call("POST", f"/waivers/{w}/decision", b).status_code)
    assert sorted(codes) == [200, 409]


def test_removed_permission_applies_to_an_open_form(desk):
    r = request(desk, ready(desk))["id"]
    naveen = desk.person("U4")
    body = decision(naveen, r)
    change(desk, "users", "U4", status="Inactive")
    assert naveen.call("POST", f"/requests/{r}/decision", body).status_code in (401, 403)
    assert record(desk, r)["status"] == "Pending decision"
