"""M01 My work through the API: counts against the full lists, hand-over notices, and people acting at the same moment."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text

from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m06_tickets import OPEN, page, send, start
from test_m08_followups import listed

WORKED = "DEMO-104"  # Brinda is working on it; it is assigned to someone else


def tickets(person, **filters):
    first = person.get("/tickets", **filters)
    return [r["id"] for p in range(1, first["pages"] + 1) for r in person.get("/tickets", **{**filters, "page": p})["rows"]]


@pytest.mark.parametrize("who", ["U1", "U2", "U3", "U4", "U5", "U6", "U7"])
def test_every_count_opens_exactly_that_list(desk, who):  # D13, M01.02, M01.05
    desk.at(from_ms(ms(ANCHOR) + 30 * 3600000))
    person = desk.person(who)
    work, everyone, own = person.get("/work"), tickets(person, open_only=True), tickets(person, open_only=True, owner=who)
    assert work["team"]["total"] == len(everyone)
    assert [r["id"] for r in work["team"]["rows"]] == everyone[:6]
    for view, count in work["counts"].items():
        assert count == len(listed(person, view=view)), view
    assert work["counts"]["Overdue"] > 0
    assert [t["id"] for t in work["tasks"]] == listed(person, view="Mine")[:4]
    assert work["own"]["total"] == len(own) and [r["id"] for r in work["own"]["rows"]] == own[:6]
    assert "DEMO-086" not in everyone and "DEMO-041" not in everyone  # resolved and closed


def test_reading_needs_the_grant(desk):
    assert desk.person("U-DEVELOPER").get("/work", expect=403)["error"]["code"] == "denied"


def test_looking_moves_nothing(desk):  # M01.03
    person = desk.person("U2")
    before = desk.one("SELECT data FROM tickets WHERE id=:i", i=WORKED)
    person.get("/work")
    person.get("/tickets/" + WORKED)
    assert desk.one("SELECT data FROM tickets WHERE id=:i", i=WORKED) == before


def notices(person):
    return {n["ticketId"]: n for n in person.get("/work")["notices"]}


def commitments(person, ticket):
    now = page(person, ticket)
    return now["owner"], [(t["id"], t["owner"], t["dueAt"]) for t in now["tasks"]]


def test_a_declined_request_leaves_the_work_and_tells_the_requester(desk):  # H01
    brinda, rithika = desk.person("U3"), desk.person("U2")
    before = commitments(brinda, WORKED)
    send(rithika, "handovers", {"action": "Request"}, WORKED)
    assert "Request · Rithika" in notices(brinda)[WORKED]["text"] and WORKED not in notices(rithika)
    send(brinda, "handovers", {"action": "Decline"}, WORKED)
    told = notices(rithika)[WORKED]
    assert "Decline · Brinda" in told["text"] and told["worker"] == "Brinda" and WORKED not in notices(brinda)
    assert commitments(brinda, WORKED) == before and page(rithika, WORKED)["mine"] is False


def test_a_withdrawn_request_leaves_the_work_and_tells_the_worker(desk):  # H02
    brinda, rithika = desk.person("U3"), desk.person("U2")
    before = commitments(brinda, WORKED)
    send(rithika, "handovers", {"action": "Request"}, WORKED)
    send(rithika, "handovers", {"action": "Withdraw"}, WORKED)
    assert "Withdraw · Rithika" in notices(brinda)[WORKED]["text"] and WORKED not in notices(rithika)
    assert commitments(brinda, WORKED) == before and page(brinda, WORKED)["mine"]
    send(brinda, "handovers", {"action": "Accept"}, WORKED, expect=422)  # nothing is left to release


def test_released_work_reaches_the_successor_with_its_promises(desk):  # H03, M01.05
    brinda, rithika = desk.person("U3"), desk.person("U2")
    before = commitments(brinda, WORKED)
    send(rithika, "handovers", {"action": "Request"}, WORKED)
    send(brinda, "handovers", {"action": "Accept"}, WORKED)
    assert commitments(rithika, WORKED) == before and page(rithika, WORKED)["mine"]
    assert "Accept" in notices(rithika)[WORKED]["text"]


def test_a_supervisor_move_needs_a_reason_and_tells_both_people(desk):  # M01.03
    lead, brinda, rithika = desk.person("U5"), desk.person("U3"), desk.person("U2")
    send(rithika, "handovers", {"action": "Request"}, WORKED)
    lead.refused(f"/tickets/{WORKED}/handovers", {"version": page(lead, WORKED)["version"], "action": "Supervisor transfer", "successorId": "U4", "reason": ""}, 403)
    send(lead, "handovers", {"action": "Supervisor transfer", "successorId": "U4", "reason": "Shift handover"}, WORKED)
    assert all("Supervisor transfer" in notices(p)[WORKED]["text"] for p in (brinda, rithika, desk.person("U4")))


def test_two_releases_of_the_same_work_have_one_winner(desk):  # M01.04
    first, second, lead = desk.person("U2"), desk.person("U3"), desk.person("U5")
    start(first)
    send(second, "handovers", {"action": "Request"})
    now = page(first)["version"]
    with ThreadPoolExecutor(2) as pool:
        replies = [f.result() for f in (pool.submit(first.call, "POST", f"/tickets/{OPEN}/handovers", {"version": now, "action": "Accept"}),
                                        pool.submit(lead.call, "POST", f"/tickets/{OPEN}/handovers", {"version": now, "action": "Supervisor transfer", "successorId": "U4", "reason": "Shift handover"}))]
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert page(lead)["worker"] == ("Brinda" if replies[0].status_code == 200 else "Naveen")


def test_a_resolved_case_leaves_the_counts_at_once(desk):  # M01.04 counters after a commit
    person = desk.person("U2")
    before = person.get("/work")
    with desk.engine.begin() as conn:
        conn.execute(text("UPDATE tickets SET data=jsonb_set(data,'{status}','\"Resolved\"') WHERE id=:i"), {"i": before["team"]["rows"][0]["id"]})
    after = person.get("/work")
    assert after["team"]["total"] == before["team"]["total"] - 1 and after["team"]["rows"][0]["id"] != before["team"]["rows"][0]["id"]


def test_removed_read_access_stops_an_open_session(desk):
    person, admin = desk.person("U3"), desk.person("U1")
    assert person.get("/work")["team"]["total"]
    with desk.engine.begin() as conn:
        conn.execute(text("UPDATE users SET data=jsonb_set(data,'{status}','\"Suspended\"') WHERE id='U3'"))
    assert person.call("GET", "/work").status_code in (401, 403) and admin.get("/work")
