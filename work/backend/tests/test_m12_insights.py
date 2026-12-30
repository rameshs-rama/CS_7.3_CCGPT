"""M12 on the real server: who may see the reports, the applied dates and filters, and what a report leads to."""
import pytest

from sqlalchemy import text as sql
from test_m06_tickets import OPEN, ask as question, ist, send, start

REPORTS = ("/insights/tickets", "/insights/questions")
WEEK = {"from": "2026-12-22", "to": "2026-12-28"}


def ask(person, name, expect=200, **params):
    return person.get("/insights/" + name, expect=expect, **params)


def test_only_people_with_the_insights_and_read_grants(desk):
    held = {(r["user"], r["g"]) for r in desk.rows("SELECT u.user_id AS user,g.grant_key AS g FROM user_roles u JOIN role_grants g USING (role_id) WHERE g.grant_key IN ('insights','read')")}
    seen = {}
    for user in ("U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"):
        allowed = {(user, "insights"), (user, "read")} <= held
        seen[user] = allowed
        for path in REPORTS:
            desk.person(user, fresh=True).get(path, expect=200 if allowed else 403)
    assert seen["U1"] and seen["U5"] and not seen["U-DEVELOPER"]


def test_first_entry_uses_each_reports_own_dates_and_says_when_today_is_partial(desk):
    person = desk.person("U5")
    t, q = ask(person, "tickets")["period"], ask(person, "questions")["period"]
    assert (t["from"], t["to"], t["days"], t["partial"]) == ("2026-11-29", "2026-12-28", 30, False)
    assert (q["from"], q["to"], q["days"], q["partial"]) == ("2026-11-30", "2026-12-29", 30, True)
    chosen = ask(person, "questions", **WEEK)["period"]
    assert (chosen["from"], chosen["to"], chosen["previousFrom"], chosen["previousTo"]) == ("2026-12-22", "2026-12-28", "2026-12-15", "2026-12-21")


def test_the_day_changes_at_midnight_in_india(desk):
    desk.at("2026-12-29T18:29:59.000Z")
    assert ask(desk.person("U5", fresh=True), "questions")["period"]["to"] == "2026-12-29"
    desk.at("2026-12-29T18:30:00.000Z")
    assert ask(desk.person("U5", fresh=True), "questions")["period"]["to"] == "2026-12-30"


@pytest.mark.parametrize("dates", [{"from": "2026-12-28", "to": "2026-12-27"}, {"from": "2026-02-30"}, {"to": "2026-12-30"}, {"from": "yesterday"}, {"from": "2026-13-40"}])
def test_impossible_or_future_dates_are_refused(desk, dates):
    for name in ("tickets", "questions"):
        assert "error" in ask(desk.person("U5"), name, expect=422, **dates)


def test_a_report_number_opens_exactly_those_tickets(desk):
    person = desk.person("U5")
    report = ask(person, "tickets")
    assert report["metrics"]["tickets"] and report["children"] and report["parents"]
    for level, groups in (("parent", report["parents"]), ("child", report["children"])):
        for g in groups:
            f = {"start": report["period"]["from"], "end": report["period"]["to"], "queryTypeId": g["queryTypeId"], "parentId": g["parentId"]}
            if level == "child":
                f.update(childId=g["childId"], categoryId="" if g["parentId"] == "unclassified" else g["childId"] or g["parentId"])
            found = person.get("/tickets", **f)
            assert found["total"] == g["count"], (level, g["name"])
            assert "2026-11-29 to 2026-12-28 IST" in found["report"]
    for w in report["windows"]:
        for g in w["parents"]:
            assert person.get("/tickets", start=w["from"], end=w["to"], queryTypeId=g["queryTypeId"], parentId=g["parentId"])["total"] == g["count"]


def test_every_filter_narrows_and_unknown_ones_find_nothing(desk):
    person = desk.person("U5")
    everything = ask(person, "tickets")["metrics"]["tickets"]
    assert sum(ask(person, "tickets", country=c)["metrics"]["tickets"] for c in ("United Kingdom", "United States", "France")) == everything
    assert ask(person, "tickets", channel="Smoke signal")["metrics"]["tickets"] == 0
    assert ask(person, "tickets", productId="' OR 1=1 --")["metrics"]["tickets"] == 0
    choices = ask(person, "tickets")["choices"]
    kind = choices["queryTypes"][0]["id"]
    narrowed = ask(person, "tickets", queryTypeId=kind)["choices"]
    assert 0 < len(narrowed["parents"]) < len(choices["parents"])


def test_three_questions_two_answered_at_once(desk):
    """The approved exercise: 66.7% immediate, 33.3% pending, one case and one conversation."""
    person = desk.person("U2")
    start(person)
    before = ask(person, "questions")
    assert before["metrics"]["questions"] == 0 and not before["captured"]
    send(person, "questions", {"questions": [question(desk, "Answered"), question(desk, "Answered", "QCAT-2"), question(desk, child="QCAT-4")], "proof": {"channel": "Email", "at": ist(0), "reference": "MAIL-1"}})
    after = ask(person, "questions")
    m = after["metrics"]
    assert (m["questions"], m["immediate"], m["pending"], m["tickets"], m["contacts"]) == (3, 2, 1, 1, 1)
    assert (round(m["immediateRate"], 1), round(m["pendingRate"], 1)) == (66.7, 33.3)
    assert len(ask(person, "questions", mode="together")["groups"]["together"]) == 3 and {g["count"] for g in ask(person, "questions", mode="together")["groups"]["together"]} == {1}
    assert [r["ticketId"] for r in ask(person, "questions", q=OPEN)["selection"]["rows"]] == [OPEN] * 3
    assert ask(person, "questions", q=OPEN)["exact"] == OPEN and ask(person, "questions", q="q1")["metrics"]["questions"] == 1
    assert {s: ask(person, "questions", status=s)["metrics"]["questions"] for s in ("Answered", "Immediate", "Later", "Follow-up")} == {"Answered": 2, "Immediate": 2, "Later": 0, "Follow-up": 1}
    topic = after["groups"]["topics"][0]
    chosen = ask(person, "questions", group="topics", groupId=topic["id"])["selection"]
    assert chosen["name"] == topic["name"] and chosen["metrics"]["questions"] == topic["questions"]


def test_a_ticket_number_means_that_ticket_until_linked_ones_are_asked_for(desk):
    """MD-10."""
    person, other = desk.person("U1"), "DEMO-806"
    for ticket in (OPEN, other):
        start(person, ticket)
        send(person, "questions", {"questions": [question(desk, "Answered", text="Which filter?")], "proof": {"channel": "Email", "at": ist(0), "reference": "MAIL-1"}}, ticket)
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE tickets SET data=data||jsonb_build_object('contactId','CONTACT-1') WHERE id=:i"), {"i": ticket})
    one, both = ask(person, "questions", q=OPEN), ask(person, "questions", q=OPEN, linked=True)
    assert (one["search"], one["metrics"]["questions"]) == ("exact_ticket", 1)
    assert (both["search"], both["metrics"]["questions"], both["metrics"]["tickets"], both["metrics"]["contacts"]) == ("ticket_with_linked", 2, 2, 1)
    assert ask(person, "questions", q="Which filter", linked=True)["metrics"]["questions"] == 2
    assert ask(person, "questions", q=OPEN[:-1], linked=True)["search"] == "search"


def test_wrong_views_and_pages(desk):
    person = desk.person("U5")
    for bad in ({"mode": "everything"}, {"kind": "refunds"}, {"status": "Maybe"}, {"mode": "windows", "kind": ""}):
        ask(person, "questions", expect=422, **bad)
    assert ask(person, "questions", page=9999)["selection"]["page"] == 1
    gone = ask(person, "questions", group="topics", groupId="CAT-GONE")["selection"]
    assert gone["name"] == ""
    assert ask(person, "questions", group="windows:9", groupId="x")["selection"]["name"] == ""


def test_reading_a_report_changes_nothing(desk):
    count = "SELECT (SELECT count(*) FROM audit_log)+(SELECT count(*) FROM tickets)+(SELECT coalesce(sum(row_version),0) FROM tickets)+(SELECT coalesce(sum(row_version),0) FROM tasks) AS n"
    before = desk.one(count)["n"]
    for name in ("tickets", "questions"):
        ask(desk.person("U1"), name, **WEEK)
    assert desk.one(count)["n"] == before


def test_the_safety_summary_is_for_managers_and_their_own_market(desk):
    with desk.engine.begin() as conn:
        for country, ticket in (("United Kingdom", OPEN), ("France", "DEMO-801")):
            conn.execute(sql("UPDATE tickets SET data=data||jsonb_build_object('country',CAST(:c AS text)) WHERE id=:i"), {"c": country, "i": ticket})
            conn.execute(sql("UPDATE tasks SET data=data||jsonb_build_object('ticketId',CAST(:t AS text),'safetyReview',jsonb_build_object('at','2026-12-20T10:00:00.000Z')) WHERE id=(SELECT id FROM tasks WHERE NOT data ? 'safetyReview' ORDER BY id LIMIT 1)"), {"t": ticket})
    seen = lambda who: {r["country"] for r in ask(desk.person(who, fresh=True), "tickets")["safety"] or []}  # noqa: E731
    assert seen("U5") == {"United Kingdom", "France"} and seen("U4") == {"United Kingdom"}
    for user in ("U2", "U3"):
        reply = desk.person(user, fresh=True).call("GET", "/insights/tickets")
        assert reply.status_code == 403 or reply.json()["safety"] is None


def test_the_reporting_setting_follows_a_renamed_query_type(desk):
    person = desk.person("U1")
    before = ask(person, "tickets")["metrics"]
    row = desk.one("SELECT id,data FROM masters WHERE section='Query Types' AND data->>'name'='Complaint'")
    assert before["complaints"] and desk.one("SELECT data->'value'->>'complaintQueryTypeId' AS id FROM settings_docs WHERE key='reporting'")["id"] == row["id"]
    section = person.get("/masters/query-types")
    shown = next(r for r in section["rows"] if r["id"] == row["id"])
    person.call("PUT", f"/masters/query-types/{row['id']}", {"name": "Problem", "revision": shown.get("revision")}, expect=200)
    after = ask(person, "tickets")["metrics"]
    assert after["complaints"] == before["complaints"]


def test_the_missed_list_opened_from_a_report_is_the_same_list(desk):
    person = desk.person("U5")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE tasks SET data=data||jsonb_build_object('coverage','complete','firstMissedAt','2026-12-20T10:00:00.000Z','ownerAtFirstMiss','U2') WHERE data->>'ticketId' IN (SELECT id FROM tickets WHERE data->>'country'<>'')"))
    whole = ask(person, "tickets")
    for f in ({}, {"country": "United Kingdom"}, {"parentId": whole["parents"][0]["parentId"]}, {"channel": "Email"}, {"owner": "U2"}, {"owner": "U3"}, {"source": "ticket"}):
        block = ask(person, "tickets", **f)["missed"]
        extra = {{"owner": "missed_owner", "source": "missed_source"}.get(k, k): v for k, v in f.items()}
        found = person.get("/tasks", view="Missed in period", start=whole["period"]["from"], end=whole["period"]["to"], **extra)
        assert found["total"] == block["total"], f
        assert len(block["rows"]) == min(5, block["total"])
    assert whole["missed"]["total"] and ask(person, "tickets", owner="U3")["missed"]["total"] == 0


def test_the_earliest_years_are_answered(desk):
    for start in ("1000-01-01", "1001-01-01", "1500-01-01"):
        for name in ("tickets", "questions"):
            assert ask(desk.person("U5"), name, **{"from": start, "to": "2026-12-28"})["metrics"], start
        assert desk.person("U5").get("/tickets", start=start)["total"] == desk.person("U5").get("/tickets")["total"]


def test_a_group_is_shown_beside_the_notice_about_a_category_that_moved(desk):
    person, ticket = desk.person("U2"), OPEN[0] if isinstance(OPEN, (list, tuple)) else OPEN
    start(person, ticket)
    send(person, "questions", {"questions": [question(desk, text="How long does it last?", dueAt=ist(300))]}, ticket)
    group = ask(desk.person("U5"), "questions")["groups"]["topics"][0]
    shown = ask(desk.person("U5"), "questions", childId="GONE", group="topics", groupId=group["id"])
    assert shown["notice"] and shown["selection"]["name"] == group["name"] and shown["selection"]["metrics"]["questions"] == group["questions"]
