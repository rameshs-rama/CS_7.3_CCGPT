"""M15 Connections over HTTP: permissions, versions, retries, races and what other modules see."""
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from phoenix.database import engine
from phoenix.domain.automation import PRESETS
from test_m02_email import together

STEP = "/connections/mailboxes/"


def value(desk, statement, **params):
    return next(iter(desk.one(statement, **params).values()))


def setup(p, store="uk"):
    return p.get(STEP + store)


def move(p, action, store="uk", expect=200, key=None, **values):
    s = setup(p, store)
    given = {"authorise": {"email": s["email"], "confirmed": True}, "configure": {"historyStart": "2026-12-01", "routingStoreId": store}, "test": {"result": "Pass all checks"}, "finish": {"confirmed": True}}.get(action, {})
    return p.post(STEP + store, {"version": s["version"], "action": action, **given, **values}, expect=expect, key=key)


def connect(p, store="uk"):
    for action in ("authorise", "configure", "test", "finish"):
        move(p, action, store)


def check(p, store, outcome, expect=200):
    return p.post(f"/connections/stores/{store}/check", {"outcome": outcome}, expect=expect)


def linkable(p, ticket, order="shopify-demo-uk-1001", **changes):
    o = p.get("/shopify/orders/" + order, ticket=ticket)
    t = o["ticket"]
    return {"version": t["version"], "storeId": o["storeId"], "orderId": o["id"], "lineId": next((x["id"] for x in o["lines"] if x["portalProductId"] == t["productId"]), o["lines"][0]["id"]), "sourceVersion": o["version"], "customerId": t["customerId"],
            "identityConfirmed": True, "productConfirmed": True, "identityEvidence": "", "reason": "", **changes}


@pytest.fixture
def free(desk):
    """A UK ticket of Maya's with no order yet."""
    row = desk.rows("SELECT id FROM tickets WHERE customer_id='CUS-104' AND data->'shopifyLink' IS NULL AND COALESCE(data->>'order','')='' AND status NOT IN ('Resolved','Closed') AND id NOT IN (SELECT ticket_id FROM service_requests) ORDER BY seq LIMIT 1")
    if row:
        return row[0]["id"]
    ticket = "DEMO-800"
    with desk.engine.begin() as conn:
        conn.execute(text("UPDATE tickets SET data=(data - 'shopifyLink') || '{\"order\":\"\",\"productId\":\"\",\"questions\":[]}' WHERE id=:i"), {"i": ticket})
    return ticket


# ---- who may do it ---------------------------------------------------------------------------

@pytest.mark.parametrize("who", ["U2", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_only_integration_managers_see_or_change_connections(desk, who):  # M15.01, MD-12
    p = desk.person(who)
    assert "separate integration-management permission" in p.get("/connections", expect=403)["error"]["message"]
    p.get(STEP + "uk", expect=403)
    assert p.refused(STEP + "uk", {"version": 1, "action": "disconnect"}, status=403) == "Active integrationsManage permission is required."
    assert p.refused("/connections/stores/uk/check", {"outcome": "unavailable"}, status=403) == "Only an integration administrator can change the simulated store connection."
    p.get("/connections/ai", expect=403)
    p.refused("/connections/ai", {"version": 1, "settingsVersion": 1, "provider": "OpenAI", "modelPreset": PRESETS[0], "monthlyBudgetUSD": 25}, status=403)
    p.refused("/connections/ai/test", {"version": 1, "result": "Demo checks pass"}, status=403)
    assert value(desk, "SELECT data->>'status' FROM mailboxes WHERE id='uk'") == "Connected"


def test_lookup_needs_its_own_permission_and_market(desk):  # M15.02
    assert desk.person("U-DEVELOPER").get("/shopify/orders", expect=403, q="#1001")
    assert desk.person("U-DEVELOPER").get("/shopify/orders/shopify-demo-uk-1001", expect=403)
    uk = desk.person("U4")
    assert [r["store"] for r in uk.get("/shopify/orders", q="#1001")["rows"]] == ["Phoenix UK"]
    assert uk.get("/shopify/orders", expect=403, q="#1001", store="us")["error"]["message"] == "This store is outside your assigned market."
    assert uk.get("/shopify/orders/shopify-demo-us-1001", expect=404)
    everyone = desk.person("U7").get("/shopify/orders", q="#1001")  # Finance may look, not link
    assert [r["store"] for r in everyone["rows"]] == ["Phoenix UK", "Phoenix USA"]
    assert everyone["errors"][0]["store"] == "Phoenix France"


def test_the_overview_of_someone_who_cannot_read_tickets_leaves_ticket_events_out(desk):  # M15.01, MD-12
    cs = desk.person("U2")
    sample = cs.post("/inbox/samples", {"scenario": cs.get("/inbox/sample-choices")["scenarios"][0], "mailboxId": "uk"})
    assert sample["ticketId"]
    check(desk.person("U1"), "fr", "ready")
    full = desk.person("U1").get("/connections")
    assert full["activity"][0]["type"] == "Shopify demo refresh" and len(full["activity"]) > 1 and full["ai"]["status"] == "Not configured"
    with desk.engine.begin() as conn:
        conn.execute(text("INSERT INTO role_grants(role_id,grant_key,position) VALUES('developer','integrationsManage',99)"))
    seen = desk.person("U-DEVELOPER", fresh=True).get("/connections")
    assert seen["ai"] is None and seen["calls"]["maySetUp"] is False
    assert not any(sample["ticketId"] in (e["text"] or "") or "Email" in e["type"] for e in seen["activity"]) and seen["activity"]


# ---- mailbox set-up --------------------------------------------------------------------------

def test_a_mailbox_is_set_up_in_order_and_feeds_the_inbox(desk):  # M15.01, M15.05, C27
    p, cs = desk.person("U1"), desk.person("U2")
    choices = cs.get("/inbox/sample-choices")["scenarios"]
    sample = lambda: {"scenario": choices[0], "mailboxId": "uk"}  # noqa: E731
    assert setup(p)["steps"] == ["authorise"]
    assert move(p, "configure", expect=422)["error"]["message"] == "Simulate Google authorisation first."
    connect(p)
    done = setup(p)
    assert (done["status"], done["mailbox"], done["effectiveHistoryStart"], done["steps"]) == ("Demo ready", "Connected", "2026-12-01", ["authorise", "configure", "pause", "disconnect"])
    assert [h["type"] for h in done["history"]] == ["Gmail setup: finish", "Gmail setup: test", "Gmail setup: configure", "Gmail setup: authorise"]
    move(p, "disconnect")
    assert setup(p)["steps"] == ["authorise"] and setup(p, "us")["mailbox"] == "Connected"  # the others are untouched
    before = value(desk, "SELECT count(*) FROM email_messages")
    assert "not connected" in cs.refused("/inbox/samples", sample())
    for action in ("authorise", "configure", "test"):
        move(p, action)
        assert "not connected" in cs.refused("/inbox/samples", sample())
    assert value(desk, "SELECT count(*) FROM email_messages") == before
    move(p, "finish")
    assert cs.post("/inbox/samples", sample())["ticketId"]


@pytest.mark.parametrize("store,other", [(a, b) for a in ("uk", "us", "fr") for b in ("uk", "us", "fr") if a != b])
def test_a_mailbox_never_routes_to_another_country(desk, store, other):  # C28, MD-12
    p = desk.person("U1")
    move(p, "authorise", store)
    before = value(desk, "SELECT data FROM mailbox_connections WHERE id=:i", i=store)
    assert move(p, "configure", store, expect=422, routingStoreId=other)["error"]["message"] == "The mailbox must route to its confirmed Phoenix store."
    assert move(p, "authorise", store, expect=422, email=setup(p, other)["email"])["error"]["message"] == "Confirm the exact separate Gmail mailbox shown."
    assert value(desk, "SELECT data FROM mailbox_connections WHERE id=:i", i=store) == before


@pytest.mark.parametrize("value", ["", "2026-13-01", "2026-02-30", "2099-01-01", "2026-12-30", "01/12/2026", "2026-1-1", "２０２６-12-01"])
def test_history_dates_are_real_and_not_ahead(desk, value):  # M15.05
    p = desk.person("U1")
    move(p, "authorise")
    assert move(p, "configure", expect=422, historyStart=value)["error"]["message"] == "Choose a valid history start date, today or earlier."


def test_failed_checks_pause_the_mailbox_until_the_setup_is_finished_again(desk):  # M15.05
    p = desk.person("U1")
    connect(p)
    move(p, "configure")
    move(p, "test", result="Google access rejected")
    failed = setup(p)
    assert (failed["status"], failed["mailbox"]) == ("Test failed", "Paused") and "finish" not in failed["steps"]
    assert "Pass the latest demo checks" in move(p, "finish", expect=422)["error"]["message"]
    move(p, "test")
    assert setup(p)["mailbox"] == "Paused"
    move(p, "finish")
    assert setup(p)["mailbox"] == "Connected"
    move(p, "pause")
    assert (setup(p)["status"], setup(p)["mailbox"]) == ("Paused", "Paused")


@pytest.mark.parametrize("field", ["apiKey", "api_key", "token", "accessToken", "refreshToken", "secret", "password", "client_secret", "Google-Password", "authorization", "jwt", "note"])
def test_no_credential_is_accepted_or_kept(desk, field):  # M15 credentials
    p, pasted = desk.person("U1"), "sk-not-a-real-key-7731"
    for path, body in ((STEP + "uk", {"version": 1, "action": "authorise", "email": "support@phoenixwaterfilters.co.uk", "confirmed": True}),
                       ("/connections/ai", {"version": 1, "settingsVersion": 1, "provider": "OpenAI", "modelPreset": PRESETS[0], "monthlyBudgetUSD": 25}), ("/connections/ai/test", {"version": 1, "result": "Demo checks pass"}),
                       ("/connections/stores/uk/check", {"outcome": "ready"}), ("/tickets/DEMO-803/shopify-link", {"version": 1, "storeId": "uk", "orderId": "x", "lineId": "x", "sourceVersion": 1, "customerId": "x"})):
        reply = p.call("POST", path, {**body, field: {"inner": pasted} if field == "note" else pasted}, key="cred-" + path)
        assert reply.status_code == 422 and reply.json()["error"]["message"] == "Real credentials are not accepted by this demonstration." and pasted not in reply.text
    for table, column in (("audit_log", "changes::text || COALESCE(reason,'')"), ("idempotency_keys", "response::text"), ("mailbox_connections", "data::text"), ("settings_docs", "data::text"), ("service_audit", "data::text")):
        assert value(desk, f"SELECT count(*) FROM {table} WHERE {column} LIKE '%sk-not-a-real%'") == 0


def test_a_stale_or_repeated_step_never_counts_twice(desk):  # M15.05
    p = desk.person("U1")
    first = setup(p)
    body = {"version": first["version"], "action": "authorise", "email": first["email"], "confirmed": True}
    one, again = p.post(STEP + "uk", body, key="same"), p.post(STEP + "uk", body, key="same")
    assert again["replayed"] and one["version"] == again["version"] and len(setup(p)["history"]) == 1
    assert p.refused(STEP + "uk", body, status=409) == "Setup changed. Reopen the latest setup before continuing."


def test_two_administrators_finish_and_disconnect_together(desk):  # races
    p = desk.person("U1")
    for action in ("authorise", "configure", "test"):
        move(p, action)
    v = setup(p)["version"]
    replies = together([lambda: p.call("POST", STEP + "uk", {"version": v, "action": "finish", "confirmed": True}), lambda: p.call("POST", STEP + "uk", {"version": v, "action": "disconnect"})])
    assert sorted(r.status_code for r in replies) == [200, 409]
    now = setup(p)
    assert (now["status"], now["mailbox"]) in (("Demo ready", "Connected"), ("Disconnected", "Paused"))


# ---- AI provider -----------------------------------------------------------------------------

def test_provider_setup_is_a_rehearsal_with_no_model_and_no_spend(desk):  # M15 AI card
    p = desk.person("U1")
    form = p.get("/connections/ai")
    save = {"version": form["version"], "settingsVersion": form["settingsVersion"], "provider": "Anthropic", "modelPreset": PRESETS[1], "monthlyBudgetUSD": 40.5}
    assert p.refused("/connections/ai/test", {"version": form["version"], "result": "Demo checks pass"}) == "Save provider preferences before running demo checks."
    for budget in (0, 0.99, 10000.01, -5):
        assert p.refused("/connections/ai", {**save, "monthlyBudgetUSD": budget}) == "Set a planning budget from USD 1 to 10,000."
    p.post("/connections/ai", save)
    after = p.get("/connections/ai")
    assert (after["provider"], after["status"], after["settingsVersion"]) == ("Anthropic", "Preferences saved", form["settingsVersion"] + 1)
    assert p.refused("/connections/ai", {**save, "version": after["version"]}, status=409).startswith("Automation settings changed")
    for choice, status in (("Credential rejected", "Demo checks failed"), ("Budget limit reached", "Demo checks failed"), ("Demo checks pass", "Demo checks passed")):
        assert p.post("/connections/ai/test", {"version": p.get("/connections/ai")["version"], "result": choice})["status"] == status
    kept, settings = value(desk, "SELECT data->'value' FROM settings_docs WHERE key='ai_provider'"), value(desk, "SELECT data->'value' FROM settings_docs WHERE key='ai'")
    assert kept["test"]["modelCalled"] is False and kept["test"]["realSpendUSD"] == 0 and kept["liveConnected"] is False
    assert not any(settings[k] for k in ("autoSend", "autoClose", "autoReviews", "liveConnected"))
    with pytest.raises(DBAPIError), engine().begin() as conn:
        conn.execute(text("DELETE FROM ai_events"))


# ---- stores, search and links ----------------------------------------------------------------

def test_one_order_number_in_three_stores_and_a_manager_of_one(desk):  # C35, M15.03
    p = desk.person("U1")
    check(p, "fr", "ready")
    found = p.get("/shopify/orders", q="#1001")
    assert [r["store"] for r in found["rows"]] == ["Phoenix UK", "Phoenix USA", "Phoenix France"] and not found["errors"]
    assert [r["store"] for r in desk.person("U4").get("/shopify/orders", q="#1001")["rows"]] == ["Phoenix UK"]


def test_older_orders_show_only_with_full_history(desk):  # M15.04
    p = desk.person("U1")
    ids = lambda q: [r["id"] for r in p.get("/shopify/orders", q=q)["rows"]]  # noqa: E731
    assert ids("#0800") == [] and ids("#0900") == ["shopify-demo-uk-0900"]
    assert "Last 60 days only" in [c["history"] for c in p.get("/shopify/orders", q="#0800")["coverage"]]
    check(p, "us", "history-all")
    check(p, "uk", "history-limited")
    assert ids("#0800") == ["shopify-demo-us-0800"] and ids("#0900") == []
    assert p.get("/shopify/orders/shopify-demo-uk-0900", expect=422)["error"]["message"] == "This order is outside the available store history."


def test_hidden_customers_and_other_brands_stay_hidden(desk):  # M15.02
    p = desk.person("U1")
    row = p.get("/shopify/orders", q="#1003")["rows"][0]
    assert (row["identityState"], row["customer"], row["email"]) == ("Access limited", "", "")
    assert p.get("/shopify/orders", q="#1999")["rows"] == [] and p.get("/shopify/orders/shopify-demo-uk-1999", expect=404)
    assert p.get("/shopify/orders", q="07700 900001")["needsCountryCode"] is True
    assert "DOMESTIC" not in str(p.get("/shopify/orders", q="maya.demo@example.com"))


def test_linking_records_the_check_once_and_the_ticket_can_use_it(desk, free):  # M15.03
    p = desk.person("U2")
    body = linkable(p, free)
    assert p.refused(f"/tickets/{free}/shopify-link", {**body, "productConfirmed": False}) == "Confirm the customer identity, selected product and order link explicitly."
    done, again = p.post(f"/tickets/{free}/shopify-link", body, key="link-1"), p.post(f"/tickets/{free}/shopify-link", body, key="link-1")
    assert again["replayed"] and done["version"] == body["version"] + 1
    kept = value(desk, "SELECT data FROM tickets WHERE id=:i", i=free)
    assert kept["shopifyLink"]["verifiedBy"] == "U2" and len(kept["shopifyHistory"]) == 1
    assert p.refused(f"/tickets/{free}/shopify-link", body, status=409).startswith("The ticket changed.")
    same = p.post(f"/tickets/{free}/shopify-link", {**body, "version": done["version"]})
    assert same["duplicate"] is True and same["version"] == done["version"]
    other = linkable(p, free, "shopify-demo-uk-0900")
    assert p.refused(f"/tickets/{free}/shopify-link", other) == "Explain why the verified order link is being changed."
    assert p.refused(f"/tickets/{free}/shopify-link", {**other, "reason": "\u200b"}) == "Explain why the verified order link is being changed."
    assert p.refused(f"/tickets/{free}/shopify-link", {**other, "reason": "Customer sent a new receipt"}).startswith("Use Correct order link")
    check(desk.person("U1"), "uk", "unavailable")
    assert ["Shopify context", "Order verification needs review · historical only"] in [r[:2] for r in p.get("/tickets/" + free)["context"]]
    assert p.get("/shopify/orders/shopify-demo-uk-1001", expect=422)["error"]["message"] == "Refresh or restore store access before confirming this order."


@pytest.mark.parametrize("who", ["U6", "U7", "U-DEVELOPER"])
def test_looking_up_is_not_linking(desk, free, who):  # MD-12
    body = linkable(desk.person("U2"), free)
    desk.person(who).refused(f"/tickets/{free}/shopify-link", body, status=403)
    us = value(desk, "SELECT id FROM tickets WHERE country='United States' ORDER BY seq LIMIT 1")
    assert desk.person("U4").refused(f"/tickets/{us}/shopify-link", body, status=403) == "This role cannot attach an order to this ticket."


def test_guests_and_shared_contacts_need_evidence_a_person_can_read(desk, free):  # M15.03
    p = desk.person("U2")
    body = linkable(p, free, "shopify-demo-uk-1004")
    for blank in ("", "  ", "\u200b\u2800"):
        assert p.refused(f"/tickets/{free}/shopify-link", {**body, "identityEvidence": blank}) == "Record how the guest or ambiguous customer identity was checked."
    p.post(f"/tickets/{free}/shopify-link", {**body, "identityEvidence": "Order confirmation matches the delivery address"})


def test_two_people_link_different_orders_together(desk, free):  # races
    a, b = desk.person("U2"), desk.person("U3")
    one, two = linkable(a, free), linkable(b, free, "shopify-demo-uk-0900")
    replies = together([lambda: a.call("POST", f"/tickets/{free}/shopify-link", one), lambda: b.call("POST", f"/tickets/{free}/shopify-link", two)])
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert len(value(desk, "SELECT data->'shopifyHistory' FROM tickets WHERE id=:i", i=free)) == 1


def test_a_store_going_down_races_a_link(desk, free):  # races
    a, b = desk.person("U2"), desk.person("U1")
    body = linkable(a, free)
    linked, _ = together([lambda: a.call("POST", f"/tickets/{free}/shopify-link", body), lambda: b.call("POST", "/connections/stores/uk/check", {"outcome": "disconnected"})])
    assert linked.status_code in (200, 422)
    assert value(desk, "SELECT data->>'status' FROM shops WHERE id='uk'") == "Disconnected"
    assert bool(value(desk, "SELECT data->'shopifyLink' FROM tickets WHERE id=:i", i=free)) == (linked.status_code == 200)


def test_permission_taken_away_in_an_open_session_stops_the_link(desk, free):  # MD-12
    p = desk.person("U2")
    body = linkable(p, free)
    with desk.engine.begin() as conn:
        conn.execute(text("UPDATE role_grants SET valid_to=now() WHERE role_id='cs' AND grant_key='shopifyRead'"))
    assert p.refused(f"/tickets/{free}/shopify-link", body, status=403) == "This role cannot look up Shopify customer or order information."


def test_a_key_pasted_into_an_address_is_not_written_down(desk):  # M15 credentials
    p, pasted = desk.person("U1"), "sk-not-a-real-key-7731"
    assert p.refused(f"/connections/stores/{pasted}/check", {"outcome": "ready"}) == "Select one of the three configured Phoenix stores."
    assert p.refused(STEP + pasted, {"version": 1, "action": "authorise"}) == "Choose a confirmed Phoenix mailbox."
    assert value(desk, "SELECT count(*) FROM audit_log a WHERE a::text LIKE '%sk-not-a-real%'") == 0
    assert value(desk, "SELECT count(*) FROM audit_log WHERE entity_id='unknown'") == 2


@pytest.mark.parametrize("outcome", ["", "off", "READY"])
def test_unknown_store_checks_change_nothing(desk, outcome):
    p = desk.person("U1")
    assert p.refused("/connections/stores/uk/check", {"outcome": outcome}) == "Select a supported demo refresh outcome."
    assert p.refused("/connections/stores/ca/check", {"outcome": "ready"}) == "Select one of the three configured Phoenix stores."
