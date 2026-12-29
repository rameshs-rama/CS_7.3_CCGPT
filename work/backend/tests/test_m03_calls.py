"""M03 Calls through the API: the staff cases, roles and markets, replays and calls that arrive together."""
import pytest
from sqlalchemy import text as sql
from sqlalchemy.exc import IntegrityError

from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_email import later, together
from test_m05_new_query import MAYA
from test_m06_tickets import ask, ist, main_of, page, start, stored

ZARA, UNKNOWN, HOUSE = "+12025550103", "+12025550199", "+447700900005"
USA = "DEMO-702"
WRONG = {"disposition": "Wrong number", "wrongNumberReason": "Confirmed wrong number", "confirmWrongNumber": True}


def ring(person, n=1, phone=ZARA, market="us", outcome="Missed", event=None, expect=200):
    return person.post("/events/cloudtalk", {"marketId": market, "phone": phone, "callUuid": f"call-{n}", "eventId": event or f"event-{n}", "outcome": outcome}, expect=expect)


def look(person, call):
    return person.get("/calls/" + call)


def do(person, call, what, body=None, expect=200, key=None):
    return person.post(f"/calls/{call}/{what}", {"version": look(person, call)["version"], **(body or {})}, expect=expect, key=key)


def dial(person, ticket=USA, expect=200, key=None):
    return person.post(f"/tickets/{ticket}/calls", {"version": page(person, ticket)["version"]}, expect=expect, key=key)


def link(person, call, ticket=USA, expect=200, **more):
    return do(person, call, "link", {"ticketId": ticket, "ticketVersion": page(person, ticket)["version"], "identityConfirmed": True, **more}, expect=expect)


def talked(person, call):
    for outcome in ("Agent answered", "Customer answered", "Completed"):
        do(person, call, "events", {"outcome": outcome})


def pilot(desk, agent="U2", uk=True, fr=False, **more):
    admin = desk.person("U1")
    return admin.post("/calls/setup", {"version": admin.get("/calls/setup")["version"], "agentUserId": agent, "uk": uk, "fr": fr, **more})


def tasks(desk, call, **match):
    rows = [r["data"] for r in desk.rows("SELECT data FROM tasks WHERE source_type='call' AND data->>'sourceId'=:c ORDER BY seq", c=call)]
    return [t for t in rows if all(t.get(k) == v for k, v in match.items())]


def contact(desk, call, customer="CUS-309", **more):
    return {"customerId": customer, "channelId": "QUE-3", "queryTypeId": "QUE-2", "mainCategoryId": main_of(desk), "childCategoryId": "QCAT-1", "received": ist(0), "questions": [ask(desk)], "fromCallId": call, **more}


# ---- who may look and act -------------------------------------------------------------------

def test_only_the_mapped_agent_may_act(desk):  # M03.01, C20
    call = ring(desk.person("U2"))["id"]
    for user in ("U1", "U2", "U3", "U4", "U5", "U6", "U7"):
        person = desk.person(user)
        assert look(person, call)["may"]["act"] is (user == "U2") and person.get("/calls")["mapped"] is (user == "U2")
        assert person.get("/calls")["mayConnect"] is (user == "U1"), user
    for path in ("/calls", f"/calls/{call}", f"/calls/{call}/tickets", f"/calls/{call}/intake"):
        desk.person("U-DEVELOPER").refused(path, method="GET", status=403)
    for user in ("U1", "U3", "U5", "U6", "U7"):
        person = desk.person(user)
        assert person.call("POST", "/calls/samples", {"sample": "Known USA customer", "outcome": "Missed"}).status_code == 403
        for what, body in (("disposition", WRONG), ("events", {"outcome": "Completed"}), ("link", {"ticketId": USA}), ("correction", {"correctionReason": "Mistake"}), ("follow-up", {})):
            assert do(person, call, what, body, expect=403)["error"]
        for form in ("tickets", "intake"):
            person.refused(f"/calls/{call}/{form}", method="GET", status=403)
        assert person.call("POST", f"/tickets/{USA}/calls", {"version": page(person, USA)["version"]}).status_code == 403
    assert len(look(desk.person("U2"), call)["history"]) == 1


def test_setup_needs_the_right_people(desk):  # M03.01, C20
    ring(desk.person("U2"))
    for user in ("U2", "U3", "U4", "U6", "U7", "U-DEVELOPER"):
        desk.person(user).refused("/calls/setup", method="GET", status=403)
        desk.person(user).refused("/calls/setup", {"version": 1, "agentUserId": "U2"}, status=403)
    admin = desk.person("U1")
    form = admin.get("/calls/setup")
    assert form["markets"] == ["us"] and form["agentUserId"] == "U2" and {"U6", "U7"}.isdisjoint(a["id"] for a in form["agents"])
    body = {"version": form["version"], "agentUserId": "U3"}
    assert "hand over" in admin.refused("/calls/setup", body, status=422)
    assert "hand over" in admin.refused("/calls/setup", {**body, "handoverOutstanding": True, "reason": " "}, status=422)
    assert "every enabled market" in admin.refused("/calls/setup", {**body, "agentUserId": "U4"}, status=422)  # Naveen covers the UK only
    admin.post("/calls/setup", {**body, "handoverOutstanding": True, "reason": "Shift change"})
    assert "Reopen setup" in admin.refused("/calls/setup", {**body, "agentUserId": "U2", "handoverOutstanding": True, "reason": "Back"}, status=409)
    call = desk.one("SELECT data FROM calls")["data"]
    assert (call["agentUserId"], call["originalAgentUserId"]) == ("U3", "U2")
    held = tasks(desk, call["id"])
    assert {t["ownerId"] for t in held} == {"U3"} and all(t["dueAt"] == t["originalDueAt"] for t in held)
    assert look(desk.person("U2"), call["id"])["may"]["act"] is False and look(desk.person("U3"), call["id"])["may"]["act"] is True


def test_markets_need_opt_in(desk):  # M03.01
    person = desk.person("U2")
    for market, phone in (("uk", HOUSE), ("fr", "+33600000001"), ("de", "+4915100000001")):
        assert "not enabled" in ring(person, market, phone, market, expect=422)["error"]["message"]
    pilot(desk)
    ring(person, "uk", HOUSE, "uk")
    assert "not enabled" in ring(person, "fr", "+33600000001", "fr", expect=422)["error"]["message"]
    pilot(desk, fr=True)
    ring(person, "fr", "+33600000001", "fr")
    form = desk.person("U1").get("/calls/setup")
    assert "outstanding call work" in desk.person("U1").refused("/calls/setup", {"version": form["version"], "agentUserId": "U2", "uk": True}, status=422)


# ---- receiving, replays and volume ----------------------------------------------------------

def test_fifty_missed_calls(desk):  # C18, M03.02
    person = desk.person("U2")
    for n in range(50):
        ring(person, n, UNKNOWN if n % 2 else ZARA)
    for n in range(50):  # the provider sends everything again
        ring(person, n, UNKNOWN if n % 2 else ZARA)
    assert desk.one("SELECT count(*) n, count(DISTINCT call_uuid) u FROM calls") == {"n": 50, "u": 50}
    assert desk.one("SELECT count(*) n FROM tasks WHERE source_type='call'")["n"] == 100 and desk.one("SELECT count(*) n FROM call_events")["n"] == 50
    pages = [person.get("/calls", page=p) for p in (1, 2, 3)]
    assert [len(p["rows"]) for p in pages] == [25, 25, 25] and pages[2]["page"] == 2 and pages[0]["rows"][0]["id"] == "CALL-DEMO-50"
    assert len({r["id"] for p in pages for r in p["rows"]}) == 50


def test_the_same_event_at_the_same_moment(desk):  # C34, H03
    person = desk.person("U2")
    found = together([lambda: ring(person, "x")] * 6)
    assert len({r["id"] for r in found}) == 1 and desk.one("SELECT count(*) n FROM calls")["n"] == 1 and len(tasks(desk, found[0]["id"])) == 2
    assert "conflicts" in ring(person, "x", UNKNOWN, expect=409)["error"]["message"]
    assert "another caller" in ring(person, "x", UNKNOWN, event="other", expect=409)["error"]["message"]


def test_ringing_then_missed_is_one_call(desk):  # M03.02
    person = desk.person("U2")
    first = ring(person, 1, outcome="Incoming ringing")["id"]
    assert ring(person, 1, event="again", outcome="Incoming ringing")["id"] == first
    assert ring(person, 1, event="end")["id"] == first and look(person, first)["status"] == "Missed"
    assert "overwrite" in ring(person, 1, event="late", outcome="Incoming ringing", expect=422)["error"]["message"]
    assert [t["step"] for t in tasks(desk, first)] == ["disposition", "callback"]


def test_two_answers_at_once(desk):
    person = desk.person("U2")
    calls = [ring(person, n, phone, outcome="Incoming ringing")["id"] for n, phone in ((1, ZARA), (2, UNKNOWN))]
    bodies = [(c, {"version": look(person, c)["version"], "outcome": "Customer answered"}) for c in calls]
    codes = [r.status_code for r in together([lambda c=c, b=b: person.call("POST", f"/calls/{c}/events", b) for c, b in bodies])]
    assert sorted(codes) in ([200, 409], [200, 422]) and desk.one("SELECT count(*) n FROM calls WHERE status='In progress'")["n"] == 1


def test_the_database_holds_one_conversation_per_agent(desk):
    person = desk.person("U2")
    calls = [ring(person, n, phone, outcome="Incoming ringing")["id"] for n, phone in ((1, ZARA), (2, UNKNOWN))]
    move = sql("UPDATE calls SET data=jsonb_set(data,'{status}','\"In progress\"') WHERE id=:i")
    with desk.engine.begin() as conn:
        conn.execute(move, {"i": calls[0]})
    with pytest.raises(IntegrityError), desk.engine.begin() as conn:
        conn.execute(move, {"i": calls[1]})


# ---- outbound -------------------------------------------------------------------------------

def test_an_outbound_call_from_start_to_finish(desk):  # M03.02, C18
    person = desk.person("U2")
    assert "Start working" in dial(person, expect=403)["error"]["message"]
    start(person, USA)
    body = {"version": page(person, USA)["version"]}
    call = person.post(f"/tickets/{USA}/calls", body, key="one-press")
    assert person.post(f"/tickets/{USA}/calls", body, key="one-press")["id"] == call["id"] and "active" in dial(person, expect=422)["error"]["message"]
    call = call["id"]
    assert "stages" in do(person, call, "events", {"outcome": "Completed"}, expect=422)["error"]["message"]
    old = look(person, call)["version"]
    talked(person, call)
    assert person.call("POST", f"/calls/{call}/events", {"version": old, "outcome": "Agent answered"}).status_code == 409
    view = look(person, call)
    assert view["status"] == "Completed" and view["may"]["ask"] and "Cancelled before connection" not in view["dispositions"] and "Question answered" in view["dispositions"]
    do(person, call, "disposition", {"disposition": "Question answered", "note": "Explained the size"})
    assert "already recorded" in do(person, call, "disposition", {"disposition": "Callback required"}, expect=422)["error"]["message"]
    assert [t["status"] for t in tasks(desk, call)] == ["completed"] and stored(desk, USA)["status"] != "Resolved"


def test_calling_uses_the_recorded_number(desk):  # M03.04
    person = desk.person("U2")
    start(person, USA)
    body = {"version": page(person, USA)["version"], "phone": UNKNOWN}
    assert "recorded phone" in person.refused(f"/tickets/{USA}/calls", body, status=422)
    assert person.call("POST", f"/tickets/{USA}/calls", {"version": 0}).status_code == 409


def test_unknown_result_needs_a_note(desk):  # C34
    person = desk.person("U2")
    start(person, USA)
    call = dial(person)["id"]
    do(person, call, "events", {"outcome": "Agent answered"})
    do(person, call, "events", {"outcome": "Outcome unknown"})
    assert "active" in dial(person, expect=422)["error"]["message"]
    assert "reconciliation note" in do(person, call, "events", {"outcome": "No answer"}, expect=422)["error"]["message"]
    do(person, call, "events", {"outcome": "No answer", "note": "Checked the record"})
    assert look(person, call)["outstanding"] and tasks(desk, call, step="callback", status="open")


# ---- the right caller -----------------------------------------------------------------------

def test_linking_checks_the_caller(desk):  # M03.04, C03
    person = desk.person("U2")
    known, unknown = ring(person, 1)["id"], ring(person, 2, UNKNOWN)["id"]
    assert [m["customerId"] for m in look(person, known)["matches"]] == ["CUS-309"] and look(person, unknown)["matches"] == []
    form = person.get(f"/calls/{known}/tickets")
    countries = {desk.one("SELECT country FROM tickets WHERE id=:i", i=t["id"])["country"] for t in form["tickets"]}
    assert countries == {"United States"} and "DEMO-851" not in [t["id"] for t in form["tickets"]]
    assert "Start working" in link(person, known, expect=403)["error"]["message"]
    for ticket in (USA, "DEMO-803", "DEMO-800"):
        start(person, ticket)
    assert "another contact" in link(person, known, "DEMO-803", expect=422)["error"]["message"]
    assert "must match" in link(person, known, "DEMO-800", expect=422)["error"]["message"]
    assert "Confirm the caller" in link(person, known, identityConfirmed=False, expect=422)["error"]["message"]
    assert "changed" in do(person, known, "link", {"ticketId": USA, "ticketVersion": 0, "identityConfirmed": True}, expect=409)["error"]["message"]
    assert "identity evidence" in link(person, unknown, expect=422)["error"]["message"]
    link(person, known)
    link(person, unknown, identityEvidence="Confirmed the order email")
    assert {t["ticketId"] for t in tasks(desk, known) + tasks(desk, unknown)} == {USA}
    assert "already linked" in link(person, known, expect=422)["error"]["message"]


def test_a_household_shares_one_number(desk):  # C03
    pilot(desk)
    person = desk.person("U2")
    call = ring(person, 1, HOUSE, "uk")["id"]
    start(person, "DEMO-520")
    assert len(look(person, call)["matches"]) == 2
    assert "identity evidence" in link(person, call, "DEMO-520", expect=422)["error"]["message"]
    link(person, call, "DEMO-520", identityEvidence="Emma gave the postcode")


def test_a_new_ticket_from_a_call(desk):  # M03.04, C19
    person = desk.person("U2")
    call = ring(person)["id"]
    begin = person.get(f"/calls/{call}/intake")
    assert (begin["phone"], begin["channelId"], begin["ticketId"]) == (ZARA, "QUE-3", None)
    assert "belongs to a different customer" in person.refused("/contacts", contact(desk, call, "CUS-410"), status=422)
    assert "markets differ" in person.refused("/contacts", contact(desk, call, MAYA), status=422)
    assert "call channel" in person.refused("/contacts", contact(desk, call, channelId="QUE-2"), status=422)
    assert desk.person("U3").call("POST", "/contacts", contact(desk, call)).status_code == 403
    ticket = person.post("/contacts", contact(desk, call))["id"]
    assert "already has a ticket" in person.refused("/contacts", contact(desk, call), status=422)
    assert look(person, call)["pendingTicket"] == ticket == person.get(f"/calls/{call}/intake")["ticketId"] and page(person, ticket)["call"] == call
    assert [t["id"] for t in person.get(f"/calls/{call}/tickets")["tickets"]] == [ticket]
    start(person, USA)
    assert "pending ticket first" in link(person, call, expect=422)["error"]["message"]
    start(person, ticket)
    link(person, call, ticket)
    assert not page(person, ticket).get("call") and page(person, ticket)["questions"][0]["sourceCallId"] == call


def test_two_tickets_cannot_be_saved_from_one_call(desk):
    person = desk.person("U2")
    call = ring(person)["id"]
    replies = together([lambda: person.call("POST", "/contacts", contact(desk, call))] * 4)
    assert sorted(r.status_code for r in replies).count(200) == 1 and desk.one("SELECT count(*) n FROM tickets WHERE pending_call_id=:c", c=call)["n"] == 1


def test_a_different_conversation(desk):
    person = desk.person("U2")
    call = ring(person)["id"]
    ticket = person.post("/contacts", contact(desk, call))["id"]
    start(person, ticket)
    person.post(f"/tickets/{ticket}/separate-conversation", {"version": page(person, ticket)["version"], "reason": "Another topic"})
    assert look(person, call)["pendingTicket"] is None and len(tasks(desk, call, status="open")) == 2
    start(person, USA)
    link(person, call)


# ---- questions, wrap-up and follow-up -------------------------------------------------------

def test_questions_from_a_call(desk):  # M03.04, C19
    person = desk.person("U2")
    start(person, USA)
    call = dial(person)["id"]
    talked(person, call)
    form = person.get(f"/tickets/{USA}/forms/questions", call=call)
    assert form["channel"] == "Call" and not form["message"] and not form["manual"]
    body = {"version": page(person, USA)["version"], "questions": [ask(desk, "Answered"), ask(desk, child="QCAT-2")], "callId": call}
    person.post(f"/tickets/{USA}/questions", body)
    added = page(person, USA)["questions"][-2:]
    assert [q["sourceCallId"] for q in added] == [call, call] and [q["done"] for q in added] == [True, False]
    other = ring(person, 9, UNKNOWN)["id"]
    for wrong in (other, "CALL-DEMO-99"):
        assert "linked call" in person.refused(f"/tickets/{USA}/forms/questions?call={wrong}", method="GET", status=422)
    assert "selected email" in person.refused(f"/tickets/{USA}/questions", {**body, "version": page(person, USA)["version"], "messageId": "x"}, status=422)
    refused = person.refused(f"/tickets/{USA}/questions", {**body, "version": page(person, USA)["version"], "callId": other, "questions": [ask(desk, child="QCAT-3")]})
    assert refused and len(page(person, USA)["questions"]) == len(stored(desk, USA).get("questions") or page(person, USA)["questions"])


def test_the_first_deadline_survives_the_handover(desk):  # C19, M03.03
    person = desk.person("U2")
    first = ring(person)["id"]
    start(person, USA)
    link(person, first)
    person.post(f"/tickets/{USA}/questions", {"version": page(person, USA)["version"], "questions": [ask(desk, dueAt=ist(90))]})
    do(person, first, "disposition", {"disposition": "Continue in ticket"})
    choice = next(t for t in look(person, first)["tasks"] if t["id"] == page(person, USA)["questions"][-1]["taskId"])
    body = {"continuedTaskId": choice["id"], "continuedTaskState": choice["state"], "continuedTaskAccepted": True, "continuationNote": "Same question"}
    assert do(person, first, "follow-up", {**body, "continuedTaskAccepted": False}, expect=422)["error"]
    assert do(person, first, "follow-up", {**body, "continuedTaskState": "old"}, expect=409)["error"]
    assert do(person, first, "follow-up", expect=422)["error"]
    do(person, first, "follow-up", body)
    view = look(person, first)
    assert not view["outstanding"] and desk.one("SELECT data FROM tasks WHERE id=:i", i=choice["id"])["data"]["dueAt"] == from_ms(ms(ANCHOR) + 86400000)


def test_a_completed_callback_accounts_for_the_missed_call(desk):  # C18
    person = desk.person("U2")
    first = ring(person)["id"]
    start(person, USA)
    link(person, first)
    do(person, first, "disposition", {"disposition": "No answer"})
    later(desk, 5)
    back = dial(person)["id"]
    talked(person, back)
    assert look(person, first)["callbacks"] == []
    do(person, back, "disposition", {"disposition": "Question answered"})
    assert [c["id"] for c in look(person, first)["callbacks"]] == [back]
    do(person, first, "follow-up", {"callbackCallId": back})
    assert not tasks(desk, first, status="open")


# ---- stops and corrections (MD-05) ----------------------------------------------------------

def test_a_wrong_number_stops_only_after_a_checked_reason(desk):  # C04
    person = desk.person("U2")
    call = ring(person)["id"]
    assert "verified reason" in do(person, call, "disposition", {**WRONG, "wrongNumberReason": ""}, expect=422)["error"]["message"]
    assert "should stop" in do(person, call, "disposition", {**WRONG, "confirmWrongNumber": False}, expect=422)["error"]["message"]
    assert "evidence" in do(person, call, "disposition", {"disposition": "No further contact requested"}, expect=422)["error"]["message"]
    do(person, call, "disposition", WRONG)
    assert [t["status"] for t in tasks(desk, call, step="callback")] == ["cancelled"]
    start(person, USA)
    assert "wrong-number" in dial(person, expect=422)["error"]["message"]
    later(desk, 60)
    body = {"version": look(person, call)["version"], "correctionReason": "The number is right"}
    assert "correction reason" in person.refused(f"/calls/{call}/correction", {**body, "correctionReason": " "}, status=422)
    replies = together([lambda: person.call("POST", f"/calls/{call}/correction", body)] * 4)  # C04: exercised more than once
    assert {r.status_code for r in replies} == {200}
    person.post(f"/calls/{call}/correction", body)
    restored = tasks(desk, call, step="callback", status="open")
    view = look(person, call)
    assert len(restored) == 1 and restored[0]["originalDueAt"] == from_ms(ms(ANCHOR) + 86400000) and view["wrongNumber"]["reason"] == "Confirmed wrong number"
    assert [h["action"] for h in view["history"]].count("Wrong number corrected") <= 1
    dial(person)


def test_a_customer_request_outlasts_a_correction(desk):  # MD-05
    person = desk.person("U2")
    wrong, asked = ring(person, 1)["id"], ring(person, 2)["id"]
    do(person, wrong, "disposition", WRONG)
    do(person, asked, "disposition", {"disposition": "No further contact requested", "note": "Said so on this call"})
    do(person, wrong, "correction", {"correctionReason": "The number is right"})
    assert not tasks(desk, wrong, step="callback", status="open")
    start(person, USA)
    assert "no-further-contact" in dial(person, expect=422)["error"]["message"]
    again = ring(person, 3)["id"]  # a later contact is recorded, but promises nothing
    assert not tasks(desk, again, step="callback", status="open") and "promising a callback" in do(person, again, "disposition", {"disposition": "Callback required"}, expect=422)["error"]["message"]


# ---- safety (MD-06, MD-07) ------------------------------------------------------------------

def test_a_safety_report_needs_a_ticket_and_the_right_manager(desk):  # M03.05
    person = desk.person("U2")
    call = ring(person)["id"]
    body = {"disposition": "Callback required", "note": "My child is bleeding after using the tap"}
    assert "link a ticket" in do(person, call, "disposition", body, expect=422)["error"]["message"]
    assert look(person, call)["disposition"] == "" and not look(person, call)["safetyReviewTaskId"]
    start(person, USA)
    link(person, call)
    do(person, call, "disposition", body)
    task = look(person, call)["safetyReviewTaskId"]
    assert desk.one("SELECT data FROM tasks WHERE id=:i", i=task)["data"]["ownerId"] == "U5" and stored(desk, USA)["priority"] == "High"
    note = page(person, USA)
    assert any(x["taskId"] == task and x["pending"] for x in note["triage"])
    person.refused(f"/tickets/{USA}/state", {"version": note["version"], "status": "Resolved", "note": "Done", "confirmed": True}, status=422)


def test_a_uk_manager_cannot_clear_a_usa_safety_call(desk):  # M03.05
    person = desk.person("U2")
    start(person, USA)
    call = dial(person)["id"]
    do(person, call, "events", {"outcome": "Agent answered"})
    do(person, call, "events", {"outcome": "Customer answered", "note": "She is bleeding"})
    task = look(person, call)["safetyReviewTaskId"]
    message = stored(desk, USA)["unreviewedContact"]["id"]
    decide = {"action": "escalation", "messageId": message, "decision": "Reviewed and cleared", "reason": "Checked with the customer", "confirmed": True}
    for user in ("U4", "U2", "U7"):
        manager = desk.person(user)
        reply = manager.refused(f"/tickets/{USA}/contact-decisions", {**decide, "version": page(manager, USA)["version"]}, status=422)
        assert "scope" in reply or "manager" in reply.lower(), (user, reply)
    assert desk.one("SELECT status FROM tasks WHERE id=:i", i=task)["status"] == "open"
    head = desk.person("U5")
    head.post(f"/tickets/{USA}/contact-decisions", {**decide, "version": page(head, USA)["version"]})
    assert stored(desk, USA)["unreviewedContact"]["escalation"]["reviewedBy"]


# ---- a year of calls -------------------------------------------------------------------------

def test_setup_looks_only_at_unfinished_calls(desk):
    person = desk.person("U2")
    done, waiting, lost = (ring(person, n, UNKNOWN)["id"] for n in (1, 2, 3))
    do(person, done, "disposition", WRONG)
    settled = lambda: {r["id"] for r in desk.rows("SELECT id FROM calls WHERE settled IS NOT NULL")}  # noqa: E731
    assert settled() == {done}
    do(person, lost, "disposition", {"disposition": "Callback required"})
    assert settled() == {done}
    pilot(desk, "U3", uk=False, handoverOutstanding=True, reason="Shift change")
    assert {r["id"]: r["agent_id"] for r in desk.rows("SELECT id,agent_id FROM calls")} == {done: "U2", waiting: "U3", lost: "U3"}
    do(desk.person("U3"), waiting, "disposition", {"disposition": "No answer"})
    assert settled() == {done}


def test_a_long_history_stays_quick(desk):
    import time
    person = desk.person("U2")
    first = ring(person, 1, UNKNOWN)["id"]
    do(person, first, "disposition", WRONG)
    with desk.engine.begin() as conn:
        conn.execute(sql("""INSERT INTO calls(id,data) SELECT 'CALL-DEMO-'||n, data||jsonb_build_object('id','CALL-DEMO-'||n,'callUuid','old-'||n) FROM calls, generate_series(100,12100) n WHERE id=:i"""), {"i": first})
    began = time.monotonic()
    page_one = person.get("/calls")
    assert page_one["total"] == 12002 and page_one["rows"][0]["id"] == "CALL-DEMO-12100" and len(page_one["rows"]) == 25
    pilot(desk, "U3", uk=False)
    assert time.monotonic() - began < 2  # both took more than seven seconds when every call was read


# ---- drafts, retries and storage ------------------------------------------------------------

def test_the_note_is_kept_for_its_author(desk):
    person = desk.person("U2")
    call = ring(person)["id"]
    assert person.call("PUT", f"/drafts/call/{call}", {"body": {"text": "My child is bleeding"}}).status_code == 200
    assert person.get(f"/drafts/call/{call}")["body"]["text"] == "My child is bleeding" and not desk.person("U3").get(f"/drafts/call/{call}")["body"]
    assert desk.person("U7").call("PUT", f"/drafts/call/{call}", {"body": {}}).status_code == 404 and person.call("GET", "/drafts/call/CALL-9").status_code == 404
    do(person, call, "disposition", {"disposition": "Callback required"})
    assert person.get(f"/drafts/call/{call}")["body"] is None


def test_a_lost_answer_is_not_a_second_action(desk):
    person = desk.person("U2")
    first = person.post("/calls/samples", {"sample": "Known USA customer", "outcome": "Missed"}, key="press")
    assert person.post("/calls/samples", {"sample": "Known USA customer", "outcome": "Missed"}, key="press")["id"] == first["id"]
    body = {"version": look(person, first["id"])["version"], "disposition": "Callback required"}
    for _ in range(3):
        person.post(f"/calls/{first['id']}/disposition", body, key="wrap")
    assert len(look(person, first["id"])["history"]) == 2 and desk.one("SELECT count(*) n FROM calls")["n"] == 1
    assert desk.one("SELECT count(*) n FROM audit_log WHERE action='call.disposition' AND outcome='committed'")["n"] == 1


def test_a_removed_agent_stops_at_once(desk):  # access is read again for every action
    person, call = desk.person("U2"), ring(desk.person("U2"))["id"]
    version = look(person, call)["version"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE user_roles SET valid_to=now() WHERE user_id='U2'"))
        conn.execute(sql("INSERT INTO user_roles(user_id,role_id,position) VALUES('U2','finance',0)"))
    assert person.call("POST", f"/calls/{call}/disposition", {"version": version, **WRONG}).status_code in (401, 403)
    assert not look(desk.person("U3"), call)["disposition"]


def test_nothing_offers_a_real_call(desk):  # simulation only
    person = desk.person("U2")
    call = ring(person)["id"]
    assert desk.one("SELECT data->>'simulated' s FROM calls WHERE id=:i", i=call)["s"] == "true"
    assert "tel:" not in str(look(person, call)) and "recording" not in str(look(person, call)).lower()
