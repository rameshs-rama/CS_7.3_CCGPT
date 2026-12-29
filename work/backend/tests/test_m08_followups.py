"""M08 Follow-ups through the API: staff scenarios, reminders shown once, and people acting at the same moment."""
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.background import deadlines
from phoenix.domain.reminders import MISSED
from phoenix.js import from_ms, ist_date, ist_local, ms
from reference import ANCHOR
from test_m05_new_query import MODELS, SIZES, body as contact
from test_m06_tickets import OPEN, events, page, send, start, update


def later(hours):
    return from_ms(ms(ANCHOR) + round(hours * 3600000))


def two_questions(desk, person="U2"):
    """A call for Maya with sizes and models both left on follow-up."""
    who = desk.person(person)
    ticket = who.post("/contacts", contact(desk, [(SIZES, "Follow-up"), (MODELS, "Follow-up")]))["id"]
    if page(who, ticket)["worker"] != who.get("/me")["name"]:
        start(who, ticket)
    return who, ticket


def listed(person, **filters):
    first = person.get("/tasks", **filters)
    return [r["id"] for p in range(1, first["pages"] + 1) for r in person.get("/tasks", **{**filters, "page": p})["rows"]]


def change(person, task_id, expect=200, **values):
    now = person.get("/tasks/" + task_id)
    return person.post(f"/tasks/{task_id}/changes", {"version": now["version"], "ownerId": now["ownerId"], "dueAt": ist_local(now["dueAt"]), "reason": "Agreed with the customer", **values}, expect=expect)


def test_one_answer_leaves_the_other_question_open(desk):  # D14, M08.03
    who, ticket = two_questions(desk)
    send(who, "answers", {"questionIds": [ticket + "-Q1"], "answer": "Answered only the size question", "confirmed": True}, ticket)
    tasks = {t["sourceId"]: t for t in page(who, ticket)["tasks"]}
    assert len(tasks) == 1 and next(iter(tasks.values()))["title"]
    assert send(who, "state", {"status": "Resolved", "note": "Done", "confirmed": True}, ticket, expect=422)
    assert len(listed(who, q=ticket, view="History")) == 1


def test_an_exact_question_finds_only_its_own_follow_up(desk):  # D15, M08.01
    who, ticket = two_questions(desk)
    for question in ("-Q1", "-Q2", "-q2"):
        found = who.get("/tasks", q=ticket + question)
        assert found["total"] == 1 and who.get("/tasks/" + found["rows"][0]["id"])["questionId"] == ticket + question.upper()
    assert who.get("/tasks", q=ticket)["total"] == 2


def test_an_exact_task_comes_before_partial_matches(desk):
    person = desk.person("U2")
    assert listed(person, q="task-1")[0] == "TASK-1" and len(listed(person, q="TASK-1")) > 1


def test_no_extra_commitment_during_a_takeover(desk):  # H04
    who, ticket = two_questions(desk)
    other = desk.person("U3")
    send(other, "handovers", {"action": "Request"}, ticket)
    for person in (who, other):
        reply = send(person, "follow-ups", {"title": "Contact customer", "ownerId": "U3", "dueAt": ist_local(later(30))}, ticket, expect=None)
        assert reply["error"]["message"] == "Complete or decline the pending takeover before changing the status, owner or deadline."
    first = page(who, ticket)["tasks"][0]
    assert "takeover" in change(who, first["id"], expect=None, ownerId="U3")["error"]["message"]
    assert len(page(who, ticket)["tasks"]) == 2


def test_the_new_worker_answers_both_and_owners_stay_on_record(desk):  # H05
    who, ticket = two_questions(desk)
    other = desk.person("U3")
    send(other, "handovers", {"action": "Request"}, ticket)
    send(who, "handovers", {"action": "Accept"}, ticket)
    ids = [t["id"] for t in page(other, ticket)["tasks"]]
    send(other, "answers", {"questionIds": [ticket + "-Q1", ticket + "-Q2"], "answer": "Confirmed sizes and models on callback.", "confirmed": True}, ticket)
    tasks = [desk.one("SELECT data FROM tasks WHERE id=:i", i=i)["data"] for i in ids]
    assert [(t["ownerId"], t["status"]) for t in tasks] == [("U2", "completed")] * 2
    assert [r["data"]["answeredById"] for r in desk.rows("SELECT data FROM questions WHERE ticket_id=:t ORDER BY id", t=ticket)] == ["U3", "U3"]


def test_only_readers_see_follow_ups_and_reminders(desk):
    nobody = desk.person("U-DEVELOPER")
    for path in ("/tasks", "/reminders", "/tasks/TASK-1"):
        nobody.refused(path, status=403, method="GET")
    nobody.refused("/reminders/alerts", status=403)
    for user in ("U1", "U2", "U4", "U5", "U6", "U7"):
        assert desk.person(user).get("/tasks")["total"] > 10  # one shared history for every market


def test_pages_views_and_periods_are_checked(desk):
    person = desk.person("U1")
    first = person.get("/tasks")
    everything = listed(person)
    assert len(everything) == len(set(everything)) == first["total"] and len(first["rows"]) == 10
    assert person.get("/tasks", page=999)["page"] == first["pages"] and person.get("/tasks", page=-1)["page"] == 1
    assert [r["dueAt"] for r in first["rows"]] == sorted((r["dueAt"] for r in first["rows"]), key=ms)
    for wrong in ({"view": "Everything"}, {"view": MISSED, "start": "2026-13-40"}, {"view": MISSED, "start": "2026-12-20", "end": "2026-12-01"}, {"view": MISSED, "start": "yesterday"}):
        person.call("GET", "/tasks", **wrong, expect=422)


def test_a_missed_deadline_keeps_its_period_and_owner(desk):  # MD-03-T04, MD-03-T05, M08.05
    person = desk.person("U2")
    day = ist_date(later(3))
    start(person)
    task = send(person, "follow-ups", {"title": "Contact customer", "ownerId": "U2", "dueAt": ist_local(later(3))})
    task = max(listed(person, q=OPEN), key=lambda i: int(i[5:]))
    desk.at(later(4))
    period = {"view": MISSED, "start": day, "end": day}
    assert task in listed(person, **period)
    before = desk.one("SELECT data FROM tasks WHERE id=:i", i=task)["data"]
    change(person, task, ownerId="U3", dueAt=ist_local(later(60)))
    desk.at(later(30))
    row = next(r for r in person.get("/tasks", **period, q=task)["rows"] if r["id"] == task)
    assert row["owner"] == "Brinda" and row["missedBy"] == "Rithika" and row["firstMissedAt"] == before["dueAt"]
    assert task in listed(person, **period, missed_owner="U2") and task not in listed(person, **period, missed_owner="U3")
    now = person.get("/tasks/" + task)
    person.post(f"/tasks/{task}/completion", {"version": now["version"], "outcome": "Customer contacted", "note": "Spoke to Maya", "confirmed": True})
    assert task in listed(person, **period) and task in listed(person, view="History", q=task) and task not in listed(person)
    assert task not in listed(person, view=MISSED, start=ist_date(later(30)), end=ist_date(later(30)))
    assert person.get("/tasks/" + task)["originalDueAt"] == before["dueAt"]


def test_same_minute_keeps_the_seconds_and_a_real_change_moves_the_reminder(desk):  # M08.02
    person = desk.person("U2")
    start(person)
    task = next(t for t in page(person)["tasks"])["id"]
    before = person.get("/tasks/" + task)
    change(person, task, ownerId="U3")
    same = person.get("/tasks/" + task)
    assert same["dueAt"] == before["dueAt"] and same["remindAt"] == before["remindAt"]
    change(person, task, dueAt=ist_local(later(50)))
    moved = person.get("/tasks/" + task)
    assert ms(moved["dueAt"]) - ms(moved["remindAt"]) == 3600000 and moved["originalDueAt"] == before["originalDueAt"]
    person.refused(f"/tasks/{task}/changes", {"version": moved["version"], "ownerId": "U3", "dueAt": ist_local(later(60)), "reason": " "}, 422)


def test_an_alert_is_announced_once(desk):  # M08.04
    person = desk.person("U2")
    waiting = person.get("/reminders")
    assert waiting["alerts"] and {r["id"] for r in waiting["rows"]} <= {t["id"] for t in [*waiting["rows"], *waiting["team"]]}
    with ThreadPoolExecutor(8) as pool:  # several tabs ask at the same moment
        said = list(pool.map(lambda _: person.post("/reminders/alerts")["alerts"], range(8)))
    assert sum(said) == waiting["alerts"] and person.get("/reminders")["alerts"] == 0
    # A snoozed reminder is a new one at its new time, and only then.
    row = next(r for r in waiting["rows"] if r["maySnooze"])
    person.post(f"/tasks/{row['id']}/reminder", {"version": row["version"]})
    after = person.get("/reminders")
    assert row["id"] not in [r["id"] for r in after["rows"]] and after["alerts"] == 0
    assert person.get("/tasks/" + row["id"])["dueAt"] == row["dueAt"]
    desk.at(later(.3))
    assert row["id"] in [r["id"] for r in person.get("/reminders")["rows"]] and person.post("/reminders/alerts")["alerts"] == 1
    assert desk.person("U3").get("/reminders")["alerts"] >= 0  # another person's alerts are separate
    assert person.post("/reminders/alerts")["alerts"] == 0


def test_alerts_missed_while_the_desk_was_down_arrive_once(desk):  # M08.04 downtime
    person = desk.person("U2")
    person.post("/reminders/alerts")
    desk.at(later(400))  # nothing ran for more than two weeks
    waiting = person.get("/reminders")["alerts"]
    assert waiting and person.post("/reminders/alerts")["alerts"] == waiting and person.post("/reminders/alerts")["alerts"] == 0
    for _ in range(3):
        deadlines.mark_missed_deadlines()
    late = desk.rows("SELECT data FROM tasks WHERE status='open'")
    assert all(sum(h["action"] == "Deadline missed" for h in r["data"]["history"]) <= 1 for r in late)
    assert all(r["data"]["firstMissedAt"] == r["data"]["dueAt"] for r in late if ms(r["data"]["dueAt"]) < ms(later(400)) and not r["data"].get("recoveryDueAt"))


def test_managers_keep_seeing_overdue_work_an_agent_snoozed(desk):
    agent, manager, elsewhere = desk.person("U2"), desk.person("U5"), desk.person("U4")
    row = next(r for r in agent.get("/reminders")["rows"] if r["overdue"] and r["maySnooze"])
    agent.post(f"/tasks/{row['id']}/reminder", {"version": row["version"], "at": ist_local(later(10))})
    assert row["id"] not in [r["id"] for r in agent.get("/reminders")["rows"]] and not agent.get("/reminders")["team"]
    assert row["id"] in [r["id"] for r in manager.get("/reminders")["team"]]
    countries = {r["ticketId"]: desk.one("SELECT country FROM tickets WHERE id=:i", i=r["ticketId"])["country"] for r in elsewhere.get("/reminders")["team"] if r["ticketId"]}
    assert set(countries.values()) <= {"United Kingdom"}


def test_only_the_reminded_person_can_snooze(desk):
    row = next(r for r in desk.person("U2").get("/reminders")["rows"] if r["maySnooze"])
    for other in ("U1", "U5", "U3", "U-DEVELOPER"):
        desk.person(other).refused(f"/tasks/{row['id']}/reminder", {"version": row["version"]}, 403)
    desk.person("U2").refused(f"/tasks/{row['id']}/reminder", {"version": row["version"], "at": ist_local(later(-1))}, 422)
    desk.person("U2").refused(f"/tasks/{row['id']}/reminder", {"version": row["version"], "at": "soon"}, 422)


def protected(desk):
    """One Safety review and one Finance check on a single ticket."""
    who = desk.person("U2")
    start(who)
    send(who, "activity", update("Internal note", "My child is bleeding and I raised a chargeback with my bank"))
    return {r["data"]["step"]: r["data"] for r in desk.rows("SELECT data FROM tasks WHERE ticket_id=:t AND status='open'", t=OPEN) if r["data"]["step"] in ("email-escalation", "verify-payment")}


def test_protected_tasks_have_no_generic_shortcut(desk):  # M08.03, MD-06, MD-07
    held = protected(desk)
    assert set(held) == {"email-escalation", "verify-payment"} and held["email-escalation"]["ownerId"] != held["verify-payment"]["ownerId"]
    for task in held.values():
        for user in ("U1", "U2", "U4", "U5", "U7"):
            person = desk.person(user)
            now = person.get("/tasks/" + task["id"])
            assert not (now["mayEdit"] or now["mayComplete"] or now["maySnooze"])
            person.refused(f"/tasks/{task['id']}/completion", {"version": now["version"], "outcome": "Issue reviewed", "note": "x", "confirmed": True})
            person.refused(f"/tasks/{task['id']}/changes", {"version": now["version"], "ownerId": user, "dueAt": ist_local(later(90)), "reason": "x"})
            person.refused(f"/tasks/{task['id']}/reminder", {"version": now["version"]})
    backup = held["email-escalation"]["backupId"]
    assert held["email-escalation"]["id"] in [r["id"] for r in desk.person(backup).get("/reminders")["rows"]]


def test_a_finance_owner_who_missed_the_deadline_stays_on_record(desk):  # MD-07
    task = protected(desk)["verify-payment"]
    holder = task["ownerId"]
    desk.at(later(2))
    with desk.engine.begin() as conn:  # the account is blocked in the moments before the next scheduled check
        conn.execute(sql("UPDATE users SET data=jsonb_set(data,'{status}','\"Blocked\"') WHERE id=:u"), {"u": holder})
    deadlines.route_finance_checks()
    now = desk.one("SELECT data FROM tasks WHERE id=:i", i=task["id"])["data"]
    assert now["ownerId"] != holder and now["ownerAtFirstMiss"] == holder and now["firstMissedAt"] == task["dueAt"]


def test_a_bank_reference_cannot_be_confirmed_by_searching(desk):
    held = protected(desk)["verify-payment"]
    # The shape the approved verifyPayment leaves behind, plus a detail nobody has thought of yet.
    review = {**held["paymentReview"], "status": "No dispute found", "verifiedBy": "U7", "proof": "BANK-A1", "paymentReference": "BANK-B2", "externalReference": "BANK-C3", "currency": "GBP", "later": {"note": "BANK-D4"},
              "history": [*held["paymentReview"]["history"], {"at": ANCHOR, "actorId": "U7", "action": "No dispute found", "proof": "BANK-E5"}]}
    done = {**held, "status": "completed", "outcome": "No dispute found · BANK-F6", "paymentReview": review, "history": [*held["history"], {"at": ANCHOR, "actorId": "U7", "actor": "Vijaykumar", "action": "Completed", "reason": "BANK-G7"}]}
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE tasks SET data=CAST(:d AS jsonb) WHERE id=:i"), {"i": held["id"], "d": json.dumps(done)})
    for secret in ("BANK-A1", "BANK-B2", "BANK-C3", "BANK-D4", "BANK-E5", "BANK-F6", "BANK-G7"):
        for user in ("U2", "U3", "U6"):
            assert listed(desk.person(user), q=secret, view="History") == [], (secret, user)
        assert listed(desk.person("U7"), q=secret, view="History") == [held["id"]]
    assert held["id"] in listed(desk.person("U2"), q=OPEN, view="History") and held["id"] in listed(desk.person("U2"), q="No dispute found", view="History")


def test_the_desk_and_not_the_next_person_notices_a_missed_deadline(desk):
    who = desk.person("U2")
    start(who)
    task = page(who)["tasks"][0]["id"]
    desk.at(later(100))  # the scheduled check has not run yet
    change(who, task, ownerId="U3")
    history = desk.one("SELECT data FROM tasks WHERE id=:i", i=task)["data"]["history"]
    missed = next(h for h in history if h["action"] == "Deadline missed")
    assert (missed["actorId"], missed["actor"], missed["ownerId"]) == ("system", "Workflow", "U2") and history[-1]["actorId"] == "U2"


@pytest.mark.parametrize("other", ["same change", "completion"])
def test_two_people_cannot_settle_one_follow_up_differently(desk, other):
    who = desk.person("U2")
    start(who)
    task = page(who)["tasks"][0]["id"]
    now = who.get("/tasks/" + task)
    moves = [(f"/tasks/{task}/changes", {"version": now["version"], "ownerId": o, "dueAt": ist_local(later(40 + n)), "reason": "Handover"}) for n, o in enumerate(["U3", "U5", "U2", "U1"])]
    if other == "completion":
        moves[1:] = [(f"/tasks/{task}/completion", {"version": now["version"], "outcome": "Customer contacted", "note": "Spoke to Maya", "confirmed": True})] * 3
    count = len(events(desk))
    with ThreadPoolExecutor(4) as pool:
        codes = sorted(r.status_code for r in pool.map(lambda m: who.call("POST", *m), moves))
    assert codes[0] == 200 and all(c in (409, 403, 422) for c in codes[1:]), codes
    assert len(events(desk)) == count + 1


def test_alert_marks_go_when_the_work_is_done(desk):
    person = desk.person("U2")
    person.post("/reminders/alerts")
    assert desk.one("SELECT count(*) n FROM reminder_alerts")["n"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE tasks SET data=jsonb_set(data,'{status}','\"completed\"')"))
    deadlines.remove_old_drafts()
    assert desk.one("SELECT count(*) n FROM reminder_alerts")["n"] == 0


@pytest.mark.parametrize("when", ["0001-01-01T00:00", "0001-01-01T05:29", "1000-01-01T00:00", "9999-12-31T23:59", "0000-01-01T00:00", "2026-02-30T10:00", "", "x"])
def test_a_slip_in_any_date_is_refused(desk, when):
    who = desk.person("U2")
    start(who)
    task = page(who)["tasks"][0]["id"]
    now = who.get("/tasks/" + task)
    sent = [(f"/tasks/{task}/changes", {"version": now["version"], "ownerId": "U2", "dueAt": when, "reason": "x"}), (f"/tickets/{OPEN}/follow-ups", {"version": page(who)["version"], "title": "Contact customer", "ownerId": "U2", "dueAt": when})]
    if when:  # no time means fifteen minutes from now
        sent.append((f"/tasks/{task}/reminder", {"version": now["version"], "at": when}))
        sent.append((f"/tickets/{OPEN}/activity", {**update(), "at": when, "version": page(who)["version"]}))
    assert [who.call("POST", *s).status_code for s in sent] == [422] * len(sent)


def test_offsets_past_the_calendar_are_not_dates():
    assert ms("9999-12-31T23:59-10:00") is None and ms("0001-01-01T00:00+05:30") is None and ms("2026-01-01T00:00Z")
