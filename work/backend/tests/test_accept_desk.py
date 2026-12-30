"""Staff acceptance at the desk: M01 My work, M04 Customers, M05 New Query, M06 All Tickets and M08 Follow-ups.

One test for each row of the approved Staff-UAT list, with real accounts through the real API.
"""
import pytest

from phoenix.background import deadlines
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m01_my_work import notices
from test_m05_new_query import CARTRIDGE, COUNTS, MAYA, MODELS, POST, SIZES, body
from test_m06_tickets import events, ist, page, send, start, stored, update
from test_m08_followups import change, listed, two_questions

HOUR = 3600000
HOUSEHOLD = "household.demo@example.com"
VOMITING = "My child swallowed fragments from the filter and is vomiting."
MOULD = "My child was hospitalised. I found mould inside the filter."


def saved(desk, rows, who="U2", claim=True, **fields):
    """A contact recorded through New Query, and claimed unless told otherwise."""
    person = desk.person(who)
    ticket = person.post("/contacts", body(desk, rows, **{"childCategoryId": rows[0][0], **fields}))["id"]  # the form's own topic is the first question
    if claim:
        start(person, ticket)
    return person, ticket


def state(person, ticket, status, expect=200, **more):
    reply = send(person, "state", {"status": status, "note": f"{status} after checking with the customer", "confirmed": True, **more}, ticket, expect=expect)
    return reply["error"]["message"] if expect != 200 else reply


def open_tasks(desk, ticket):
    return [r["data"] for r in desk.rows("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'status'='open' ORDER BY seq", t=ticket)]


def asked(desk, ticket):
    return [r["data"] for r in desk.rows("SELECT data FROM questions WHERE ticket_id=:t ORDER BY seq", t=ticket)]


def by_phone(person, task, expect=200):
    now = person.get("/tasks/" + task)
    return person.post(f"/tasks/{task}/completion", {"version": now["version"], "outcome": "Answered by phone", "note": "Told the customer on the phone", "confirmed": True}, expect=expect)


def takeover(desk, action=None, by="U2"):
    """Rithika works on a call with two topics, Brinda asks for it, and someone may respond."""
    rithika, ticket = two_questions(desk)
    before = open_tasks(desk, ticket)
    send(desk.person("U3"), "handovers", {"action": "Request"}, ticket)
    if action:
        send(desk.person(by), "handovers", {"action": action}, ticket)
    return rithika, desk.person("U3"), ticket, before


def held_for_a_manager(desk, person, ticket, text):
    """The decision belongs to a named manager with a backup. Until then the agent cannot resolve, decide or record a customer outcome."""
    task = next(t for t in open_tasks(desk, ticket) if t["step"] == "email-escalation")
    assert (task["ownerId"], task["backupId"]) == ("U4", "U5")
    note = next(c for c in page(person, ticket)["contacts"] if text in c["text"])
    assert note["waiting"] and state(person, ticket, "Resolved", 422) == "Review the latest customer update before resolving or closing."
    spoken = {"action": "outcome", "messageId": note["id"], "channel": "Phone", "contactAt": ist(0), "reference": "CALLBACK-1", "confirmed": True}
    assert "manager" in send(person, "contact-decisions", spoken, ticket, expect=422)["error"]["message"]
    decision = {"action": "escalation", "messageId": note["id"], "decision": "Reviewed and cleared", "reason": "Spoke to the family", "confirmed": True}
    send(person, "contact-decisions", decision, ticket, expect=422)
    assert stored(desk, ticket)["status"] == "Open"
    return spoken, decision


# ---- M01 My work -----------------------------------------------------------------------------

def test_uat_d13_my_work_counts_agree(desk):
    """D13 · The My next actions card, the list it opens and the open tasks stored for that person are the same number.

    On screen: the card itself and the click from it to the list.
    """
    rithika, ticket = two_questions(desk)
    count = "SELECT count(*) n FROM tasks WHERE data->>'status'='open' AND data->>'ownerId'=:u"
    rithika.get("/tasks", q="missing reference")  # a search made earlier never narrows the card
    mine = rithika.get("/tasks", view="Mine")
    assert rithika.get("/work")["counts"]["Mine"] == mine["total"] == len(listed(rithika, view="Mine")) == desk.one(count, u="U2")["n"]
    assert {t["id"] for t in open_tasks(desk, ticket)} <= set(listed(rithika, view="Mine"))
    # The colleague whose takeover was refused gains no work.
    brinda = desk.person("U3")
    before = brinda.get("/work")["counts"]["Mine"]
    send(brinda, "handovers", {"action": "Request"}, ticket)
    send(rithika, "handovers", {"action": "Decline"}, ticket)
    assert brinda.get("/work")["counts"]["Mine"] == before == len(listed(brinda, view="Mine")) == desk.one(count, u="U3")["n"]
    assert rithika.get("/work")["counts"]["Mine"] == mine["total"]


def test_uat_h01_declined_takeover(desk):
    """H01 · A declined takeover tells the colleague who asked, and the first agent keeps the work and both tasks."""
    rithika, brinda, ticket, before = takeover(desk, "Decline")
    told = notices(brinda)[ticket]
    assert "Decline" in told["text"] and "Rithika" in told["text"] and told["worker"] == "Rithika"
    assert stored(desk, ticket)["workerId"] == "U2" and page(rithika, ticket)["handover"] is None
    assert open_tasks(desk, ticket) == before and len(before) == 2 and {t["ownerId"] for t in before} == {"U2"}
    send(brinda, "answers", {"questionIds": [ticket + "-Q1"], "answer": "x", "confirmed": True}, ticket, expect=403)


def test_uat_h02_withdrawn_takeover(desk):
    """H02 · The first agent, away at the time, later sees that the takeover was withdrawn and is still responsible."""
    rithika, brinda, ticket, before = takeover(desk, "Withdraw", by="U3")
    told = notices(rithika)[ticket]
    assert "Withdraw" in told["text"] and "Brinda" in told["text"] and ticket not in notices(brinda)
    assert stored(desk, ticket)["workerId"] == "U2" and page(rithika, ticket)["handover"] is None and page(rithika, ticket)["mine"]
    assert open_tasks(desk, ticket) == before
    send(rithika, "handovers", {"action": "Accept"}, ticket, expect=422)  # nothing is left to accept


# ---- M04 Customers ---------------------------------------------------------------------------

def test_uat_d04_household_switch(desk):
    """D04 · People who share an address are offered separately, and nothing typed for one of them reaches the other.

    On screen: the order and questions of the first person clear when another person is chosen.
    """
    rithika = desk.person("U2")
    people = [c["id"] for c in rithika.get("/customers/match", value=HOUSEHOLD, code="auto")["matches"]]
    assert len(people) >= 2 and len(set(people)) == len(people)
    first, second = people[:2]
    _, ticket = saved(desk, [(SIZES, "Answered")], claim=False, customer=first, order="FAMILY-TEST-1")
    offer = rithika.get("/intake/" + second)
    assert offer["customer"]["id"] == second and "FAMILY-TEST-1" not in str(offer)
    assert "FAMILY-TEST-1" in str(rithika.get("/intake/" + first)["tickets"])
    _, other = saved(desk, [(MODELS, "Follow-up")], claim=False, customer=second)
    kept = stored(desk, other)
    assert kept["customerId"] == second and not kept["order"] and [q["categoryId"] for q in asked(desk, other)] == [MODELS]
    # Even deliberately, the second person's question cannot join the first person's conversation.
    start(rithika, ticket)
    assert "same customer" in rithika.refused("/contacts", body(desk, customer=second, relatedId=ticket, relatedVersion=page(rithika, ticket)["version"]), 422)


def test_uat_d07_french_number_both_ways(desk):
    """D07 · The local and the international form of a French number find the one person, with their earlier ticket."""
    rithika = desk.person("U2")
    assert rithika.get("/customers/match", value="+33 (0)6 31 25 07 93", code="auto")["matches"] == []
    camille = rithika.post("/customers", {"name": "Camille Sample", "phone": "+33 (0)6 31 25 07 93", "country": "France"})["id"]
    _, ticket = saved(desk, [(SIZES, "Answered")], claim=False, customer=camille, order="CAMILLE-1")
    for value, code in (("06 31 25 07 93", "33"), ("0033 6 31 25 07 93", "33"), ("0033 6 31 25 07 93", "auto")):
        assert [c["id"] for c in rithika.get("/customers/match", value=value, code=code)["matches"]] == [camille], (value, code)
    assert [t["id"] for t in rithika.get("/intake/" + camille)["tickets"]] == [ticket]
    # Someone else on the same number starts without Camille's ticket or order.
    twin = rithika.post("/customers", {"name": "Louis Sample", "phone": "0033631250793", "country": "France", "differentPerson": True})["id"]
    assert rithika.get("/intake/" + twin)["tickets"] == [] and "CAMILLE-1" not in str(rithika.get("/intake/" + twin))


def test_uat_d08_country_code_twice(desk):
    """D08 · A number pasted with its country code finds Maya and the past tickets, with or without +44 chosen, and no second record is made."""
    rithika, past = desk.person("U2"), None
    for code in ("auto", "44"):
        found = rithika.get("/customers/match", value="447700900001", code=code)
        assert found["valid"] and [(c["id"], c["name"]) for c in found["matches"]] == [(MAYA, "Maya Rao")]
        past = len(rithika.get("/intake/" + MAYA)["tickets"])
        assert past and found["matches"][0]["history"] == past
    before = desk.one("SELECT count(*) n FROM customers")["n"]
    assert "Existing customer found: Maya Rao" in rithika.refused("/customers", {"name": "Maya R", "phone": "+447700900001", "country": "United Kingdom"}, 422)
    assert desk.one("SELECT count(*) n FROM customers")["n"] == before
    _, ticket = saved(desk, [(SIZES, "Answered")], claim=False, order="MAYA-ONLY-1")
    for other in ("CUS-520", "CUS-521"):
        assert "MAYA-ONLY-1" not in str(rithika.get("/intake/" + other)) and ticket not in str(rithika.get("/intake/" + other))


def test_uat_d09_history_import_twice(desk):
    """D09 · Importing the same history twice leaves one ticket with its original date, and one batch."""
    ramesh = desk.person("U1")
    assert ramesh.post("/customers/import")["imported"] is True
    first = stored(desk, "LEGACY-901")
    desk.at(from_ms(ms(ANCHOR) + 2 * HOUR))
    assert ramesh.post("/customers/import")["imported"] is False
    assert stored(desk, "LEGACY-901") == first and ms(first["created"]) == ms("2026-08-12T10:00:00+05:30")
    assert [t["id"] for t in ramesh.get("/search", q="UK-LEGACY-901")["tickets"]] == ["LEGACY-901"] == [t["id"] for t in ramesh.get("/tickets", q="UK-LEGACY-901")["rows"]]
    assert desk.one("SELECT count(*) n FROM import_batches")["n"] == 1
    holder = first["customerId"]
    assert all("LEGACY-901" not in str(ramesh.get("/intake/" + c)) for c in ("CUS-520", "CUS-521") if c != holder)


# ---- M05 New Query ---------------------------------------------------------------------------

@pytest.mark.parametrize("pending", [False, True])
def test_uat_a18_swallowed_fragments_by_phone(desk, pending):
    """A18 · An answered product question does not close a report of a child being ill: a manager must decide first."""
    rows = [(CARTRIDGE, "Answered"), *([(SIZES, "Follow-up")] if pending else [])]
    rithika, ticket = saved(desk, rows, description=VOMITING)
    assert asked(desk, ticket)[0]["status"] == "Answered" and stored(desk, ticket)["status"] == "Open"
    held_for_a_manager(desk, rithika, ticket, VOMITING)


@pytest.mark.parametrize("pending", [False, True])
def test_uat_a19_sick_after_use_in_chat(desk, pending):
    """A19 · The same rule for a chat: "I became sick" waits for a manager even though the question was answered."""
    text = "I became sick after using this cartridge."
    rows = [(CARTRIDGE, "Answered"), *([(SIZES, "Follow-up")] if pending else [])]
    rithika, ticket = saved(desk, rows, channelId="QUE-2", description=text)
    assert stored(desk, ticket)["channel"] == "Chat" and stored(desk, ticket)["status"] == "Open"
    held_for_a_manager(desk, rithika, ticket, text)


def test_uat_d01_four_topics_three_answered(desk):
    """D01 · One call with four topics leaves one open task, and it cannot be closed before the last answer."""
    before = desk.one(COUNTS)
    rithika, ticket = saved(desk, [(SIZES, "Answered"), (MODELS, "Answered"), (CARTRIDGE, "Answered"), (POST, "Follow-up")])
    after = desk.one(COUNTS)
    assert (after["t"] - before["t"], after["q"] - before["q"], after["k"] - before["k"]) == (1, 4, 1)
    assert [(q["categoryId"], q["status"], q["immediate"]) for q in asked(desk, ticket)] == [(SIZES, "Answered", True), (MODELS, "Answered", True), (CARTRIDGE, "Answered", True), (POST, "Follow-up", False)]
    assert "outstanding" in state(rithika, ticket, "Resolved", 422) and state(rithika, ticket, "Closed", 422)
    task, = open_tasks(desk, ticket)
    by_phone(rithika, task["id"])
    assert open_tasks(desk, ticket) == [] and asked(desk, ticket)[3]["status"] == "Answered" and not asked(desk, ticket)[3]["immediate"]
    state(rithika, ticket, "Resolved")
    state(rithika, ticket, "Closed")
    assert stored(desk, ticket)["status"] == "Closed"


def test_uat_d02_answered_email_needs_its_reference(desk):
    """D02 · An email marked as answered is refused without a traceable reply, and keeps the reference once it has one."""
    rithika, before = desk.person("U2"), desk.one(COUNTS)
    entry = body(desk, [(SIZES, "Answered")], channelId="QUE-1")
    assert "reply reference" in rithika.refused("/contacts", entry, 422)
    assert "reply reference" in rithika.refused("/contacts", {**entry, "proof": {"channel": "Email", "at": ist(0), "reference": "  "}}, 422)
    assert desk.one(COUNTS) == before
    # One answer still pending keeps the ticket open.
    part = rithika.post("/contacts", {**body(desk, [(SIZES, "Answered"), (MODELS, "Follow-up")], channelId="QUE-1"), "proof": {"channel": "Email", "at": ist(0), "reference": "MAIL-114"}})["id"]
    start(rithika, part)
    assert "outstanding" in state(rithika, part, "Resolved", 422)
    _, ticket = saved(desk, [(SIZES, "Answered")], channelId="QUE-1", order="MAIL-ORDER", proof={"channel": "Email", "at": ist(0), "reference": "MAIL-115"})
    state(rithika, ticket, "Resolved")
    state(rithika, ticket, "Closed")
    assert stored(desk, ticket)["status"] == "Closed" and "MAIL-115" in str(asked(desk, ticket)[0]["history"]) and "MAIL-115" in str(page(rithika, ticket)["questions"][0])


def test_uat_d03_serious_report_is_held(desk):
    """D03 · A child in hospital and mould in the filter are held for the country manager, then closed only after the decision and the customer outcome."""
    rithika, ticket = saved(desk, [(SIZES, "Answered")], description=MOULD)
    spoken, decision = held_for_a_manager(desk, rithika, ticket, MOULD)
    send(desk.person("U4"), "contact-decisions", {**decision, "decision": "Escalation action completed"}, ticket)
    assert state(rithika, ticket, "Resolved", 422)  # the decision alone is not contact with the customer
    send(rithika, "contact-decisions", spoken, ticket)
    state(rithika, ticket, "Resolved")
    state(rithika, ticket, "Closed")
    review = desk.one("SELECT data FROM tasks WHERE ticket_id=:t AND data->>'step'='email-escalation'", t=ticket)["data"]
    assert review["status"] == "completed" and review["safetyReview"]["reviewedBy"] == "U4" and stored(desk, ticket)["status"] == "Closed"


def test_uat_d05_past_ticket_and_back(desk):
    """D05 · Looking at an old ticket in the middle of a new query brings back the same channel, order, topics and answers.

    On screen: the form filled in again exactly as it was left.
    """
    rithika = desk.person("U2")
    entry = body(desk, [(SIZES, "Answered"), (CARTRIDGE, "Follow-up")], channelId="QUE-2", order="CHAT-1")
    draft = {**entry, "lookup": "maya.demo@example.com", "step": 2, "boundId": MAYA, "rev": 1, "key": "entry-1"}
    rithika.call("PUT", "/drafts/contact/new", {"body": draft}, expect=200)
    past = rithika.get("/intake/" + MAYA)["tickets"][0]["id"]
    assert page(rithika, past)["customerId"] == MAYA
    assert rithika.get("/drafts/contact/new")["body"] == draft
    ticket = rithika.post("/contacts", entry, key="entry-1")["id"]
    kept = stored(desk, ticket)
    assert (kept["customerId"], kept["channel"], kept["order"]) == (MAYA, "Chat", "CHAT-1")
    assert [(q["categoryId"], q["status"], q["immediate"]) for q in asked(desk, ticket)] == [(SIZES, "Answered", True), (CARTRIDGE, "Follow-up", False)]
    start(rithika, ticket)
    assert "outstanding" in state(rithika, ticket, "Resolved", 422)


def test_uat_d06_received_tomorrow(desk):
    """D06 · A contact cannot have arrived tomorrow. It is refused and no ticket is made."""
    before = desk.one(COUNTS)
    assert desk.person("U2").refused("/contacts", body(desk, [(CARTRIDGE, "Answered")], received=ist(24)), 422) == "Received time cannot be in the future."
    assert desk.one(COUNTS) == before


def test_uat_d12_five_days_late(desk):
    """D12 · A call entered five days late keeps the deadline counted from the customer's call, is overdue at once, and keeps its first miss.

    The case was due 72 hours after receipt, so it is 48 hours overdue. The new promise is a separate recovery time.
    """
    rithika = desk.person("U2")
    alerted = len(rithika.get("/reminders")["rows"])
    done = rithika.post("/contacts", body(desk, received=ist(-120)))
    ticket, now, received = done["id"], ms(ANCHOR), ms(ANCHOR) - 120 * HOUR
    kept, (question,), (task,) = stored(desk, ticket), asked(desk, ticket), open_tasks(desk, ticket)
    assert done["overdue"] and ms(kept["received"]) == received and ms(kept["resolutionDue"]) == received + 72 * HOUR
    assert ms(question["questionDueAt"]) == received + 144 * HOUR == ms(task["recoveryDueAt"])
    assert ms(task["dueAt"]) == ms(task["firstMissedAt"]) == ms(kept["resolutionDue"]) and now - ms(task["dueAt"]) == 48 * HOUR
    assert task["ownerId"] == task["ownerAtFirstMiss"] == "U2"
    row = next(t for t in page(rithika, ticket)["tasks"])
    assert row["overdue"] and row["minutesLate"] == 48 * 60 and task["id"] in listed(rithika, view="Overdue")
    # The owner and the managers of that market are really alerted, once each.
    assert task["id"] in [r["id"] for r in rithika.get("/reminders")["rows"]] and len(rithika.get("/reminders")["rows"]) == alerted + 1
    assert desk.rows("SELECT 1 FROM reminder_alerts WHERE task_id=:t", t=task["id"]) == []
    for who in ("U2", "U4"):
        desk.person(who).post("/reminders/alerts")
    assert {r["user_id"] for r in desk.rows("SELECT user_id FROM reminder_alerts WHERE task_id=:t", t=task["id"])} == {"U2", "U4"}
    assert rithika.post("/reminders/alerts")["alerts"] == 0
    # A later promise, and another owner, never remove the first miss.
    change(rithika, task["id"], ownerId="U3", dueAt=ist(30))
    deadlines.mark_missed_deadlines()
    later, = open_tasks(desk, ticket)
    assert (later["firstMissedAt"], later["ownerAtFirstMiss"], later["dueAt"], later["originalDueAt"]) == (task["firstMissedAt"], "U2", task["dueAt"], task["originalDueAt"])
    assert later["ownerId"] == "U3" and ms(later["recoveryDueAt"]) == now + 30 * HOUR and stored(desk, ticket)["resolutionDue"] == kept["resolutionDue"]
    assert sum(h["action"] == "Deadline missed" for h in later["history"]) == 1
    # A promise earlier than the case deadline is the one that counts, and only an eligible person may hold it.
    _, soon = saved(desk, [(MODELS, "Follow-up", {"dueAt": ist(2)})], claim=False)
    first, = open_tasks(desk, soon)
    assert ms(first["dueAt"]) == now + 2 * HOUR < ms(stored(desk, soon)["resolutionDue"]) and not first["firstMissedAt"]
    rithika.refused("/contacts", body(desk, [(POST, "Follow-up", {"ownerId": "U7"})], received=ist(-120)), 422)
    start(rithika, soon)
    assert "outstanding" in state(rithika, soon, "Resolved", 422)


# ---- M06 All Tickets -------------------------------------------------------------------------

def cannot_be_taken_silently(person, ticket):
    assert "is working on this ticket" in send(person, "work", {"start": True}, ticket, expect=409)["error"]["message"]
    assert send(person, "activity", update(text="Quiet note"), ticket, expect=409)["error"]["code"] == "takeover"


def test_uat_d10_two_orders_one_conversation(desk):
    """D10 · Two orders from one conversation close separately and keep their own order numbers and one shared conversation."""
    rithika, first = saved(desk, [(SIZES, "Answered")], order="FIRST-ORDER")
    offer = rithika.get("/intake/" + MAYA, linked=first)["linked"]
    second = rithika.post("/contacts", body(desk, [(MODELS, "Follow-up")], order="SECOND-ORDER", relatedId=first, relatedVersion=offer["version"]))["id"]
    cannot_be_taken_silently(desk.person("U3"), first)
    state(rithika, first, "Resolved")
    state(rithika, first, "Closed")
    a, b = stored(desk, first), stored(desk, second)
    assert (a["status"], a["order"], b["status"], b["order"]) == ("Closed", "FIRST-ORDER", "Open", "SECOND-ORDER")
    assert a["contactId"] == b["contactId"] == first
    assert [q["status"] for q in asked(desk, second)] == ["Follow-up"] and len(open_tasks(desk, second)) == 1
    assert second in str(page(rithika, first)["related"])


def test_uat_d11_closing_a_colleagues_case(desk):
    """D11 · A second agent cannot close a resolved case without confirming the review; with it, the handover is on record."""
    rithika, ticket = saved(desk, [(SIZES, "Answered")])
    brinda = desk.person("U3")
    cannot_be_taken_silently(brinda, ticket)
    state(rithika, ticket, "Resolved")
    assert "claim closure" in state(brinda, ticket, "Closed", 422)
    assert stored(desk, ticket)["status"] == "Resolved"
    state(brinda, ticket, "Closed", takeClosure=True)
    assert stored(desk, ticket)["status"] == "Closed"
    log = [e for e in events(desk, ticket) if e["actor"] == "Brinda"]
    assert any(e["type"] == "Closure handover" for e in log) and any(e["text"].startswith("Closed:") for e in log)


def test_uat_d16_reopened_case(desk):
    """D16 · Reopening keeps the earlier resolution, clears the current one and gives someone one new task."""
    rithika, ticket = saved(desk, [(SIZES, "Answered")])
    cannot_be_taken_silently(desk.person("U3"), ticket)
    state(rithika, ticket, "Resolved")
    state(rithika, ticket, "Closed")
    before = stored(desk, ticket)
    assert before["resolvedAt"] and open_tasks(desk, ticket) == []
    desk.at(from_ms(ms(ANCHOR) + HOUR))
    ramesh = desk.person("U1")
    assert send(ramesh, "state", {"status": "Open", "note": " "}, ticket, expect=422)
    send(ramesh, "state", {"status": "Open", "note": "The customer called again"}, ticket)
    now = stored(desk, ticket)
    assert now["status"] == "Open" and not now["resolvedAt"] and before["resolvedAt"] in str(now["previousResolutions"])
    assert [t["title"] for t in open_tasks(desk, ticket)] == ["Review reopened customer issue"]
    log = [e["text"] for e in events(desk, ticket)]
    assert any(t.startswith("Resolved:") for t in log) and any(t.startswith("Closed:") for t in log) and any("The customer called again" in t for t in log)


def test_uat_h03_reply_during_a_takeover(desk):
    """H03 · A customer reply recorded while a takeover waits is there for the new worker, and no deadline moves."""
    rithika, brinda, ticket, before = takeover(desk)
    text = "Please confirm delivery to a different address"
    send(brinda, "activity", update("Customer reply received", text), ticket)
    assert stored(desk, ticket)["workerId"] == "U2"  # recording a reply takes nothing over
    cannot_be_taken_silently(brinda, ticket)
    send(rithika, "handovers", {"action": "Accept"}, ticket)
    assert stored(desk, ticket)["workerId"] == "U3"
    assert any(e["type"] == "Customer reply received" and e["text"] == text for e in page(brinda, ticket)["events"])
    assert any(text in c["text"] and c["mayAnswer"] for c in page(brinda, ticket)["contacts"])
    after = {t["id"]: t for t in open_tasks(desk, ticket)}
    assert [(after[t["id"]]["dueAt"], after[t["id"]]["originalDueAt"], after[t["id"]]["ownerId"]) for t in before] == [(t["dueAt"], t["originalDueAt"], t["ownerId"]) for t in before]


def test_uat_h06_reply_dated_1999(desk):
    """H06 · A reply dated before the ticket is stopped with two ways on: correct the date, or record a real earlier contact with its reason.

    Both times, the writer and the evidence are kept; the deadlines and the owner stay. A future time is refused.
    On screen: the two choices offered beside the warning.
    """
    rithika, ticket = two_questions(desk)
    before, tasks, count = stored(desk, ticket), open_tasks(desk, ticket), len(events(desk, ticket))
    text, wrong = "Please deliver tomorrow", "1999-01-01T00:00"
    assert page(rithika, ticket)["now"] == ist(0)  # what the form starts with
    entry = {"kind": "Customer reply received", "text": text, "at": wrong}
    warning = send(rithika, "activity", entry, ticket, expect=422)["error"]["message"]
    assert "Correct the date" in warning and "Record earlier contact" in warning
    assert send(rithika, "activity", {**entry, "earlier": True}, ticket, expect=422)  # the historical path needs a reason
    assert send(rithika, "activity", {**entry, "earlier": True, "historicalReason": "Earlier email"}, ticket, expect=422)  # and evidence
    assert send(rithika, "activity", {**entry, "at": ist(24 * 365)}, ticket, expect=422)
    assert send(rithika, "activity", {**entry, "at": ist(24), "earlier": True, "historicalReason": "Earlier email", "historicalReference": "MAIL-1"}, ticket, expect=422)
    assert stored(desk, ticket) == before and len(events(desk, ticket)) == count
    logged = lambda: [r["data"] for r in desk.rows("SELECT data FROM ticket_events WHERE ticket_id=:t ORDER BY seq", t=ticket) if r["data"]["type"] == "Customer reply received"]  # noqa: E731
    desk.at(from_ms(ms(ANCHOR) + 2 * HOUR))
    send(rithika, "activity", {**entry, "at": ist(1), "correctedFrom": wrong}, ticket)
    fixed, = logged()
    assert (ms(fixed["at"]), ms(fixed["recordedAt"]), fixed["actorId"]) == (ms(ANCHOR) + HOUR, ms(ANCHOR) + 2 * HOUR, "U2") and ms(fixed["correctedFrom"]) == ms(wrong + "+05:30")
    assert not fixed.get("historicalReason")
    send(rithika, "activity", {**entry, "text": "Asked about delivery last week", "at": ist(-170), "earlier": True, "historicalReason": "Earlier email", "historicalReference": "MAIL-3421"}, ticket)
    old = logged()[-1]
    assert (ms(old["at"]), ms(old["recordedAt"]), old["actorId"], old["historicalReason"], old["historicalReference"]) == (ms(ANCHOR) - 170 * HOUR, ms(ANCHOR) + 2 * HOUR, "U2", "Earlier email", "MAIL-3421")
    after = stored(desk, ticket)
    assert (after["resolutionDue"], after["received"], after["ownerId"]) == (before["resolutionDue"], before["received"], before["ownerId"])
    assert [t for t in open_tasks(desk, ticket) if t["step"] == "followup"] == tasks
    cannot_be_taken_silently(desk.person("U3"), ticket)


def test_uat_h07_reply_dated_2099(desk):
    """H07 · A customer update dated in the future is refused and not logged."""
    rithika, ticket = two_questions(desk)
    before, count = stored(desk, ticket), len(events(desk, ticket))
    assert "up to now" in send(rithika, "activity", {"kind": "Customer reply received", "text": "Please call after six", "at": "2099-01-01T00:00"}, ticket, expect=422)["error"]["message"]
    assert stored(desk, ticket) == before and len(events(desk, ticket)) == count and "Please call after six" not in str(page(rithika, ticket))
    cannot_be_taken_silently(desk.person("U3"), ticket)


# ---- M08 Follow-ups --------------------------------------------------------------------------

def test_uat_d14_one_of_two_answers(desk):
    """D14 · Answering the first question leaves the second one open, and the case cannot be resolved."""
    rithika, ticket = two_questions(desk)
    one, two = open_tasks(desk, ticket)
    send(rithika, "answers", {"questionIds": [ticket + "-Q1"], "answer": "Answered only the size question", "confirmed": True}, ticket)
    assert [(q["id"], q["status"]) for q in asked(desk, ticket)] == [(ticket + "-Q1", "Answered"), (ticket + "-Q2", "Follow-up")]
    assert open_tasks(desk, ticket) == [two] and one["id"] in listed(rithika, view="History", q=ticket) and two["id"] in listed(rithika, q=ticket)
    assert "outstanding" in state(rithika, ticket, "Resolved", 422) and stored(desk, ticket)["status"] == "Open"


def test_uat_d15_search_for_question_two(desk):
    """D15 · The ID of the second question finds only its own answer task."""
    rithika, ticket = two_questions(desk)
    found = rithika.get("/tasks", q=ticket + "-Q2")
    row, = found["rows"]
    assert found["total"] == 1 and row["sourceId"] == ticket + "-Q2" and row["title"] == "Answer Q2 · Available models"
    # With the first answer given, the second one is still found.
    send(rithika, "answers", {"questionIds": [ticket + "-Q1"], "answer": "Sizes confirmed", "confirmed": True}, ticket)
    assert listed(rithika, q=ticket + "-Q2") == [row["id"]] and listed(rithika, q=ticket + "-Q1") == []


def test_uat_h04_no_third_follow_up(desk):
    """H04 · While a takeover waits, the colleague who asked cannot add a promise. The two tasks stay as they were."""
    rithika, brinda, ticket, before = takeover(desk)
    promise = {"title": "Contact customer", "ownerId": "U3", "dueAt": ist(30)}
    refused = send(brinda, "follow-ups", promise, ticket, expect=422)
    assert "pending takeover" in refused["error"]["message"]
    assert open_tasks(desk, ticket) == before and len(before) == 2
    send(rithika, "answers", {"questionIds": [ticket + "-Q1"], "answer": "Sizes confirmed", "confirmed": True}, ticket)
    assert open_tasks(desk, ticket) == before[1:]


def test_uat_h05_new_worker_answers_both(desk):
    """H05 · After an accepted takeover the answers carry the new worker, and the tasks keep their original owner."""
    rithika, brinda, ticket, before = takeover(desk, "Accept")
    send(brinda, "answers", {"questionIds": [ticket + "-Q1", ticket + "-Q2"], "answer": "Confirmed sizes and models on callback.", "confirmed": True}, ticket)
    assert [(q["status"], q["answeredById"]) for q in asked(desk, ticket)] == [("Answered", "U3")] * 2
    done = [desk.one("SELECT data FROM tasks WHERE id=:i", i=t["id"])["data"] for t in before]
    assert [(t["ownerId"], t["status"]) for t in done] == [("U2", "completed")] * 2 and open_tasks(desk, ticket) == []
    assert all(t["history"][-1]["actorId"] == "U3" for t in done)
