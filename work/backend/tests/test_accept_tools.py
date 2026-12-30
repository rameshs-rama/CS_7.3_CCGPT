"""Staff UAT for M10 Reviews, M11 Knowledge Base, M15 Connections, M16 Automation, M17 Developer tools and M18 Plan.

The sample records are loaded so that "now" is 24 December 2026, 15:30 IST, as the cases ask.
"""
import json
from datetime import timedelta

import pytest
from test_accept_reports import (
    MAYA,
    NOW,
    SIZES,
    call,
    india,
    moment,
    template,  # noqa: F401  (a fixture: sample records of 24 December)
)
from test_m02_email import arrive, outcome, outcomes, read_mail, talk, together
from test_m10_reviews import form, prefer, result, said, stop
from test_m10_reviews import queue as invite
from test_m11_knowledge import (
    ARTICLE,
    SIZE,
    archive,
    decide,
    enquiry,
    generate,
    in_reply,
    message,
    publish,
    queue,
    seen,
    use,
    write,
)
from test_m14_exports import fetch, make
from test_m15_connections import check, move, setup
from test_m16_automation import save

from phoenix.domain import invitations
from phoenix.domain.samples import SCENARIOS

RESOLVED = "V7-RESOLVED"
RECORDED = "Invitation recorded (demo)"
OLD_GUIDANCE = "Published guidance changed, expired or was archived. Generate a fresh draft."
STORES = ("uk", "us", "fr")


def count(desk, table, where="true", **params):
    return desk.one(f"SELECT count(*) AS n FROM {table} WHERE {where}", **params)["n"]


# ---- M10 Review requests --------------------------------------------------------------------

def minute(desk, n):
    """Move the desk to n minutes after the start and say the time."""
    at = (moment(NOW) + timedelta(minutes=n)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    desk.at(at)
    return at


def stop_tasks(desk, review):
    return [r["data"] for r in desk.rows("SELECT data FROM tasks WHERE data->>'sourceId'=:r AND data->>'step'='stop-invitation' ORDER BY seq", r=review)]


def stored_review(desk, review):
    return desk.one("SELECT data FROM reviews WHERE id=:r", r=review)["data"]


def test_uat_c09_an_unknown_invitation_and_an_opt_out(desk):
    """C09 · After an unknown result the customer opts out: the unknown outcome is kept, one follow-up asks the provider to stop, and a repeated event adds neither an invitation nor a follow-up."""
    p = desk.person("U2")
    minute(desk, 1)
    made = invite(p, RESOLVED)["id"]
    minute(desk, 2)
    first = result(p, made, "unknown", key="provider-event")
    minute(desk, 3)
    prefer(p, RESOLVED, reason="Customer asks not to be contacted")
    kept, (task,) = stored_review(desk, made), stop_tasks(desk, made)
    assert kept["status"] == invitations.UNKNOWN == "Submission outcome unknown" and kept["vendorCheckRequired"] is True
    assert (task["status"], task["ownerId"], task["ticketId"]) == ("open", "U2", RESOLVED) and moment(task["dueAt"]) > moment(minute(desk, 3)) and p.get("/reviews/" + made)["check"]["taskId"] == task["id"]
    asked = desk.one("SELECT data FROM customers WHERE id=:c", c=MAYA)["data"]
    assert asked["reviewOptOut"] is True and asked["reviewPreferenceHistory"][-1]["reason"] == "Customer asks not to be contacted"
    # The same event again, by the same delivery, by a new one, and a second opt-out.
    assert result(p, made, "unknown", key="provider-event")["id"] == first["id"]
    p.call("POST", f"/reviews/{made}/result", {"status": invitations.UNKNOWN, "result": "unknown", "occurredAt": ""})
    prefer(p, RESOLVED, reason="Asked again")
    assert [t["id"] for t in stop_tasks(desk, made)] == [task["id"]] and count(desk, "reviews") == 1 and stored_review(desk, made)["status"] == invitations.UNKNOWN
    assert "opted out" in said(invite(p, RESOLVED, expect=422)) and count(desk, "outbound_messages") == 0


def confirmed_stop(desk):
    """Queued at minute 1, unknown at 2, opted out at 3, stop confirmed with the provider at 5."""
    p = desk.person("U2")
    minute(desk, 1)
    made = invite(p, RESOLVED)["id"]
    minute(desk, 2)
    result(p, made, "unknown")
    minute(desk, 3)
    prefer(p, RESOLVED, reason="Customer asks not to be contacted")
    minute(desk, 5)
    stop(p, made)
    assert stored_review(desk, made)["stopCheck"]["status"] == "Confirmed" and [t["status"] for t in stop_tasks(desk, made)] == ["completed"]
    return p, made


def test_uat_c29_an_older_acceptance_needs_no_second_check(desk):
    """C29 · An acceptance that happened at minute 4 and arrives at minute 6, after the stop was confirmed at minute 5, is recorded without a second stop check, also when it is repeated."""
    p, made = confirmed_stop(desk)
    at_four = (moment(NOW) + timedelta(minutes=4)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    minute(desk, 6)
    result(p, made, status=invitations.UNKNOWN, at=at_four, key="late-event")
    for _ in range(2):
        kept = stored_review(desk, made)
        assert (kept["status"], kept["providerResultAt"], kept["stopCheck"]["status"], kept["vendorCheckRequired"]) == (RECORDED, at_four, "Confirmed", False)
        assert [t["status"] for t in stop_tasks(desk, made)] == ["completed"] and count(desk, "reviews") == 1
        result(p, made, status=invitations.UNKNOWN, at=at_four, key="late-event")
    assert "opted out" in form(p, RESOLVED)["reason"]


def test_uat_c30_an_acceptance_at_the_same_moment_is_checked_again(desk):
    """C30 · An acceptance with exactly the time of the confirmation opens a new check and keeps the earlier one; repeating the event opens no third."""
    p, made = confirmed_stop(desk)
    at_five = (moment(NOW) + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    minute(desk, 6)
    result(p, made, status=invitations.UNKNOWN, at=at_five, key="tie-event")
    for _ in range(2):
        kept, (before, now) = stored_review(desk, made), stop_tasks(desk, made)
        assert kept["status"] == RECORDED and kept["stopCheck"]["status"] == "Open" and kept["stopCheck"]["taskId"] == now["id"] and kept["vendorCheckRequired"] is True
        assert [c["taskId"] for c in kept["previousStopChecks"]] == [before["id"]] and kept["previousStopChecks"][0]["status"] == "Confirmed" and (before["status"], now["status"]) == ("completed", "open")
        assert count(desk, "reviews") == 1
        result(p, made, status=invitations.UNKNOWN, at=at_five, key="tie-event")


def test_uat_c31_a_stopped_invitation_stays_stopped_after_new_consent(desk):
    """C31 · An invitation still waiting when the customer opts out stays paused after they agree again, and cannot be sent; as it never left, no provider check is opened."""
    p = desk.person("U2")
    minute(desk, 1)
    made = invite(p, RESOLVED)["id"]
    minute(desk, 2)
    prefer(p, RESOLVED)
    minute(desk, 3)
    prefer(p, RESOLVED, out=False, reason="Agreed again by phone")
    minute(desk, 4)
    for status in (invitations.QUEUED, invitations.OPTED_OUT):
        for value in ("submitted", "unknown"):
            assert result(p, made, value, status=status, expect=409 if status == invitations.QUEUED else 422)["error"]
    kept = stored_review(desk, made)
    assert kept["status"] == invitations.OPTED_OUT == "Paused for customer preference" and not p.get("/reviews/" + made)["may"]["result"]
    assert stop_tasks(desk, made) == [] and count(desk, "reviews") == 1 and count(desk, "outbound_messages") == 0


def test_uat_c36_no_new_invitation_while_the_stop_is_checked(desk):
    """C36 · Submitted, opted out and opted in again: with the provider check unfinished no further invitation can be prepared, for the store or a product, from any of the customer's tickets."""
    p = desk.person("U2")
    minute(desk, 1)
    made = invite(p, RESOLVED)["id"]
    minute(desk, 2)
    result(p, made, key="accepted-event")
    minute(desk, 3)
    prefer(p, RESOLVED)
    minute(desk, 4)
    prefer(p, RESOLVED, out=False, reason="Agreed again by phone")
    minute(desk, 5)
    shown = form(p, RESOLVED)
    assert not shown["eligible"] and not shown["optedOut"] and shown["reason"] == "Complete the provider opt-out follow-up before preparing another invitation." and shown["checks"] == [made]
    assert result(p, made, key="accepted-event")["id"] == made and said(invite(p, RESOLVED, expect=422)) == shown["reason"]
    f = form(p, RESOLVED)
    tries = together([lambda: p.call("POST", f"/tickets/{RESOLVED}/review-request", {"version": f["version"], "storeId": "uk", "type": "store", "language": "English"}) for _ in range(3)])
    assert {r.status_code for r in tries} == {422} and count(desk, "reviews") == 1 and [t["status"] for t in stop_tasks(desk, made)] == ["open"]


# ---- M11 Knowledge Base ---------------------------------------------------------------------

def stored_draft(desk, draft):
    return desk.one("SELECT data FROM ai_drafts WHERE id=:d", d=draft)["data"]


def cites(desk, draft, article):
    """Whether the stored draft names this article among its sources."""
    return article in json.dumps(stored_draft(desk, draft)["sources"])


def test_uat_a13_a_narrow_article_is_no_source_for_another_product(desk):
    """A13 · An article for one 12 litre product and one other category is not a source of a draft about the 8 litre filter, and nothing is sent; that draft falls when its own source changes."""
    boss = desk.person("U1")
    product = boss.post("/masters/products", {"name": "Base limited", "sku": "TEST-A3", "brand": "Phoenix Gravity Water Filters", "capacity": "12 litres"})["id"]
    category = boss.post("/masters/categories", {"name": "Base specific", "queryTypeId": "QUE-2"})["id"]
    article = write(boss, title="Base option only", body="Dimensions of the 12 litre base: 30 cm.", productId=product, categoryId=category)["id"]
    publish(boss, article)
    write(boss, article, title="Base option only, 12 litres")
    publish(boss, article)
    kept = desk.one("SELECT data FROM knowledge_articles WHERE id=:a", a=article)["data"]
    assert (kept["title"], kept["status"], kept["productId"], kept["categoryId"], kept["body"]) == ("Base option only, 12 litres", "Published", product, category, "Dimensions of the 12 litre base: 30 cm.")
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    assert cites(desk, draft, SIZE) and not cites(desk, draft, article) and "30 cm" not in p.get("/ai-drafts/" + draft)["text"]
    assert count(desk, "outbound_messages") == 0
    archive(boss, SIZE)
    assert message(decide(p, draft, expect=409)) == OLD_GUIDANCE


def test_uat_c21_a_draft_falls_with_its_archived_article(desk):
    """C21 · Once the cited article is archived the draft can neither be approved nor used."""
    p, ticket = enquiry(desk)
    waiting, ready = generate(p, ticket)["id"], generate(p, ticket)["id"]
    decide(p, ready)
    assert cites(desk, waiting, SIZE)
    archive(desk.person("U1"), SIZE, reason="Replaced specification")
    assert message(decide(p, waiting, expect=409)) == OLD_GUIDANCE and message(use(p, ready, expect=409)) == OLD_GUIDANCE
    assert stored_draft(desk, waiting)["status"] != "Approved" and count(desk, "outbound_messages") == 0
    assert desk.person("U1").get(ARTICLE + SIZE)["history"][0]["text"] == "Replaced specification"


def test_uat_c22_a_correction_refuses_the_old_edit_and_the_old_draft(desk):
    """C22 · After a corrected version is published, an edit begun on the previous one is refused and changes nothing, and the earlier draft must be generated again."""
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    boss, old = desk.person("U1"), p.get(ARTICLE + SIZE)
    write(boss, SIZE, body="Corrected: the 8 litre filter is 24 cm wide.")
    publish(boss, SIZE)
    assert message(p.post(ARTICLE + SIZE, {"version": old["version"], "body": "My old edit"}, expect=409)) == "This article changed. Refresh it before saving this decision."
    now = boss.get(ARTICLE + SIZE)
    assert now["body"] == now["published"]["body"] == "Corrected: the 8 litre filter is 24 cm wide." and now["publishedVersion"] > old["publishedVersion"]
    assert message(decide(p, draft, expect=409)) == OLD_GUIDANCE
    decide(p, generate(p, ticket)["id"])


def test_uat_c23_guidance_is_current_through_its_review_day(desk):
    """C23 · With review due on 24 December the article can be used at 23:59 IST and no longer at midnight, and a draft that cites it falls at the same moment."""
    boss = desk.person("U1")
    archive(boss, SIZE)
    article = write(boss, title="Test 24th", body="Dimensions of the 8 litre filter: 24 cm.", storeId="uk", reviewDueAt="2026-12-24")["id"]
    publish(boss, article)
    p, ticket = enquiry(desk)
    for when in ("2026-12-24T23:59:00", "2026-12-24T23:59:59"):
        desk.at(india(when))
        draft = generate(p, ticket)["id"]
        assert cites(desk, draft, article) and p.get(ARTICLE + article)["publishedState"] == "Approved source within its review period"
    desk.at(india("2026-12-25T00:00:00"))
    assert p.get(ARTICLE + article)["publishedState"] == "Approved source expired; review required"
    assert message(decide(p, draft, expect=409)) == OLD_GUIDANCE and not cites(desk, generate(p, ticket)["id"], article)


def test_uat_c37_a_french_article_is_for_people_who_serve_france(desk):
    """C37 · Contrôle 73, a French article for France, is not found or opened by the UK manager and is read by a colleague with all markets."""
    boss, uk, everywhere = (desk.person(u) for u in ("U1", "U4", "U2"))
    article = write(boss, title="Contrôle 73", storeId="fr", language="French")["id"]
    for state in ("Draft", "Published"):
        assert boss.get(ARTICLE + article)["status"] == state
        assert article not in seen(uk, q="Contrôle 73") and article not in seen(uk) and article in seen(everywhere, q="Contrôle 73")
        refused = uk.call("GET", ARTICLE + article)
        assert refused.status_code == 404 and "Contrôle" not in refused.text
        assert everywhere.get(ARTICLE + article)["title"] == "Contrôle 73"
        if state == "Draft":
            publish(boss, article)


# ---- M15 Connections ------------------------------------------------------------------------

@pytest.mark.parametrize("store", STORES)
def test_uat_c27_a_mailbox_resumes_only_after_finish(desk, store):
    """C27 · Each mailbox, once disconnected, refuses new mail through authorise, route and test, and takes it again only after the final confirmation; the other two go on working and nothing is connected for real."""
    boss, p = desk.person("U1"), desk.person("U2")
    others = [s for s in STORES if s != store]
    if setup(boss, store)["mailbox"] != "Connected":
        pytest.fail("the sample mailbox should start connected")
    move(boss, "disconnect", store)
    before = count(desk, "email_messages")
    for n, (action, values) in enumerate(((None, {}), ("authorise", {}), ("configure", {"historyStart": "2026-12-20", "routingStoreId": store}), ("test", {}))):
        if action:
            move(boss, action, store, **values)
        assert arrive(p, n, mailbox=store, expect=422)["error"] and p.refused("/inbox/samples", {"scenario": p.get("/inbox/sample-choices")["scenarios"][0], "mailboxId": store})
    assert count(desk, "email_messages") == before
    move(boss, "finish", store, confirmed=False, expect=422)
    assert arrive(p, 8, mailbox=store, expect=422)["error"]
    move(boss, "finish", store)
    done = setup(boss, store)
    assert (done["mailbox"], done["status"], done["effectiveHistoryStart"]) == ("Connected", "Demo ready", "2026-12-20")
    ticket = arrive(p, 9, mailbox=store)["ticketId"]
    assert desk.one("SELECT data->'email'->>'mailboxId' AS m FROM tickets WHERE id=:t", t=ticket)["m"] == store
    assert all(setup(boss, s)["mailbox"] == "Connected" for s in others) and not count(desk, "mailboxes", "data->>'liveConnected'='true'")


def test_uat_c28_a_mailbox_takes_only_its_own_address(desk):
    """C28 · Each of the three mailboxes refuses the addresses of the other two: six of six, with nothing changed."""
    boss = desk.person("U1")
    addresses = {s: setup(boss, s)["email"] for s in STORES}
    assert len(set(addresses.values())) == 3
    for store in STORES:
        move(boss, "disconnect", store)
    before, refused = {s: setup(boss, s) for s in STORES}, 0
    for store in STORES:
        for other in STORES:
            if other != store:
                assert message(move(boss, "authorise", store, email=addresses[other], expect=422)) == "Confirm the exact separate Gmail mailbox shown."
                refused += 1
        assert arrive(desk.person("U2"), store, mailbox=store, expect=422)["error"]  # still disconnected
    assert refused == 6 and {s: setup(boss, s) for s in STORES} == before


def test_uat_c35_the_same_order_number_in_three_stores(desk):
    """C35 · With France restored, #1001 is found in three stores by people with all markets and in the UK alone by the UK manager; a store that is not ready gives no order."""
    boss, everywhere, uk = (desk.person(u) for u in ("U1", "U2", "U4"))
    look = lambda p, **more: p.get("/shopify/orders", q="#1001", **more)
    ids = lambda reply: {r["id"].split("-")[2] for r in reply["rows"]}
    assert ids(look(everywhere)) == {"uk", "us"} and [e["store"] for e in look(everywhere)["errors"]] == ["Phoenix France"]
    check(boss, "fr", "ready")
    for p in (boss, everywhere):
        found = look(p)
        assert len(found["rows"]) == 3 and ids(found) == set(STORES) and not found["errors"]
    only = look(uk)
    assert len(only["rows"]) == 1 and ids(only) == {"uk"} and "France" not in json.dumps(only) and "USA" not in json.dumps(only)
    look(uk, store="fr", expect=403)
    check(boss, "uk", "unavailable")
    assert ids(look(everywhere)) == {"us", "fr"} and look(uk)["rows"] == []


# ---- M16 Automation -------------------------------------------------------------------------

def test_uat_c07_the_final_confirmation_belongs_to_the_final_text(desk):
    """C07 · A reply is taken only with a confirmation for the text being sent: Answer two without a new one is refused, a confirmation given before a newer customer email no longer counts, and with a fresh one Answer two alone is queued.

    On screen: editing the text removes the tick, so Answer two needs a new one.
    """
    p, ticket = enquiry(desk)
    assert queue(p, ticket, text="Answer two", finalConfirmed=False, expect=422)["error"] and count(desk, "outbound_messages") == 0
    c = talk(p, ticket)  # read and confirmed here, just before the customer writes again
    minute(desk, 1)
    arrive(p, 2, "Is it 8 litres in total?")
    confirmed = {"version": c["version"], "text": "Answer one", "language": "English", "finalConfirmed": True, "escalationReview": c["review"], "composer": c["composer"]}
    assert p.post(f"/tickets/{ticket}/replies", confirmed, expect=409)["error"] and count(desk, "outbound_messages") == 0
    read_mail(p, ticket)
    several = [m["id"] for m in talk(p, ticket)["messages"] if m["direction"] == "inbound"]
    queue(p, ticket, text="Answer two", respondsTo=several)
    row, = desk.rows("SELECT data FROM outbound_messages")
    assert row["data"]["text"].startswith("Answer two") and "Answer one" not in json.dumps(row["data"])


def test_uat_c12_a_signed_holding_reply_answers_nothing(desk):
    """C12 · An AI holding reply with only a signature added is accepted by the provider, and the customer's message still has no answer and its question stays open."""
    p, ticket = enquiry(desk)
    draft = in_reply(p, ticket)
    text = p.get("/ai-drafts/" + draft)["text"] + "\nRegards, Rithika"
    sent = queue(p, ticket, text=text)["replyId"]
    outcome(p, sent)
    assert desk.one("SELECT data FROM outbound_messages")["data"]["status"] == "Accepted"
    assert set(outcomes(p, ticket).values()) == {None}
    question, = desk.rows("SELECT data FROM questions WHERE ticket_id=:t", t=ticket)
    assert question["data"]["status"] == "Follow-up" and desk.one("SELECT data->>'status' AS s FROM tasks WHERE id=:i", i=question["data"]["taskId"])["s"] == "open"


def test_uat_c25_a_newer_email_blocks_the_older_draft(desk):
    """C25 · After another customer email the earlier draft can be neither approved nor used and must be generated again; a change of the automation settings does the same."""
    p, ticket = enquiry(desk)
    earlier = generate(p, ticket)["id"]
    save(desk.person("U1"))
    assert "Generate a fresh draft" in message(decide(p, earlier, expect=409))
    waiting, ready = generate(p, ticket)["id"], generate(p, ticket)["id"]
    decide(p, ready)
    minute(desk, 1)
    arrive(p, 2, "Also, how tall is it?")
    changed = "The ticket or customer message changed. Generate a fresh draft."
    assert message(decide(p, waiting, expect=409)) == changed == message(use(p, ready, expect=409))
    assert stored_draft(desk, waiting)["status"] != "Approved" and count(desk, "outbound_messages") == 0
    assert generate(p, ticket)["id"] not in (earlier, waiting, ready)


def test_uat_c26_no_automatic_action_can_be_switched_on(desk):
    """C26 · Automatic sending, closure and review requests are each refused, twice, and the settings stay at revision 1 as they were."""
    boss = desk.person("U1")
    kept = lambda: desk.one("SELECT data FROM settings_docs WHERE key='ai'")["data"]
    before = kept()
    for flag in ("autoSend", "autoClose", "autoReviews"):
        for _ in range(2):
            assert save(boss, expect=422, **{flag: True})["error"]
    assert kept() == before and before["value"]["version"] == boss.get("/automation")["version"] == 1
    assert not any(before["value"][flag] for flag in ("autoSend", "autoClose", "autoReviews")) and count(desk, "ai_events") == 0


# ---- M17 Developer tools and M18 Version 7.4 plan --------------------------------------------

def private_words(desk):
    people = desk.rows("SELECT data->>'name' AS a,data->>'email' AS b,data->>'phone' AS c FROM customers UNION SELECT name,email,NULL FROM users")
    return {v for r in people for v in r.values() if v}


def menus(p):
    return [n["page"] for n in p.get("/me")["navigation"]]


HIDDEN = {"tickets", "customers", "requests", "users", "exports", "connections"}


def test_uat_a01_diagnostics_hold_totals_and_no_controls(desk):
    """A01 · The developer sees environment, totals and connections that are all Not connected, with no person, record or credential in them, and every service action is refused.

    On screen: the page has no action buttons.
    """
    p = desk.person("U-DEVELOPER")
    shown = p.get("/developer")
    assert {c["service"] for c in shown["connections"]} >= {"Shopify", "Email"} and {c["status"] for c in shown["connections"]} == {"Not connected"} and shown["build"]["liveProviderCalls"] is False
    assert all(isinstance(n, int) for n in shown["counts"].values()) and shown["counts"]["tickets"] == count(desk, "tickets") and shown["counts"]["customers"] == count(desk, "customers")
    text = json.dumps(shown, ensure_ascii=False)
    words = private_words(desk)
    assert "Maya Rao" in words and not [w for w in words if w in text]
    assert not any(w in text.lower() for w in ("password", "token", "secret", "postgresql+", "postgresql://", "demo-", "cus-"))
    before = shown["counts"]
    for method, path, body in (("GET", "/customers/" + MAYA, None), ("GET", "/tickets", None), ("GET", "/connections", None), ("GET", "/exports", None), ("POST", "/exports/package", {}), ("POST", "/connections/stores/uk/check", {"outcome": "ready"}), ("POST", "/connections/mailboxes/uk", {"version": 1, "action": "disconnect"}),
                               ("POST", "/automation", {"version": 1, "provider": "OpenAI", "mode": "Off", "globalPaused": True, "knowledgeRequired": True}), ("POST", "/inbox/samples", {"scenario": SCENARIOS[0], "mailboxId": "uk"})):
        reply = p.call(method, path, body)
        assert reply.status_code == 403 and "Maya" not in reply.text, (method, path, reply.status_code)
    assert p.get("/developer")["counts"] == before


def test_uat_qa17_diagnostics_and_the_package_differ_by_the_test_record(desk):
    """QA17 · After one more call the diagnostics total is the package's operational tickets and the one flagged test record; the new ticket's number, name, email and note are not in the diagnostics, and six restricted menus are not offered to the developer."""
    note = "QA17 synthetic callback details"
    ticket = call(desk, SIZES, who="U2", description=note)
    package = json.loads(fetch(desk, make(desk, "package")).content)
    operational = [t["ticket_id"] for t in package["datasets"]["tickets"]]
    p = desk.person("U-DEVELOPER")
    shown = p.get("/developer")
    assert count(desk, "tickets", "data->>'test'='true'") == 1 and ticket in operational and len(set(operational)) == len(operational)
    assert shown["counts"]["tickets"] == len(operational) + 1
    text = json.dumps(shown, ensure_ascii=False)
    assert not [w for w in {ticket, note, "QA17", "Maya Rao", "maya.demo@example.com"} | private_words(desk) if w in text]
    offered = set(menus(p))
    assert not offered & HIDDEN and "developer-tools" in offered
    assert HIDDEN <= set(menus(desk.person("U1")))  # these are the real names of the six menus
    for path in ("/tickets", "/customers", "/requests", "/admin/users", "/exports", "/connections"):
        assert p.call("GET", path).status_code == 403, path


def test_uat_a02_the_plan_shortcut_respects_the_developer_role(desk):
    """A02 · The developer has the plan page, and its Try email inbox shortcut leads to a refusal, with no mail in it.

    On screen: the shortcut opens the Email inbox address, which shows Permission needed.
    """
    p = desk.person("U-DEVELOPER")
    assert "v7-plan" in menus(p) and "inbox" not in menus(p)
    refused = p.call("GET", "/inbox")
    assert refused.status_code == 403 and "not available for your current role" in refused.json()["error"]["message"] and "example.com" not in refused.text
    assert p.call("POST", "/inbox/samples", {"scenario": SCENARIOS[0], "mailboxId": "uk"}).status_code == 403


def test_uat_qa18_the_same_shortcut_for_two_people(desk):
    """QA18 · The plan's Try email inbox gives Rithika the Email inbox and the developer Permission needed.

    On screen: the plan's text on Version 7.4 and Refunds, and the two pages behind the shortcut.
    """
    agent, developer = desk.person("U2", fresh=True), desk.person("U-DEVELOPER", fresh=True)
    assert "v7-plan" in menus(agent) and "v7-plan" in menus(developer) and "inbox" in menus(agent) and "inbox" not in menus(developer)
    assert agent.get("/inbox")["rows"] and developer.call("GET", "/inbox").status_code == 403
