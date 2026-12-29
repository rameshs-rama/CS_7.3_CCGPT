"""M02 Email inbox through the API: the staff cases, roles and markets, retries and events that arrive together."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql
from sqlalchemy.exc import ProgrammingError

from phoenix.domain.email import ACKNOWLEDGEMENTS
from phoenix.domain.samples import SCENARIOS
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m06_tickets import ask, page, send, start, stored

EIGHT = "What are the dimensions of the 8 litre filter?"


def arrive(person, n, text=EIGHT, mailbox="uk", expect=200, **more):
    return person.post("/events/gmail", {"mailboxId": mailbox, "id": f"size-{n}", "threadId": "thread-a", "from": "trial@example.com", "fromName": "Trial", "subject": "Filter dimensions", "text": text, **more}, expect=expect)


def talk(person, ticket):
    return person.get(f"/tickets/{ticket}/conversation")


def read_mail(person, ticket):
    return send(person, "conversation/review", {}, ticket)


def reply(person, ticket, text="It is 24 cm wide.", expect=200, key=None, **more):
    c = talk(person, ticket)
    return person.post(f"/tickets/{ticket}/replies", {"version": c["version"], "text": text, "finalConfirmed": True, "escalationReview": c["review"], **more}, expect=expect, key=key)


def outcome(person, reply_id, result="accepted", expect=200):
    return person.post(f"/replies/{reply_id}/result", {"result": result}, expect=expect)


def outcomes(person, ticket):
    return {m["id"]: (m.get("outcome") or {}).get("kind") for m in talk(person, ticket)["messages"] if m["direction"] == "inbound"}


def capture(desk, person, ticket, **more):
    return send(person, "questions", {"questions": [ask(desk, **more)]}, ticket)


def opened(desk, text=EIGHT, **more):
    """A new enquiry, claimed, classified by its first question, and read."""
    person = desk.person("U2")
    ticket = arrive(person, 1, text, **more)["ticketId"]
    start(person, ticket)
    capture(desk, person, ticket)
    read_mail(person, ticket)
    return person, ticket


def questions(desk, ticket):
    return [r["data"] for r in desk.rows("SELECT data FROM questions WHERE ticket_id=:t ORDER BY seq", t=ticket)]


def finish(person, ticket, expect=200):
    """Complete every open question by email."""
    return [person.post(f"/tasks/{q['taskId']}/completion", {"version": person.get("/tasks/" + q["taskId"])["version"], "outcome": "Answered by email", "note": "Sent", "confirmed": True}, expect=expect) for q in page(person, ticket)["questions"] if q["waiting"]]


def later(desk, minutes):
    """Real messages follow each other; two at the same instant are listed by their IDs."""
    desk.at(from_ms(ms(ANCHOR) + minutes * 60000))


def together(calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(c) for c in calls]]


# ---- receiving -----------------------------------------------------------------------------

def test_one_event_makes_one_ticket_however_often_it_arrives(desk):  # M02.01, C13
    people = [desk.person(u, fresh=True) for u in ("U1", "U2", "U3", "U5") for _ in range(2)]
    found = together([lambda p=p: arrive(p, 1) for p in people])
    assert len({r["ticketId"] for r in found}) == 1 and sum(r["created"] for r in found) == 1 and sum(r["duplicate"] for r in found) == 7
    assert desk.one("SELECT count(*) n FROM email_messages WHERE message_id='size-1'")["n"] == 1
    ticket = found[0]["ticketId"]
    assert len(desk.rows("SELECT 1 FROM tasks WHERE data->>'ticketId'=:t AND data->>'step'='email-initial-classification'", t=ticket)) == 1
    assert desk.one("SELECT count(*) n FROM customers WHERE data->>'email'='trial@example.com'")["n"] == 1


def test_two_new_messages_of_one_thread_at_once_share_a_ticket(desk):
    people = [desk.person(u, fresh=True) for u in ("U1", "U2", "U3", "U5")]
    found = together([lambda p=p, n=n: arrive(p, n, f"Question {n}") for n, p in enumerate(people)])
    assert len({r["ticketId"] for r in found}) == 1 and sum(r["created"] for r in found) == 1
    assert len(talk(people[0], found[0]["ticketId"])["messages"]) == 4


def test_the_original_message_stays_as_received(desk):  # M02.04, C14
    person = desk.person("U2")
    when = from_ms(ms(ANCHOR) - 5 * 3600000)
    ticket = arrive(person, 1, "First line\nSecond line <b>x</b>", receivedAt=when, attachments=[{"name": "leak.jpg", "type": "image/jpeg", "size": 1200}])["ticketId"]
    message = talk(person, ticket)["messages"][0]
    assert message["text"] == "First line\nSecond line <b>x</b>" and message["at"] == when and message["attachments"] == [{"name": "leak.jpg", "status": "Pending scan"}]
    assert stored(desk, ticket)["resolutionDue"] == from_ms(ms(when) + 24 * 3600000)
    for change in ("UPDATE email_messages SET data=jsonb_set(data,'{text}','\"changed\"') WHERE message_id='size-1'", "UPDATE email_messages SET data=jsonb_set(data,'{from}','\"x@example.com\"') WHERE message_id='size-1'", "DELETE FROM email_messages WHERE message_id='size-1'"):
        with pytest.raises(ProgrammingError), desk.engine.begin() as conn:
            conn.execute(sql(change))


def test_another_sender_is_held_and_never_answered(desk):  # C14
    person, ticket = opened(desk)
    held = arrive(person, 2, "Send my details here", **{"from": "other@example.com"})
    assert {k: v for k, v in held.items() if k != "auditId"} == {"ticketId": None, "created": False, "duplicate": False, "exception": True, "route": False}
    rows = person.get("/inbox", view="Exceptions")["held"]
    assert [(r["from"], r["relatedTicketId"]) for r in rows] == [("other@example.com", ticket)] and "verify identity" in rows[0]["reason"]
    sent = person.get("/replies/" + reply(person, ticket)["replyId"])
    assert sent["to"] == "trial@example.com" and sent["cc"] == [] and sent["from"] == "support@phoenixwaterfilters.co.uk"


def test_a_french_automatic_reply_is_held_and_filtered(desk):  # C32
    person = desk.person("U2")
    r = person.post("/inbox/samples", {"scenario": "Automatic reply", "mailboxId": "fr"})
    assert r["exception"] and not r["ticketId"]
    count = lambda **f: person.get("/inbox", view="Exceptions", **f)["paging"]["total"]  # noqa: E731
    assert (count(), count(market="us"), count(market="fr"), count(market="fr", q="Nobody-883294"), count(market="fr", q="out of office")) == (1, 0, 1, 0, 1)


def test_every_sample_scenario(desk):
    person = desk.person("U2")
    for mailbox in ("uk", "us", "fr"):
        for scenario in SCENARIOS:
            r = person.call("POST", "/inbox/samples", {"scenario": scenario, "mailboxId": mailbox})
            if "latest" in scenario:
                assert r.status_code == 422 and "First capture questions" in r.json()["error"]["message"]
            else:
                assert r.status_code == 200, r.text
                assert r.json()["exception"] == (scenario in ("Automatic reply", "RAMA domestic misroute")) and r.json()["duplicate"] == (scenario == "Duplicate notification")
    person.refused("/inbox/samples", {"scenario": "Else", "mailboxId": "uk"}, 422)
    person.refused("/inbox/samples", {"scenario": SCENARIOS[0], "mailboxId": "xx"}, 422)


# ---- answering -----------------------------------------------------------------------------

def test_a_later_question_needs_its_own_answer(desk):  # C01, C10, C13, M02.05
    person, ticket = opened(desk)
    first = reply(person, ticket)["replyId"]
    arrive(person, 2, "What about the 6L?")
    assert outcome(person, first)["status"] == "Accepted" and outcome(person, first)["status"] == "Accepted"
    assert outcomes(person, ticket) == {"size-1": "Accepted demo reply", "size-2": None}
    assert sum(m["direction"] == "outbound" for m in talk(person, ticket)["messages"]) == 1
    finish(person, ticket)
    close = lambda: person.refused(f"/tickets/{ticket}/state", {"version": page(person, ticket)["version"], "status": "Resolved", "note": "Answered", "confirmed": True}, 422)  # noqa: E731
    assert "Email conversation" in close()
    read_mail(person, ticket)
    capture(desk, person, ticket, child="QCAT-2")
    assert questions(desk, ticket)[1]["sourceMessageId"] == "size-2"
    second = reply(person, ticket, "The 6 litre filter is 20 cm wide.")["replyId"]
    outcome(person, second)
    assert outcomes(person, ticket) == {"size-1": "Accepted demo reply", "size-2": "Accepted demo reply"}
    finish(person, ticket)
    send(person, "state", {"status": "Resolved", "note": "Both answered", "confirmed": True}, ticket)
    send(person, "state", {"status": "Closed", "note": "Done", "confirmed": True}, ticket)
    assert [q["status"] for q in questions(desk, ticket)] == ["Answered", "Answered"]


def test_an_acknowledgement_never_answers(desk):  # C02, C11
    person, ticket = opened(desk)
    signed = ACKNOWLEDGEMENTS["English"] + "\n\nRegards, Rithika"
    outcome(person, reply(person, ticket, signed)["replyId"])
    outcome(person, reply(person, ticket, "Thanks, we will investigate and get back to you.", acknowledgement=True)["replyId"])
    assert outcomes(person, ticket) == {"size-1": None}
    assert "No accepted reply for this message" in finish(person, ticket, expect=422)[0]["error"]["message"]
    assert all(o["acknowledgementOnly"] for o in person.get("/inbox")["outbox"])


def test_a_reply_says_which_messages_it_answers(desk):  # C05
    person, ticket = opened(desk)
    arrive(person, 2, "What about the 6L?")
    refused = lambda **more: person.refused(f"/tickets/{ticket}/replies", {"version": talk(person, ticket)["version"], "text": "Answer", "finalConfirmed": True, **more}, 422)  # noqa: E731
    assert refused(respondsTo=[]) == "Select the messages this reply answers or mark it as an acknowledgement only."
    assert "selected customer messages changed" in refused(respondsTo=["demo-v7-inquiry"])
    assert "reviewed the final reply" in refused(respondsTo=["size-2"], finalConfirmed=False)
    assert outcomes(person, ticket) == {"size-1": None, "size-2": None} and not person.get("/inbox")["outbox"]
    outcome(person, reply(person, ticket, respondsTo=["size-2"])["replyId"])
    assert outcomes(person, ticket) == {"size-1": None, "size-2": "Accepted demo reply"}


def test_thanks_after_the_answer_is_a_courtesy(desk):  # C06
    person, ticket = opened(desk)
    outcome(person, reply(person, ticket)["replyId"])
    later(desk, 5)
    person.post("/inbox/samples", {"scenario": "Thank you on latest email", "mailboxId": "uk"})
    message = talk(person, ticket)["messages"][-1]
    assert message["text"] == "Thank you!" and message["needs"] == {"label": "Check acknowledgement", "mayFlag": True, "mayRecord": True, "mayAcknowledge": True} and "topic" not in message
    decide = {"action": "courtesy", "messageId": message["id"], "reason": "Customer thanked us without raising a new point"}
    assert "Review this message" in person.refused(f"/tickets/{ticket}/message-decisions", {"version": page(person, ticket)["version"], **decide}, 422)
    read_mail(person, ticket)
    send(person, "message-decisions", decide, ticket)
    finish(person, ticket)
    for status in ("Resolved", "Closed"):
        send(person, "state", {"status": status, "note": "Answered", "confirmed": True}, ticket)
    assert len(questions(desk, ticket)) == 1


def test_two_replies_at_once_leave_one_attempt(desk):  # duplicate dispatch
    person, ticket = opened(desk)
    body = {"version": talk(person, ticket)["version"], "text": "It is 24 cm wide.", "finalConfirmed": True}
    windows = [desk.person("U2", fresh=True) for _ in range(6)]
    found = together([lambda p=p: p.call("POST", f"/tickets/{ticket}/replies", body) for p in windows])
    assert sorted(r.status_code for r in found)[0] == 200 and sum(r.status_code == 200 for r in found) == 1 and {r.status_code for r in found} <= {200, 409, 422}
    assert desk.one("SELECT count(*) n FROM outbound_messages")["n"] == 1
    person, key = desk.person("U2"), "one-press"
    outcome(person, desk.one("SELECT id FROM outbound_messages")["id"], "failed")
    body["version"] = talk(person, ticket)["version"]
    again = [person.post(f"/tickets/{ticket}/replies", body, key=key)["replyId"] for _ in range(3)]
    assert len(set(again)) == 1 and desk.one("SELECT count(*) n FROM outbound_messages")["n"] == 2
    with pytest.raises(Exception, match="outbound_one_open"), desk.engine.begin() as conn:  # the database refuses a second open attempt by itself
        conn.execute(sql("INSERT INTO outbound_messages(id,data) SELECT 'X',data||'{\"id\":\"X\"}' FROM outbound_messages WHERE data->>'status'='Queued'"))


def test_results_that_disagree_cannot_both_win(desk):
    person, ticket = opened(desk)
    item = reply(person, ticket)["replyId"]
    found = together([lambda r=r: desk.person("U1" if r == "failed" else "U2", fresh=True).call("POST", f"/replies/{item}/result", {"result": r}) for r in ("accepted", "failed", "accepted", "failed")])
    final = person.get("/replies/" + item)["status"]
    assert final in ("Accepted", "Failed") and sum(r.status_code == 200 for r in found) == 2
    assert (outcomes(person, ticket)["size-1"] is not None) == (final == "Accepted")


def test_an_unknown_result_blocks_another_attempt_until_checked(desk):  # recovery
    person, ticket = opened(desk)
    first = reply(person, ticket)["replyId"]
    outcome(person, first, "unknown")
    assert "outcome is unknown" in person.refused(f"/tickets/{ticket}/replies", {"version": talk(person, ticket)["version"], "text": "Again", "finalConfirmed": True}, 422)
    assert talk(person, ticket)["attempt"]["id"] == first
    contact = {"attemptId": first, "channel": "Phone", "evidence": "Told on the phone at 10:05", "confirmed": True}
    person.refused(f"/tickets/{ticket}/alternative-contact", {"version": talk(person, ticket)["version"], **contact, "confirmed": False}, 422)
    send(person, "alternative-contact", contact, ticket)
    assert outcomes(person, ticket) == {"size-1": "Alternative contact"} and talk(person, ticket)["attempt"] is None and person.get("/replies/" + first)["status"] == "Outcome unknown"
    outcome(person, first, "failed")
    outcome(person, reply(person, ticket, "A second answer")["replyId"])


def test_an_old_screen_and_a_changed_retry_are_refused(desk):
    person, ticket = opened(desk)
    old = talk(person, ticket)["version"]
    arrive(person, 2, "One more thing about delivery")
    assert "changed" in person.refused(f"/tickets/{ticket}/replies", {"version": old, "text": "Answer", "finalConfirmed": True}, 409)
    body = {"version": talk(person, ticket)["version"], "text": "Answer", "finalConfirmed": True, "respondsTo": ["size-1"]}
    person.post(f"/tickets/{ticket}/replies", body, key="k1")
    told = person.call("POST", f"/tickets/{ticket}/replies", {**body, "text": "Changed"}, key="k1", expect=409).json()["error"]
    assert told["code"] == "idempotency_mismatch" and told["details"]["entry"]["text"] == "Answer"


def test_the_queued_words_and_their_author_are_fixed(desk):  # M02.04
    person, ticket = opened(desk)
    item = reply(person, ticket, "Exactly this text")["replyId"]
    held = desk.one("SELECT data FROM outbound_messages")["data"]
    assert held["attribution"]["kind"] == "human-composed" and held["attribution"]["sentBy"] == {"id": "U2", "name": "Rithika"} and held["attribution"]["finalText"] == "Exactly this text"
    for field in ("text", "to", "respondsTo", "attribution"):
        with pytest.raises(ProgrammingError), desk.engine.begin() as conn:
            conn.execute(sql(f"UPDATE outbound_messages SET data=jsonb_set(data,'{{{field}}}','\"x\"')"))
    assert "Only the sending agent" in desk.person("U3").refused(f"/replies/{item}/result", {"result": "accepted"}, 403)
    later(desk, 5)
    outcome(desk.person("U1"), item)
    sent = talk(person, ticket)["messages"][-1]
    assert (sent["text"], sent["label"], sent["sentBy"]) == ("Exactly this text", "Human-composed", "Rithika · U2")


# ---- safety and payment --------------------------------------------------------------------

def test_a_late_safety_concern_holds_every_reply(desk):  # C15
    person, ticket = opened(desk)
    arrive(person, 2, "My child was hospitalised")
    arrive(person, 3, "Thanks", receivedAt=from_ms(ms(ANCHOR) - 3600000))
    read_mail(person, ticket)
    c = talk(person, ticket)
    assert c["review"] == "Safety escalation reviewed" and [m["risk"]["kind"] for m in c["messages"] if m.get("risk")] == ["Safety"]
    body = {"text": "Answer", "finalConfirmed": True, "respondsTo": ["size-1"], "escalationReview": c["review"]}
    assert person.refused(f"/tickets/{ticket}/replies", {"version": c["version"], **body}, 422) == "A manager must record a decision on each open escalation before a reply can be queued."
    decide = {"action": "escalation", "messageId": "size-2", "decision": "Escalation action completed", "reason": "Called the family", "confirmed": True}
    person.refused(f"/tickets/{ticket}/message-decisions", {"version": c["version"], **decide})
    send(desk.person("U4"), "message-decisions", decide, ticket)
    assert reply(person, ticket, "Answer", respondsTo=["size-1"])["replyId"]


@pytest.mark.parametrize("text,kind", [("What is the height of the water dispenser?", None), ("The dispenser indicator burnt out.", None), ("My child is bleeding after using the tap.", "Safety"), ("My son burnt his hand.", "Safety"), ("Mon enfant saigne.", "Safety")])
def test_what_is_escalated(desk, text, kind):  # C16, C17
    person = desk.person("U2")
    message = talk(person, arrive(person, 1, text)["ticketId"])["messages"][0]
    assert (message.get("risk") or {}).get("kind") == kind
    if kind:
        assert "Naveen" in message["risk"]["owner"] and message["risk"]["backup"]


def test_safety_and_finance_each_get_their_own_task(desk):  # C38, MD-07
    person = desk.person("U2")
    ticket = arrive(person, 1, "I opened a chargeback. Is the leaking unit safe to use?", subject="Bank dispute")["ticketId"]
    steps = {t["step"]: t["owner"] for t in page(person, ticket)["tasks"]}
    assert {"email-escalation", "verify-payment"} <= set(steps) and "Vijaykumar" in steps["verify-payment"]
    assert [x["kind"] for x in page(person, ticket)["triage"]] == ["Safety", "Finance"]


# ---- who may do what -----------------------------------------------------------------------

def test_roles_and_markets(desk):  # S11
    person, ticket = opened(desk, mailbox="us")
    item, version = reply(person, ticket)["replyId"], talk(person, ticket)["version"]
    writes = [("replies", {"text": "x", "finalConfirmed": True}), ("conversation/review", {}), ("alternative-contact", {"attemptId": item, "channel": "Phone", "evidence": "x", "confirmed": True}), ("topics", {"messageId": "size-1", "questionId": "x", "confirmed": True}),
              *[("message-decisions", {"action": a, "messageId": "size-1", "kind": "Safety", "channel": "Phone", "reference": "x", "contactAt": "2026-12-29T14:30", "reason": "xx", "decision": "Reviewed and cleared", "confirmed": True}) for a in ("outside", "courtesy", "flag", "escalation")]]
    for who in ("U4", "U6", "U7", "U-DEVELOPER", "U3"):  # the UK-only manager, other roles, and a colleague who is not working on it
        other = desk.person(who)
        for path, body in writes:
            if who == "U3" and body.get("action") == "flag":
                continue  # any agent of that market may raise a concern, as approved
            other.refused(f"/tickets/{ticket}/{path}", {"version": version, **body})
        other.refused(f"/replies/{item}/result", {"result": "accepted"}, 403)
    assert talk(person, ticket)["version"] == version and person.get("/replies/" + item)["status"] == "Queued"
    outsider = desk.person("U-DEVELOPER")
    for path in ("/inbox", "/inbox/referrals", "/inbox/sample-choices", f"/tickets/{ticket}/conversation", "/replies/" + item):
        outsider.get(path, expect=403)
    assert not arrive(desk.person("U6"), 9, expect=403).get("ticketId")
    logistics = talk(desk.person("U6"), ticket)
    assert logistics["messages"] and not any(logistics["may"].values())
    assert not desk.person("U4").get("/inbox", market="us")["rows"][0]["mayReply"]


def test_removed_access_stops_an_open_conversation(desk):
    person, ticket = opened(desk)
    version = talk(person, ticket)["version"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE users SET data=jsonb_set(data,'{status}','\"Inactive\"') WHERE id='U2'"))
    assert person.call("POST", f"/tickets/{ticket}/replies", {"version": version, "text": "x", "finalConfirmed": True}).status_code in (401, 403)
    assert not desk.rows("SELECT 1 FROM outbound_messages")


def test_only_the_worker_classifies_and_only_with_email_access(desk):
    person = desk.person("U2")
    ticket = arrive(person, 1)["ticketId"]
    rows = {"questions": [ask(desk)]}
    person.refused(f"/tickets/{ticket}/questions", {"version": page(person, ticket)["version"], **rows})
    start(person, ticket)
    form = person.get(f"/tickets/{ticket}/forms/questions")
    assert form["initial"] and form["message"]["text"] == EIGHT
    send(person, "questions", rows, ticket)
    held = stored(desk, ticket)
    assert held["type"] == "Enquiry" and held["category"].endswith(" > " + held["category"].split(" > ")[-1]) and not held["email"]["initialClassification"]
    assert not [t for t in page(person, ticket)["tasks"] if t["step"] == "email-initial-classification" and t["status"] == "open"]


def test_a_refused_first_question_leaves_the_email_unclassified(desk):
    person = desk.person("U2")
    ticket = arrive(person, 1)["ticketId"]
    start(person, ticket)
    before = stored(desk, ticket)
    person.refused(f"/tickets/{ticket}/questions", {"version": before["version"], "questions": [ask(desk), ask(desk, ownerId="U6", child="QCAT-2")]})
    assert stored(desk, ticket) == before


def test_a_question_can_continue_an_existing_one(desk):  # M02.02
    person, ticket = opened(desk)
    arrive(person, 2, "And the height of that same filter?")
    question = questions(desk, ticket)[0]["id"]
    body = {"messageId": "size-2", "questionId": question, "confirmed": True}
    person.refused(f"/tickets/{ticket}/topics", {"version": page(person, ticket)["version"], **body}, 422)  # not read yet
    read_mail(person, ticket)
    send(person, "topics", body, ticket)
    last = talk(person, ticket)["messages"][-1]
    assert last["continues"].startswith(question) and "topic" not in last and last["needs"]["label"] == "Needs outcome"  # linked, still unanswered


def test_an_outside_reply_is_dated_evidence(desk):
    person, ticket = opened(desk)
    body = {"action": "outside", "messageId": "size-1", "channel": "Phone", "contactAt": "2026-12-29T14:30", "reference": "CALL-91", "confirmed": True}
    for wrong in ({"reference": ""}, {"confirmed": False}, {"channel": "Fax"}, {"contactAt": "2027-02-01T10:00"}, {"contactAt": "2026-12-01T10:00"}):
        person.refused(f"/tickets/{ticket}/message-decisions", {"version": page(person, ticket)["version"], **body, **wrong}, 422)
    send(person, "message-decisions", body, ticket)
    assert talk(person, ticket)["messages"][0]["outcome"]["reference"] == "CALL-91"


# ---- the inbox itself ----------------------------------------------------------------------

def test_inbox_views_search_and_counts(desk):
    person = desk.person("U2")
    first = person.get("/inbox")
    assert first["paging"]["total"] == first["counts"]["tickets"] == desk.one("SELECT count(DISTINCT ticket_id) n FROM email_messages WHERE ticket_id IS NOT NULL")["n"]
    assert {r["type"] for r in person.get("/inbox", view="Needs classification")["rows"]} == {"Unclassified"}
    assert {r["status"] for r in person.get("/inbox", view="Resolved / closed")["rows"]} == {"Closed"}
    assert [r["inbox"] for r in person.get("/inbox", market="fr")["rows"]] == ["Phoenix France"]
    assert len(person.get("/inbox", q="capacité du filtre")["rows"]) == 1  # words of the message itself
    assert person.get("/inbox", q="alex.gravity@example.com")["paging"]["total"] == 1 and person.get("/inbox", q="no such thing")["rows"] == []
    assert person.get("/inbox", view="Anything")["view"] == "All email tickets"
    assert "DEMO-041" in {r["id"] for r in person.get("/inbox", view="Customer replies")["rows"]}


def test_long_lists_come_in_pages(desk):
    person = desk.person("U2")
    for n in range(30):
        arrive(person, n, threadId=f"t{n}", **{"from": f"p{n}@example.com"})
    first, second = person.get("/inbox"), person.get("/inbox", page=2)
    seen = [r["id"] for r in first["rows"] + second["rows"]]
    assert len(first["rows"]) == 25 and first["paging"]["pages"] == 2 and len(set(seen)) == len(seen) == first["paging"]["total"]


def test_a_reply_draft_is_private_and_leaves_once_queued(desk):  # BR-14, C11
    person, ticket = opened(desk)
    path = f"/drafts/reply/{ticket}"
    person.call("PUT", path, {"body": {"text": "We will check", "key": "k", "ack": True, "language": "French"}}, expect=200)
    assert person.get(path)["body"] == {"text": "We will check", "key": "k", "ack": True, "language": "French"}
    assert desk.person("U3").get(path) == {"body": None}
    desk.person("U-DEVELOPER").get(path, expect=404)
    reply(person, ticket, "We will check", key="k", acknowledgement=True)
    assert person.get(path)["body"] is None


def test_mail_for_an_archived_market_is_routed_and_shown(desk):  # MD-04
    boss = desk.person("U1")
    boss.call("PUT", "/masters/countries/COUNTRY-V7-0/route", {"leadId": "U4", "backupId": "U5", "shift": "Continuous", "revision": desk.version("masters", "COUNTRY-V7-0")}, expect=200)
    r = arrive(desk.person("U2"), 1)
    assert r["route"] and boss.get("/inbox/referrals")["pending"] >= 1
    row = next(x for x in desk.person("U4").get("/inbox", view="Archived market - review")["rows"] if x["id"] == r["ticketId"])
    assert row["referral"]["mayAcknowledge"] and row["referral"]["items"][0]["lead"] == "Naveen"
    desk.person("U4").post(f"/tickets/{r['ticketId']}/referral", {"version": row["version"]})
    assert boss.get("/inbox/referrals")["pending"] == 0


def test_the_email_task_opens_the_conversation(desk):
    person, ticket = opened(desk)
    arrive(person, 2, "My son burnt his hand.")
    task = next(t for t in page(person, ticket)["tasks"] if t["step"] == "email-escalation")
    assert person.get("/tasks/" + task["id"])["opens"] == "conversation"


def test_mail_to_an_unapproved_mailbox_is_held(desk):
    person = desk.person("U2")
    r = arrive(person, 1, mailbox="domestic-shop")
    assert r["exception"] and "Outside portal scope" in person.get("/inbox", view="Exceptions")["held"][0]["reason"]


def test_new_mail_is_on_the_first_page(desk):
    person = desk.person("U2")
    for n in range(30):
        arrive(person, n, threadId=f"t{n}", **{"from": f"p{n}@example.com"})
        person.post("/inbox/samples", {"scenario": "Automatic reply", "mailboxId": "uk"})
    later(desk, 5)
    newest = arrive(person, 99, "One more", threadId="t0", **{"from": "p0@example.com"})["ticketId"]
    assert person.get("/inbox")["rows"][0]["id"] == newest
    held = person.get("/inbox", view="Exceptions")["held"]
    assert [m["receivedAt"] for m in held] == sorted((m["receivedAt"] for m in held), reverse=True)


def test_a_reply_nobody_can_see_is_refused(desk):
    person, ticket = opened(desk)
    for blank in ("", "  \n", "\u200b\u200b", "\ufeff\u2060 "):
        assert person.refused(f"/tickets/{ticket}/replies", {"version": talk(person, ticket)["version"], "text": blank, "finalConfirmed": True}, 422) == "Write a reply before sending."


def test_words_left_in_a_draft_keep_its_choices(desk):  # C11: the answer to a save was lost, and more was typed
    person, ticket = opened(desk)
    path = f"/drafts/reply/{ticket}"
    reply(person, ticket, "Holding.", key="k9", acknowledgement=True)
    person.call("PUT", path, {"body": {"text": "Holding. Bear with us", "key": "k9", "ack": True, "language": "French"}}, expect=200)
    left = person.get(path)["body"]
    assert left.pop("key") != "k9" and left == {"text": "Bear with us", "ack": True, "language": "French"}


def test_customer_history_counts_the_other_tickets(desk):
    person = desk.person("U2")
    c = talk(person, "DEMO-104")["customer"]
    assert c["id"] == "CUS-104" and c["others"] == desk.one("SELECT count(*) n FROM tickets WHERE data->>'customerId'='CUS-104' AND id<>'DEMO-104' AND COALESCE(data->>'test','false')<>'true'")["n"]
