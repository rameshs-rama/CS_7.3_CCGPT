"""M11 Knowledge Base through the API: who sees and changes guidance, and what a reply draft may still be used for."""
import pytest
from sqlalchemy import text as sql
from sqlalchemy.exc import DBAPIError

from phoenix.domain.signals import review_flags
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_email import EIGHT, arrive, outcome, read_mail, talk, together
from test_m06_tickets import page, start

ARTICLE, SIZE = "/knowledge/articles/", "KB-V7-DIMENSIONS"
LATER = "2027-03-01"


def value(desk, statement, **params):
    return next(iter(desk.one(statement, **params).values()))


def write(p, article_id="", expect=200, key=None, **values):
    body = {"title": "Base option", "body": "Measure the shelf first.", "storeId": "all", "language": "English", "productId": "", "categoryId": "", "reviewDueAt": LATER, "ownerId": p.id} if not article_id else {"version": p.get(ARTICLE + article_id)["version"]}
    return p.post("/knowledge" + ("/articles/" + article_id if article_id else ""), {**body, **values}, expect=expect, key=key)


def publish(p, article_id, expect=200, **values):
    return p.post(f"{ARTICLE}{article_id}/publish", {"version": p.get(ARTICLE + article_id)["version"], **values}, expect=expect)


def archive(p, article_id, reason="Replaced specification", expect=200):
    return p.post(f"{ARTICLE}{article_id}/archive", {"version": p.get(ARTICLE + article_id)["version"], "reason": reason}, expect=expect)


def seen(p, **ask):
    return {a["id"] for a in p.get("/knowledge", **ask)["articles"]}


def enquiry(desk, text=EIGHT, who="U2", n=1, **more):
    """One email, claimed, classified with the suggested questions and read."""
    p = desk.person(who)
    ticket = arrive(p, n, text, **more)["ticketId"]
    start(p, ticket)
    form = p.get(f"/tickets/{ticket}/forms/questions")
    p.post(f"/tickets/{ticket}/questions", {"version": form["version"], "messageId": form["message"]["id"], "callId": "", "proof": None, "questions": [{**q, "ownerId": form["choices"]["ownerId"], "dueAt": form["choices"]["dueAt"]} for q in form["suggested"]]}, expect=200)
    read_mail(p, ticket)
    return p, ticket


def generate(p, ticket, expect=200, key=None, **values):
    return p.post(f"/tickets/{ticket}/ai-drafts", {"version": p.get(f"/tickets/{ticket}/ai-drafts")["version"], "language": "English", **values}, expect=expect, key=key)


def decide(p, draft, action="approve", expect=200, key=None, **values):
    d = p.get("/ai-drafts/" + draft)
    return p.post(f"/ai-drafts/{draft}/review", {"version": d["ticketVersion"], "draftVersion": d["version"], "action": action, "text": d["text"], "reason": "", **values}, expect=expect, key=key)


def use(p, draft, expect=200, key=None):
    d = p.get("/ai-drafts/" + draft)
    return p.post(f"/ai-drafts/{draft}/use", {"version": d["ticketVersion"], "draftVersion": d["version"], "replaces": d["replaces"]}, expect=expect, key=key)


def queue(p, ticket, expect=200, key=None, **values):
    c = talk(p, ticket)
    return p.post(f"/tickets/{ticket}/replies", {"version": c["version"], "text": "It is 24 cm wide.", "language": "English", "finalConfirmed": True, "escalationReview": c["review"], "composer": c["composer"], **values}, expect=expect, key=key)


def in_reply(p, ticket, **values):
    draft = generate(p, ticket)["id"]
    decide(p, draft, **values)
    use(p, draft)
    return draft


def message(reply):
    return reply["error"]["message"]


# ---- articles ---------------------------------------------------------------------------------

def test_only_people_with_knowledge_access_read_it(desk):  # M11.01
    for who, new, drafts in (("U1", True, True), ("U2", True, True), ("U4", True, True), ("U5", True, True), ("U6", False, False), ("U7", False, False), ("U-DEVELOPER", False, False)):
        p = desk.person(who)
        assert p.get("/knowledge")["may"] == {"create": new, "draft": drafts}
        assert p.get(ARTICLE + SIZE)["body"]
        if not new:
            assert p.call("GET", "/knowledge/new").status_code == 403 and write(p, expect=403)


def test_without_the_grant_the_knowledge_base_is_closed(desk):  # M11.01
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='finance' AND grant_key='kbRead'"))
    for path in ("/knowledge", ARTICLE + SIZE, "/knowledge/new"):
        assert desk.person("U7").call("GET", path).status_code == 403


def test_a_draft_never_replaces_the_published_text(desk):  # M11.01, M11.02
    rithika, ramesh = desk.person("U2"), desk.person("U1")
    write(rithika, SIZE, body="Corrected guidance")
    a = rithika.get(ARTICLE + SIZE)
    assert a["status"] == "Draft" and a["body"] == "Corrected guidance" and "No measured dimensions" in a["published"]["body"] and a["publishedVersion"] == 1
    assert a["may"] == {"edit": True, "publish": False, "archive": False}
    publish(rithika, SIZE, expect=403)
    publish(ramesh, SIZE)
    a = ramesh.get(ARTICLE + SIZE)
    assert (a["publishedVersion"], a["version"], a["published"]["body"]) == (3, 3, "Corrected guidance")
    assert [h["action"] for h in a["history"]] == ["Published", "Draft saved", "Published synthetic example"]
    assert desk.rows("SELECT version FROM knowledge_versions WHERE article_id=:a ORDER BY version", a=SIZE) == [{"version": 1}, {"version": 3}]


def test_published_text_cannot_be_rewritten_in_the_database(desk):  # M11.04
    from phoenix.database import engine
    for statement in ("UPDATE knowledge_versions SET data='{}'", "DELETE FROM knowledge_versions", "DELETE FROM knowledge_articles", "DELETE FROM ai_drafts"):
        with pytest.raises(DBAPIError), engine().begin() as conn:
            conn.execute(sql(statement))


def test_a_market_never_sees_the_other_market(desk):  # C37
    ramesh, naveen, rithika = (desk.person(x) for x in ("U1", "U4", "U2"))
    made = write(ramesh, title="Contrôle 73", storeId="fr", language="French")["id"]
    assert made not in seen(naveen, q="contrôle") and made in seen(rithika, q="CONTRÔLE")
    assert naveen.call("GET", ARTICLE + made).status_code == naveen.call("GET", ARTICLE + made + "/form").status_code == 404
    for path, body in (("", {"title": "x"}), ("/publish", {}), ("/archive", {"reason": "x"})):
        assert naveen.call("POST", ARTICLE + made + path, {"version": 1, **body}).status_code == 404 if path == "" else naveen.call("POST", ARTICLE + made + path, {"version": 1, **body}).status_code in (403, 404)
    assert naveen.call("GET", "/knowledge", market="fr").status_code == 403
    assert [s[0] for s in naveen.get("/knowledge/new")["stores"]] == ["uk"]
    assert "outside your permitted market" in message(write(naveen, expect=403))
    assert write(naveen, storeId="uk", ownerId="U4")["status"] == "Draft"


def test_a_published_scope_outside_the_market_is_only_named(desk):  # M11.03
    ramesh, naveen = desk.person("U1"), desk.person("U4")
    made = write(ramesh, title="Moves", storeId="us", body="American text")["id"]
    publish(ramesh, made)
    write(ramesh, made, storeId="uk", ownerId="U1", body="British text")
    a = naveen.get(ARTICLE + made)
    assert a["restricted"] and a["historyRestricted"] and a["published"] is None and "American" not in str(a) and a["may"] == {"edit": False, "publish": False, "archive": False}
    write(naveen, made, title="x", expect=403)


def test_an_archived_category_or_product_stays_until_someone_decides(desk):  # M11.03, M11.05
    ramesh = desk.person("U1")
    category = ramesh.get(ARTICLE + SIZE + "/form")["categoryId"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE categories SET data=jsonb_set(data,'{active}','false') WHERE id=:c"), {"c": category})
        conn.execute(sql("UPDATE products SET data=jsonb_set(data,'{active}','false') WHERE id='SKU-1'"))
    form = ramesh.get(ARTICLE + SIZE + "/form")
    assert form["categoryId"] == category and form["productId"] == "SKU-1"
    assert form["categories"][0][0] == category and all("(unavailable · reassign)" in rows[0][1] for rows in (form["categories"], form["products"]))
    assert "active product" in message(write(ramesh, SIZE, title="Only the title", expect=422))
    assert "wider scope" in message(write(ramesh, SIZE, productId="", categoryId="", expect=422))
    write(ramesh, SIZE, productId="", categoryId="", confirmBroaderScope=True)
    assert desk.one("SELECT data->'publishedSnapshot'->>'categoryId' AS c FROM knowledge_articles WHERE id=:a", a=SIZE)["c"] == category


def test_two_editors_and_a_repeated_save(desk):  # C22
    a, b = desk.person("U2"), desk.person("U3")
    codes = [r.status_code for r in together([lambda p=p: p.call("POST", ARTICLE + SIZE, {"version": 1, "title": p.id}) for p in (a, b)])]
    assert sorted(codes) == [200, 409]
    first, again = write(a, key="same-article"), write(a, key="same-article")
    assert first["id"] == again["id"] and again["replayed"] and value(desk, "SELECT count(*) FROM knowledge_articles WHERE data->>'title'='Base option'") == 1


def test_an_article_is_published_or_archived_not_both(desk):
    ramesh, divya = desk.person("U1"), desk.person("U5")
    write(ramesh, SIZE, title="New")
    codes = [r.status_code for r in together([lambda: ramesh.call("POST", ARTICLE + SIZE + "/publish", {"version": 2}), lambda: divya.call("POST", ARTICLE + SIZE + "/archive", {"version": 2, "reason": "Old"})])]
    assert sorted(codes) == [200, 409]


def test_a_lost_grant_counts_at_once(desk):
    p = desk.person("U5")
    write(p, SIZE, title="New")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='head' AND grant_key='kbPublish'"))
    publish(p, SIZE, expect=403)


def test_words_nobody_can_see_are_no_words(desk):
    p = desk.person("U1")
    for values in ({"title": "\u200b"}, {"body": "\u2800"}, {"title": "x" * 301}, {"body": "x" * 50001}):
        assert p.call("POST", "/knowledge", {"title": "t", "body": "b", "storeId": "all", "language": "English", "productId": "", "categoryId": "", "reviewDueAt": LATER, "ownerId": "U1", **values}).status_code == 422
    assert "why this article" in message(archive(p, SIZE, reason="\u200b", expect=422))


# ---- suggested questions ----------------------------------------------------------------------

def test_an_email_proposes_its_questions(desk):  # M02.03
    p = desk.person("U2")
    ticket = arrive(p, 1, "Which sizes are available?\nWhich models do you offer?\nWhich cartridge fits the 8 litre?\nIs there a post-treatment filter?")["ticketId"]
    start(p, ticket)
    form = p.get(f"/tickets/{ticket}/forms/questions")
    assert [q["childCategoryId"] for q in form["suggested"]] == ["QCAT-1", "QCAT-2", "QCAT-3", "QCAT-4"] and form["suggested"][2]["productIds"] == ["SKU-1"]
    assert value(desk, "SELECT count(*) FROM questions WHERE ticket_id=:t", t=ticket) == 0
    p.post(f"/tickets/{ticket}/questions", {"version": form["version"], "messageId": form["message"]["id"], "callId": "", "proof": None, "questions": [{**form["suggested"][0], "ownerId": "U2", "dueAt": form["choices"]["dueAt"]}]}, expect=200)
    assert p.get(f"/tickets/{ticket}/forms/questions", message="size-1")["suggested"] == []
    assert value(desk, "SELECT data->>'origin' FROM questions WHERE ticket_id=:t", t=ticket) == "Email suggestion"


@pytest.mark.parametrize("off", ["grant", "settings", "risk"])
def test_no_proposal_without_permission_or_for_a_concern(desk, off):
    p = desk.person("U2")
    ticket = arrive(p, 1, "Which sizes are available? I feel sick." if off == "risk" else "Which sizes are available?")["ticketId"]
    start(p, ticket)
    if off == "grant":
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='cs' AND grant_key='aiDraft'"))
    if off == "settings":
        with desk.engine.begin() as conn:
            conn.execute(sql("UPDATE settings_docs SET data=jsonb_set(data,'{value,globalPaused}','true') WHERE key='ai'"))
    assert p.get(f"/tickets/{ticket}/forms/questions")["suggested"] == []


# ---- reply drafts -----------------------------------------------------------------------------

def test_from_question_to_accepted_reply(desk):  # M11.05, M02.04
    p, ticket = enquiry(desk)
    assert page(p, ticket)["may"]["aiDraft"] and talk(p, ticket)["aiDraft"]
    draft = generate(p, ticket)["id"]
    d = p.get("/ai-drafts/" + draft)
    assert d["status"] == "Draft" and [s["id"] for s in d["sources"]] == [SIZE] and "Filter dimensions" in d["text"] and "Do not invent" not in d["text"]
    assert "Do not invent" in p.get(f"/ai-drafts/{draft}/sources/{SIZE}")["body"]
    decide(p, draft, text=d["text"] + "\nRithika", reason="Signed")
    use(p, draft)
    held = p.get("/drafts/reply/" + ticket)["body"]
    assert held["text"].endswith("Rithika") and held["language"] == "English" and talk(p, ticket)["composer"] == {"draftId": draft, "draftVersion": 3}
    assert "composer opened" in message(queue(p, ticket, composer=None, expect=409))
    p.call("PUT", f"/drafts/reply/{ticket}", {"body": {**held, "text": "The filter is 24 cm wide."}}, expect=200)
    saved = queue(p, ticket, text="The filter is 24 cm wide.", key=held["key"])
    outcome(p, saved["replyId"])
    told = next(m for m in talk(p, ticket)["messages"] if m["direction"] == "outbound")
    assert told["label"] == "AI-assisted demo · human reviewed" and told["ai"]["draftId"] == draft and told["ai"]["editedBeforeApproval"] and told["ai"]["editedAfterApproval"] and told["ai"]["sources"] == [SIZE + " v1"]
    assert talk(p, ticket)["composer"] is None and p.get("/drafts/reply/" + ticket)["body"] is None
    assert [e["type"] for e in desk.rows("SELECT type FROM ai_events ORDER BY seq")] == ["Draft generated", "Draft approved", "Draft used in reply"]


@pytest.mark.parametrize("change", ["archive", "publish"])
def test_changed_guidance_ends_every_draft_on_it(desk, change):  # C21, C22, M11.05
    p, ticket = enquiry(desk)
    waiting, ready, placed = generate(p, ticket)["id"], generate(p, ticket)["id"], in_reply(p, ticket)
    decide(p, ready)
    ramesh = desk.person("U1")
    if change == "archive":
        archive(ramesh, SIZE)
    else:
        write(ramesh, SIZE, body="Corrected guidance")
        publish(ramesh, SIZE)
    for refused in (decide(p, waiting, expect=409), use(p, ready, expect=409), queue(p, ticket, expect=409)):
        assert message(refused).startswith("Published guidance changed, expired or was archived.")
    assert "Do not invent" in p.get(f"/ai-drafts/{placed}/sources/{SIZE}")["body"]
    c = talk(p, ticket)
    p.post(f"/tickets/{ticket}/human-reply", {"version": c["version"], "text": "old words"}, expect=200)
    assert talk(p, ticket)["composer"] is None
    queue(p, ticket)


def test_guidance_archived_while_a_reply_is_queued(desk):  # source change racing the queue
    p, ticket = enquiry(desk)
    in_reply(p, ticket)
    c, ramesh = talk(p, ticket), desk.person("U1")
    body = {"version": c["version"], "text": "It is 24 cm wide.", "language": "English", "finalConfirmed": True, "escalationReview": "", "composer": c["composer"]}
    sent, _ = together([lambda: p.call("POST", f"/tickets/{ticket}/replies", body), lambda: ramesh.call("POST", ARTICLE + SIZE + "/archive", {"version": 1, "reason": "Old"})])
    queued = value(desk, "SELECT count(*) FROM outbound_messages WHERE ticket_id=:t", t=ticket)
    assert queued == (1 if sent.status_code == 200 else 0) and sent.status_code in (200, 409)
    if queued:  # the reply was first: it kept the text that was approved then
        assert value(desk, "SELECT data->'attribution'->'sources'->0->>'version' FROM outbound_messages WHERE ticket_id=:t", t=ticket) == "1"


def test_one_draft_is_decided_and_placed_once(desk):
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    d = p.get("/ai-drafts/" + draft)
    body = {"version": d["ticketVersion"], "draftVersion": 1, "text": d["text"], "reason": ""}
    codes = [r.status_code for r in together([lambda a=a: p.call("POST", f"/ai-drafts/{draft}/review", {**body, "action": a}) for a in ("approve", "reject", "approve")])]
    assert sorted(codes)[0] == 200 and codes.count(200) == 1
    if p.get("/ai-drafts/" + draft)["status"] == "Approved":
        codes = [r.status_code for r in together([lambda: p.call("POST", f"/ai-drafts/{draft}/use", {"version": d["ticketVersion"], "draftVersion": 2})] * 3)]
        assert codes.count(200) == 1
    first = generate(p, ticket, key="one-draft")
    assert generate(p, ticket, key="one-draft")["id"] == first["id"]


def test_a_draft_belongs_to_the_person_working_the_ticket(desk):  # M11.02
    p, ticket = enquiry(desk)
    draft = in_reply(p, ticket)
    brinda, naveen, finance, developer = (desk.person(x) for x in ("U3", "U4", "U7", "U-DEVELOPER"))
    assert brinda.get("/ai-drafts/" + draft)["active"] is False and talk(brinda, ticket)["composer"] is None
    assert decide(brinda, generate(p, ticket)["id"], expect=403) and naveen.get("/ai-drafts/" + draft)["id"] == draft
    for outsider in (finance, developer):
        for path in (f"/ai-drafts/{draft}", f"/ai-drafts/{draft}/sources/{SIZE}", f"/tickets/{ticket}/ai-drafts"):
            assert outsider.call("GET", path).status_code == 403
        assert outsider.call("PUT", f"/drafts/ai-draft/{draft}", {"body": {"text": "x"}}).status_code in (403, 404)
    us = desk.person("U2")
    abroad = arrive(us, 9, EIGHT, mailbox="us", threadId="thread-us")["ticketId"]
    assert naveen.call("GET", f"/tickets/{abroad}/ai-drafts").status_code == 403
    start(brinda, ticket) if page(brinda, ticket)["may"].get("start") else None
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='cs' AND grant_key='aiDraft'"))
    assert message(queue(p, ticket, expect=403)).startswith("Knowledge read, AI draft")


def test_what_was_in_the_box_stays_on_file_and_private(desk):  # BR-14
    p, ticket = enquiry(desk)
    p.call("PUT", f"/drafts/reply/{ticket}", {"body": {"text": "My own words", "key": "k1"}}, expect=200)
    draft = generate(p, ticket)["id"]
    decide(p, draft)
    assert p.get("/ai-drafts/" + draft)["replaces"] is True
    use(p, draft)
    assert value(desk, "SELECT data->'history'->0->>'discardedText' FROM composer_links") == "My own words"
    assert "My own words" not in str(talk(desk.person("U1"), ticket)) and "My own words" not in str(desk.person("U1").get("/ai-drafts/" + draft))


def keep(p, ticket, text, origin="", key="old", expect=200):
    return p.call("PUT", f"/drafts/reply/{ticket}", {"body": {"text": text, "key": key, "origin": origin}}, expect=expect)


def test_words_that_arrived_after_the_draft_was_opened_are_announced_first(desk):
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    decide(p, draft)
    d = p.get("/ai-drafts/" + draft)
    keep(p, ticket, "Typed a moment ago")
    body = {"version": d["ticketVersion"], "draftVersion": d["version"], "replaces": d["replaces"]}
    assert not d["replaces"] and "unsent words" in message(p.post(f"/ai-drafts/{draft}/use", body, expect=409))
    assert p.get("/drafts/reply/" + ticket)["body"]["text"] == "Typed a moment ago" and p.get("/ai-drafts/" + draft)["status"] == "Approved"
    use(p, draft)


def test_words_from_another_window_never_become_an_ai_reply(desk):  # M11.04, M16.04
    p, ticket = enquiry(desk)
    draft = in_reply(p, ticket)
    placed = p.get("/drafts/reply/" + ticket)["body"]
    assert placed["origin"] == draft
    keep(p, ticket, "My own answer", expect=409)
    assert p.get("/drafts/reply/" + ticket)["body"] == placed
    keep(p, ticket, placed["text"] + " Kind regards", origin=draft, key=placed["key"])
    p.post(f"/tickets/{ticket}/human-reply", {"version": talk(p, ticket)["version"], "text": "Shown text"}, expect=200, key="restart")
    keep(p, ticket, "The AI words, edited elsewhere", origin=draft, key="other", expect=409)
    keep(p, ticket, "Shown text and more", origin=draft, key="restart")  # typed while the save was under way
    assert (kept := p.get("/drafts/reply/" + ticket)["body"])["text"] == "and more" and kept["origin"] == ""
    keep(p, ticket, "My own answer")


def test_a_revision_for_another_market_hides_nothing_in_force(desk):  # M11.01
    admin, uk = desk.person("U1"), desk.person("U4")
    before = uk.get("/knowledge/articles/KB-V7-DIMENSIONS")
    write(admin, "KB-V7-DIMENSIONS", storeId="fr", title="Secret French plan")
    after = uk.get("/knowledge/articles/KB-V7-DIMENSIONS")
    assert after["title"] == before["title"] and after["body"] == before["body"] and after["revising"] and not any(after["may"].values()) and "Secret" not in str(after)
    for p in (uk, desk.person("U2")):
        assert "KB-V7-DIMENSIONS" in seen(p, market="uk")
    assert "Secret" not in str(uk.get("/knowledge")) and "KB-V7-DIMENSIONS" in seen(uk, status="Published") and "KB-V7-DIMENSIONS" not in seen(uk, status="Draft")
    uk.get("/knowledge/articles/KB-V7-DIMENSIONS/form", expect=403)
    assert uk.call("POST", "/knowledge/articles/KB-V7-DIMENSIONS/archive", {"version": 1, "reason": "No"}).status_code == 403


def test_reaching_every_store_is_confirmed(desk):  # M11.03
    p = desk.person("U1")
    made = write(p, title="UK only", storeId="uk")["id"]
    assert "wider scope" in message(write(p, made, storeId="all", expect=422))
    write(p, made, storeId="fr")
    write(p, made, storeId="all", confirmBroaderScope=True)


def test_an_article_is_found_by_what_the_list_shows(desk):  # M11.01
    p = desk.person("U1")
    made = write(p, title="Vérifier le joint", language="French", storeId="fr", categoryId="", productId="")["id"]
    for words in ("verifier", "VÉRIFIER", "french", "france", "general guidance", "all products"):
        assert made in seen(p, q=words), words
    assert made not in seen(p, q="english")


def test_a_sentence_without_a_suggestion_is_named(desk):  # M02.03
    p = desk.person("U2")
    ticket = arrive(p, 1, "What are the dimensions of the 8 litre filter? Is the 10 litre model compatible with my old tap?")["ticketId"]
    start(p, ticket)
    f = p.get(f"/tickets/{ticket}/forms/questions")
    assert len(f["suggested"]) == 1 and f["unmatched"] == ["Is the 10 litre model compatible with my old tap?"]


@pytest.mark.parametrize("told", ["My daughter cut herself on the tap.", "I got an electric shock.", "My son has a cut on his hand.", "He cut his thumb.", "She sliced her finger open.", "The glass exploded in my face.", "J'ai pris une décharge électrique.", "Il s'est coupé la main."])
def test_a_plain_injury_report_reaches_a_manager(desk, told):  # MD-06
    p = desk.person("U2")
    ticket = arrive(p, 1, told + " What are the dimensions of the 8 litre filter?")["ticketId"]
    risk = next(m["risk"] for m in talk(desk.person("U1"), ticket)["messages"] if m["direction"] == "inbound")
    assert risk["kind"] == "Safety" and not risk["reviewedBy"]


@pytest.mark.parametrize("text,risky", [("I was charged twice for my order", True), ("My lawyer will write to you", True), ("On m'a débité deux fois", True), ("Can you cut the price?", False), ("What is the size of the glass on the 8 litre unit?", False), ("Does the box arrive on Monday?", False)])
def test_money_and_legal_words_go_to_a_person(text, risky):
    assert review_flags(text) == {"risky": risky, "safety": False}


def test_a_late_copy_of_given_up_words_does_not_return(desk):
    p, ticket = enquiry(desk)
    in_reply(p, ticket)
    c = talk(p, ticket)
    p.post(f"/tickets/{ticket}/human-reply", {"version": c["version"], "text": "Half a sentence"}, expect=200, key="words-1")
    p.call("PUT", f"/drafts/reply/{ticket}", {"body": {"text": "Half a sentence", "key": "words-1"}}, expect=200)
    assert p.get("/drafts/reply/" + ticket)["body"] is None


def test_a_handoff_is_never_a_reply(desk):  # MD-06
    p = desk.person("U2")
    ticket = arrive(p, 1, "My child is bleeding after using the tap.")["ticketId"]
    start(p, ticket)
    read_mail(p, ticket)
    draft = generate(p, ticket)["id"]
    d = p.get("/ai-drafts/" + draft)
    assert d["requiresHandoff"] and d["escalation"] and d["text"].startswith("Internal handoff suggestion")
    assert "Human handoff required" in message(decide(p, draft, expect=422))
    assert "who is handling" in message(decide(p, draft, "reject", expect=422))
    decide(p, draft, "reject", reason="Divya calls the customer today")
    assert value(desk, "SELECT count(*) FROM outbound_messages") == 0


def test_the_generated_text_and_sources_are_fixed(desk):  # M11.04
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    from phoenix.database import engine
    for path in ("{originalText}", "{sources}", "{contextSnapshot}"):
        with pytest.raises(DBAPIError), engine().begin() as conn:
            conn.execute(sql("UPDATE ai_drafts SET data=jsonb_set(data,CAST(:p AS text[]),'\"other\"') WHERE id=:d"), {"p": path, "d": draft})


def test_an_expired_source_ends_the_draft_by_itself(desk):  # C23
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    desk.at(from_ms(ms(ANCHOR) + 31 * 86400000))
    p = desk.person("U2", fresh=True)
    assert "Published guidance changed, expired" in message(decide(p, draft, expect=409))
    assert p.get(ARTICLE + SIZE)["publishedState"] == "Approved source expired; review required"
