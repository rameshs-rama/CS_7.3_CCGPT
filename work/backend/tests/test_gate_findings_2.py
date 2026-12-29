"""Defects found by the second independent check (M19-M21, M04). Each test fails on the earlier build."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix import accounts
from phoenix.domain.config import BRAND



def shown(boss, slug, key):
    return next(r for r in boss.get("/masters/" + slug)["rows"] if r["id"] == key)


def add(boss, name, parent=None):
    return boss.post("/masters/categories", {"name": name, "queryTypeId": "QUE-2", **({"child": True, "parentId": parent} if parent else {})})["id"]


def correct(field="email", customer="CUS-104", **v):
    return {"field": field, "customerId": customer, "after": "new.address@example.com", "source": "Customer confirmation", "reason": "Confirmed on a call", "baseVersion": 1, **v}


def test_a_colleagues_new_child_is_never_deleted_unseen(desk):  # M20.03
    boss = desk.person("U1")
    for n in range(3):
        parent = add(boss, f"Enquiry {n}")
        seen = shown(boss, "categories", parent)["stamp"]
        child = add(boss, "Added meanwhile", parent)
        assert "Review them again" in boss.refused(f"/masters/categories/{parent}?stamp={seen}", None, 409, "DELETE")
        boss.refused(f"/masters/categories/{parent}/archive-tree", {"stamp": seen}, 409)
        assert shown(boss, "categories", child)["active"]
        now = shown(boss, "categories", parent)["stamp"]
        with ThreadPoolExecutor(2) as pool:
            gone, made = pool.map(lambda f: f(), [lambda: boss.call("DELETE", f"/masters/categories/{parent}?stamp={now}"),
                                                  lambda: boss.call("POST", "/masters/categories", {"name": "Raced", "queryTypeId": "QUE-2", "child": True, "parentId": parent})])
        assert [gone.status_code, made.status_code].count(200) == 1


def test_a_changed_product_is_not_deleted_from_an_old_view(desk):
    boss = desk.person("U1")
    form = {"name": "Spare tap", "sku": "TAP-1", "brand": BRAND, "capacity": "Not applicable"}
    made = boss.post("/masters/products", form)["id"]
    seen = shown(boss, "products", made)["revision"]
    boss.call("PUT", f"/masters/products/{made}", {**form, "sku": "TAP-2", "revision": seen}, expect=200)
    boss.refused(f"/masters/products/{made}?revision={seen}", None, 409, "DELETE")
    assert shown(boss, "products", made)["sku"] == "TAP-2"


def test_renames_and_moves_keep_the_old_and_new_values(desk):  # M19.04, M20.04
    boss = desk.person("U1")
    product, category, store = shown(boss, "products", "SKU-1"), shown(boss, "categories", "CAT-12"), shown(boss, "purchase-stores", "STORE-uk")
    boss.call("PUT", "/masters/products/SKU-1", {"name": "Renamed", "sku": "NEW-1", "brand": BRAND, "capacity": product["capacity"] or "Not applicable", "revision": product["revision"]}, expect=200)
    boss.call("PUT", "/masters/categories/CAT-12", {"name": "Moved", "parentId": category["parentId"], "revision": category["revision"]}, expect=200)
    boss.call("PUT", "/masters/purchase-stores/STORE-uk", {"name": "UK shop", "revision": store["revision"]}, expect=200)
    entries = [c for r in desk.rows("SELECT changes FROM audit_log WHERE outcome='committed' ORDER BY id") for c in r["changes"]]
    held = {c["id"]: c for c in entries if c.get("was")}
    assert held["SKU-1"]["was"] == {"name": product["name"], "sku": product["sku"]} and held["SKU-1"]["now"]["sku"] == "NEW-1"
    assert held["CAT-12"]["was"]["name"] == category["name"] and held["STORE-uk"]["was"]["name"] == store["name"]


@pytest.mark.parametrize("hidden", ["Widget\u200b", "\u2060Widget", "Wid\u00adget", "Wid\ufeffget", "Widget\u202e", "Widget\x01", "\u200b"])
def test_hidden_characters_cannot_make_a_lookalike(desk, hidden):  # M21.01
    boss = desk.person("U1")
    product = {"name": "Widget", "sku": "WIDGET", "brand": BRAND, "capacity": "Not applicable"}
    for path, body in (("categories", {"name": hidden, "queryTypeId": "QUE-2"}), ("products", {**product, "sku": hidden}), ("products", {**product, "name": hidden}), ("query-channels", {"name": hidden})):
        assert "hidden characters" in boss.refused("/masters/" + path, body, 422)


def test_the_same_name_in_another_spelling_is_a_duplicate(desk):
    boss = desk.person("U1")
    product = lambda sku: {"name": "Tap", "sku": sku, "brand": BRAND, "capacity": "Not applicable"}  # noqa: E731
    add(boss, "Café")
    boss.post("/masters/products", product("WIDGET"))
    boss.refused("/masters/categories", {"name": "Cafe\u0301", "queryTypeId": "QUE-2"}, 422)
    boss.refused("/masters/products", product("\uff37idget"), 422)
    boss.post("/masters/products", product("TAP-10\u2033"))
    assert "TAP-10\u2033" in {r["sku"] for r in boss.get("/masters/products")["rows"]}  # kept exactly as typed


def test_a_saved_account_is_not_reported_as_failed(desk, monkeypatch):
    def broken(*_):
        raise OSError("disk")
    boss = desk.person("U1")
    monkeypatch.setattr(accounts.os, "replace", broken)
    done = boss.post("/admin/users", {"name": "New Person", "email": "new.person@example.com", "scope": "United Kingdom", "status": "Invited", "roles": ["cs"]})
    assert done["undelivered"] and desk.one("SELECT count(*) n FROM users WHERE email='new.person@example.com'")["n"] == 1
    monkeypatch.undo()
    assert "undelivered" not in boss.post(f"/admin/users/{done['id']}/invitation")


def test_only_the_current_worker_requests_an_order_correction(desk):  # portal.js 879
    order = lambda ticket, **v: correct("order", ticketId=ticket, after="#1999", baseVersion=desk.version_of(ticket), **v)  # noqa: E731
    desk.version_of = lambda t: desk.one("SELECT (data->>'version')::int v FROM tickets WHERE id=:t", t=t)["v"]
    held = desk.one("SELECT data->>'workerId' w,data->>'worker' n FROM tickets WHERE id='DEMO-104'")
    other = next(u for u in ("U2", "U3") if u != held["w"])
    assert f"Request takeover from {held['n']}" in desk.person(other).refused("/corrections", order("DEMO-104"), 403)
    worker = desk.person(held["w"])
    for change, message in (('{"handover":{"toId":"U2"}}', "pending takeover"), ('{"unreviewedContact":{"id":"N1"}}', "latest customer update")):
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE tickets SET data=data||CAST(:v AS jsonb) WHERE id='DEMO-104'"), {"v": change})
        assert message in worker.refused("/corrections", order("DEMO-104"), 422)
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE tickets SET data=data-'handover'-'unreviewedContact' WHERE id='DEMO-104'"))
    assert "ticket changed" in worker.refused("/corrections", {**order("DEMO-104"), "baseVersion": 0}, 409)
    assert worker.post("/corrections", order("DEMO-104"))["id"]


def test_requesting_a_change_does_not_reveal_the_stored_refund_reference(desk):
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE customers SET data=data||'{\"financialReference\":\"REFOLD-77\"}' WHERE id='CUS-104'"))
    version = desk.one("SELECT (data->>'version')::int v FROM customers WHERE id='CUS-104'")["v"]
    agent = desk.person("U3")
    ref = agent.post("/corrections", correct("financial", after="REF-NEW-1", baseVersion=version))["id"]
    mine = agent.get("/corrections/" + ref)
    assert mine["before"] == "Restricted to reviewers" and mine["after"] == "REF-NEW-1"
    assert "REFOLD" not in agent.call("GET", "/corrections").text and "REF-NEW-1" not in desk.person("U2").call("GET", "/corrections/" + ref).text
    for reviewer in ("U1", "U7"):
        assert desk.person(reviewer).get("/corrections/" + ref)["before"] == "REFOLD-77"


def test_one_waiting_correction_per_value_whatever_else_is_sent(desk):
    agent = desk.person("U3")
    version = desk.one("SELECT (data->>'version')::int v FROM customers WHERE id='CUS-104'")["v"]
    agent.post("/corrections", correct(baseVersion=version))
    for other in ("CUS-309", "NOPE"):
        assert "Another correction is pending" in agent.refused("/corrections", correct(baseVersion=version, otherId=other), 422)
    boss = desk.person("U1")
    v = desk.one("SELECT (data->>'version')::int v FROM customers WHERE id='CUS-520'")["v"]
    assert "evidence source" in boss.refused("/corrections", correct("merge", "CUS-520", otherId="CUS-521", baseVersion=v, source="Shared email", survivorConfirmed=True), 422)


def test_a_customer_name_must_be_visible(desk):
    agent = desk.person("U2")
    new = lambda name, mail: {"name": name, "email": mail, "country": "United Kingdom"}  # noqa: E731
    agent.refused("/customers", new("\u200b\u2060", "blank@example.com"), 422)
    made = agent.post("/customers", new("Amy\u202e Cole", "amy@example.com"))["id"]
    assert agent.get("/customers/" + made)["name"] == "Amy Cole"


@pytest.mark.parametrize("redis_up", [True, False])
def test_correct_passwords_at_the_same_moment_all_work(desk, monkeypatch, redis_up):
    from fastapi.testclient import TestClient
    from phoenix import cache, settings
    from phoenix.seed import LOCAL_PASSWORD
    if not redis_up:
        monkeypatch.setenv("PHOENIX_REDIS_URL", "redis://127.0.0.1:1/0")
        settings.get_settings.cache_clear(), cache.client.cache_clear()
    boss = desk.person("U1")
    sign_in = lambda _: TestClient(desk.app).post("/v1/session", json={"email": "brinda.demo@example.com", "password": LOCAL_PASSWORD}).status_code  # noqa: E731
    with ThreadPoolExecutor(12) as pool:
        assert set(pool.map(sign_in, range(12))) == {200}
        assert {r.status_code for r in pool.map(lambda _: boss.call("POST", "/session/step-up", {"password": LOCAL_PASSWORD}), range(12))} == {200}
    wrong = [TestClient(desk.app).post("/v1/session", json={"email": "brinda.demo@example.com", "password": "no"}).status_code for _ in range(7)]
    assert wrong == [401] * 5 + [403] * 2
