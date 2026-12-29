"""M05 New Query: contact intake, questions, reply evidence, late entry, safety holds and private drafts."""
import random
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.background import deadlines
from phoenix.domain import intake
from phoenix.domain.signals import dispute_signal, injury_signal, review_flags, safety_evidence
from phoenix.domain.tasks import TaskBook
from phoenix.domain.timing import case_timing, commitment_timing
from phoenix.js import from_ms, ist_local, ms
from portal import NEW_QUERY
from reference import ANCHOR

MAYA = "CUS-104"
CHANNELS = {"Email": "QUE-1", "Chat": "QUE-2", "Call": "QUE-3"}
SIZES, MODELS, CARTRIDGE, POST = ("QCAT-1", "QCAT-2", "QCAT-3", "QCAT-4")


def ist(hours):
    """An IST form value, this many hours from the anchor."""
    return ist_local(from_ms(ms(ANCHOR) + round(hours * 3600000)))


def record(ws, user, i):
    form = dict(i["form"])
    proof = i.get("proof") or {}
    values = {**form, "customerId": i["customerId"], "channelId": next((c["id"] for c in ws.master("Query Channels") if c["name"] == form.get("channel")), ""),
              "questions": i["rows"], "proof": {"reference": proof.get("answerRef"), "at": proof.get("answerTime"), "channel": proof.get("answerChannel"), "historicalReason": proof.get("historicalReason")}}
    ticket = intake.record_contact(ws, user, values)
    TaskBook(ws, user).sweep()
    return ticket["id"]


def product_root(pair):
    return next(n["id"] for n in pair.state["categoryNodes"] if not n.get("parentId") and n["queryTypeId"] == "QUE-2" and n["name"] == "Product")


def row(pair, child=SIZES, status="Follow-up", **v):
    return {"queryTypeId": "QUE-2", "mainCategoryId": product_root(pair), "childCategoryId": child, "productIds": [], "text": "", "status": status,
            **({"ownerId": "", "dueAt": ""} if status == "Answered" else {"ownerId": "U2", "dueAt": ist(24)}), **v}


def entry(pair, rows=None, customer=MAYA, proof=None, **form):
    base = {"channel": "Call", "queryTypeId": "QUE-2", "mainCategoryId": product_root(pair), "childCategoryId": SIZES, "productId": "", "capacity": "Not applicable", "order": "", "received": ist(-1), "description": ""}
    rows = [dict(r) for r in rows or [row(pair)]]
    if form.get("productId"):  # the form always puts its product on the first question
        rows[0]["productIds"] = list(dict.fromkeys([form["productId"], *rows[0]["productIds"]]))
    return {"customerId": customer, "form": {**base, **form}, "rows": rows, **({"proof": proof} if proof else {})}


def save(pair, **v):
    return pair.step(NEW_QUERY, record, input=entry(pair, **v))


def ticket_of(pair, ticket_id):
    return next(t for t in pair.state["tickets"] if t["id"] == ticket_id)


def tasks_of(pair, ticket_id):
    return [t for t in pair.state["tasks"] if t["ticketId"] == ticket_id]


PHRASES = ["My child swallowed fragments from the filter and is vomiting.", "I became sick after using this cartridge.", "My child was hospitalised. I found mould inside the filter.", "J'ai été brûlé par l'eau", "Il saigne de la main",
           "The burnt out motor smells", "voyant brulé", "I burned my hand", "Mon fils est malade", "Refund please", "I will raise a chargeback", "litige bancaire", "Where is my order?", "ER visit", "it hurts", "un douleur", "PAYPAL dispute",
           "disputed the charge with my bank", "contestation du paiement", "contesté le paiement", "cut my finger", "coupure", "s’est coupé", "Money back", "wrong item", "", "What sizes?", "Is the water safe to drink?", "potable ?", "hémorragie", "BLEEDING", "scalded", "je me suis coupé"]


def test_safety_and_dispute_words_match_the_reference(pair):  # MD-06, MD-07
    for text in PHRASES:
        for country in ("France", "United Kingdom"):
            pair.step("({f:reviewFlags(input[0]),i:injurySignal(input[0]),d:disputeSignal(input[0]),e:safetyEvidence({country:input[1]},{subject:'Bonjour',text:input[0]})})",
                      lambda ws, u, i: {"f": review_flags(i[0]), "i": injury_signal(i[0]), "d": dispute_signal(i[0]), "e": safety_evidence({"country": i[1]}, {"subject": "Bonjour", "text": i[0]})}, input=[text, country], state=False)


def test_one_call_with_four_questions_three_answered(pair):  # D01
    done = save(pair, rows=[row(pair, SIZES, "Answered"), row(pair, MODELS, "Answered"), row(pair, CARTRIDGE, "Answered"), row(pair, POST)])
    ticket = ticket_of(pair, done)
    assert [q["status"] for q in ticket["questions"]] == ["Answered"] * 3 + ["Follow-up"]
    assert [t["title"] for t in tasks_of(pair, done)] == ["Answer Q4 · Post-treatment options"]


def test_answered_email_needs_reply_evidence(pair):  # D02, MD-04
    answered = [row(pair, SIZES, "Answered"), row(pair, MODELS, "Answered"), row(pair, POST)]
    assert "Enter the reply reference" in save(pair, rows=answered, channel="Email")
    good = {"answerChannel": "Phone", "answerTime": ist(-0.2), "answerRef": "MAIL-115"}
    for change in ({"answerRef": "ab"}, {"answerRef": "x" * 251}, {"answerTime": ist(1)}, {"answerTime": ist(-3)}, {"answerTime": "2026-13-45T10:00"}, {"answerChannel": "Fax"}, {"answerTime": ""}):
        assert "Confirm the actual channel" in (text := save(pair, rows=answered, channel="Email", proof={**good, **change})) or "Choose an actual contact time" in text
    assert "predates the ticket" in save(pair, rows=answered, channel="Email", proof=good)
    done = save(pair, rows=answered, channel="Email", proof={**good, "historicalReason": "Earlier phone call"})
    asked = ticket_of(pair, done)["questions"]
    assert [q["answeredAt"][:16] for q in asked[:2]] == [asked[0]["answeredAt"][:16]] * 2 and asked[0]["history"][-1]["historicalReason"] == "Earlier phone call"
    done = save(pair, rows=answered, channel="Email", proof={**good, "answerTime": ist(0)})
    assert "MAIL-115" in ticket_of(pair, done)["questions"][1]["history"][-1]["reason"]


@pytest.mark.parametrize("channel,text", [("Call", PHRASES[0]), ("Chat", PHRASES[1]), ("Call", PHRASES[2]), ("Call", "J'ai été brûlé"), ("Chat", "I have asked my bank to open a chargeback"), ("Call", "My son is sick and I want a chargeback")])
def test_serious_details_are_held_for_a_manager(pair, channel, text):  # A18, A19, D03, MD-06, MD-07
    done = save(pair, rows=[row(pair, CARTRIDGE, "Answered")], childCategoryId=CARTRIDGE, channel=channel, description=text, order="UK-1")
    ticket = ticket_of(pair, done)
    assert ticket["priority"] == "High" and ticket["status"] == "Open" and ticket["unreviewedContact"]["escalation"]["ownerId"]
    steps = {t["step"] for t in tasks_of(pair, done)}
    assert "email-escalation" in steps and ("verify-payment" in steps) == ("chargeback" in text)


def test_a_note_on_a_question_is_screened_too(pair):  # MD-06
    done = save(pair, rows=[row(pair, SIZES, "Answered"), row(pair, MODELS, "Answered", text="Ma fille saigne")])
    assert ticket_of(pair, done)["pendingContacts"][0]["escalation"]["language"] == "French"


def test_late_entry_keeps_the_original_deadline(pair):  # D12, MD-03-T01, T02
    done = save(pair, received=ist(-120), rows=[row(pair, SIZES, dueAt=ist(24))])
    ticket, task = ticket_of(pair, done), tasks_of(pair, done)[0]
    assert ms(ticket["resolutionDue"]) - ms(ticket["received"]) == 72 * 3600000
    assert ms(task["firstMissedAt"]) == ms(ticket["resolutionDue"]) and task["ownerAtFirstMiss"] == "U2" and ms(task["recoveryDueAt"]) > ms(ANCHOR)
    assert [h["action"] for h in task["history"]] == ["Created", "Deadline missed", "Overdue on entry · owner alerted"]
    done = save(pair, received=ist(-1), rows=[row(pair, SIZES, dueAt=ist(12))])
    assert ms(tasks_of(pair, done)[0]["dueAt"]) == ms(ANCHOR) + 12 * 3600000 and not tasks_of(pair, done)[0]["firstMissedAt"]
    pair.step("(flow.db.tasks.filter(t=>t.questionId).map(t=>[caseTiming(db.tickets.find(x=>x.id===t.ticketId)),commitmentTiming(t,db.tickets.find(x=>x.id===t.ticketId))]))",
              lambda ws, u, i: [[case_timing(ws.tickets.get(t["ticketId"])), commitment_timing(t, ws.tickets.get(t["ticketId"]))] for t in ws.tasks if t.get("questionId")])


@pytest.mark.parametrize("change", [{"received": ist(24)}, {"received": ""}, {"received": "2026-02-30T10:00"}, {"order": "\u200b"}, {"queryTypeId": ""}, {"channel": "Pigeon"}, {"productId": "SKU-99"}, {"capacity": "900 litres"},
                                    {"mainCategoryId": ""}, {"mainCategoryId": SIZES}, {"childCategoryId": ""}, {"childCategoryId": "CAT-1"}])
def test_incomplete_or_wrong_entries_are_refused(pair, change):  # D06, M05.02
    before = len(pair.state["tickets"])
    assert isinstance(save(pair, **change), str) and len(pair.state["tickets"]) == before


@pytest.mark.parametrize("change", [{"text": "x" * 501}, {"childCategoryId": ""}, {"mainCategoryId": "__review"}, {"queryTypeId": "QUE-1"}, {"productIds": ["SKU-99"]}, {"ownerId": "U7"}, {"ownerId": ""}, {"dueAt": ist(-1)}, {"dueAt": ""},
                                    {"dueAt": "2027-02-30T10:00"}, {"status": "Maybe"}])
def test_question_problems_name_the_question(pair, change):
    assert save(pair, rows=[row(pair), row(pair, MODELS, **change)]).startswith("Question 2 · ")


def test_unclear_issue_goes_to_a_manager(pair):
    done = save(pair, mainCategoryId="__review", childCategoryId="", rows=[row(pair), row(pair, MODELS, "Answered")])
    assert [t["step"] for t in tasks_of(pair, done)] == ["classification", "followup"]
    assert ticket_of(pair, done)["categoryId"] == "CAT-15"


@pytest.mark.parametrize("text", ["What sizes?", "My daughter is ill"])
@pytest.mark.parametrize("shift", ["Continuous", "Weekdays 09:00 to 18:00 IST"])
def test_archived_market_contact_goes_to_its_lead(pair, text, shift):  # BR-12
    def pause(ws, u, i):
        c = ws.master("Countries").get(i["id"])
        c.update(active=False, routing={"leadId": "U1", "backupId": "U5", "shift": i["shift"], "queue": "Archived market - review"})
        return True
    country = next(c for c in pair.state["masters"]["Countries"] if c["name"] == "United Kingdom")
    pair.step("const c=db.masters.Countries.find(c=>c.id===input.id);c.active=false;c.routing={leadId:'U1',backupId:'U5',shift:input.shift,queue:'Archived market - review'};return true;", pause, input={"id": country["id"], "shift": shift})
    done = save(pair, description=text)
    assert ticket_of(pair, done)["ownerId"] == "U1" and ticket_of(pair, done)["marketIntake"][0]["urgent"] == ("ill" in text)


def test_linked_ticket_needs_the_same_customer_and_a_current_claim(pair):
    first = save(pair)
    assert "Start working" in save(pair, relatedId=first, relatedVersion=ticket_of(pair, first)["version"])
    pair.step("const t=db.tickets.find(t=>t.id===input);t.workerId='U2';t.worker='Rithika';return true;", lambda ws, u, i: ws.tickets.get(i).update(workerId="U2", worker="Rithika") or True, input=first)
    version = ticket_of(pair, first)["version"]
    assert "same customer" in save(pair, customer="CUS-520", relatedId=first, relatedVersion=version)
    assert "ticket changed" in save(pair, relatedId=first, relatedVersion=version - 1)
    second = save(pair, relatedId=first, relatedVersion=version)
    assert ticket_of(pair, second)["contactId"] == ticket_of(pair, first)["contactId"] == first and ticket_of(pair, first)["relatedTicketIds"] == [second]


@pytest.mark.parametrize("person,customer", [("U3", "CUS-104"), ("U4", "CUS-104"), ("U6", "CUS-104"), ("U7", "CUS-104"), ("U-DEVELOPER", "CUS-104"), ("U1", "CUS-520")])
def test_roles_and_markets_match_the_reference(pair, person, customer):
    pair.acting(person)
    save(pair, customer=customer)


@pytest.mark.parametrize("seed", [705, 706, 707, 708, 709])
def test_random_entries_match_the_reference(pair, seed):
    dice = random.Random(seed)
    kids = [SIZES, MODELS, CARTRIDGE, POST]
    customers = [c["id"] for c in pair.state["customers"]]
    products = [p["id"] for p in pair.state["masters"]["Products"]]
    saved = 0
    for n in range(26):
        pair.at(from_ms(ms(ANCHOR) + n * 7 * 60000)).acting(dice.choice(["U1", "U2", "U3", "U4", "U5"]))
        hour = n * 7 / 60
        rows = [row(pair, dice.choice(kids), dice.choice(["Answered", "Follow-up"]), text=dice.choice([*PHRASES, "", "", ""]), productIds=dice.sample(products, dice.choice([0, 0, 1, 2])), separate=True) for _ in range(dice.randint(1, 5))]
        for r in rows:
            if r["status"] == "Follow-up":
                r.update(ownerId=dice.choice(["U1", "U2", "U3", "U4", "U5"]), dueAt=ist(hour + dice.choice([-1, 0.5, 5, 24, 90])))
        form = {"channel": dice.choice(list(CHANNELS)), "received": ist(hour - dice.choice([0, 1, 30, 71, 73, 200])), "description": dice.choice([*PHRASES, ""]), "order": dice.choice(["", "UK-1", "#1001", " uk-1 "]),
                "productId": dice.choice(["", *products]), "childCategoryId": dice.choice(kids)}
        proof = {"answerChannel": "Email", "answerTime": ist(hour - dice.choice([0, 0, 1])), "answerRef": f"MAIL-{n}", **({"historicalReason": "Earlier email"} if dice.random() < .5 else {})}
        saved += str(save(pair, customer=dice.choice(customers), rows=rows, proof=proof, **form)).startswith("DEMO-")
    assert saved > 5


# Through the API, with real accounts, transactions and races -------------------------------------

ROOT = "SELECT id FROM categories WHERE data->>'name'='Product' AND parent_id IS NULL AND query_type_id='QUE-2'"


def body(desk, rows=None, customer=MAYA, **v):
    root = desk.one(ROOT)["id"]
    q = lambda child, status="Follow-up", **x: {"queryTypeId": "QUE-2", "mainCategoryId": root, "childCategoryId": child, "productIds": [], "text": "", "status": status, "ownerId": "U2", "dueAt": ist(24), **x}  # noqa: E731
    return {"customerId": customer, "channelId": "QUE-3", "queryTypeId": "QUE-2", "mainCategoryId": root, "childCategoryId": SIZES, "productId": "", "capacity": "Not applicable", "order": "", "received": ist(-1),
            "description": "", "questions": [q(*r[:2], **(r[2] if len(r) > 2 else {})) for r in rows or [(SIZES, "Follow-up")]], **v}


FOUR = [(SIZES, "Answered"), (MODELS, "Answered"), (CARTRIDGE, "Answered"), (POST, "Follow-up")]
COUNTS = "SELECT (SELECT count(*) FROM tickets) t,(SELECT count(*) FROM questions) q,(SELECT count(*) FROM tasks) k,(SELECT count(*) FROM ticket_events) e"


def test_contact_is_saved_whole_and_audited(desk):  # M05.04
    done = desk.person("U2").post("/contacts", body(desk, FOUR, order="UK-77", description="Counter space question"))
    ticket = desk.one("SELECT data FROM tickets WHERE id=:i", i=done["id"])["data"]
    asked = desk.rows("SELECT id,status,task_id FROM questions WHERE ticket_id=:i ORDER BY seq", i=done["id"])
    assert [q["status"] for q in asked] == ["Answered"] * 3 + ["Follow-up"] and done["tasks"] == [asked[3]["task_id"]]
    assert ticket["country"] == "United Kingdom" and ticket["order"] == "UK-77" and ticket["ownerId"] == "U2"
    entry = desk.one("SELECT * FROM audit_log WHERE action='contact.record'")
    assert entry["outcome"] == "committed" and entry["entity_id"] == done["id"] and entry["actor_id"] == "U2"
    seen = desk.person("U3").get("/customers/" + MAYA)["tickets"]
    assert next(t for t in seen if t["id"] == done["id"])["questions"] == "4 questions · 1 pending"


def test_a_refused_contact_leaves_nothing_behind(desk):  # M05.04 rollback
    before, person = desk.one(COUNTS), desk.person("U2")
    for change in ({"received": ist(2)}, {"questions": []}, {"channelId": "QUE-1", "questions": body(desk, [(SIZES, "Answered")])["questions"]}):
        person.refused("/contacts", {**body(desk), **change}, 422)
    assert "Question 2" in person.refused("/contacts", body(desk, [(SIZES, "Answered"), (POST, "Follow-up", {"dueAt": ist(-5)})]))
    assert desk.one(COUNTS) == before
    assert desk.one("SELECT count(*) n FROM audit_log WHERE action='contact.record' AND outcome='refused'")["n"] == 4


def test_repeating_a_lost_request_saves_one_ticket(desk):
    person, sent = desk.person("U2"), body(desk, FOUR)
    before = desk.one(COUNTS)["t"]
    with ThreadPoolExecutor(6) as pool:
        ids = {r.json()["id"] for r in pool.map(lambda _: person.call("POST", "/contacts", sent, key="same"), range(6))}
    assert len(ids) == 1 and desk.one(COUNTS)["t"] == before + 1
    assert "already saved" in person.call("POST", "/contacts", {**sent, "order": "X"}, key="same", expect=409).json()["error"]["message"]


def test_many_agents_save_at_once(desk):
    people = [desk.person(u) for u in ("U1", "U2", "U3", "U4", "U5")]
    with ThreadPoolExecutor(15) as pool:
        replies = list(pool.map(lambda n: people[n % 5].call("POST", "/contacts", body(desk, FOUR)), range(30)))
    assert {r.status_code for r in replies} == {200}, [r.text[:200] for r in replies if r.status_code != 200]
    ids = [r.json()["id"] for r in replies]
    tasks = [t for r in replies for t in r.json()["tasks"]]
    assert len(set(ids)) == 30 and len(set(tasks)) == 30


def test_repeated_question_needs_a_confirmation(desk):
    person, twice = desk.person("U2"), [(SIZES, "Answered"), (SIZES, "Follow-up")]
    assert "repeated question" in person.refused("/contacts", body(desk, twice), 422)
    person.post("/contacts", body(desk, [twice[0], (SIZES, "Follow-up", {"separate": True})]))
    person.post("/contacts", body(desk, [twice[0], (SIZES, "Follow-up", {"productIds": ["SKU-1"]})]))


def test_who_may_record_a_contact(desk):  # access: read + work + market
    for user_id, status in (("U1", 200), ("U2", 200), ("U4", 200), ("U5", 200), ("U6", 403), ("U7", 403), ("U-DEVELOPER", 403)):
        assert desk.person(user_id).call("POST", "/contacts", body(desk, [(SIZES, "Answered")])).status_code == status, user_id
        assert desk.person(user_id).call("GET", "/intake/" + MAYA).status_code == status
    abroad = desk.one("SELECT id FROM customers WHERE country='United States' ORDER BY id LIMIT 1")["id"]
    assert desk.person("U4").get("/intake/" + abroad)["allowed"] is False
    desk.person("U4").refused("/contacts", body(desk, customer=abroad), 403)


def test_choices_hold_only_active_values_and_eligible_owners(desk):
    held = desk.person("U4").get("/intake/" + MAYA)
    assert held["customer"]["name"] == "Maya Rao" and all("test" not in t for t in held["tickets"]) and held["tickets"]
    choices = held["choices"]
    assert {o["id"] for o in choices["owners"]} == {"U1", "U2", "U3", "U4", "U5"} and choices["ownerId"] == "U4"
    boss = desk.person("U1")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE products SET data=jsonb_set(data,'{active}','false') WHERE id='SKU-1'"))
        conn.execute(sql("UPDATE categories SET data=jsonb_set(data,'{active}','false') WHERE id='QCAT-4'"))
    after = boss.get("/intake/" + MAYA)["choices"]
    assert "SKU-1" not in {p["id"] for p in after["products"]} and "QCAT-4" not in {c["id"] for c in after["categories"]}
    boss.refused("/contacts", body(desk, productId="SKU-1"), 422)
    boss.refused("/contacts", body(desk, FOUR), 422)


def test_untouched_reply_time_means_now(desk):
    q = body(desk, [(SIZES, "Answered")], channelId="QUE-1", proof={"channel": "Email", "at": None, "reference": "MAIL-9"})
    done = desk.person("U2").post("/contacts", q)
    assert desk.one("SELECT data FROM questions WHERE ticket_id=:i", i=done["id"])["data"]["answeredAt"][:16] == ANCHOR[:16]


def test_safety_report_through_the_api_alerts_a_manager_with_backup(desk):  # A18, MD-06-T01
    done = desk.person("U2").post("/contacts", body(desk, [(CARTRIDGE, "Answered")], childCategoryId=CARTRIDGE, description=PHRASES[0]))
    task = desk.one("SELECT data FROM tasks WHERE ticket_id=:i", i=done["id"])["data"]
    assert done["held"] and task["step"] == "email-escalation" and task["ownerId"] == "U4" and task["backupId"] == "U5" and task["safetyReview"]["triageStatus"] == "Manager review"


def test_a_save_removes_only_the_words_it_saved(desk):  # BR-14
    agent, stored = desk.person("U2"), lambda rev: {"body": {"key": "entry-1", "rev": rev, "description": f"moment {rev}"}}
    for rev, left in ((4, False), (5, False), (6, True)):  # an earlier moment, the saved one, and words typed since
        agent.call("PUT", "/drafts/contact/new", stored(rev), expect=200)
        agent.call("DELETE", "/drafts/contact/new", saved="entry-1", rev=5, expect=200)
        assert (agent.get("/drafts/contact/new")["body"] is not None) == left
    for odd in ("7", None, {"a": 1}, [9]):  # a stored entry without a usable number is judged by its key alone
        agent.call("PUT", "/drafts/contact/new", stored(odd), expect=200)
        agent.call("DELETE", "/drafts/contact/new", saved="entry-2", rev=5, expect=200)
        assert agent.get("/drafts/contact/new")["body"]
        agent.call("DELETE", "/drafts/contact/new", saved="entry-1", rev=5, expect=200)
        assert agent.get("/drafts/contact/new")["body"] is None
    agent.call("PUT", "/drafts/contact/new", stored(6), expect=200)
    sent = agent.call("POST", "/contacts", body(desk, [(SIZES, "Follow-up")]), key="entry-1", rev=5, expect=200)
    assert agent.get("/drafts/contact/new")["body"]["description"] == "moment 6"
    again = agent.call("POST", "/contacts", body(desk, [(SIZES, "Follow-up")]), key="entry-1", rev=6, expect=200)
    assert again.json()["id"] == sent.json()["id"] and agent.get("/drafts/contact/new")["body"] is None


def test_drafts_are_private_to_their_owner(desk):  # BR-14
    mine, other = desk.person("U2"), desk.person("U3")
    mine.call("PUT", "/drafts/contact/new", {"body": {"order": "FAMILY-1", "description": "private note"}}, expect=200)
    assert mine.get("/drafts/contact/new")["body"]["order"] == "FAMILY-1"
    assert other.get("/drafts/contact/new")["body"] is None and desk.person("U1").get("/drafts/contact/new")["body"] is None
    other.call("DELETE", "/drafts/contact/new", expect=200)
    assert desk.person("U2", fresh=True).get("/drafts/contact/new")["body"]["description"] == "private note"
    mine.call("PUT", "/drafts/contact/new", {"body": {"order": "FAMILY-1", "description": "private note", "x": "ع😀\n" * 20000}}, expect=200)  # any script counts by letter
    mine.refused("/drafts/contact/new", {"body": {"x": "y" * 250001}}, 422, "PUT")
    mine.refused("/drafts/contact/another", {"body": {}}, 404, "PUT")
    mine.refused("/drafts/other/new", {"body": {}}, 404, "PUT")
    mine.post("/contacts", body(desk))
    assert mine.get("/drafts/contact/new")["body"] is None
    mine.call("PUT", "/drafts/contact/new", {"body": {"a": 1}}, expect=200)
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE private_drafts SET updated_at=now()-interval '15 days'"))
    assert mine.get("/drafts/contact/new")["body"] is None
    deadlines.remove_old_drafts()
    assert desk.rows("SELECT * FROM private_drafts") == []


def test_scheduled_check_marks_a_passed_deadline_once(desk):  # MD-03
    done = desk.person("U2").post("/contacts", body(desk, [(SIZES, "Follow-up", {"dueAt": ist(2)})]))
    deadlines.mark_missed_deadlines()
    read_task = lambda: desk.one("SELECT data FROM tasks WHERE id=:i", i=done["tasks"][0])["data"]  # noqa: E731
    assert not read_task()["firstMissedAt"]
    desk.at(from_ms(ms(ANCHOR) + 3 * 3600000))
    for _ in range(2):
        deadlines.mark_missed_deadlines()
    task = read_task()
    assert ms(task["firstMissedAt"]) == ms(ANCHOR) + 2 * 3600000 and [h["action"] for h in task["history"]] == ["Created", "Deadline missed"] and task["history"][1]["actorId"] == "system"


def test_overdue_referral_alerts_the_backup_once(desk):  # BR-12
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE masters SET data=data||CAST(:v AS jsonb) WHERE section='Countries' AND data->>'name'='United Kingdom'"),
                     {"v": '{"active":false,"routing":{"leadId":"U1","backupId":"U5","shift":"Continuous","queue":"Archived market - review"}}'})
    done = desk.person("U2").post("/contacts", body(desk, received=ist(0)))
    intake_item = lambda: desk.one("SELECT data FROM tickets WHERE id=:i", i=done["id"])["data"]["marketIntake"][0]  # noqa: E731
    deadlines.escalate_overdue_referrals()
    assert intake_item()["ownerId"] == "U1"
    desk.at(from_ms(ms(ANCHOR) + 31 * 60000))
    for _ in range(2):
        deadlines.escalate_overdue_referrals()
    assert intake_item()["status"] == "Overdue - backup alerted" and intake_item()["ownerId"] == "U5"
    assert desk.one("SELECT count(*) n FROM service_audit WHERE data->>'type'='Archive escalation'")["n"] == 1


def test_the_real_worker_process_runs_every_scheduled_check(desk):
    """Started exactly as the stack starts it. Calling the checks directly would hide a loading fault."""
    done = desk.person("U2").post("/contacts", body(desk, [(SIZES, "Follow-up", {"dueAt": ist(2)})]))
    desk.at(from_ms(ms(ANCHOR) + 3 * 3600000))
    running = subprocess.Popen([sys.executable, "-m", "phoenix.worker"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        for _ in range(100):
            if desk.one("SELECT data->>'firstMissedAt' v FROM tasks WHERE id=:i", i=done["tasks"][0])["v"]:
                break
            time.sleep(0.1)
        else:
            raise AssertionError("The worker never checked the deadline")
    finally:
        running.terminate()
        output = running.communicate(timeout=10)[0]
    for name in ("mark_missed_deadlines", "escalate_overdue_referrals", "route_finance_checks", "remove_old_drafts"):
        assert name in output
    assert "failed" not in output, output


def test_a_repeated_save_removes_the_entry_stored_after_a_lost_reply(desk):
    agent, sent = desk.person("U2"), body(desk)
    first = agent.post("/contacts", sent, key="entry-1")
    agent.call("PUT", "/drafts/contact/new", {"body": {"key": "entry-1"}}, expect=200)
    assert agent.post("/contacts", sent, key="entry-1")["id"] == first["id"]
    assert agent.get("/drafts/contact/new")["body"] is None
    agent.call("PUT", "/drafts/contact/new", {"body": {"key": "entry-2"}}, expect=200)  # the next contact is untouched
    agent.post("/contacts", sent, key="entry-1")
    agent.post("/contacts", body(desk), key="entry-3")  # nor by a first save from another tab
    agent.call("DELETE", "/drafts/contact/new", saved="entry-3", expect=200)
    assert agent.get("/drafts/contact/new")["body"] == {"key": "entry-2"}
    agent.call("DELETE", "/drafts/contact/new", saved="entry-2", expect=200)
    assert agent.get("/drafts/contact/new")["body"] is None


def test_a_reused_key_names_the_ticket_it_already_saved(desk):
    agent, sent = desk.person("U2"), body(desk)
    first = agent.post("/contacts", sent, key="entry-1")
    reply = agent.call("POST", "/contacts", {**sent, "description": "one more detail"}, key="entry-1", expect=409).json()
    assert reply["error"]["code"] == "idempotency_mismatch" and reply["error"]["details"]["saved"] == first["id"]


@pytest.mark.parametrize("year", ["0001", "0026", "0999", "9001", "9999"])
@pytest.mark.parametrize("field", ["received", "dueAt", "at"])
def test_impossible_years_are_refused_not_crashed(desk, year, field):
    when = f"{year}-12-31T23:59"
    if field == "received":
        sent = body(desk, received=when)
    elif field == "dueAt":
        sent = body(desk, [(SIZES, "Follow-up", {"dueAt": when})])
    else:
        sent = body(desk, [(SIZES, "Answered")], channelId="QUE-1", proof={"channel": "Email", "at": when, "reference": "MAIL-1"})
    assert desk.person("U2").refused("/contacts", sent, 422)


@pytest.mark.parametrize("when", ["0001-01-01T00:00", "0001-01-01T05:29", "1000-01-01T00:00", "1000-01-01T05:29", "9000-12-31T23:59", "9999-12-31T23:59"])
def test_the_edges_of_the_calendar_do_not_crash(desk, when):
    assert desk.person("U2").call("POST", "/contacts", body(desk, received=when)).status_code == 422
    assert desk.person("U2").call("POST", "/contacts", body(desk, [(SIZES, "Follow-up", {"dueAt": when})])).status_code < 500


def test_many_questions_and_spaced_dispute_wording(desk):
    assert dispute_signal("I opened a bank  dispute") and dispute_signal("litige \u00a0 bancaire")
    many = [(SIZES, "Follow-up", {"separate": n > 0}) for n in range(201)]
    assert desk.person("U2").post("/contacts", body(desk, many[:200]))["id"]
    desk.person("U2").refused("/contacts", body(desk, many), 422)
