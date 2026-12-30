"""M13 on the real server: whose activity is counted, one store at a time, and what a sent reply adds."""
import pytest
from test_m02_email import outcome
from test_m11_knowledge import decide, enquiry, generate, queue, use


def look(desk, who="U5", expect=200, **params):
    return desk.person(who).get("/ai-insights", expect=expect, **params)


def test_who_may_open_it(desk):  # M13.01
    held = {r["user"] for r in desk.rows("SELECT u.user_id AS user FROM user_roles u JOIN role_grants g USING (role_id) WHERE g.grant_key='aiInsights'")}
    for user in ("U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"):
        reply = desk.person(user).call("GET", "/ai-insights")
        assert reply.status_code == (200 if user in held and user != "U-DEVELOPER" else 403), user
    assert {"U1", "U5"} <= held


def test_only_real_actions_are_counted(desk):  # M13.01, M13.02
    assert look(desk)["total"] == 0
    p, ticket = enquiry(desk)
    first = generate(p, ticket)["id"]
    decide(p, first, "reject", reason="Not needed")
    draft = generate(p, ticket)["id"]
    decide(p, draft)
    use(p, draft)
    now = look(desk)
    assert (now["metrics"]["generated"], now["metrics"]["approved"], now["metrics"]["usedInReply"]) == (2, 1, 1) and now["outbound"]["queued"] == 0
    assert now["total"] == 5 and now["rows"][0]["at"] >= now["rows"][-1]["at"] and {r["ticketId"] for r in now["rows"]} == {ticket}
    queue(p, ticket)
    sent = desk.one("SELECT id FROM outbound_messages ORDER BY seq DESC LIMIT 1")["id"]
    assert (look(desk)["outbound"]["queued"], look(desk)["outbound"]["accepted"]) == (1, 0)  # used in a reply does not mean sent
    outcome(p, sent)
    assert look(desk)["outbound"]["accepted"] == 1 and look(desk)["metrics"]["usedInReply"] == 1


def test_one_store_and_a_period(desk):  # M13.02, MD-08
    for n, store in enumerate(("uk", "fr")):
        p, ticket = enquiry(desk, n=n + 1, mailbox=store)
        generate(p, ticket)
    counts = {s: look(desk, store=s)["metrics"]["generated"] for s in ("all", "uk", "us", "fr")}
    assert counts == {"all": 2, "uk": 1, "us": 0, "fr": 1}
    assert look(desk, **{"from": "2026-12-29", "to": "2026-12-29"})["total"] == 2 and look(desk, to="2026-12-28")["total"] == 0
    manager = desk.person("U4").call("GET", "/ai-insights")
    if manager.status_code == 200:
        assert [s["id"] for s in manager.json()["stores"]] == ["uk"] and manager.json()["metrics"]["generated"] == 1
        look(desk, "U4", store="fr", expect=403)


@pytest.mark.parametrize("params", [{"from": "2026-02-30"}, {"to": "soon"}, {"from": "2026-12-29", "to": "2026-12-28"}, {"store": "ca"}, {"page": "0"}])
def test_impossible_choices_are_refused(desk, params):  # MD-08-T03
    assert desk.person("U5").call("GET", "/ai-insights", **params).status_code in (403, 422)
