"""M06 All Tickets through the API: who may do what, stale screens, retries and people acting at once."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.js import from_ms, ist_local, ms
from reference import ANCHOR

OPEN = "DEMO-800"
SIZES = {"queryTypeId": "QUE-2", "childCategoryId": "QCAT-1"}


def ist(hours):
    return ist_local(from_ms(ms(ANCHOR) + round(hours * 3600000)))


def page(person, ticket=OPEN):
    return person.get("/tickets/" + ticket)


def version(desk, ticket=OPEN):
    return desk.one("SELECT data->>'version' AS v FROM tickets WHERE id=:i", i=ticket)["v"]


def stored(desk, ticket=OPEN):
    return desk.one("SELECT data FROM tickets WHERE id=:i", i=ticket)["data"]


def events(desk, ticket=OPEN):
    return page(desk.person("U1"), ticket)["events"]


def send(person, action, body=None, ticket=OPEN, expect=200, key=None):
    return person.post(f"/tickets/{ticket}/{action}", {"version": page(person, ticket)["version"], **(body or {})}, expect=expect, key=key)


def start(person, ticket=OPEN):
    return send(person, "work", {"start": True}, ticket)


def update(kind="Internal note", text="Called the customer", at=0, **more):
    return {"kind": kind, "text": text, "at": ist(at), **more}


def main_of(desk, child="QCAT-1"):
    return next(r["data"]["parentId"] for r in desk.rows("SELECT data FROM categories WHERE id=:i", i=child))


def ask(desk, status="Follow-up", child="QCAT-1", **more):
    return {**SIZES, "childCategoryId": child, "mainCategoryId": main_of(desk), "status": status, "ownerId": "U2" if status == "Follow-up" else "", "dueAt": ist(5) if status == "Follow-up" else "", **more}


def test_list_search_filters_and_pages(desk):  # M06.01
    person = desk.person("U2")
    first = person.get("/tickets")
    assert first["total"] == desk.one("SELECT count(*) n FROM tickets WHERE NOT COALESCE((data->>'test')::boolean,false)")["n"] and len(first["rows"]) == 10
    everything = [r["id"] for p in range(1, first["pages"] + 1) for r in person.get("/tickets", page=p)["rows"]]
    assert len(everything) == len(set(everything)) == first["total"]
    assert person.get("/tickets", page=9999)["page"] == first["pages"] and person.get("/tickets", page=-3)["page"] == 1
    for words in ("maya.demo@example.com", "+44 7700 900001", "RMA-7003", "DEMO-104"):
        assert person.get("/tickets", q=words)["total"] >= 1, words
    assert person.get("/tickets", q="no such words at all")["rows"] == []
    assert {r["status"] for r in person.get("/tickets", status="Closed")["rows"]} == {"Closed"}
    mine = person.get("/tickets", open_only=True, owner="U2")
    assert mine["ownerName"] == "Rithika" and all(r["status"] not in ("Resolved", "Closed") for r in mine["rows"])


def test_every_ticket_opens_for_every_reader(desk):
    ids = [r["id"] for r in desk.rows("SELECT id FROM tickets")]
    for user in ("U2", "U6", "U7"):
        for i in ids:
            view = page(desk.person(user), i)
            assert len(view["context"]) == 4 and view["customer"]["name"]
    assert "not available" in desk.person("U-DEVELOPER").refused("/tickets/DEMO-104", method="GET", status=403)
    desk.person("U-DEVELOPER").refused("/tickets", method="GET", status=403)
    desk.person("U2").refused("/tickets/NONE-1", method="GET", status=404)


WRITES = {"activity": update(), "state": {"status": "In progress", "note": "x"}, "assignment": {"ownerId": "U2"}, "work": {"start": True}, "handovers": {"action": "Request"}, "classification": {"reason": "x"},
          "follow-ups": {"title": "Contact customer", "ownerId": "U2", "dueAt": "2026-12-30T10:00"}, "questions": {"questions": []}, "answers": {"questionIds": ["x"], "answer": "x", "confirmed": True}, "safety": {"report": "x"},
          "contact-decisions": {"action": "outcome", "messageId": "x"}, "separate-conversation": {"reason": "x"}, "referral": {}}


def test_no_write_without_the_right_role_or_market(desk):  # S11
    before = desk.one("SELECT md5(string_agg(data::text,'' ORDER BY id)) h FROM tickets")
    for user in ("U6", "U7", "U-DEVELOPER"):
        for action, body in WRITES.items():
            desk.person(user).refused(f"/tickets/{OPEN}/{action}", {"version": int(version(desk)), **body})
    # Naveen covers the United Kingdom only.
    abroad = desk.one("SELECT id,data->>'version' v FROM tickets WHERE data->>'country'='United States' AND status='Open' LIMIT 1")
    for action, body in WRITES.items():
        desk.person("U4").refused(f"/tickets/{abroad['id']}/{action}", {"version": int(abroad["v"]), **body})
    view = page(desk.person("U4"), abroad["id"])
    assert not any(view["may"][k] for k in ("work", "assign", "supervise", "classify", "ask"))
    assert desk.one("SELECT md5(string_agg(data::text,'' ORDER BY id)) h FROM tickets") == before


def test_two_people_cannot_both_start(desk):  # D16
    people = [desk.person(u) for u in ("U1", "U2", "U3", "U4", "U5")]
    now = int(version(desk))
    with ThreadPoolExecutor(10) as pool:
        replies = list(pool.map(lambda n: people[n % 5].call("POST", f"/tickets/{OPEN}/work", {"version": now, "start": True}), range(10)))
    won = [n % 5 for n, r in enumerate(replies) if r.status_code == 200]
    assert len(won) == 1 and {r.status_code for r in replies} == {200, 409}
    saved = stored(desk)
    assert saved["workerId"] == people[won[0]].id and sum(e["type"] == "Working now" for e in events(desk)) == 1


def test_takeover_keeps_owner_and_deadlines(desk):  # H03, MD-04
    first, second, lead = desk.person("U3"), desk.person("U2"), desk.person("U5")
    start(first)
    before = stored(desk)
    assert "is working on this ticket" in send(second, "work", {"start": True}, expect=409)["error"]["message"]
    reply = second.call("POST", f"/tickets/{OPEN}/activity", {"version": page(second)["version"], **update()}, expect=409).json()
    assert reply["error"]["code"] == "takeover"
    send(second, "handovers", {"action": "Request"})
    assert page(first)["handover"] == {"to": "Rithika", "own": False} and page(second)["handover"]["own"]
    assert "pending takeover" in send(first, "state", {"status": "In progress", "note": "x"}, expect=422)["error"]["message"]
    assert send(second, "handovers", {"action": "Accept"}, expect=403)["error"]["message"] == "Only the current agent may release this work."
    send(first, "handovers", {"action": "Accept"})
    after = stored(desk)
    assert after["workerId"] == "U2" and (after["ownerId"], after["due"], after["resolutionDue"]) == (before["ownerId"], before["due"], before["resolutionDue"])
    assert "released the case" in page(second)["notice"]
    send(second, "handovers", {"action": "Supervisor transfer", "successorId": "U3", "reason": "Shift handover"}, expect=403)
    send(lead, "handovers", {"action": "Supervisor transfer", "successorId": "U7", "reason": "Shift handover"}, expect=422)
    lead.refused(f"/tickets/{OPEN}/handovers", {"version": page(lead)["version"], "action": "Supervisor transfer", "successorId": "U3", "reason": "Because"}, 422)
    send(lead, "handovers", {"action": "Supervisor transfer", "successorId": "U3", "reason": "Shift handover"})
    assert stored(desk)["workerId"] == "U3" and len(stored(desk)["handoverHistory"]) == 3


def test_owner_acts_while_a_takeover_is_answered(desk):
    """Release and withdraw arrive together: one wins, and the ticket has one worker either way."""
    first, second = desk.person("U3"), desk.person("U2")
    start(first)
    send(second, "handovers", {"action": "Request"})
    now = page(first)["version"]
    with ThreadPoolExecutor(2) as pool:
        replies = [f.result() for f in (pool.submit(first.call, "POST", f"/tickets/{OPEN}/handovers", {"version": now, "action": "Accept"}), pool.submit(second.call, "POST", f"/tickets/{OPEN}/handovers", {"version": now, "action": "Withdraw"}))]
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert stored(desk)["workerId"] == ("U2" if replies[0].status_code == 200 else "U3") and "handover" not in stored(desk)


def test_an_update_saves_once_and_an_old_screen_is_refused(desk):  # D10, retry
    person, body = desk.person("U2"), None
    body = {"version": page(person)["version"], **update(text="Shared the tracking link")}
    with ThreadPoolExecutor(5) as pool:
        replies = list(pool.map(lambda _: person.call("POST", f"/tickets/{OPEN}/activity", body, key="one"), range(5)))
    assert {r.status_code for r in replies} == {200} and sum(e["text"] == "Shared the tracking link" for e in events(desk)) == 1
    assert stored(desk)["workerId"] == "U2"
    assert "Your draft is kept" in person.refused(f"/tickets/{OPEN}/activity", body, 409)


def test_a_refused_update_changes_nothing(desk):
    person, before = desk.person("U2"), stored(desk)
    for bad in (update(text="  "), update(kind="Anything"), update(at=2), update(kind="Customer update sent"), update(kind="Remedy outcome confirmed", confirmed=True), update(kind="Customer update sent", confirmed=True, taskId="TASK-26x"), update(at=-9000), {**update(), "at": "soon"}):
        person.refused(f"/tickets/{OPEN}/activity", {"version": before["version"], **bad}, 422)
    assert stored(desk) == before


def test_a_customer_reply_waits_for_the_worker(desk):  # D11, H05
    worker, other = desk.person("U2"), desk.person("U3")
    start(worker)
    send(other, "activity", update("Customer reply received", "Thank you"))
    assert stored(desk)["workerId"] == "U2"
    note = page(worker)["contacts"][0]
    assert (note["mayAnswer"], note["mayAcknowledge"], note["mayFlag"], note["mayReview"]) == (True, True, True, False)
    assert not any(page(other)["contacts"][0][k] for k in ("mayAnswer", "mayAcknowledge", "mayFlag"))
    assert "latest customer update" in send(worker, "state", {"status": "Resolved", "note": "Done"}, expect=422)["error"]["message"]
    send(worker, "contact-decisions", {"action": "courtesy", "messageId": note["id"], "reason": "Customer thanked us without raising a new point"})
    assert page(worker)["contacts"] == []


def test_safety_flag_needs_a_manager_then_a_real_outcome(desk):  # MD-06
    worker, lead = desk.person("U2"), desk.person("U5")
    start(worker)
    send(worker, "safety", {"report": "The customer says the filter smells burnt"})
    view, line = page(worker), page(worker)["triage"][0]
    note = view["contacts"][0]
    assert line["kind"] == "Safety" and line["pending"] and note["waiting"] and not note["mayReview"]
    decision = {"action": "escalation", "messageId": note["id"], "decision": "Reviewed and cleared", "reason": "Checked the photos", "confirmed": True}
    send(worker, "contact-decisions", decision, expect=422)
    outcome = {"action": "outcome", "messageId": note["id"], "channel": "Phone", "contactAt": ist(0), "reference": "CALL-1", "confirmed": True}
    assert "manager" in send(worker, "contact-decisions", outcome, expect=422)["error"]["message"]
    assert page(lead)["contacts"][0]["mayReview"]
    send(lead, "contact-decisions", decision)
    assert page(worker)["triage"][0]["status"] == "Customer outcome due"
    send(worker, "contact-decisions", outcome)
    assert page(worker)["contacts"] == [] and page(worker)["triage"][0]["updatedAt"]


def finish_tasks(person, ticket=OPEN):
    for task in page(person, ticket)["tasks"]:
        detail = person.get("/tasks/" + task["id"])
        person.post(f"/tasks/{task['id']}/completion", {"version": detail["version"], "outcome": detail["outcomes"][0], "note": "Spoke to the customer", "confirmed": True})


def test_resolve_close_and_reopen(desk):  # H06, H07
    worker, lead = desk.person("U2"), desk.person("U5")
    start(worker)
    assert "outstanding" in send(worker, "state", {"status": "Resolved", "note": "Done"}, expect=422)["error"]["message"]
    finish_tasks(worker)
    send(worker, "state", {"status": "Closed", "note": "Done", "confirmed": True}, expect=422)
    send(worker, "state", {"status": "Resolved", "note": "Agreed with the customer"})
    view = page(lead)
    assert view["prior"] == "Resolved: Agreed with the customer" and view["worker"] == "" and page(worker)["prior"] is None
    assert "claim closure" in send(lead, "state", {"status": "Closed", "note": "Done", "confirmed": True}, expect=422)["error"]["message"]
    with ThreadPoolExecutor(2) as pool:  # two people close the same resolution
        now = page(lead)["version"]
        replies = list(pool.map(lambda p: p.call("POST", f"/tickets/{OPEN}/state", {"version": now, "status": "Closed", "note": "Done", "confirmed": True, "takeClosure": True}), (lead, desk.person("U1"))))
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert sum(e["text"] == "Closed: Done" for e in events(desk)) == 1
    assert "Reopen" in send(worker, "follow-ups", {"title": "Contact customer", "ownerId": "U2", "dueAt": ist(5)}, expect=422)["error"]["message"]
    send(lead, "state", {"status": "Open", "note": "The customer wrote again"})
    assert stored(desk)["previousResolutions"] and [t["title"] for t in page(worker)["tasks"]] == ["Review reopened customer issue"]


def test_a_new_obligation_beats_a_resolution(desk):
    """A follow-up added while a colleague resolves: the ticket never closes over an open promise."""
    worker, lead = desk.person("U2"), desk.person("U5")
    start(worker)
    finish_tasks(worker)
    now = page(worker)["version"]
    with ThreadPoolExecutor(2) as pool:
        replies = [f.result() for f in (pool.submit(worker.call, "POST", f"/tickets/{OPEN}/state", {"version": now, "status": "Resolved", "note": "Done"}),
                                        pool.submit(worker.call, "POST", f"/tickets/{OPEN}/follow-ups", {"version": now, "title": "Contact customer", "ownerId": "U3", "dueAt": ist(5)}))]
    assert sorted(r.status_code == 200 for r in replies) == [False, True]
    assert (stored(desk)["status"] == "Resolved") == (not page(lead)["tasks"])


def test_changing_and_finishing_a_follow_up(desk):  # M06.05, MD-03
    owner, other, lead = desk.person("U2"), desk.person("U7"), desk.person("U5")
    task = page(owner)["tasks"][0]["id"]
    detail = owner.get("/tasks/" + task)
    assert detail["mayEdit"] and detail["maySnooze"] and {p["id"] for p in detail["people"]} >= {"U2", "U3"} and "U6" not in {p["id"] for p in detail["people"]}
    view = other.get("/tasks/" + task)
    assert not any(view[k] for k in ("mayEdit", "mayComplete", "maySnooze")) and "people" not in view
    change = {"version": detail["version"], "ownerId": "U3", "dueAt": ist(30), "reason": "Customer asked for tomorrow"}
    other.refused(f"/tasks/{task}/changes", change, 403)
    for bad in ({"ownerId": "U6"}, {"dueAt": ist(-1)}, {"reason": " "}, {"dueAt": "later"}):
        owner.refused(f"/tasks/{task}/changes", {**change, **bad}, 422)
    lead.post(f"/tasks/{task}/changes", change)
    owner.refused(f"/tasks/{task}/changes", change, 409)  # an old screen
    after = owner.get("/tasks/" + task)
    assert after["owner"] == "Brinda" and after["originalDueAt"] == detail["originalDueAt"] and after["history"][0]["before"]["owner"] == "Rithika"
    lead.refused(f"/tasks/{task}/changes", {**change, "ownerId": "U2"}, 409)
    owner.refused(f"/tasks/{task}/reminder", {"version": after["version"]}, 403)
    third = desk.person("U3")
    third.post(f"/tasks/{task}/reminder", {"version": after["version"]})
    third.refused(f"/tasks/{task}/reminder", {"version": after["version"] + 1, "at": ist(-1)}, 422)
    third.post(f"/tasks/{task}/reminder", {"version": after["version"] + 1, "at": ist(2)})
    assert third.get("/tasks/" + task)["dueAt"] == after["dueAt"]
    done = {"version": after["version"] + 2, "outcome": "Customer contacted", "note": "Spoke", "confirmed": True}
    assert "Start working" in third.refused(f"/tasks/{task}/completion", done, 403)
    start(third)
    third.refused(f"/tasks/{task}/completion", {**done, "confirmed": False}, 422)
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda n: third.call("POST", f"/tasks/{task}/completion", done, key=f"k{n % 2}"), range(4)))
    assert sum(e["type"] == "Follow-up completed" for e in events(desk)) == 1 and 200 in {r.status_code for r in replies}
    third.refused(f"/tasks/{task}/completion", done)


def test_questions_added_and_answered_on_the_ticket(desk):  # D01, D09, H01
    person = desk.person("U2")
    send(person, "questions", {"questions": [ask(desk)]}, expect=403)  # nobody has started work
    start(person)
    choices = person.get(f"/tickets/{OPEN}/forms/questions")
    assert choices["existing"] == 0 and choices["choices"]["owners"]
    reply = send(person, "questions", {"questions": [ask(desk), ask(desk, child="QCAT-2"), ask(desk, "Answered", "QCAT-4")], "proof": {"channel": "Email", "at": ist(0), "reference": "MAIL-1"}})
    assert reply["summary"] == "3 questions · 2 pending"
    rows = page(person)["questions"]
    assert [q["done"] for q in rows] == [False, False, True] and rows[0]["waiting"]
    body = {"questionIds": [rows[0]["id"], rows[1]["id"]], "answer": "Sent one reply", "confirmed": True, "proof": {"channel": "Email", "at": ist(0), "reference": "MAIL-2"}}
    send(person, "answers", {**body, "questionIds": []}, expect=422)
    send(person, "answers", {**body, "questionIds": [rows[2]["id"]]}, expect=422)
    assert send(person, "answers", body)["summary"] == "3 questions · all answered"
    assert stored(desk)["status"] == "Open"  # answering never moves the ticket status


def test_only_a_manager_corrects_the_classification(desk):
    agent, lead = desk.person("U2"), desk.person("U5")
    agent.refused(f"/tickets/{OPEN}/forms/classification", method="GET", status=403)
    offer = lead.get(f"/tickets/{OPEN}/forms/classification")
    new = next(n for n in offer["categories"] if n["parentId"] and n["id"] != offer["current"]["childCategoryId"])
    body = {"queryTypeId": new["queryTypeId"], "mainCategoryId": new["parentId"], "childCategoryId": new["id"], "productId": offer["current"]["productId"], "reason": "The customer explained"}
    send(agent, "classification", body, expect=403)
    send(lead, "classification", {**body, "reason": " "}, expect=422)
    send(lead, "classification", {**body, "childCategoryId": "QCAT-NONE"}, expect=422)
    send(lead, "classification", body)
    kept = stored(desk)["classificationHistory"][-1]
    assert kept["before"]["categoryId"] and kept["after"]["categoryId"] == new["id"] and kept["actorId"] == "U5"
    send(lead, "classification", body, expect=422)  # nothing changed


def test_assignment_and_offers(desk):
    lead, agent = desk.person("U5"), desk.person("U3")
    people = {p["id"] for p in lead.get(f"/tickets/{OPEN}/forms/assign")["people"]}
    assert "U3" in people and not people & {"U6", "U7", "U-DEVELOPER"}
    send(lead, "assignment", {"ownerId": "U7"}, expect=422)
    due = stored(desk)["due"]
    send(lead, "assignment", {"ownerId": "U3"})
    assert stored(desk)["ownerId"] == "U3" and stored(desk)["due"] == due
    start(agent)
    assert "Request takeover" in send(lead, "assignment", {"ownerId": "U2"}, expect=403)["error"]["message"]
    agent.refused(f"/tickets/{OPEN}/forms/handover", method="GET", status=403)
    assert lead.get(f"/tickets/{OPEN}/forms/handover")["reasons"]


def test_removed_access_stops_work_in_an_open_session(desk):  # permission removal while signed in
    person = desk.person("U2")
    start(person)
    now = page(person)["version"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='cs' AND grant_key<>'read' AND valid_to IS NULL"))
    for action, body in (("activity", update()), ("work", {"start": False}), ("state", {"status": "In progress", "note": "x"}), ("questions", {"questions": [ask(desk)]})):
        person.refused(f"/tickets/{OPEN}/{action}", {"version": now, **body}, 403)
    assert page(person)["may"]["record"] is False


def test_an_update_draft_belongs_to_its_writer_and_ticket(desk):  # BR-14
    person, other = desk.person("U2"), desk.person("U3")
    person.call("PUT", f"/drafts/ticket/{OPEN}", {"body": {"text": "half an update", "key": "k1"}}, expect=200)
    assert other.get(f"/drafts/ticket/{OPEN}")["body"] is None and person.get("/drafts/ticket/DEMO-803")["body"] is None
    person.refused("/drafts/ticket/NOPE", method="GET", status=404)
    send(person, "activity", update(text="half an update, finished"), key="k1")
    assert person.get(f"/drafts/ticket/{OPEN}")["body"] is None


def test_replies_about_a_late_deadline_are_live(desk):  # MD-03
    person = desk.person("U2")
    due = page(person)["tasks"][0]["dueAt"]
    desk.at(from_ms(ms(due) + 90 * 60000))
    row = page(person)["tasks"][0]
    assert row["overdue"] and row["minutesLate"] == 90 and row["firstMissedAt"] == due and row["missedBy"] == "Rithika"


@pytest.mark.parametrize("user,allowed", [("U1", True), ("U2", True), ("U6", False)])
def test_order_correction_from_the_ticket(desk, user, allowed):  # MD-12-T05
    person = desk.person(user)
    if not allowed:
        return person.refused(f"/tickets/{OPEN}/forms/order", method="GET", status=403)
    offer = person.get(f"/tickets/{OPEN}/forms/order")
    body = {"field": "order", "customerId": offer["customerId"], "ticketId": OPEN, "after": "UK-NEW-1", "source": "Customer confirmation", "reason": "Wrong digit", "baseVersion": offer["version"]}
    start(desk.person("U3"))
    person.refused("/corrections", body, 409)  # the ticket moved on
    assert "Request takeover" in person.refused("/corrections", {**body, "baseVersion": page(person)["version"]}, 403)
    send(desk.person("U3"), "work", {"start": False})
    person.post("/corrections", {**body, "baseVersion": page(person)["version"]})
    assert stored(desk).get("order") != "UK-NEW-1"  # nothing changes before the independent review


# ---- found by the independent check ---------------------------------------------------------

def test_a_passed_deadline_does_not_make_an_open_form_out_of_date(desk):
    person = desk.person("U2")
    start(person)
    task = page(person)["tasks"][0]
    before = person.get("/tasks/" + task["id"])
    desk.at(from_ms(ms(task["dueAt"]) + 5000))  # passed, and the scheduled check has not run
    late = person.get("/tasks/" + task["id"])
    assert late["overdue"] and late["history"][0]["action"] == "Deadline missed" and late["version"] == before["version"]
    person.post(f"/tasks/{task['id']}/completion", {"version": before["version"], "outcome": before["outcomes"][0], "note": "Spoke", "confirmed": True})
    done = person.get("/tasks/" + task["id"])
    assert done["firstMissedAt"] == task["dueAt"] and done["missedBy"] == "Rithika"


def test_the_page_says_how_far_someone_else_has_moved_the_ticket(desk):
    worker, other = desk.person("U2"), desk.person("U3")
    start(worker)
    seen = page(worker)["othersChanges"]
    send(other, "activity", update("Customer reply received", "One more thing"))
    offer = worker.get(f"/tickets/{OPEN}/forms/followup")
    send(worker, "follow-ups", {"title": offer["titles"][0], "ownerId": "U2", "dueAt": offer["dueAt"]})
    assert page(worker)["othersChanges"] == seen + 1  # the reply; not one's own follow-up


def test_choices_show_roles_and_a_closed_ticket_offers_no_follow_up(desk):
    person = desk.person("U1")
    assert "Naveen · Country Manager + CS Executive" in [p["label"] for p in person.get(f"/tickets/{OPEN}/forms/assign")["people"]]
    assert "Reopen this ticket" in person.refused("/tickets/DEMO-801/forms/followup", method="GET", status=422)


def test_unknown_addresses_are_answered_here(desk):
    person = desk.person("U2")
    for path in ("/tickets/DEMO-800%2F", "/tickets/", "/drafts/ticket/DEMO-800%2F"):
        reply = person.call("GET", path)
        assert reply.status_code == 404 and reply.json()["error"]["message"]


def test_a_draft_needs_access_to_the_ticket(desk):
    person = desk.person("U-DEVELOPER")
    for ref in (OPEN, "NOPE"):
        person.refused(f"/drafts/ticket/{ref}", method="GET", status=404)
        person.refused(f"/drafts/ticket/{ref}", {"body": {"text": "x", "key": "k"}}, 404, method="PUT")


def test_a_new_query_is_first_in_the_list(desk):  # the approved list puts it above older tickets
    from test_m05_new_query import body
    person = desk.person("U2")
    older = [r["id"] for r in person.get("/tickets")["rows"]]
    made = [person.post("/contacts", body(desk))["id"] for _ in range(1)]
    made.append(person.post("/contacts", body(desk, customer="CUS-520"))["id"])
    assert [r["id"] for r in person.get("/tickets")["rows"]] == [*made[::-1], *older[:8]]


def test_an_entry_whose_answer_was_lost_is_recognised(desk):  # BR-14, retry
    person = desk.person("U2")
    draft = f"/drafts/ticket/{OPEN}"
    keep = lambda text, key: person.call("PUT", draft, {"body": {"text": text, "key": key}}, expect=200)  # noqa: E731
    copies = lambda text: sum(e["text"] == text for e in events(desk))  # noqa: E731
    keep("First part", "a")
    assert person.get(draft)["body"]["text"] == "First part"
    send(person, "activity", update(text="First part"), key="a")
    keep("First part", "a")  # the page never heard the answer and stores the same words again
    later = person.call("POST", f"/tickets/{OPEN}/activity", {"version": page(person)["version"], **update(text="First part", at=0)}, key="a", expect=409).json()
    assert later["error"]["code"] == "idempotency_mismatch"
    assert later["error"]["details"]["entry"]["text"] == "First part" and later["error"]["details"]["entry"]["kind"] == "Internal note"
    assert person.get(draft)["body"] is None and copies("First part") == 1
    # Words added meanwhile are the next entry, under a key of their own.
    keep("First part and more", "a")
    rest = person.get(draft)
    assert rest["body"]["text"] == "and more" and rest["body"]["key"] != "a"
    send(person, "activity", update(text="and more"), key=rest["body"]["key"])
    assert copies("First part") == copies("and more") == 1 and person.get(draft) == {"body": None}


def test_words_stored_during_a_save_stay(desk):
    person = desk.person("U2")
    person.call("PUT", f"/drafts/ticket/{OPEN}", {"body": {"text": "One. Two.", "key": "a"}}, expect=200)
    send(person, "activity", update(text="One."), key="a")
    assert person.get(f"/drafts/ticket/{OPEN}")["body"]["text"] == "Two."


@pytest.mark.parametrize("stored_text,left", [("Told her", None), ("Told her  ", None), ("Told her. Then more", ". Then more"), ("Told herself nothing", "Told herself nothing"), ("Told", "Told"), ("Something else", "Something else")])
def test_only_words_that_were_saved_leave_the_draft(desk, stored_text, left):
    person = desk.person("U2")
    send(person, "activity", update(text="Told her"), key="a")
    person.call("PUT", f"/drafts/ticket/{OPEN}", {"body": {"text": stored_text, "key": "a"}}, expect=200)
    body = person.get(f"/drafts/ticket/{OPEN}")["body"]
    assert (body and body["text"]) == left and (not body or body["key"] != "a")
