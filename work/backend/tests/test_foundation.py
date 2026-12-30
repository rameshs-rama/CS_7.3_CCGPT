"""Guarantees every module relies on."""
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from reference import differences, tidy
from sqlalchemy import text as sql
from sqlalchemy.exc import DBAPIError

from phoenix import auth, cache, worker
from phoenix.commands import command, query
from phoenix.database import enqueue
from phoenix.errors import Conflict, Refused
from phoenix.seed import LOCAL_PASSWORD, reference
from phoenix.workspace import MASTER_SECTIONS, MISSING, SPECS, dig


def session_of(person):
    return auth.resolve(person.http.cookies[auth.COOKIE])


def test_seed_round_trips_every_reference_record(desk):
    state, _ = reference()

    def collect(ctx):
        found = {name: getattr(ctx.ws, name).all() for name in SPECS}
        found.update({"masters." + s: ctx.ws.master(s).all() for s in MASTER_SECTIONS})
        return found
    stored = query(None, collect)
    # Two records only the desk keeps: each version ever published, and the AI draft in a person's reply box (nobody has one yet).
    published = [a["publishedSnapshot"] | {"articleId": a["id"], "id": f"{a['id']}@{a['publishedSnapshot']['version']}"} for a in state["v7"]["knowledge"] if a.get("publishedSnapshot")]
    own = {"knowledge_versions": published, "composer_links": []}
    assert published and all(dig(state, SPECS[name].path) is MISSING for name in own)
    for name, spec in SPECS.items():
        expected = own[name] if name in own else dig(state, spec.path)
        assert not list(differences(tidy(expected), tidy(stored[name]))), name
    for section in MASTER_SECTIONS:
        assert stored["masters." + section] == state["masters"][section]
    assert len(stored["tickets"]) == len(state["tickets"]) > 60


def test_reference_runner_agrees_with_the_seed(pair):
    pair.same_state()


def test_only_changed_records_are_written_and_audited(desk):
    person = desk.person("U2")

    def rename(ctx):
        ctx.ws.tickets.all()
        ctx.ws.tickets.get("DEMO-104")["subject"] = "Tap leakage, second photo"
        ctx.about("ticket", "DEMO-104", "Test")
        return {"id": "DEMO-104"}
    result = command("test.rename", session_of(person), {}, rename)
    row = desk.one("SELECT * FROM audit_log WHERE id=:i", i=result["auditId"])
    assert (row["actor_id"], row["outcome"], row["entity_id"]) == ("U2", "committed", "DEMO-104")
    assert row["changes"] == [{"table": "tickets", "id": "DEMO-104", "change": "update", "rowVersion": 2, "fields": ["subject"]}]
    assert desk.one("SELECT count(*) AS n FROM tickets WHERE row_version>1")["n"] == 1


def test_refusal_rolls_back_everything_but_keeps_the_audited_refusal(desk):
    def attempt(ctx):
        ctx.about("ticket", "DEMO-104")
        ctx.ws.tickets.get("DEMO-104")["status"] = "Closed"
        ctx.ws.flush()
        raise Refused("Not allowed", record=lambda ws: ws.admin_log.add({"at": ws.now, "text": "Blocked attempt"}))
    with pytest.raises(Refused):
        command("test.refuse", session_of(desk.person("U2")), {}, attempt)
    assert desk.one("SELECT status FROM tickets WHERE id='DEMO-104'")["status"] == "Waiting for return"
    assert desk.one("SELECT outcome,reason FROM audit_log WHERE action='test.refuse'") == {"outcome": "refused", "reason": "Not allowed"}
    assert desk.one("SELECT data->>'text' AS t FROM admin_log")["t"] == "Blocked attempt"


def test_same_key_runs_once_even_in_parallel_and_different_content_is_refused(desk):
    session = session_of(desk.person("U2"))

    def add(ctx):
        n = ctx.ws.next_id()
        ctx.ws.customers.add({"id": f"CUS-{n}", "name": "Repeat", "email": "", "phone": "+447700900099", "country": "France", "aliases": [], "version": 1})
        return {"id": f"CUS-{n}"}
    request = {"idempotency_key": "same"}
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda _: command("test.add", session, {"a": 1}, add, request=request), range(8)))
    assert len({r["id"] for r in results}) == 1
    assert desk.one("SELECT count(*) AS n FROM customers WHERE name='Repeat'")["n"] == 1
    with pytest.raises(Conflict) as error:
        command("test.add", session, {"a": 2}, add, request=request)
    assert error.value.code == "idempotency_mismatch"


def test_parallel_increments_are_never_lost(desk):
    session = session_of(desk.person("U2"))

    def bump(ctx):
        ctx.ws.tickets.get("DEMO-104")["version"] += 1
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda _: command("test.bump", session, {}, bump), range(12)))
    assert desk.one("SELECT (data->>'version')::int AS v FROM tickets WHERE id='DEMO-104'")["v"] == 5 + 12


def test_decision_based_on_a_read_that_changed_is_retried_not_committed_stale(desk):
    """Write skew: each command may only act while the other's record is still open."""
    session, gate = session_of(desk.person("U2")), threading.Barrier(2)

    def close_if_other_open(mine, other):
        tried = []

        def run(ctx):
            still_open = ctx.ws.tickets.get(other)["status"] != "Closed"
            if not tried:
                tried.append(1)
                gate.wait(5)
            if not still_open:
                raise Refused("The other case is already closed.")
            ctx.ws.tickets.get(mine)["status"] = "Closed"
        try:
            command("test.skew", session, {}, run)
            return "closed"
        except Refused:
            return "refused"
    with ThreadPoolExecutor(2) as pool:
        results = sorted(f.result() for f in [pool.submit(close_if_other_open, "DEMO-104", "DEMO-208"), pool.submit(close_if_other_open, "DEMO-208", "DEMO-104")])
    assert results == ["closed", "refused"]


@pytest.mark.parametrize("statement", ["UPDATE audit_log SET reason='x'", "DELETE FROM audit_log", "UPDATE ticket_events SET data='{}'", "DELETE FROM ticket_events",
                                       "DELETE FROM admin_log", "DELETE FROM service_audit", "UPDATE call_events SET data='{}'", "DROP TABLE tickets", "UPDATE alembic_version SET version_num='x'"])
def test_application_account_cannot_rewrite_history_or_schema(desk, statement):
    with pytest.raises(DBAPIError) as error, desk.engine.begin() as conn:
        conn.execute(sql(statement))
    assert error.value.orig.sqlstate == "42501"


def test_editing_a_past_ticket_event_is_refused(desk):
    def edit(ctx):
        ctx.ws.tickets.get("DEMO-104")["events"][0]["text"] = "Rewritten"
    with pytest.raises(RuntimeError, match="append-only"):
        command("test.edit", session_of(desk.person("U2")), {}, edit)


def test_sign_in_sign_out_and_neutral_failure(desk):
    from fastapi.testclient import TestClient
    http = TestClient(desk.app)
    unknown = http.post("/v1/session", json={"email": "nobody@example.com", "password": LOCAL_PASSWORD})
    wrong = http.post("/v1/session", json={"email": "rithika.demo@example.com", "password": "wrong"})
    assert unknown.status_code == wrong.status_code == 401 and unknown.json()["error"] == wrong.json()["error"]
    good = http.post("/v1/session", json={"email": " Rithika.Demo@example.com ", "password": LOCAL_PASSWORD})
    assert good.status_code == 200
    cookie = good.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie
    token = http.cookies[auth.COOKIE]
    assert desk.rows("SELECT 1 FROM sessions WHERE token_hash=:t", t=token) == []  # only a digest is stored
    assert http.get("/v1/me").json()["name"] == "Rithika"
    assert http.delete("/v1/session").status_code == 403  # no CSRF token
    assert http.delete("/v1/session", headers={"x-csrf-token": good.json()["csrfToken"]}).status_code == 200
    http.cookies.set(auth.COOKIE, token)
    assert http.get("/v1/me").status_code == 401


def test_repeated_failures_are_throttled_with_and_without_redis(desk, monkeypatch):
    from fastapi.testclient import TestClient
    http = TestClient(desk.app)
    body = {"email": "brinda.demo@example.com", "password": "nope"}
    assert [http.post("/v1/session", json=body).status_code for _ in range(6)] == [401] * 5 + [403]
    assert http.post("/v1/session", json={**body, "password": LOCAL_PASSWORD}).status_code == 403
    monkeypatch.setenv("PHOENIX_REDIS_URL", "redis://127.0.0.1:1/0")
    from phoenix import settings
    settings.get_settings.cache_clear(), cache.client.cache_clear()
    body["email"] = "divya.demo@example.com"
    assert [http.post("/v1/session", json=body).status_code for _ in range(6)] == [401] * 5 + [403]


def test_expired_revoked_and_deactivated_sessions_stop_at_once(desk):
    for change in ("UPDATE sessions SET idle_expires_at=now()-interval '1 second' WHERE id=:s",
                   "UPDATE sessions SET expires_at=now()-interval '1 second' WHERE id=:s",
                   "UPDATE sessions SET revoked_at=now() WHERE id=:s",
                   "UPDATE users SET data=jsonb_set(data,'{status}','\"Inactive\"') WHERE id=(SELECT user_id FROM sessions WHERE id=:s)"):
        person = desk.person("U3", fresh=True)
        person.get("/me")
        with desk.engine.begin() as conn:
            conn.execute(sql(change), {"s": person.session_id})
        assert person.call("GET", "/me").status_code == 401, change
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE users SET data=jsonb_set(data,'{status}','\"Active\"') WHERE id='U3'"))


def test_role_change_applies_to_an_open_session_immediately(desk):
    person = desk.person("U2")
    assert "work" in person.get("/me")["grants"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE user_roles SET valid_to=now() WHERE user_id='U2'"))
        conn.execute(sql("INSERT INTO user_roles(user_id,role_id,position) VALUES('U2','developer',0)"))
    after = person.get("/me")
    assert after["grants"] == ["developerTools", "kbRead"] and after["home"] == "developer-tools"


def test_worker_retries_recovers_from_a_killed_worker_and_stops_after_the_limit(desk):
    seen = []

    @worker.handler("test-flaky")
    def flaky(payload, job):
        seen.append(job["attempts"])
        if job["attempts"] < 3:
            raise RuntimeError("provider timeout")

    @worker.handler("test-broken")
    def broken(payload, job):
        raise RuntimeError("always")
    with desk.engine.begin() as conn:
        for _ in range(2):
            enqueue(conn, "test-flaky", dedupe_key="one")
        enqueue(conn, "test-broken")
    ready = "UPDATE jobs SET run_at=now() WHERE status='queued'"
    for _ in range(12):
        worker.run_one()
        with desk.engine.begin() as conn:
            conn.execute(sql(ready))
    assert seen == [1, 2, 3]
    assert {(r["kind"], r["status"], r["attempts"]) for r in desk.rows("SELECT kind,status,attempts FROM jobs")} == {("test-flaky", "done", 3), ("test-broken", "failed", 5)}
    with desk.engine.begin() as conn:  # a worker died holding this job
        conn.execute(sql("INSERT INTO jobs(kind,status,attempts,locked_until) VALUES('test-flaky','running',2,now()-interval '1 second')"))
    assert worker.run_one() and seen[-1] == 3


def test_every_answer_says_whose_it_is(desk):
    for person in (desk.person("U3"), desk.person("U7")):
        for path, status in (("/me", 200), ("/work", 200), ("/admin/users", 403), ("/tickets/NONE", 404)):
            assert person.call("GET", path, expect=status).headers["x-person"] == person.id


def test_errors_carry_a_reason_code_and_correlation(desk):
    person = desk.person("U2")
    reply = person.http.get("/v1/me", headers={"x-correlation-id": "abc-123"})
    assert reply.headers["x-correlation-id"] == "abc-123" and reply.headers["cache-control"] == "no-store"
    from fastapi.testclient import TestClient
    body = TestClient(desk.app).get("/v1/me").json()
    assert body["error"]["code"] == "sign_in_required" and body["correlationId"]


def test_selector_and_clock_routes_exist_only_in_their_own_mode(desk):
    paths = json.dumps(desk.app.openapi()["paths"])
    assert "/v1/demo/session" not in paths and "/v1/test/clock" in paths
