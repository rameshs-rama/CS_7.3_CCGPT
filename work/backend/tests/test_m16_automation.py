"""M16 Automation settings through the API: who may change them, what can never be switched on, and what a change stops."""
import pytest
from sqlalchemy import text as sql

from test_m02_email import together
from test_m11_knowledge import SIZE, archive, decide, enquiry, generate, in_reply, message, publish, queue, use, value, write


def save(p, expect=200, key=None, version=None, **values):
    s = p.get("/automation") if version is None else {"version": version, "provider": "OpenAI", "mode": "Drafts for review", "globalPaused": False}
    return p.post("/automation", {**{k: s[k] for k in ("version", "provider", "mode", "globalPaused")}, "knowledgeRequired": True, "autoSend": False, "autoClose": False, "autoReviews": False, **values}, expect=expect, key=key)


def test_only_automation_managers_see_or_change_them(desk):  # M16.01
    for who in ("U2", "U4", "U5", "U6", "U7", "U-DEVELOPER"):
        assert desk.person(who).call("GET", "/automation").status_code == 403
        save(desk.person(who), version=1, expect=403)
    admin = desk.person("U1")
    assert admin.get("/automation")["version"] == 1 and admin.get("/automation")["activity"] == []
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE grant_key='automationManage'"))
    save(admin, version=1, expect=403)


@pytest.mark.parametrize("values", [{"autoSend": True}, {"autoClose": True}, {"autoReviews": True}, {"autoSend": "yes"}, {"autoSend": 1}, {"autoSend": None}, {"knowledgeRequired": False}, {"knowledgeRequired": None}, {"autoApprove": True}, {"provider": "Other"}, {"mode": "Automatic"}, {"globalPaused": "on"}, {"globalPaused": 1}])
def test_no_automatic_action_can_be_switched_on(desk, values):  # C26, MD-06
    save(desk.person("U1"), expect=422, **values)
    kept = desk.one("SELECT data->'value' AS s FROM settings_docs WHERE key='ai'")["s"]
    assert kept["version"] == 1 and kept["autoSend"] is kept["autoClose"] is kept["autoReviews"] is False
    assert value(desk, "SELECT count(*) FROM ai_events") == 0


def test_a_pasted_key_is_refused_and_not_kept(desk):  # M15, M16.04
    save(desk.person("U1"), expect=422, apiKey="sk-synthetic-not-a-key")
    for table in ("idempotency_keys", "audit_log", "service_audit", "ai_events"):
        assert value(desk, f"SELECT count(*) FROM {table} t WHERE to_jsonb(t)::text LIKE '%sk-synthetic%'") == 0


def test_every_save_is_a_versioned_event(desk):  # M16.01
    admin = desk.person("U1")
    save(admin, provider="Anthropic", globalPaused=True)
    shown = admin.get("/automation")
    assert shown["version"] == 2 and shown["activity"][0]["changes"] == ["Provider: OpenAI to Anthropic", "Paused: no to yes"] and shown["setup"]["status"] == "Provider changed"
    first, again = save(admin, version=2, key="one-save"), save(admin, version=2, key="one-save")
    assert first["version"] == again["version"] == 3 and again["replayed"]
    assert "Refresh before saving" in message(save(admin, version=1, expect=409))


def test_two_saves_at_once_leave_one(desk):
    admin, other = desk.person("U1"), desk.person("U1", fresh=True)
    body = {"version": 1, "mode": "Drafts for review", "globalPaused": False, "knowledgeRequired": True}
    codes = [r.status_code for r in together([lambda p=p, n=n: p.call("POST", "/automation", {**body, "provider": n}) for p, n in ((admin, "OpenAI"), (other, "Anthropic"))])]
    assert sorted(codes) == [200, 409]


@pytest.mark.parametrize("change", [{"globalPaused": True}, {"mode": "Off"}, {"provider": "Anthropic"}, {}])
def test_a_change_stops_every_earlier_draft(desk, change):  # M16.03, C25
    p, ticket = enquiry(desk)
    waiting, ready = generate(p, ticket)["id"], generate(p, ticket)["id"]
    decide(p, ready)
    in_reply(p, ticket)
    save(desk.person("U1"), **change)
    stopped = bool(change.get("globalPaused") or change.get("mode"))
    status = 422 if stopped else 409
    for refused in (decide(p, waiting, expect=status), use(p, ready, expect=status), queue(p, ticket, expect=status)):
        assert ("paused or switched off" in message(refused)) == stopped
    assert value(desk, "SELECT count(*) FROM outbound_messages") == 0
    if stopped:
        generate(p, ticket, expect=422)
    else:
        assert generate(p, ticket)["id"]
    c = p.get(f"/tickets/{ticket}/conversation")
    p.post(f"/tickets/{ticket}/human-reply", {"version": c["version"], "text": ""}, expect=200)
    queue(p, ticket)  # a person's own reply never depends on these settings


def test_a_pause_racing_a_queue_or_an_approval(desk):  # M16.03
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    d, admin = p.get("/ai-drafts/" + draft), desk.person("U1")
    decided, paused = together([lambda: p.call("POST", f"/ai-drafts/{draft}/review", {"version": d["ticketVersion"], "draftVersion": 1, "action": "approve", "text": d["text"], "reason": ""}),
                                lambda: admin.call("POST", "/automation", {"version": 1, "provider": "OpenAI", "mode": "Drafts for review", "globalPaused": True, "knowledgeRequired": True})])
    assert paused.status_code == 200 and decided.status_code in (200, 409, 422)
    if decided.status_code == 200:
        use(p, draft, expect=422)


def test_guidance_and_settings_together(desk):  # M16.05
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    decide(p, draft)
    admin = desk.person("U1")
    write(admin, SIZE, body="New text")
    publish(admin, SIZE)
    use(p, draft, expect=409)
    archive(admin, SIZE)
    assert p.get("/ai-drafts/" + generate(p, ticket)["id"])["requiresHandoff"]
