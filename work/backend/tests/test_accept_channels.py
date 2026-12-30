"""Staff acceptance for the two channels that arrive by themselves: M02 Email inbox and M03 Calls.

One test for each row of the approved Staff-UAT list, with real accounts through the real API. Every message and call is synthetic.
"""
import pytest

from phoenix.domain.disputes import CLOSED, SUBMITTED
from phoenix.domain.email import ACKNOWLEDGEMENTS
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_email import arrive, finish, later, opened, outcome, outcomes, questions, read_mail, reply, talk
from test_m03_calls import USA, WRONG, ZARA, contact, dial, do, link, look, pilot, ring, talked, tasks
from test_m04_customers import approve, form as correction
from test_m06_tickets import ask, ist, page, send, start, stored
from test_m09_logistics import owed, pay, refund, update, verified

COURTESY = {"action": "courtesy", "reason": "Customer thanked us without raising a new point"}
MOULD = "My child was hospitalised. I found mould inside the filter."


def sample(person, scenario, mailbox="uk"):
    return person.post("/inbox/samples", {"scenario": scenario, "mailboxId": mailbox})


def classify(person, ticket):
    """Save the questions suggested for the message being classified."""
    shown = person.get(f"/tickets/{ticket}/forms/questions")
    rows = [{**q, "ownerId": shown["choices"]["ownerId"], "dueAt": shown["choices"]["dueAt"]} for q in shown["suggested"]]
    person.post(f"/tickets/{ticket}/questions", {"version": shown["version"], "messageId": shown["message"]["id"], "questions": rows}, expect=200)


def dimensions(desk):
    """The approved start: the 8 L sample, claimed, its suggested question saved and the message reviewed."""
    person = desk.person("U2")
    ticket = sample(person, "8 L filter dimensions")["ticketId"]
    start(person, ticket)
    classify(person, ticket)
    read_mail(person, ticket)
    assert len(questions(desk, ticket)) == 1
    return person, ticket


def state(person, ticket, status, expect=200):
    answer = send(person, "state", {"status": status, "note": f"{status} after checking", "confirmed": True}, ticket, expect=expect)
    return answer["error"]["message"] if expect != 200 else answer


def close(desk, person, ticket):
    state(person, ticket, "Resolved")
    state(person, ticket, "Closed")
    assert stored(desk, ticket)["status"] == "Closed"


def answered(person, ticket):
    """Which incoming messages have a real customer outcome, oldest first."""
    return [bool(m.get("outcome")) for m in talk(person, ticket)["messages"] if m["direction"] == "inbound"]


def sent(desk):
    return [r["data"] for r in desk.rows("SELECT data FROM outbound_messages ORDER BY data->>'id'")]


def stranger_and_acknowledgement(desk, person, ticket):
    """The additional challenge of every email case, tried while a message is still waiting."""
    before, thread = outcomes(person, ticket), stored(desk, ticket)["email"]["threadId"]
    held = arrive(person, "stranger", "Please send me the same answer", threadId=thread, **{"from": "other@example.com"})
    assert held["exception"] and held["ticketId"] is None
    outcome(person, reply(person, ticket, ACKNOWLEDGEMENTS["English"], acknowledgement=True)["replyId"])
    assert outcomes(person, ticket) == before and None in before.values()
    assert "other@example.com" not in str([(m["to"], m.get("cc")) for m in sent(desk)])
    assert state(person, ticket, "Resolved", 422)


# ---- M02 Email inbox -------------------------------------------------------------------------

def test_uat_c01_second_question_must_be_logged(desk):
    """C01 · After the 8 L answer the customer asks about 6 L. Even when that is answered, the case waits until the second question is recorded."""
    rithika, ticket = dimensions(desk)
    stranger_and_acknowledgement(desk, rithika, ticket)
    outcome(rithika, reply(rithika, ticket)["replyId"])
    finish(rithika, ticket)
    later(desk, 5)
    assert sample(rithika, "Ask again on latest classified email")["ticketId"] == ticket
    read_mail(rithika, ticket)
    outcome(rithika, reply(rithika, ticket, "The 6 litre filter is 20 cm high.")["replyId"])
    assert answered(rithika, ticket) == [True, True] and len(questions(desk, ticket)) == 1
    assert "Record each new question" in state(rithika, ticket, "Resolved", 422)
    assert stored(desk, ticket)["status"] == "Open" and ["topic" in m for m in talk(rithika, ticket)["messages"] if m["direction"] == "inbound"] == [False, True]
    classify(rithika, ticket)
    finish(rithika, ticket)
    asked = questions(desk, ticket)
    assert len(asked) == 2 and asked[0]["sourceMessageId"] != asked[1]["sourceMessageId"] and all(q["sourceMessageId"] for q in asked)
    close(desk, rithika, ticket)


def test_uat_c02_acknowledgement_with_a_signature(desk):
    """C02 · The acknowledgement text with only a signature added is still an acknowledgement and cannot complete the question."""
    rithika, ticket = dimensions(desk)
    item = reply(rithika, ticket, ACKNOWLEDGEMENTS["English"] + "\n\nRegards, Rithika")["replyId"]
    assert outcome(rithika, item)["status"] == "Accepted"
    assert answered(rithika, ticket) == [False]
    assert "No accepted reply for this message" in finish(rithika, ticket, expect=422)[0]["error"]["message"]
    assert questions(desk, ticket)[0]["status"] == "Follow-up"
    stranger_and_acknowledgement(desk, rithika, ticket)


def test_uat_c05_reply_must_name_its_messages(desk):
    """C05 · With two messages waiting, a reply that names neither is refused and both stay waiting."""
    rithika, ticket = dimensions(desk)
    later(desk, 5)
    sample(rithika, "Ask again on latest classified email")
    read_mail(rithika, ticket)
    refused = reply(rithika, ticket, respondsTo=[], expect=422)["error"]["message"]
    assert refused == "Select the messages this reply answers or mark it as an acknowledgement only."
    assert answered(rithika, ticket) == [False, False] and sent(desk) == [] and questions(desk, ticket)[0]["status"] == "Follow-up"
    stranger_and_acknowledgement(desk, rithika, ticket)
    assert answered(rithika, ticket) == [False, False]


def test_uat_c06_thanks_is_not_a_question(desk):
    """C06 · A thank-you after the answer is recorded as a courtesy: the case closes and still counts one question."""
    rithika, ticket = dimensions(desk)
    stranger_and_acknowledgement(desk, rithika, ticket)
    outcome(rithika, reply(rithika, ticket)["replyId"])
    finish(rithika, ticket)
    later(desk, 5)
    sample(rithika, "Thank you on latest email")
    read_mail(rithika, ticket)
    thanks = [m for m in talk(rithika, ticket)["messages"] if m["direction"] == "inbound"][-1]
    assert thanks["text"] == "Thank you!" and state(rithika, ticket, "Resolved", 422)
    send(rithika, "message-decisions", {**COURTESY, "messageId": thanks["id"]}, ticket)
    assert outcomes(rithika, ticket)[thanks["id"]] == "Courtesy only"
    close(desk, rithika, ticket)
    assert len(questions(desk, ticket)) == 1


def test_uat_c10_two_questions_two_outcomes(desk):
    """C10 · The 8 L and the 6 L question are answered separately, and each keeps its own record and its own reply."""
    rithika, ticket = dimensions(desk)
    stranger_and_acknowledgement(desk, rithika, ticket)
    first = reply(rithika, ticket, "The 8 litre filter is 24 cm wide.")["replyId"]
    outcome(rithika, first)
    finish(rithika, ticket)
    later(desk, 5)
    sample(rithika, "Ask again on latest classified email")
    read_mail(rithika, ticket)
    classify(rithika, ticket)
    assert [q["status"] for q in questions(desk, ticket)] == ["Answered", "Follow-up"]
    later(desk, 10)
    second = reply(rithika, ticket, "The 6 litre filter is 20 cm high.")["replyId"]
    outcome(rithika, second)
    finish(rithika, ticket)
    asked, mail = questions(desk, ticket), {r["message_id"]: r["data"] for r in desk.rows("SELECT message_id,data FROM email_messages WHERE ticket_id=:t", t=ticket)}
    assert [q["status"] for q in asked] == ["Answered"] * 2 and asked[0]["id"] != asked[1]["id"]
    proof = [mail[q["sourceMessageId"]]["outcome"] for q in asked]
    assert first in str(proof[0]) and second in str(proof[1]) and ms(proof[1]["at"]) - ms(proof[0]["at"]) == 10 * 60000
    close(desk, rithika, ticket)
    assert len(questions(desk, ticket)) == 2


def test_uat_c11_holding_reply_keeps_its_choice(desk):
    """C11 · "Acknowledgement only" is kept with the saved text, and the accepted holding reply gives no evidence of an answer.

    On screen: the box is still ticked when the composer opens again.
    """
    rithika, ticket = dimensions(desk)
    text, place = "Thanks, we will investigate and get back to you.", f"/drafts/reply/{ticket}"
    rithika.call("PUT", place, {"body": {"text": text, "ack": True, "language": "English", "key": "k1"}}, expect=200)
    again = desk.person("U2", fresh=True).get(place)["body"]
    assert (again["text"], again["ack"]) == (text, True)
    item = reply(rithika, ticket, again["text"], acknowledgement=again["ack"], key="k1")["replyId"]
    assert outcome(rithika, item)["status"] == "Accepted" and sent(desk)[0]["acknowledgementOnly"] is True
    assert answered(rithika, ticket) == [False] and "No accepted reply for this message" in finish(rithika, ticket, expect=422)[0]["error"]["message"]
    stranger_and_acknowledgement(desk, rithika, ticket)


def test_uat_c13_question_arrives_before_acceptance(desk):
    """C13 · A 6 L question that arrives while the 8 L reply is on its way stays open, and the repeated acceptance changes nothing."""
    rithika, ticket = opened(desk)
    item = reply(rithika, ticket)["replyId"]
    arrive(rithika, 2, "What about the 6L?")
    assert outcome(rithika, item)["status"] == "Accepted"
    once = (stored(desk, ticket), sent(desk), talk(rithika, ticket)["messages"])
    assert outcome(rithika, item)["status"] == "Accepted"
    assert (stored(desk, ticket), sent(desk), talk(rithika, ticket)["messages"]) == once
    assert outcomes(rithika, ticket) == {"size-1": "Accepted demo reply", "size-2": None}
    assert sum(m["direction"] == "outbound" for m in once[2]) == 1
    read_mail(rithika, ticket)
    stranger_and_acknowledgement(desk, rithika, ticket)


def test_uat_c14_another_sender_on_the_thread(desk):
    """C14 · Another sender on the same thread is held apart, and the reply still goes to the first customer."""
    rithika, ticket = opened(desk)
    held = arrive(rithika, 2, "Send my details here", **{"from": "other@example.com"})
    assert held["exception"] and held["ticketId"] is None and len(talk(rithika, ticket)["messages"]) == 1
    row, = rithika.get("/inbox", view="Exceptions")["held"]
    assert (row["from"], row["relatedTicketId"]) == ("other@example.com", ticket) and row["reason"]
    item = sent(desk) or reply(rithika, ticket)["replyId"]
    message, = sent(desk)
    assert message["id"] == item and message["to"] == "trial@example.com" and not message.get("cc")
    outcome(rithika, item, "failed")
    stranger_and_acknowledgement(desk, rithika, ticket)


def test_uat_c15_late_concern_out_of_order(desk):
    """C15 · A child in hospital stays a manager's decision even when an older "Thanks" arrives after it and everything is marked read."""
    rithika, ticket = opened(desk)
    stranger_and_acknowledgement(desk, rithika, ticket)
    later(desk, 10)
    arrive(rithika, 2, "My child was hospitalised")
    arrive(rithika, 3, "Thanks", receivedAt=from_ms(ms(ANCHOR) - 3600000))
    read_mail(rithika, ticket)
    review = talk(rithika, ticket)["review"]
    for more in ({"respondsTo": ["size-1"]}, {"respondsTo": ["size-2"]}, {"acknowledgement": True}):
        assert "manager must record a decision" in reply(rithika, ticket, "An answer", escalationReview=review, expect=422, **more)["error"]["message"]
    waiting, = [t for t in page(rithika, ticket)["tasks"] if t["step"] == "email-escalation"]
    concern = next(m for m in talk(rithika, ticket)["messages"] if m["id"] == "size-2")
    assert concern["risk"]["kind"] == "Safety" and not concern.get("outcome") and "Naveen" in waiting["owner"]
    assert state(rithika, ticket, "Resolved", 422) and len(sent(desk)) == 1  # only the earlier acknowledgement


def test_uat_c16_dispenser_height(desk):
    """C16 · A plain question about a water dispenser is an ordinary question, with no manager approval."""
    rithika, ticket = opened(desk, "What is the height of the water dispenser?")
    message, = talk(rithika, ticket)["messages"]
    assert not message.get("risk") and not talk(rithika, ticket)["review"] and page(rithika, ticket)["triage"] == []
    assert desk.rows("SELECT 1 FROM tasks WHERE data->>'ticketId'=:t AND data->>'step' IN ('email-escalation','verify-payment')", t=ticket) == []
    stranger_and_acknowledgement(desk, rithika, ticket)
    outcome(rithika, reply(rithika, ticket, "It is 60 cm high.")["replyId"])
    assert outcomes(rithika, ticket) == {"size-1": "Accepted demo reply"}


@pytest.mark.parametrize("text", ["My child is bleeding after using the tap.", "My son burnt his hand.", "Mon enfant saigne."])
def test_uat_c17_injuries_reach_a_manager(desk, text):
    """C17 · Each injury message goes at once to a manager with a backup, and closes only after a human decision and a recorded customer outcome.

    Later emails, notes and call results are screened too, a broken indicator is not an injury, and anyone may still flag one by hand.
    """
    rithika = desk.person("U2")
    review = lambda t: [r["data"] for r in desk.rows("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'step'='email-escalation' ORDER BY seq", t=t)]  # noqa: E731
    ticket = arrive(rithika, 1, text)["ticketId"]
    task, = review(ticket)  # nobody has touched the message yet
    assert (task["ownerId"], task["backupId"], task["status"]) == ("U4", "U5", "open") and ms(task["dueAt"]) <= ms(ANCHOR)
    message, = talk(rithika, ticket)["messages"]
    assert message["text"] == text and message["risk"]["kind"] == "Safety" and sent(desk) == [] and stored(desk, ticket)["status"] == "Open"
    start(rithika, ticket)
    send(rithika, "questions", {"questions": [ask(desk)]}, ticket)
    read_mail(rithika, ticket)
    wait = {"escalationReview": talk(rithika, ticket)["review"], "expect": 422}
    assert "manager" in reply(rithika, ticket, "Dry it with a cloth", **wait)["error"]["message"] and "manager" in reply(rithika, ticket, ACKNOWLEDGEMENTS["English"], acknowledgement=True, **wait)["error"]["message"]
    aside = {"action": "outside", "messageId": "size-1", "channel": "Phone", "contactAt": ist(0), "reference": "CALL-1", "confirmed": True}
    assert "manager" in send(rithika, "message-decisions", aside, ticket, expect=422)["error"]["message"] and state(rithika, ticket, "Resolved", 422)
    decide = {"action": "escalation", "messageId": "size-1", "decision": "Escalation action completed", "reason": "Called the family", "confirmed": True}
    send(rithika, "message-decisions", decide, ticket, expect=422)
    send(desk.person("U4"), "message-decisions", decide, ticket)
    # A decision, and an acknowledgement after it, are not contact with an answer.
    outcome(rithika, reply(rithika, ticket, ACKNOWLEDGEMENTS["English"], acknowledgement=True)["replyId"])
    assert outcomes(rithika, ticket) == {"size-1": None} and state(rithika, ticket, "Resolved", 422)
    outcome(rithika, reply(rithika, ticket, "Naveen called you. Please stop using the tap.")["replyId"])
    finish(rithika, ticket)
    close(desk, rithika, ticket)
    kept, = review(ticket)
    assert kept["safetyReview"]["reviewedBy"] == "U4" and kept["safetyReview"]["customerOutcome"]["actorId"] == "U2"
    # Equipment that burnt out is no injury. A person can still flag it, and a later email is screened again.
    plain = arrive(rithika, 11, "The dispenser indicator burnt out.", threadId="thread-b", **{"from": "second@example.com"})["ticketId"]
    start(rithika, plain)
    shown, = talk(rithika, plain)["messages"]
    assert not shown.get("risk") and review(plain) == [] and shown["needs"]["mayFlag"]
    send(rithika, "message-decisions", {"action": "flag", "messageId": "size-11", "kind": "Safety"}, plain)
    assert [(t["ownerId"], t["backupId"]) for t in review(plain)] == [("U4", "U5")]
    arrive(rithika, 12, text, threadId="thread-b", **{"from": "second@example.com"})
    assert len(review(plain)) == 2
    # An agent's note on another ticket, and what the caller said on a call in the USA, where Naveen has no authority.
    start(rithika, "DEMO-803")
    send(rithika, "activity", {"kind": "Internal note", "text": "On the phone: " + text, "at": ist(0)}, "DEMO-803")
    assert len(review("DEMO-803")) == 1 and "latest customer update" in state(rithika, "DEMO-803", "Resolved", 422)
    call = ring(rithika, outcome="Incoming ringing")["id"]
    start(rithika, USA)
    link(rithika, call)
    do(rithika, call, "events", {"outcome": "Customer answered", "note": text})
    assert [(t["ownerId"], bool(t["backupId"])) for t in review(USA)] == [("U5", True)] and "latest customer update" in state(rithika, USA, "Resolved", 422)


def test_uat_c32_french_automatic_reply(desk):
    """C32 · A held French automatic reply disappears for the USA filter and for an unrelated search, and comes back when it matches."""
    rithika = desk.person("U2")
    held = sample(rithika, "Automatic reply", "fr")
    assert held["exception"] and not held["ticketId"]
    find = lambda **f: [r["market"] if "market" in r else r["from"] for r in rithika.get("/inbox", view="Exceptions", **f)["held"]]  # noqa: E731
    everything = find()
    assert len(everything) == 1 and find(market="us") == [] and find(market="fr") == everything
    assert find(market="fr", q="Nobody-883294") == [] and find(market="fr", q="out of office") == everything
    assert sent(desk) == []  # nobody is answered automatically


@pytest.mark.parametrize("finance_first", [True, False])
def test_uat_c38_chargeback_and_safety_together(desk, finance_first):
    """C38 · One message about a chargeback and a leak becomes one ticket with separate urgent work for a manager and for Finance.

    The mention only starts a check. Finance records the real dispute, payment, amount and provider deadline. Another credit on the same payment waits.
    Either team may finish first, and the case closes only after both customer updates.
    """
    _, credit = owed(desk)  # an authorised refund of the same customer, ready to be paid
    paid = stored(desk, "DEMO-800")
    customer = desk.one("SELECT data FROM customers WHERE id=:i", i=paid["customerId"])["data"]
    rithika, naveen, vijay = desk.person("U2"), desk.person("U4"), desk.person("U7")
    count = lambda: tuple(desk.one("SELECT (SELECT count(*) FROM disputes) d,(SELECT count(*) FROM refunds) r").values())  # noqa: E731
    before = count()
    deliver = lambda: arrive(rithika, 1, "I opened a chargeback. Is the leaking unit safe to use?", subject="BANK CHARGEBACK", **{"from": customer["email"], "fromName": customer["name"]})  # noqa: E731
    ticket = deliver()["ticketId"]
    assert deliver()["duplicate"]
    linked = {r["data"]["step"]: r["data"] for r in desk.rows("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'step' IN ('email-escalation','verify-payment')", t=ticket)}
    assert len(desk.rows("SELECT 1 FROM tasks WHERE data->>'ticketId'=:t AND data->>'step' IN ('email-escalation','verify-payment')", t=ticket)) == 2
    safety, money = linked["email-escalation"], linked["verify-payment"]
    assert (safety["ownerId"], money["ownerId"]) == ("U4", "U7") and money["paymentReview"]["providerDeadline"] is None and count() == before
    assert "Finance must verify" in pay(desk, credit, expect=422)["error"]["message"]
    start(rithika, ticket)
    send(rithika, "questions", {"questions": [ask(desk)]}, ticket)
    read_mail(rithika, ticket)
    # The customer confirms which order it is; the change is checked by someone else.
    row = rithika.post("/corrections", correction(field="order", customerId=customer["id"], ticketId=ticket, after=paid["order"], baseVersion=page(rithika, ticket)["version"]))["id"]
    assert approve(desk.person("U1"), row).status_code == 200 and stored(desk, ticket)["order"] == paid["order"]

    def finance():
        for colleague in ("U2", "U4"):
            assert verified(desk, money["id"], "No dispute found", person=colleague, expect=None)["error"]
        for missing in ({"providerDeadline": ""}, {"proof": " "}, {"paymentReference": ""}, {"amount": None}, {"confirmed": False}):
            verified(desk, money["id"], "Register confirmed dispute", expect=422, **missing)
        verified(desk, money["id"], "Register confirmed dispute", amount=125)
        found = desk.one("SELECT data FROM disputes WHERE data->>'ticketId'=:t", t=ticket)["data"]
        assert (found["amount"], found["currency"], found["paymentReference"], ms(found["providerDeadline"])) == (125, "GBP", "CAPTURE-77", ms(ist(100) + "+05:30"))
        assert "hold" in pay(desk, credit, expect=422)["error"]["message"]
        update(desk, found["id"], SUBMITTED, eventId="REC-1")
        update(desk, found["id"], SUBMITTED, eventId="REC-1")  # the provider's receipt again
        now = desk.one("SELECT data FROM disputes WHERE id=:i", i=found["id"])["data"]
        assert len(now["submissionIds"]) == 1 and now["providerDeadline"] == found["providerDeadline"]

    def manager():
        send(naveen, "message-decisions", {"action": "escalation", "messageId": "size-1", "decision": "Escalation action completed", "reason": "Unit withdrawn from use", "confirmed": True}, ticket)
        outcome(rithika, reply(rithika, ticket, "Please stop using the unit. Finance is checking the payment.")["replyId"])
        finish(rithika, ticket)

    for step in ((finance, manager) if finance_first else (manager, finance)):
        assert state(rithika, ticket, "Resolved", 422)
        step()
    dispute = desk.one("SELECT id FROM disputes WHERE data->>'ticketId'=:t", t=ticket)["id"]
    assert "unresolved" in state(rithika, ticket, "Resolved", 422)
    update(desk, dispute, CLOSED, settlement="Customer credited", bankCredit=125, currency="GBP", capturedAmount=162)
    assert pay(desk, credit, expect=422)["error"]["message"] and not refund(desk, credit).get("attempts")  # the bank already paid this money
    assert "customer update" in state(rithika, ticket, "Resolved", 422)
    notice, = [t for t in page(rithika, ticket)["tasks"] if t["step"] == "customer-update"]
    send(rithika, "activity", {"kind": "Customer update sent", "text": "Told the customer that the bank returned the money", "at": ist(0), "taskId": notice["id"], "confirmed": True}, ticket)
    assert desk.one("SELECT data FROM disputes WHERE id=:i", i=dispute)["data"]["customerNotice"]
    close(desk, rithika, ticket)
    assert vijay.get("/payment-checks")["rows"] == [] and count() == (before[0] + 1, before[1])


# ---- M03 Calls -------------------------------------------------------------------------------

def one_task_per_step(desk, call):
    steps = [t["step"] for t in tasks(desk, call)]
    assert len(steps) == len(set(steps)), steps
    return steps


def test_uat_c03_child_in_hospital_in_the_call_note(desk):
    """C03 · An answered size question does not close a call whose note says a child was in hospital. A manager of that market decides first.

    The caller is in the USA, so Divya decides. Naveen covers the United Kingdom only.
    """
    rithika = desk.person("U2")
    call = ring(rithika, outcome="Incoming ringing")["id"]
    ticket = rithika.post("/contacts", contact(desk, call, questions=[ask(desk, "Answered")]))["id"]
    start(rithika, ticket)
    assert "Confirm the caller" in link(rithika, call, ticket, expect=422, identityConfirmed=False)["error"]["message"]
    link(rithika, call, ticket)
    do(rithika, call, "events", {"outcome": "Customer answered"})
    do(rithika, call, "events", {"outcome": "Completed"})
    do(rithika, call, "disposition", {"disposition": "Question answered", "note": MOULD})
    assert ring(rithika, outcome="Incoming ringing")["id"] == call  # the provider repeats its first event
    assert desk.one("SELECT count(*) n FROM calls")["n"] == 1 and one_task_per_step(desk, call) == ["disposition"]
    review = desk.one("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'step'='email-escalation'", t=ticket)["data"]
    assert (review["ownerId"], review["status"]) == ("U5", "open") and state(rithika, ticket, "Resolved", 422)
    note = page(rithika, ticket)["contacts"][0]["id"]
    decide = {"action": "escalation", "messageId": note, "decision": "Reviewed and cleared", "reason": "Spoke to the family", "confirmed": True}
    spoken = {"action": "outcome", "messageId": note, "channel": "Phone", "contactAt": ist(0), "reference": "CALLBACK-2", "confirmed": True}
    assert "manager" in send(rithika, "contact-decisions", spoken, ticket, expect=422)["error"]["message"]
    send(desk.person("U4"), "contact-decisions", decide, ticket, expect=422)
    send(desk.person("U5"), "contact-decisions", decide, ticket)
    assert state(rithika, ticket, "Resolved", 422)
    send(rithika, "contact-decisions", spoken, ticket)
    close(desk, rithika, ticket)


def test_uat_c04_wrong_number_needs_a_reason(desk):
    """C04 · A callback is dropped as Wrong number only with one of five reasons and one confirmation, and a mistake brings back exactly one callback.

    No answer keeps the callback. No further contact is its own stop and outlasts a corrected mistake. The note may stay blank.
    """
    rithika = desk.person("U2")
    waiting = lambda c: tasks(desk, c, step="callback", status="open")  # noqa: E731
    first = ring(rithika)["id"]
    offered = look(rithika, first)
    for wrong in ({"wrongNumberReason": ""}, {"wrongNumberReason": "No answer"}, {"confirmWrongNumber": False}):
        do(rithika, first, "disposition", {**WRONG, "note": "", **wrong}, expect=422)
    assert len(waiting(first)) == 1 and not look(rithika, first)["disposition"] and {"No answer", "No further contact requested", "Wrong number"} <= set(offered["dispositions"])
    ring(rithika)  # the same event again
    assert one_task_per_step(desk, first) == ["disposition", "callback"]
    for n, reason in enumerate(["Confirmed wrong number", "Spam or automated call", "Invalid number", "Unrelated enquiry", "Other verified reason"]):
        call = ring(rithika, 10 + n, f"+1202555011{n}")["id"]
        do(rithika, call, "disposition", {**WRONG, "wrongNumberReason": reason, "note": ""})
        kept = desk.one("SELECT data FROM calls WHERE id=:i", i=call)["data"]
        assert waiting(call) == [] and kept["wrongNumber"]["wrongNumberReason"] == reason and kept["wrongNumber"]["actorId"] == "U2" and kept["note"] == ""
    quiet = ring(rithika, 20, "+12025550120")["id"]
    do(rithika, quiet, "disposition", {"disposition": "No answer"})
    assert len(waiting(quiet)) == 1 and not look(rithika, quiet)["wrongNumber"]
    # A mistake, corrected twice by the person allowed to.
    before, = waiting(first)
    do(rithika, first, "disposition", {**WRONG, "note": ""})
    assert waiting(first) == []
    later(desk, 60)
    fix = {"correctionReason": "Verified customer number"}
    do(desk.person("U3"), first, "correction", fix, expect=403)
    for _ in range(2):
        do(rithika, first, "correction", fix)
    restored, = waiting(first)
    assert (restored["id"], restored["originalDueAt"], restored["dueAt"]) == (before["id"], before["originalDueAt"], before["dueAt"]) and len(tasks(desk, first, step="callback")) == 1
    kept = desk.one("SELECT data FROM calls WHERE id=:i", i=first)["data"]
    assert kept["wrongNumber"]["wrongNumberReason"] == "Confirmed wrong number" and kept["wrongNumberCorrection"]["actorId"] == "U2" and str(kept).count("Wrong number corrected") <= 1
    # The customer's own wish on another call outlasts the correction.
    phone = "+12025550130"
    mistake, wish = ring(rithika, 30, phone)["id"], ring(rithika, 31, phone)["id"]
    do(rithika, mistake, "disposition", WRONG)
    do(rithika, wish, "disposition", {"disposition": "No further contact requested"}, expect=422)
    do(rithika, wish, "disposition", {"disposition": "No further contact requested", "note": "Email STOP-23"})
    do(rithika, mistake, "correction", fix)
    assert waiting(mistake) == [] == waiting(wish) and look(rithika, wish)["disposition"] == "No further contact requested"


def test_uat_c18_fifty_missed_calls_twice(desk):
    """C18 · Fifty missed calls, each delivered twice, are fifty calls and one hundred tasks: one outcome and one callback for each call."""
    rithika = desk.person("U2")
    sent_twice = [ring(rithika, n, event=f"e{n}")["id"] for _ in range(2) for n in range(1, 51)]
    assert sent_twice[:50] == sent_twice[50:] and len(set(sent_twice)) == 50
    assert desk.one("SELECT count(*) n FROM calls")["n"] == 50
    pairs = [(r["s"], r["step"]) for r in desk.rows("SELECT data->>'sourceId' s,data->>'step' step FROM tasks WHERE source_type='call'")]
    assert len(pairs) == len(set(pairs)) == 100 and set(pairs) == {(c, s) for c in set(sent_twice) for s in ("disposition", "callback")}


def test_uat_c19_shift_change_during_a_call(desk):
    """C19 · Handing over an active call keeps its deadline, marks the result as unknown until someone checks it, and refuses the agent who left."""
    rithika, brinda = desk.person("U2"), desk.person("U3")
    call = ring(rithika, "c", event="e0", outcome="Incoming ringing")["id"]
    do(rithika, call, "events", {"outcome": "Customer answered"})
    old, before = look(rithika, call)["version"], tasks(desk, call)
    pilot(desk, "U3", uk=False, handoverOutstanding=True, reason="End of shift")
    now = desk.one("SELECT data FROM calls WHERE id=:i", i=call)["data"]
    assert (now["agentUserId"], now["originalAgentUserId"], now["status"]) == ("U3", "U2", "Outcome unknown") and "End of shift" in str(now)
    late = rithika.post("/events/cloudtalk/" + call, {"version": old, "eventId": "late-1", "outcome": "Completed"}, expect=403)
    assert late["error"] and rithika.refused(f"/calls/{call}/events", {"version": now["version"], "outcome": "Completed"}, 403)
    assert desk.one("SELECT data FROM calls WHERE id=:i", i=call)["data"] == now
    after = tasks(desk, call)
    assert [(t["id"], t["dueAt"], t["originalDueAt"], t["ownerId"]) for t in after] == [(t["id"], t["dueAt"], t["originalDueAt"], "U3") for t in before]
    assert "reconciliation note" in do(brinda, call, "events", {"outcome": "Completed"}, expect=422)["error"]["message"]
    do(brinda, call, "events", {"outcome": "Completed", "note": "Checked the provider record"})
    assert look(brinda, call)["status"] == "Completed"
    ring(brinda, "c", event="e0", outcome="Incoming ringing")
    assert desk.one("SELECT count(*) n FROM calls")["n"] == 1 and one_task_per_step(desk, call)


def test_uat_c20_event_with_another_caller(desk):
    """C20 · An event ID that comes back with another phone number is refused, and the first call and its tasks stay as they were."""
    rithika = desk.person("U2")
    call = ring(rithika, "c", event="e0")["id"]
    kept, work = desk.one("SELECT data FROM calls")["data"], tasks(desk, call)
    assert "conflict" in ring(rithika, "c", "+12025550104", event="e0", expect=409)["error"]["message"]
    assert desk.one("SELECT data FROM calls")["data"] == kept and kept["phone"] == ZARA and tasks(desk, call) == work and len(work) == 2
    assert ring(rithika, "c", event="e0")["id"] == call and tasks(desk, call) == work


def test_uat_c34_wrong_number_stops_the_next_call(desk):
    """C34 · After the person says the number is not theirs, the stop is kept and the number cannot be dialled again."""
    rithika, ticket = desk.person("U2"), "DEMO-309"
    start(rithika, ticket)
    call = dial(rithika, ticket)["id"]
    talked(rithika, call)
    do(rithika, call, "disposition", {**WRONG, "note": "Caller advised number reassigned."})
    kept = desk.one("SELECT data FROM calls WHERE id=:i", i=call)["data"]
    assert kept["disposition"] == "Wrong number" and kept["note"] == "Caller advised number reassigned." and kept["phone"] == ZARA
    for _ in range(2):
        assert "wrong-number" in dial(rithika, ticket, expect=422)["error"]["message"]
    assert desk.one("SELECT count(*) n FROM calls")["n"] == 1 and not tasks(desk, call, step="callback", status="open")
    one_task_per_step(desk, call)
