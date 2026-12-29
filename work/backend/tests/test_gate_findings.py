"""One check for each defect the independent foundation gate confirmed (numbers follow its report)."""
import json
import logging
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text as sql

from phoenix import accounts, auth, cache, worker
from phoenix.database import enqueue
from phoenix.seed import LOCAL_PASSWORD
from test_m22_m23_m24_admin import NEW, captured_token, form

PASSWORD = "a-longer-password"


def together(n, fn):
    with ThreadPoolExecutor(n) as pool:
        return list(pool.map(fn, range(n)))


def forget_password_check(desk, user_id):
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE sessions SET step_up_at=now()-interval '3 hours' WHERE user_id=:u"), {"u": user_id})


def test_01_every_parallel_self_review_is_recorded(desk):
    boss = desk.person("U1")
    own = boss.post("/me/reset-request")["id"]
    assert {r.status_code for r in together(10, lambda _: boss.call("POST", f"/admin/resets/{own}/review", {}))} == {403}
    assert desk.one("SELECT count(*) AS n FROM audit_log WHERE outcome='refused' AND entity_id=:i", i=own)["n"] == 10
    assert len(desk.one("SELECT data FROM reset_requests WHERE id=:i", i=own)["data"]["reviewHistory"]) == 10


def test_02_a_signed_out_request_never_replaces_a_genuine_one(desk):
    http, staff, boss = TestClient(desk.app), desk.person("U3"), desk.person("U1")
    mine = staff.post("/me/reset-request")["id"]
    ask = lambda: http.post("/v1/session/forgotten", json={"email": "brinda.demo@example.com"})  # noqa: E731
    count = "SELECT count(*) AS n FROM reset_requests WHERE requester_id='U3'"
    before = desk.one(count)
    ask()
    row = desk.one("SELECT data FROM reset_requests WHERE id=:i", i=mine)
    assert desk.one(count) == before and row["data"]["status"] == "Pending verification" and not row["data"].get("reviewHistory")
    boss.post(f"/admin/resets/{mine}/review")
    known = {r["id"] for r in boss.get("/admin/resets")["resets"] if not r["origin"]}
    assert mine in known
    ask()
    assert [r["origin"] for r in boss.get("/admin/resets")["resets"] if r["id"] not in known] == ["Signed-out page"]


@pytest.mark.parametrize("change", [{"scope": "United States"}, {"status": "Active"}])
def test_03_changing_an_invited_account_issues_a_working_link(desk, change):
    http, boss = TestClient(desk.app), desk.person("U1")
    staff_id = boss.post("/admin/users", {**NEW, "status": "Invited"})["id"]
    first = captured_token("INVITE-" + staff_id)
    assert "Held locally" in boss.call("PUT", f"/admin/users/{staff_id}", form(desk, staff_id, **change), expect=200).json()["invitation"]
    use = lambda t: http.post("/v1/session/password", json={"token": t, "password": PASSWORD}).status_code  # noqa: E731
    assert use(first) == 422 and use(captured_token("INVITE-" + staff_id)) == 200
    assert "Reissued invitation" in boss.get("/admin/activity", q="Reissued")["rows"][0]["text"]
    assert "not chosen a password" in boss.refused(f"/admin/users/{staff_id}/invitation", {}, 422)


def test_03_the_list_shows_who_still_needs_a_password(desk):
    boss = desk.person("U1")
    staff_id = boss.post("/admin/users", {**NEW, "status": "Active"})["id"]
    assert [u["id"] for u in boss.get("/admin/users")["users"] if u["awaitingPassword"]] == [staff_id]
    assert boss.post(f"/admin/users/{staff_id}/invitation")["invitation"]


def test_04_background_refresh_does_not_extend_an_idle_session(desk):
    person = desk.person("U2")
    left = lambda: desk.one("SELECT idle_expires_at AS t FROM sessions WHERE user_id='U2'")["t"]  # noqa: E731
    before = left()
    assert person.http.get("/v1/me", headers={"x-background": "1"}).status_code == 200 and left() == before
    person.get("/me")
    assert left() > before
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE sessions SET idle_expires_at=now()-interval '1 second' WHERE user_id='U2'"))
    assert person.http.get("/v1/me", headers={"x-background": "1"}).status_code == 401


def test_05_saving_without_a_change_ends_nobodys_session(desk):
    boss, agent, manager = desk.person("U1"), desk.person("U2"), desk.person("U4")
    boss.call("PUT", "/admin/users/U4/download-markets", {"markets": ["France"], "revision": form(desk, "U4")["revision"]}, expect=200)
    role = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == "cs")
    assert boss.call("PUT", "/admin/roles/cs", {k: role[k] for k in ("name", "grants", "revision")}, expect=200).json()["sessionsEnded"] == 0
    assert boss.call("PUT", "/admin/users/U4", form(desk, "U4", name="Naveen K"), expect=200).json()["sessionsEnded"] == 0
    assert agent.get("/me") and manager.get("/me")["name"] == "Naveen K"
    assert next(u for u in boss.get("/admin/users")["users"] if u["id"] == "U4")["extraDownloadMarkets"] == ["France"]


def test_07_parallel_guesses_share_one_limit(desk):
    http = TestClient(desk.app)
    codes = [r.status_code for r in together(20, lambda _: http.post("/v1/session", json={"email": "brinda.demo@example.com", "password": "wrong-guess"}))]
    assert codes.count(401) == 5 and codes.count(403) == 15
    boss = desk.person("U1")
    seen = [r.json()["error"]["code"] for r in together(20, lambda _: boss.call("POST", "/session/step-up", {"password": "wrong-guess"}))]
    assert seen.count("step_up_failed") == 5 and seen.count("throttled") == 15


def test_08_database_errors_never_quote_customer_data(desk, caplog):
    with caplog.at_level(logging.DEBUG), pytest.raises(Exception) as caught, desk.engine.begin() as conn:
        conn.execute(sql("INSERT INTO users(id,data) VALUES(:i,:d)"), {"i": "U1", "d": json.dumps({"email": "secret.person@example.com"})})
    assert "secret.person" not in str(caught.value) and "secret.person" not in caplog.text


def test_09_a_change_must_name_the_version_it_started_from(desk):
    boss = desk.person("U1")
    body = {k: v for k, v in form(desk, "U6").items() if k != "revision"}
    for path, data in (("/admin/users/U6", body), ("/admin/roles/cs", {"name": "x", "grants": ["read"]}), ("/admin/users/U4/download-markets", {"markets": []}),
                       ("/masters/colours/x", {"name": "x"}), ("/masters/products/x/state", {"active": False})):
        reply = boss.call("PUT", path, data, expect=422).json()["error"]
        assert [f["field"] for f in reply["details"]["fields"]] == ["revision"], path


def test_10_text_that_cannot_be_stored_is_explained(desk):
    boss = desk.person("U1")
    for reply in (boss.call("POST", "/admin/users", {**NEW, "name": "A\0B"}), 
                  boss.http.post("/v1/admin/roles", content=b'{"name":"A\\ud800B","grants":["read"]}', headers={"x-csrf-token": boss.csrf, "content-type": "application/json"}),
                  boss.call("GET", "/customers/%00"), boss.call("PUT", "/admin/users/%00", form(desk, "U6")), TestClient(desk.app).post("/v1/session", json={"email": "a\0@example.com", "password": "x"})):
        assert reply.status_code in (404, 422) and reply.json()["error"]["message"], reply.text


def test_11_signed_out_requests_are_never_dropped_silently(desk):
    http = TestClient(desk.app)
    ask = lambda email, **h: http.post("/v1/session/forgotten", json={"email": email}, headers=h)  # noqa: E731
    people = [u["email"] for u in desk.rows("SELECT email FROM users WHERE status='Active' ORDER BY id")][:7]
    assert all(ask(p, **{"idempotency-key": "X"}).status_code == 200 for p in people)
    assert desk.one("SELECT count(DISTINCT requester_id) AS n FROM reset_requests")["n"] >= len(people)
    codes = [ask("one@example.com").status_code for _ in range(6)]
    assert codes == [200] * 5 + [403] and "not recorded" in ask("one@example.com").json()["error"]["message"]


def test_12_a_reset_review_needs_a_recent_password(desk):
    boss, ref = desk.person("U1"), desk.person("U3").post("/me/reset-request")["id"]
    forget_password_check(desk, "U1")
    assert boss.call("POST", f"/admin/resets/{ref}/review", {}).json()["error"]["code"] == "step_up_required"
    assert desk.one("SELECT data FROM reset_requests WHERE id=:i", i=ref)["data"]["status"] == "Pending verification" and not desk.rows("SELECT 1 FROM reset_tokens")
    boss.post("/session/step-up", {"password": LOCAL_PASSWORD})
    assert boss.post(f"/admin/resets/{ref}/review")["changed"]


@pytest.mark.parametrize("name", ["\ufeffSuper Admin", "Super\u200b Admin", "super  admin"])
def test_13_role_names_cannot_hide_a_duplicate(desk, name):
    assert desk.person("U1").refused("/admin/roles", {"name": name, "grants": ["read"]}, 422)


@pytest.mark.parametrize("email", ["rithika.demo@example.com\u200b", "mailto:rithika.demo@example.com", "<b>@example.com", "a@b", "a b@example.com", "a@-x.com"])
def test_14_malformed_staff_emails_are_refused(desk, email):
    assert "valid work email" in desk.person("U1").refused("/admin/users", {**NEW, "email": email}, 422)


def test_16_known_and_unknown_emails_take_equally_long(desk):
    http = TestClient(desk.app)
    for email in ("brinda.demo@example.com", "nobody@example.com"):
        assert http.post("/v1/session/forgotten", json={"email": email}).elapsed.total_seconds() >= 0.08


def test_17_a_failed_delivery_saves_nothing_and_the_retry_works(desk, monkeypatch):
    boss = desk.person("U1")
    with monkeypatch.context() as broken:
        broken.setattr(accounts.os, "open", lambda *a, **k: (_ for _ in ()).throw(OSError("disk full")))
        with pytest.raises(OSError):
            boss.call("POST", "/admin/users", NEW, key="same")
    assert not desk.rows("SELECT 1 FROM users WHERE email=:e", e=NEW["email"])
    staff_id = boss.post("/admin/users", NEW, key="same")["id"]
    assert TestClient(desk.app).post("/v1/session/password", json={"token": captured_token("INVITE-" + staff_id), "password": PASSWORD}).status_code == 200


def test_18_no_permission_is_refused_and_recorded_before_any_password_prompt(desk):
    agent = desk.person("U2")
    forget_password_check(desk, "U2")
    for method, path, body in (("POST", "/admin/users", NEW), ("POST", "/admin/roles", {"name": "x", "grants": ["read"]}), ("POST", "/admin/users/U3/invitation", {}),
                               ("PUT", "/admin/users/U4/download-markets", {"markets": [], "revision": 1})):
        assert agent.call(method, path, body, expect=403).json()["error"]["code"] == "denied", path
    assert desk.one("SELECT count(*) AS n FROM audit_log WHERE actor_id='U2' AND outcome='refused'")["n"] == 4


def test_19_history_cannot_be_truncated_even_by_the_owner(desk):
    from conftest import OWNER
    from sqlalchemy import create_engine
    owner = create_engine(OWNER + desk.engine.url.database)
    for table in ("audit_log", "admin_log", "ticket_events", "service_audit", "call_events"):
        with pytest.raises(Exception, match="append-only"), owner.begin() as conn:
            conn.execute(sql(f"TRUNCATE {table} CASCADE"))
    owner.dispose()


def test_20_only_the_current_lease_holder_can_finish_a_job(desk):
    runs = []

    @worker.handler("test-slow")
    def slow(payload, job):
        runs.append(payload)
        if len(runs) == 1:  # the lease runs out mid-job; a second worker finishes the work first
            with desk.engine.begin() as conn:
                conn.execute(sql("UPDATE jobs SET locked_until=now()-interval '1 second'"))
            worker.run_one()
            raise RuntimeError("late failure")
    with desk.engine.begin() as conn:
        enqueue(conn, "test-slow", {"n": 1})
    worker.run_one()
    assert [(r["status"], r["attempts"]) for r in desk.rows("SELECT status,attempts FROM jobs")] == [("done", 2)]


def test_20_work_requested_while_the_same_job_runs_is_kept(desk):
    seen = []

    @worker.handler("test-again")
    def again(payload, job):
        seen.append(payload["n"])
        if payload["n"] == 1:
            with desk.engine.begin() as conn:
                enqueue(conn, "test-again", {"n": 2}, dedupe_key="k")
            raise RuntimeError("fails after newer work arrived")
    with desk.engine.begin() as conn:
        enqueue(conn, "test-again", {"n": 1}, dedupe_key="k")
    assert worker.run_one() and worker.run_one() and not worker.run_one()
    assert seen == [1, 2]


def test_two_accounts_of_one_person_cannot_review_each_other(desk):
    ref = desk.person("U3").post("/me/reset-request")["id"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE users SET data=data||'{\"personId\":\"P1\"}' WHERE id IN ('U1','U3')"))
    assert "different reviewer" in desk.person("U1").refused(f"/admin/resets/{ref}/review", {}, 403)
    assert cache and auth
