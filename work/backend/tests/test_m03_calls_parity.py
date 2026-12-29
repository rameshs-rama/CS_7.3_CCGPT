"""Calls side by side with the approved modules: long random days of ringing, linking, wrap-up, stops and hand-overs."""
import random

import pytest

import portal
from phoenix.domain import calls, followups, updates
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_inbox_parity import workspace
from test_m05_new_query import entry, record
from test_m06_tickets_parity import both, find, held, poke, question, set_status, start
from test_m06_tickets_parity import add_followup as promise

ZARA, DANIEL, UNKNOWN, HOUSE, MAYA = "+12025550103", "+12025550104", "+12025550199", "+447700900005", "+447700900001"
NOTES = ["", "", "Explained the sizes", "Message left with a neighbour", "My child is bleeding after using the tap", "He opened a chargeback with his bank", "Mon enfant saigne", "  ", "ok"]
CALLS = {
    "setup": lambda ws, u, i, v: calls.configure(ws, u, version=v["baseVersion"], agent_id=v["agentUserId"], markets=v["enabledMarkets"], handover=v["handoverOutstanding"], reason=v["reason"]),
    "start": lambda ws, u, i, v: calls.start_outbound(ws, i, u, version=v["baseVersion"], request_id=v["requestId"], phone=v.get("phone")),
    "event": lambda ws, u, i, v: calls.record_event(ws, i, u, version=v["baseVersion"], event_id=v["eventId"], outcome=v["outcome"], note=v["note"]),
    "incoming": lambda ws, u, i, v: calls.receive_incoming(ws, u, market_id=v["marketId"], phone=v["phone"], call_uuid=v["callUuid"], event_id=v["eventId"], outcome=v["outcome"]),
    "link": lambda ws, u, i, v: calls.link_call(ws, i, u, version=v["baseVersion"], ticket_id=v["ticketId"], ticket_version=v["ticketVersion"], confirmed=v["identityConfirmed"], evidence=v["identityEvidence"]),
    "wrap": lambda ws, u, i, v: calls.record_disposition(ws, i, u, version=v["baseVersion"], disposition=v["disposition"], note=v["note"], wrong_number_reason=v.get("wrongNumberReason"), confirm_wrong_number=v.get("confirmWrongNumber")),
    "correct": lambda ws, u, i, v: calls.correct_wrong_number(ws, i, u, version=v["baseVersion"], reason=v["correctionReason"]),
    "follow": lambda ws, u, i, v: calls.complete_followup(ws, i, u, version=v["baseVersion"], callback_id=v["callbackCallId"], task_id=v["continuedTaskId"], task_was=v.get("continuedTaskState"), accepted=v["continuedTaskAccepted"], note=v["continuationNote"]),
}


def call(pair, action, on=None, **values):
    return both(pair, portal.CALL, lambda ws, u, i: CALLS[action](ws, u, on, i["values"]), {"call": action, "id": on, "values": values})


def last(pair):
    return pair.state["v7"]["cloudtalk"]["calls"][-1]


def version(pair, ticket_id):
    return find(pair, "tickets", ticket_id)["version"]


@pytest.mark.parametrize("phone", ["+12025550103", "+1 (202) 555-0103", "12025550103", "+44 (0)7700 900005", "+4407700900005", "+0012025550103", "001 202 555 0103", "", None, "+1", "+1202555010312345", "tel:+12025550103", "+33 6 00 00 00 01", "+3306000000001",
                                   "\u200b+12025550103", " +12025550103 ", "+１２０２５５５０１０３"])
def test_phone_numbers_read_the_same(pair, phone):  # M03.01, M03.04
    pair.step("normaliseCallPhone(input)", lambda ws, u, i: calls.call_phone(i), input=phone, state=False)
    for who in ("U2", "U7", "U-DEVELOPER"):
        pair.acting(who).step("callPhoneMatches(db,user,input)", lambda ws, u, i: calls.phone_matches(ws, u, i), input=phone, state=False)


@pytest.mark.parametrize("seed", range(14))
def test_random_days_of_calls(pair, seed):  # M03.02, M03.03, MD-05
    pick, now, count, saved, used = random.Random(4100 + seed), ms(ANCHOR), 0, {}, []
    for ticket_id in ("DEMO-702", "DEMO-803", "DEMO-520"):
        start(pair.acting("U2"), ticket_id)
    if seed % 3 == 0:
        call(pair.acting("U1"), "setup", baseVersion=1, agentUserId="U2", enabledMarkets=["us", "uk"], handoverOutstanding=False, reason="")
    for _ in range(280):
        now += pick.choice([0, 1, 5, 30, 30, 900]) * 60000
        ws = workspace(pair.at(from_ms(now)))
        config, rows = ws.setting("calls"), ws.calls.all()
        pair.acting(config["agentUserId"] if pick.random() < .94 else pick.choice(["U1", "U2", "U3", "U4", "U5", "U6", "U7"]))
        current = pick.choice(rows[-6:]) if rows else None
        c = next((x for x in rows if x["status"] in calls.ACTIVE), None) if pick.random() < .6 else current
        c = c or current
        base = {"baseVersion": c["version"] if c and pick.random() < .97 else 99}
        what = pick.choice(["start", "incoming", "event", "link", "wrap", "wrap", "correct", "follow", "claim", "promise", "ask", "new", "unrelated", "resolve", "setup", "replay", "task"])
        if c and pick.random() < .7:  # usually the next sensible step
            pending = calls.pending_ticket(ws, c["id"])
            own = ws.tickets.get(c.get("ticketId"))
            what = ("claim" if own and own.get("workerId") != pair.user_id else "event" if c["status"] in calls.ACTIVE else pick.choice(["link", "link", "new", "wrap"]) if not c.get("ticketId") and not pending else "link" if pending
                    else "wrap" if not c["disposition"] else pick.choice(["follow", "promise", "start"]) if c["followupRequired"] and not c["followupCompletedAt"] else "correct" if c["disposition"] == "Wrong number" and pick.random() < .5 else what)
        ticket_id = (c or {}).get("ticketId") or pick.choice(["DEMO-702", "DEMO-803", "DEMO-809", "DEMO-309", "DEMO-520", "DEMO-800", "DEMO-802"])
        error = "skipped"
        if what == "start":
            count += 1
            error = call(pair, "start", ticket_id, baseVersion=version(pair, ticket_id) if pick.random() < .95 else 0, requestId=pick.choice([f"r{count}"] * 9 + ["r1"]), phone=pick.choice(["", "", "", UNKNOWN]))
        elif what == "incoming":
            count += 1
            market, phone = pick.choice([("us", ZARA), ("us", UNKNOWN), ("us", DANIEL), ("uk", HOUSE), ("fr", "+33600000001"), ("us", "555")])
            values = {"marketId": market, "phone": phone, "callUuid": f"u{count}", "eventId": f"i{count}", "outcome": pick.choice(["Incoming ringing", "Missed", "Missed"])}
            used.append(values)
            error = call(pair, "incoming", **values)
        elif what == "replay" and used:
            error = call(pair, "incoming", **{**pick.choice(used), **pick.choice([{}, {"eventId": f"again{count}-{now}"}, {"eventId": f"miss{count}-{now}", "outcome": "Missed"}, {"phone": DANIEL}, {"callUuid": "other"}])})
        elif what == "event" and c:
            count += 1
            natural = {"Agent ringing": "Agent answered", "Customer ringing": "Customer answered", "Incoming ringing": "Customer answered", "In progress": "Completed", "Outcome unknown": pick.choice(["Completed", "No answer"])}.get(c["status"], "Completed")
            values = {**base, "eventId": f"e{count}" if pick.random() < .95 else "e2", "outcome": natural if pick.random() < .6 else pick.choice([*calls.OUTCOMES, "Ringing"]), "note": pick.choice([*NOTES, "Checked the call record", "x" * 2001])}
            error = call(pair, "event", c["id"], **values)
            if pick.random() < .3:
                call(pair, "event", c["id"], **values)
        elif what == "link" and c:
            pending = calls.pending_ticket(ws, c["id"])
            suits = {ZARA: ["DEMO-702", "DEMO-309"], DANIEL: ["DEMO-803", "DEMO-809"], HOUSE: ["DEMO-520"]}.get(c["phone"], ["DEMO-702", "DEMO-803"])
            chosen = pending["id"] if pending and pick.random() < .9 else pick.choice(suits if pick.random() < .85 else ["DEMO-702", "DEMO-803", "DEMO-520", "DEMO-802", "none"])
            if find(pair, "tickets", chosen) and find(pair, "tickets", chosen).get("workerId") != pair.user_id and pick.random() < .8:
                start(pair, chosen)
            error = call(pair, "link", c["id"], **base, ticketId=chosen, ticketVersion=version(pair, chosen) if find(pair, "tickets", chosen) else 1, identityConfirmed=pick.random() < .95, identityEvidence=pick.choice(["", "Confirmed the order email", "Confirmed the postcode"]))
        elif what == "wrap" and c:
            values = {**base, "disposition": pick.choice([*calls.DISPOSITIONS, "Wrong number", "Callback required", "Continue in ticket"]) if pick.random() < .97 else "Other", "note": pick.choice([*NOTES, "x" * 2001]),
                      "confirmWrongNumber": pick.random() < .9, "wrongNumberReason": pick.choice([*calls.WRONG_NUMBER_REASONS, ""])}
            error = call(pair, "wrap", c["id"], **values)
        elif what == "correct" and c:
            wrong = [x for x in rows if x["disposition"] == "Wrong number"]
            c = pick.choice(wrong) if wrong else c
            error = call(pair, "correct", c["id"], baseVersion=c["version"], correctionReason=pick.choice(["The customer called back", "", "x" * 251, "Checked the number with the customer"]))
            if pick.random() < .4:  # a second correction changes nothing
                call(pair, "correct", c["id"], baseVersion=1, correctionReason="Again")
        elif what == "follow" and c:
            due = [x for x in rows if x["followupRequired"] and not x["followupCompletedAt"]]
            c = pick.choice(due) if due else c
            callbacks, tasks = calls.followup_choices(ws, c)
            back, task = pick.choice(callbacks) if callbacks and pick.random() < .6 else None, pick.choice(tasks) if tasks and pick.random() < .8 else None
            other = pick.choice(rows)["id"] if pick.random() < .1 else ""
            error = call(pair, "follow", c["id"], baseVersion=c["version"], callbackCallId=other or (back or {}).get("id") or "", continuedTaskId="" if other or back and pick.random() < .9 else (task or {}).get("id") or "",
                         continuedTaskState=calls.task_state(task) if task and pick.random() < .9 else pick.choice(["", "old"]), continuedTaskAccepted=pick.random() < .92, continuationNote=pick.choice(["Covered in the same promise", "Covered", "", "She says she feels sick", "x" * 501]))
        elif what == "claim":
            error = start(pair, ticket_id)
        elif what == "promise":
            error = promise(pair, ticket_id, pick.choice(["U2", "U2", "U3"]), (now - ms(ANCHOR)) / 60000 + pick.choice([30, 600, 4000]), pick.choice(followups.TITLES))
        elif what == "ask" and c and c.get("ticketId"):
            rows_ = [question(pair, pick.choice(["Answered", "Follow-up"]), (now - ms(ANCHOR)) / 60000 + 900, "U2", pick.choice(["", "Which size?", "I am ill"]), pick=pick) for _ in range(pick.choice([1, 2]))]
            error = both(pair, portal.CALL_QUESTIONS, lambda ws, u, i: followups.add_questions(ws, held(ws, i), u, version=held(ws, i)["version"], rows=i["rows"], call_id=i["callId"]), {"id": c["ticketId"], "callId": c["id"], "rows": rows_})
        elif what == "new" and c:
            customer = {ZARA: "CUS-309", DANIEL: "CUS-410", HOUSE: pick.choice(["CUS-520", "CUS-521"])}.get(c["phone"], "CUS-309") if pick.random() < .9 else pick.choice(["CUS-104", "CUS-410"])
            form = entry(pair, customer=customer, fromCallId=c["id"], channel=pick.choice(["Call"] * 9 + ["Chat"]), received=from_ms(now + 19800000 - 60000)[:16])
            for q in form["rows"]:
                q["dueAt"] = from_ms(now + 19800000 + 7200000)[:16]
            result = pair.step(portal.NEW_QUERY, record, input=form)
            error = None if str(result).startswith("DEMO-") else result
        elif what == "unrelated":
            waiting = [t for t in ws.tickets if t.get("pendingCallId")]
            if waiting:
                error = both(pair, portal.UNRELATED, lambda ws, u, i: updates.separate_conversation(ws, held(ws, i), u, version=held(ws, i)["version"], reason=i["values"]["reason"]), {"id": pick.choice(waiting)["id"], "values": {"reason": pick.choice(["Another topic", " "])}})
        elif what == "resolve":
            error = set_status(pair, ticket_id, pick.choice(["Resolved", "In Progress"]), confirmed=True)
        elif what == "setup" and pick.random() < .5:
            error = call(pair.acting(pick.choice(["U1", "U1", "U1", "U2"])), "setup", baseVersion=config["version"] if pick.random() < .95 else 0, agentUserId=pick.choice(["U2", "U2", "U3", "U5", "U7", "U4"]), enabledMarkets=pick.choice([["us"], ["us", "uk"], ["us", "uk", "fr"], ["uk"], ["us", "de"]]),
                         handoverOutstanding=pick.random() < .8, reason=pick.choice(["Shift change", "Shift change", " "]))
        if error is None:
            saved[what] = saved.get(what, 0) + 1
    assert {"event", "wrap", "incoming", "link"} <= set(saved) and sum(saved.values()) > 40, saved


def test_a_stop_and_its_correction_step_by_step(pair):  # C04, MD-05
    call(pair.acting("U2"), "incoming", marketId="us", phone=ZARA, callUuid="a", eventId="a1", outcome="Missed")
    call(pair, "wrap", last(pair)["id"], baseVersion=last(pair)["version"], disposition="Wrong number", note="", wrongNumberReason="Confirmed wrong number", confirmWrongNumber=True)
    start(pair, "DEMO-702")
    assert "wrong-number" in call(pair, "start", "DEMO-702", baseVersion=version(pair, "DEMO-702"), requestId="r1", phone="")
    pair.at("2026-12-30T12:00:00.000Z")
    call(pair, "correct", last(pair)["id"], baseVersion=last(pair)["version"], correctionReason="The number is right")
    task = next(t for t in pair.state["tasks"] if t["sourceType"] == "call" and t["step"] == "callback")
    assert task["status"] == "open" and task["firstMissedAt"] == task["originalDueAt"] == "2026-12-30T09:00:00.000Z"  # restored with its own deadline, already missed
    assert call(pair, "start", "DEMO-702", baseVersion=version(pair, "DEMO-702"), requestId="r2", phone="") is None


def test_earlier_deadline_moves_with_the_promise(pair):  # C19, M03.03
    call(pair.acting("U2"), "incoming", marketId="us", phone=ZARA, callUuid="a", eventId="a1", outcome="Missed")
    start(pair, "DEMO-702")
    both(pair, portal.ADD_QUESTIONS, lambda ws, u, i: followups.add_questions(ws, held(ws, i), u, version=held(ws, i)["version"], rows=i["rows"]), {"id": "DEMO-702", "rows": [question(pair, minutes=4000, pick=random.Random(1))]})
    poke(pair, "tickets", "DEMO-702", handover=None)
    pair.at("2026-12-30T10:00:00.000Z")
    call(pair, "link", last(pair)["id"], baseVersion=last(pair)["version"], ticketId="DEMO-702", ticketVersion=version(pair, "DEMO-702"), identityConfirmed=True, identityEvidence="")
    call(pair, "wrap", last(pair)["id"], baseVersion=last(pair)["version"], disposition="Continue in ticket", note="")
    ws = workspace(pair)
    _, tasks = calls.followup_choices(ws, last(pair))
    task = next(t for t in tasks if t.get("questionId"))
    assert call(pair, "follow", last(pair)["id"], baseVersion=last(pair)["version"], callbackCallId="", continuedTaskId=task["id"], continuedTaskState=calls.task_state(task), continuedTaskAccepted=True, continuationNote="Same question") is None
    moved = find(pair, "tasks", task["id"])
    assert moved["dueAt"] == "2026-12-30T09:00:00.000Z" and moved["callObligations"][0]["sourceOwnerAtFirstMiss"] == "U2"


@pytest.mark.parametrize("disposition,note", [("No further contact requested", "😀a"), ("No further contact requested", "😀"), ("Callback required", "😀" * 1000), ("Callback required", "😀" * 1001)])
def test_text_is_measured_as_the_browser_measures_it(pair, disposition, note):
    call(pair.acting("U2"), "incoming", marketId="us", phone=ZARA, callUuid="a", eventId="a1", outcome="Missed")
    call(pair, "wrap", last(pair)["id"], baseVersion=last(pair)["version"], disposition=disposition, note=note)


@pytest.mark.parametrize("reason", ["😀" * 125, "😀" * 126])
def test_a_correction_reason_is_measured_the_same(pair, reason):
    call(pair.acting("U2"), "incoming", marketId="us", phone=ZARA, callUuid="a", eventId="a1", outcome="Missed")
    call(pair, "wrap", last(pair)["id"], baseVersion=last(pair)["version"], disposition="Wrong number", note="", wrongNumberReason="Confirmed wrong number", confirmWrongNumber=True)
    call(pair, "correct", last(pair)["id"], baseVersion=last(pair)["version"], correctionReason=reason)
