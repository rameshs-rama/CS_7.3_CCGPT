"""Defects found by the recheck of customers and corrections (M04). Each test fails on the earlier build."""
import subprocess
import sys

import pytest
from sqlalchemy import text as sql

from conftest import BACKEND
from phoenix import accounts, cache, settings
from phoenix.domain.config import BRAND
from phoenix.seed import LOCAL_PASSWORD


def correct(field="email", customer="CUS-104", **v):
    return {"field": field, "customerId": customer, "after": "new.address@example.com", "source": "Customer confirmation", "reason": "Confirmed on a call", "baseVersion": 1, **v}


@pytest.mark.parametrize("field,after", [("email", "other.address@example.com"), ("financial", "REF-VERIFIED-9")])
def test_a_blank_ticket_does_not_allow_a_second_pending_correction(desk, field, after):  # MD-12
    desk.person("U2").post("/corrections", correct(field, after=after))
    assert "Another correction is pending" in desk.person("U3").refused("/corrections", correct(field, after="x" + after, ticketId=""), 422)
    assert desk.one("SELECT count(*) n FROM protected_changes WHERE data->>'status'='Pending review' AND data->>'field'=:f AND data->>'customerId'='CUS-104'", f=field)["n"] == 1


@pytest.mark.parametrize("name", ["\u3164", "\uffa0", "\u2800", "\u0301", "\ufe0f", "\u202e  ", "\t\n", "\u115f \u1160"])
def test_a_name_nobody_can_see_is_refused(desk, name):
    assert "Enter the customer name" in desk.person("U2").refused("/customers", {"name": name, "email": "blank.name@example.com", "phone": "", "country": "United Kingdom"}, 422)
    assert "characters" in desk.person("U1").refused("/masters/categories", {"name": "A\u3164", "queryTypeId": "QUE-2"}, 422)


@pytest.mark.parametrize("typed,saved", [("\u202e  Amy", "Amy"), ("Amy\tCole", "Amy Cole"), ("\u200bAmy\ufeff Co\u00adle", "Amy Cole"), ("Amy\r\nCole ", "Amy Cole"), ("Zoé Łuk", "Zoé Łuk"), ("क्\u200dष", "क्\u200dष"), ("李", "李")])
def test_names_are_saved_as_they_read(desk, typed, saved):
    made = desk.person("U2").post("/customers", {"name": typed, "email": "typed.name@example.com", "phone": "", "country": "United Kingdom"})["id"]
    assert desk.one("SELECT data->>'name' n FROM customers WHERE id=:i", i=made)["n"] == saved


UNSEEN = ["\u0085", "\u001c", "\u001f", "\u3164", "\u115f", "\u2800", "\ufe0f", "\u034f", "\u200b", "\u200d", "\U000e0100"]


@pytest.mark.parametrize("mark", UNSEEN)
def test_blank_and_lookalike_names_are_refused_everywhere(desk, mark):  # M19-M22
    boss, product = desk.person("U1"), {"name": "Spare tap", "sku": "TAP-1", "brand": BRAND, "capacity": "Not applicable"}
    for path, body in [("/masters/categories", {"name": "%s", "queryTypeId": "QUE-2"}), ("/masters/query-channels", {"name": "%s"}), ("/masters/products", {**product, "name": "%s"}), ("/masters/products", {**product, "sku": "%s"})]:
        for text in (mark, "DU" + mark + "P"):
            reply = boss.refused(path, {k: v.replace("%s", text) for k, v in body.items()}, 422)
            assert "hidden characters" in reply or "Enter" in reply, (path, reply)


def test_joiners_are_kept_where_the_script_needs_them(desk):
    boss = desk.person("U1")
    for n, name in enumerate(["क्\u200dष फ़िल्टर", "می\u200cخواهم", "Ligne\u2003évier"]):
        made = boss.post("/masters/products", {"name": name, "sku": f"TAP-{n}", "brand": BRAND, "capacity": "Not applicable"})["id"]
        assert next(r for r in boss.get("/masters/products")["rows"] if r["id"] == made)["name"] == name.replace("\u2003", " ")


def test_an_older_name_does_not_block_another_change(desk):
    boss, name = desk.person("U1"), "Old\u3164name"
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE products SET data=jsonb_set(data,'{name}',to_jsonb(CAST(:n AS text))) WHERE id='SKU-1'"), {"n": name})
    cache.bump("masters")
    row = next(r for r in boss.get("/masters/products")["rows"] if r["id"] == "SKU-1")
    body = {"name": name, "sku": row["sku"], "brand": BRAND, "capacity": "Not applicable", "revision": row["revision"]}
    boss.call("PUT", "/masters/products/SKU-1", body, expect=200)
    boss.call("PUT", "/masters/products/SKU-1", {**body, "name": name + "x", "revision": row["revision"] + 1}, expect=422)


@pytest.fixture
def no_redis(monkeypatch):
    monkeypatch.setenv("PHOENIX_REDIS_URL", "redis://127.0.0.1:1/0")
    settings.get_settings.cache_clear(), cache.client.cache_clear()


GUESS = """
import sys
from concurrent.futures import ThreadPoolExecutor
from phoenix import auth
from phoenix.errors import Refused
def one(n):
    try: auth.sign_in("divya.demo@example.com", sys.argv[1], "10.0.0.1"); return "in"
    except Refused as e: return e.code
with ThreadPoolExecutor(10) as pool: print(",".join(pool.map(one, range(10))))
"""


def two_processes(password):
    held = [subprocess.Popen([sys.executable, "-c", GUESS, password], stdout=subprocess.PIPE, text=True, cwd=BACKEND) for _ in range(2)]
    return [code for p in held for code in p.communicate(timeout=60)[0].strip().split(",")]


@pytest.mark.parametrize("redis", [True, False])
def test_two_api_processes_share_one_password_limit(desk, request, redis):  # M24
    if not redis:
        request.getfixturevalue("no_redis")
    seen = two_processes("wrong")
    assert seen.count("bad_credentials") == 5 and seen.count("throttled") == 15


@pytest.mark.parametrize("redis", [True, False])
def test_correct_passwords_at_the_same_moment_all_get_in(desk, request, redis):
    if not redis:
        request.getfixturevalue("no_redis")
    assert two_processes(LOCAL_PASSWORD) == ["in"] * 20


def test_a_link_that_could_not_be_stored_is_reported_each_time(desk, monkeypatch):  # M23
    asked = desk.person("U3").post("/me/reset-request")["id"]
    monkeypatch.setattr(accounts.os, "replace", lambda *_: (_ for _ in ()).throw(OSError("disk full")))
    boss = desk.person("U1")
    first = boss.post(f"/admin/resets/{asked}/review", {"evidence": ""}, key="same-key")
    assert first["undelivered"] is True
    assert boss.post(f"/admin/resets/{asked}/review", {"evidence": ""}, key="same-key") == {**first, "replayed": True}


def test_many_sign_ins_without_redis_never_wait_for_each_others_connection(desk, no_redis):
    from concurrent.futures import ThreadPoolExecutor

    from phoenix import auth
    with ThreadPoolExecutor(45) as pool:
        got = list(pool.map(lambda n: auth.sign_in("divya.demo@example.com", LOCAL_PASSWORD, f"10.9.0.{n}")[2], range(45)))
        session = auth.resolve(auth.sign_in("divya.demo@example.com", LOCAL_PASSWORD)[0])
        list(pool.map(lambda _: auth.step_up(session, LOCAL_PASSWORD), range(4)))
    assert got == ["U5"] * 45


def test_a_correct_sign_in_clears_checks_counted_during_an_outage(desk):
    from phoenix import auth
    key = f"login:{auth.digest('divya.demo@example.com')[:24]}:"
    with desk.engine.begin() as conn:
        conn.execute(sql("INSERT INTO short_counts(key) VALUES(:k)"), {"k": "a:" + key})
    auth.sign_in("divya.demo@example.com", LOCAL_PASSWORD)
    assert desk.rows("SELECT * FROM short_counts") == []


def test_role_names_that_look_alike_and_unassigned_characters(desk):
    boss = desk.person("U1")
    role = lambda name, **k: boss.call("POST", "/admin/roles", {"name": name, "grants": ["read"]}, **k)  # noqa: E731
    role("क्ष टीम", expect=200)
    role("क्\u200dष टीम", expect=422)
    for mark in ("\U00013441", "\u2065", "\ufff0", "\U000e0080", "\U0001d159"):
        role("Te" + mark + "am", expect=422)
    for name in ("خانهٔ\u200cما", "র\u200d্যাব", "کتاب\u200c۱", "Kids-6", "O'Neil", "Straße", "ساقي"):
        role(name, expect=200)
    for same in ("Kids\u20106", "Kids\u22126", "O\u2019Neil", "STRASSE", "ساقی"):
        role(same, expect=422)


def test_a_redis_fault_during_a_burst_gives_no_extra_guesses(desk, monkeypatch):
    import random
    from concurrent.futures import ThreadPoolExecutor

    import redis

    from phoenix import auth
    from phoenix.errors import Refused
    real = redis.Redis.execute_command

    def flaky(self, *a, **k):
        if random.random() < 0.5:
            raise redis.TimeoutError("stalled")
        return real(self, *a, **k)
    monkeypatch.setattr(redis.Redis, "execute_command", flaky)

    def guess(_):
        try:
            return auth.sign_in("divya.demo@example.com", "wrong")
        except Refused as error:
            return error.code
    with ThreadPoolExecutor(15) as pool:
        seen = list(pool.map(guess, range(30)))
    assert seen.count("bad_credentials") == 5 and seen.count("throttled") == 25


def test_a_long_category_list_opens_quickly_and_counts_the_same(desk):  # M20
    import json
    import time

    from phoenix.domain import catalog
    boss = desk.person("U1")
    with desk.engine.begin() as conn:
        for n in range(400):
            data = {"id": f"LONG-{n}", "name": f"Long {n}", "queryTypeId": "QUE-2", "parentId": f"LONG-{n // 10 * 10}" if n % 10 else "", "active": True, "deleted": False}
            conn.execute(sql("INSERT INTO categories(id,data) VALUES(:i,CAST(:d AS jsonb))"), {"i": data["id"], "d": json.dumps(data)})
    cache.bump("masters")
    started = time.perf_counter()
    rows = boss.get("/masters/categories")["rows"]
    assert len(rows) > 400 and time.perf_counter() - started < 2
    from phoenix.workspace import PgStore, Workspace
    with desk.engine.connect() as conn:
        ws = Workspace(PgStore(conn), None)
        paths = {catalog.category_path(ws, n): n["id"] for n in ws.category_nodes}
        for row in [r for r in rows if not r["id"].startswith("LONG")] + rows[-12:]:
            ids = set(catalog.descendants(ws, row["id"]))
            used = [{t.get("categoryId"), paths.get(t.get("category")), *(q.get("categoryId") for q in t.get("questions") or []), *((q.get("categorySnapshot") or {}).get("categoryId") for q in t.get("questions") or [])} for t in ws.tickets]
            assert row["usage"]["tickets"] == sum(bool(u & ids) for u in used) and row["stamp"] == catalog.tree_stamp(ws, row["id"])
            assert row["tree"] and len(row["tree"]) == len(ids)
