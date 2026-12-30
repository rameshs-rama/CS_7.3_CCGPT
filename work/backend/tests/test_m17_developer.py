"""M17 Developer tools and M18 Version 7.4 plan: totals only, and no way from either into customer work."""
import json
import re

import pytest
from sqlalchemy import text as sql
from test_m02_email import arrive

from phoenix import cache
from phoenix.background.heartbeat import leave_a_sign

ALLOWED = {"U1", "U-DEVELOPER"}


def look(desk, who="U-DEVELOPER", **more):
    return desk.person(who, fresh=True).get("/developer", **more)


def test_totals_and_connections_match_the_approved_diagnostics(desk, pair):
    theirs = pair.ref.ask(run="developerDiagnostics(db,db.users.find(u=>u.id==='U-DEVELOPER'))")["value"]
    ours = look(desk)
    assert ours["counts"] == theirs["counts"] and ours["configuration"] == theirs["configuration"]
    assert ours["connections"] == [{k: v for k, v in c.items() if k != "configuredDemoStores"} for c in theirs["connections"]]
    assert ours["build"]["liveProviderCalls"] is False and ours["build"]["version"] == "Version 7.4 · revision 18"


@pytest.mark.parametrize("who", ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_only_the_developer_tools_grant_opens_it(desk, who):
    reply = desk.person(who).call("GET", "/developer")
    assert reply.status_code == (200 if who in ALLOWED else 403), reply.text
    if who not in ALLOWED:
        assert "tickets" not in reply.text.lower()


def test_qa17_a_new_sample_changes_the_total_and_shows_nothing_of_it(desk):
    before = look(desk)["counts"]
    arrive(desk.person("U2"), 1, text="Secret words in the message", fromName="Hidden Person")
    seen = look(desk)
    after = seen["counts"]
    assert (before["tickets"], after["tickets"]) == (68, 69)  # includes the flagged test ticket DEMO-851
    assert after["emailMessages"] == before["emailMessages"] + 1 and after["customers"] >= before["customers"]
    text = json.dumps(seen, ensure_ascii=False)
    personal = {str(r[k]) for r in desk.rows("SELECT data->>'name' AS name,data->>'email' AS email,data->>'phone' AS phone FROM customers UNION SELECT name,email,'' FROM users") for k in r if r[k]}
    assert len(personal) > 20
    for word in personal | {"Secret words", "Hidden Person", "trial@example.com", "DEMO-", "CUS-", "phoenix_app", "postgresql+", "redis://"}:
        assert word not in text, word


def test_health_names_a_stopped_worker_and_failed_jobs_without_their_text(desk):
    assert look(desk)["health"]["worker"] == "Not started"
    leave_a_sign()
    assert look(desk)["health"] | {"waiting": 0} == {"database": "Ready", "cache": "Ready", "worker": "Ready", "waiting": 0, "late": 0, "failed": 0}
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE system_state SET value=jsonb_build_object('at',now()-interval '5 minutes') WHERE key='worker'"))
        conn.execute(sql("INSERT INTO jobs(kind,status,run_at,last_error) VALUES('x','queued',now()-interval '1 hour',NULL),('y','failed',now(),'maya.demo@example.com failed'),('z','queued',now()+interval '1 hour',NULL)"))
    health = look(desk)["health"]
    assert health["worker"] == "Failed · no signal for 5 min" and (health["late"], health["failed"]) == (1, 1) and health["waiting"] >= 2
    assert "maya" not in json.dumps(health)


def test_a_failing_scheduled_check_is_not_called_ready(desk, monkeypatch):
    from phoenix import worker

    def broken():
        raise RuntimeError("maya.demo@example.com")
    monkeypatch.setattr(worker, "TICKS", [broken, leave_a_sign])
    worker.run_ticks()
    health = look(desk)["health"]
    assert health["worker"] == "Failed · running, but 1 scheduled check is failing" and "maya" not in json.dumps(health)
    monkeypatch.setattr(worker, "TICKS", [lambda: None, leave_a_sign])
    worker.FAILING.discard("broken")
    worker.run_ticks()
    assert look(desk)["health"]["worker"] == "Ready"


def test_the_page_works_without_the_cache(desk, monkeypatch):
    monkeypatch.setattr(cache, "healthy", lambda: False)
    assert look(desk)["health"]["cache"].startswith("Failed")


def test_a_developer_reaches_no_customer_work(desk):
    person = desk.person("U-DEVELOPER")
    assert [n["page"] for n in person.get("/me")["navigation"]] == ["knowledge", "developer-tools", "v7-plan", "profile"]
    before = look(desk)["counts"]
    known = {"ticket_id": "DEMO-804", "customer_id": "CUS-104", "return_id": "RET-104", "refund_id": "RF-410", "request_id": "AR-208", "task_id": "TASK-1", "article_id": "KB-V7-DIMENSIONS"}
    own = {"/health", "/session", "/me", "/developer", "/knowledge", "/knowledge/new", "/knowledge/articles/{article_id}", "/knowledge/articles/{article_id}/form", "/masters/{slug}", "/drafts/{kind}/{ref}"}
    tried = 0
    for path in sorted({p.removeprefix("/v1") for p, found in desk.app.openapi()["paths"].items() if "get" in found} - own):
        reply = person.call("GET", re.sub(r"\{(\w+)\}", lambda m: known.get(m[1], "X-1"), path), q="maya")
        assert reply.status_code in (403, 404, 422) or reply.json() in ({"customers": [], "tickets": []},), f"{path} {reply.status_code} {reply.text[:200]}"
        assert "example.com" not in reply.text and "Maya" not in reply.text, path
        tried += 1
    assert tried > 60
    assert person.call("POST", "/events/gmail", {"mailboxId": "uk", "id": "x", "threadId": "x", "from": "a@example.com", "fromName": "A", "subject": "s", "text": "t"}).status_code == 403
    assert look(desk)["counts"] == before


def test_access_taken_away_during_the_session_stops_the_page(desk):
    from test_m22_m23_m24_admin import form
    person = desk.person("U-DEVELOPER")
    assert person.get("/developer")["counts"]
    changed = desk.person("U1").call("PUT", "/admin/users/U-DEVELOPER", form(desk, "U-DEVELOPER", roles=["cs"], scope="All markets"))
    assert changed.status_code == 200, changed.text
    assert person.call("GET", "/developer").status_code in (401, 403)
