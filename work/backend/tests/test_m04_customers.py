"""M04 Customers: directory, contact matching, protected corrections (MD-12), reviewed merges, sample import."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.domain import contacts, corrections, customers

UK, HOUSE, NOAH = "CUS-104", "CUS-520", "CUS-521"
STEWARD = "db.users.find(u=>u.id===input[0]).roles=input[1]"
LINK = """const t=db.tickets.find(t=>t.id==='DEMO-800');t.order='#1001';t.shopifyLink={storeId:'uk',orderId:'shopify-demo-uk-1001',orderName:'#1001',lineId:'line-uk-1001-1',sourceVersion:1};
db.v7.reviews.push({id:'REV-T1',ticketId:t.id,type:'product',status:'Queued locally'},{id:'REV-T2',ticketId:t.id,type:'product',status:'Submission outcome unknown'});return true;"""
REVIEW = "const r=db.corrections.find(x=>x.id===input.id);const x=reviewProtected(db,user,r,input,now);return x;"
ADD = """const v=input,country=v.country;requireAction(db,user,'work',{country},{allowTerminal:true});const name=customerName(v.name);if(v.email&&!validEmail(v.email))throw Error('Enter a valid complete email address.');if(!v.email&&!v.phone)throw Error('Enter an email or phone number.');
let email=normalEmail(v.email),phone=v.phone?('+'+normalPhone(v.phone)):'';if(v.phone&&(!/^(\\+|00)/.test(v.phone.trim())||!contactMatches(db,v.phone,'auto').valid))throw Error('Enter a phone number beginning with + and the country code, for example +44 7700 900001.');
const duplicates=db.customers.filter(c=>(email&&(normalEmail(c.email)===email||(c.aliases||[]).some(a=>normalEmail(a)===email)))||(phone&&normalPhone(c.phone)===normalPhone(phone)));if(duplicates.length&&!v.differentPerson)throw Error('Existing customer found: '+duplicates.map(c=>c.name).join(', ')+'. Review the past tickets before adding another customer.');
let c={name,email,phone,country:v.country,id:'CUS-'+(++db.next),aliases:[],version:1};db.customers.push(c);return c;"""


def roles(pair, user_id, held):
    pair.step(STEWARD, lambda ws, u, i: ws.users.get(i[0]).update(roles=i[1]), input=[user_id, held], compare=False)


def linked(pair):
    def py(ws, u, i):
        ws.tickets.get("DEMO-800").update(order="#1001", shopifyLink={"storeId": "uk", "orderId": "shopify-demo-uk-1001", "orderName": "#1001", "lineId": "line-uk-1001-1", "sourceVersion": 1})
        ws.reviews.add({"id": "REV-T1", "ticketId": "DEMO-800", "type": "product", "status": "Queued locally"})
        ws.reviews.add({"id": "REV-T2", "ticketId": "DEMO-800", "type": "product", "status": "Submission outcome unknown"})
        return True
    pair.step(LINK, py)


def ask(pair, field, after="", **v):
    v = {"field": field, "customerId": UK, "after": after, "source": "Customer confirmation", "reason": "Confirmed on a call", "baseVersion": 1, **v}
    return pair.step("(requestCorrection(db,user,input,now))", lambda ws, u, i: corrections.request_correction(ws, u, i), input=v)


def decide(pair, row, **v):
    v = {"id": row["id"], "result": "Approve", "note": "Checked", "stage": "Pending review", "reviewedById": pair.user_id, **v}
    return pair.step(REVIEW, lambda ws, u, i: corrections.review_correction(ws, u, i["id"], i), input=v)


VALUES = ["maya.demo@example.com", " MAILTO:Maya.Demo@Example.com ", "+44 (0)7700 900001", "0044 7700 900001", "447700900001", "07700 900001", "7700900001", "+44 7700", "+0044 7700900001", "household.demo@example.com",
          "+1 202 555 0103", "2025550103", "06 31 25 07 93", "+33 (0)6 31 25 07 93", "0033631250793", "", "abc", "a@b", "+44 7700 900005", "12025550103", "\ufeffmaya.demo@example.com", "++447700900001", "+4477009000012345678"]


def test_contact_matching_matches_the_reference(pair):  # D07, D08
    for value in VALUES:
        for code in ("auto", "44", "33", "1"):
            pair.step("(contactMatches(db,input[0],input[1]))", lambda ws, u, i: contacts.contact_matches(ws, *i), input=[value, code], state=False)


@pytest.mark.parametrize("query", ["maya", "M A Y A", "uk-501", "+44 7700 900001", "07700900001", "7700900", "demo-104", "leak", "true", "+abc", "+00 12", "9999999", "household", "UK-LEGACY", "RMA", "email"])
def test_customer_and_ticket_search_match_the_reference(pair, query):
    pair.step("([db.customers.filter(c=>recordMatches(db,c,input)).map(c=>c.id),db.tickets.filter(t=>recordMatches(db,t,input)).map(t=>t.id)])",
              lambda ws, u, q: (lambda s: [[c["id"] for c in ws.customers if s.customer(c)], [t["id"] for t in ws.tickets if s.ticket(t)]])(contacts.RecordSearch(ws, q)), input=query, state=False)


def test_adding_customers_matches_the_reference(pair):
    base = {"name": "Camille Sample", "email": "", "phone": "+33 (0)6 31 25 07 93", "country": "France"}
    for change in ({}, {}, {"differentPerson": True}, {"name": "  "}, {"phone": "", "email": "bad@"}, {"phone": ""}, {"phone": "06 31 25 07 93"}, {"email": "MAYA.demo@example.com", "phone": ""}, {"email": "new.person@example.com", "phone": ""}):
        pair.acting("U2").step(ADD, lambda ws, u, i: customers.add_customer(ws, u, i), input={**base, **change})


def test_self_review_refusal_rejection_and_retry(pair):  # MD-12-T01
    row = ask(pair.acting("U1"), "email", "amended@example.com")
    assert row["ownerId"] == "" and row["history"][-1]["action"].startswith("Escalated")
    roles(pair, "U1", ["super", "steward"])
    assert "different authorised reviewer" in decide(pair, row)
    roles(pair, "U5", ["head", "steward"])
    assert "Another correction is pending" in ask(pair, "email", "amended@example.com")
    decide(pair.acting("U5"), row, note=" ")
    decide(pair, row, reviewedById="U1")
    assert decide(pair, row, result="Reject")["status"] == "Rejected"
    assert ask(pair.acting("U1"), "email", "amended@example.com")["ownerId"] == "U5"


def test_email_and_phone_apply_once_and_recheck_collisions(pair):  # MD-12-T02
    linked(pair)
    row = ask(pair.acting("U2"), "email", " Amended@example.com ")
    decide(pair.acting("U1"), row)
    maya = pair.state["customers"][0]
    assert maya["aliases"] == ["maya.demo@example.com"] and maya["email"] == "amended@example.com"
    assert "final decision" in decide(pair, row)
    decide(pair, ask(pair.acting("U2"), "phone", "+44 7700 909912", baseVersion=2) and pair.acting("U1").state["corrections"][-1])
    late = ask(pair.acting("U2"), "email", "collision@example.com", baseVersion=3)
    pair.step("db.customers[1].email='collision@example.com'", lambda ws, u, i: ws.customers.get("CUS-208").update(email="collision@example.com"), compare=False)
    assert "already exists" in decide(pair.acting("U1"), late)
    for field, after in (("phone", "+44 7700 900002"), ("phone", "07700 900077"), ("phone", "+447700909912"), ("email", "amended@EXAMPLE.com"), ("email", "no"), ("note", "x"), ("email", "")):
        ask(pair.acting("U2"), field, after, customerId=UK, baseVersion=3)


@pytest.mark.parametrize("change", ["none", "version", "approved", "refund", "dispute", "revoked"])
def test_order_correction_rechecks_ticket_and_money(pair, change):  # MD-12-T03
    linked(pair)
    ticket = {"ticketId": "DEMO-800"}
    assert "changed order number" in ask(pair.acting("U2"), "order", "1001", **ticket)
    assert "Choose another eligible item" in ask(pair, "orderItem", "line-uk-1001-1", **ticket)
    row = ask(pair, "order", "#0900\u200b", **ticket)
    edits = {"version": ("db.tickets.find(t=>t.id==='DEMO-800').version++", lambda ws: ws.tickets.get("DEMO-800").update(version=2)),
             "approved": ("db.requests.push({id:'REQ-X',ticketId:'DEMO-800',status:'Approved'})", lambda ws: ws.requests.add({"id": "REQ-X", "ticketId": "DEMO-800", "status": "Approved"})),
             "refund": ("db.refunds.push({id:'RF-X',ticketId:'DEMO-800',status:'Pending'})", lambda ws: ws.refunds.add({"id": "RF-X", "ticketId": "DEMO-800", "status": "Pending"})),
             "dispute": ("db.disputes.push({id:'DS-X',ticketId:'DEMO-800'})", lambda ws: ws.disputes.add({"id": "DS-X", "ticketId": "DEMO-800"})),
             "revoked": ("db.users.find(u=>u.id==='U1').roles=['head']", lambda ws: ws.users.get("U1").update(roles=["head"]))}
    if change != "none":
        js, py = edits[change]
        pair.step(js, lambda ws, u, i: py(ws) and None, compare=False)
    seen = decide(pair.acting("U1"), row)
    assert isinstance(seen, str) if change != "none" else seen["status"] == "Approved"
    if change == "none":
        ask(pair.acting("U2"), "orderItem", "line-uk-1001-2", ticketId="DEMO-800", baseVersion=99)


def test_household_merge_needs_evidence_and_is_reversible(pair):  # MD-12-T04
    roles(pair, "U5", ["head", "steward"])
    v = {"customerId": HOUSE, "otherId": NOAH, "plan": "Read both histories. Preserve source links."}
    count = lambda: pair.step("(mergeHistory(db,input).map(t=>t.id))", lambda ws, u, i: [t["id"] for t in corrections.merged_history(ws, i)], input=HOUSE)  # noqa: E731
    before = count()
    assert "Shared contact details alone" in ask(pair.acting("U1"), "merge", **v)
    assert "Name a survivor" in ask(pair, "merge", **{**v, "otherId": UK, "customerId": "CUS-309"}, source="Verified purchase and identity")
    assert "do not permit" in ask(pair.acting("U2"), "merge", **v, source="Verified purchase and identity")
    row = ask(pair.acting("U1"), "merge", **v, source="Verified purchase and identity")
    done = decide(pair.acting("U5"), row)
    if done["status"] == "Finance verification":
        decide(pair, row, stage="Finance verification")
        decide(pair.acting("U7"), row, stage="Finance verification")
    assert len(count()) > len(before)
    assert "surviving customer record" in ask(pair.acting("U2"), "email", "x@example.com", customerId=NOAH, baseVersion=2)
    undo = ask(pair.acting("U1"), "undoMerge", **v, baseVersion=2)
    decide(pair.acting("U5"), undo)
    assert count() == before


def test_refund_identity_needs_separate_finance_check(pair):  # MD-12-T04
    for bad in ("4111111111111111", "GB12345678X", "x"):
        assert "synthetic reference" in ask(pair.acting("U2"), "financial", bad)
    row = ask(pair, "financial", "REF-DEMO-2")
    assert decide(pair.acting("U1"), row)["status"] == "Finance verification"
    assert "different authorised reviewer" in decide(pair, row, stage="Finance verification")
    assert decide(pair.acting("U7"), row, stage="Finance verification")["financeReviewerId"] == "U7"


def test_sample_import_matches_the_reference(pair):  # D09
    js = open(__file__.replace("tests/test_m04_customers.py", "") + "../app/dist/portal.js", encoding="utf8").read()
    body = js.split("if(db.tickets.some(t=>t.id==='LEGACY-901'))return toast('This source ticket was already imported; no duplicate created.');")[1].split("close();render()")[0]
    run = ("if(db.tickets.some(t=>t.id==='LEGACY-901'))return null;const person=()=>user.name;"
           "const log=(t,type,text)=>{t.events.push({at:now,recordedAt:now,actorId:user.id,actor:user.name,type,text});t.lastEditor=user.name;t.version++;};"
           "const adminLog=text=>db.adminLog.unshift({at:now,actorId:user.id,actor:user.name,text});" + body.replace("now()", "now") + "return true;")
    for _ in range(2):
        pair.acting("U1").step(run, lambda ws, u, i: True if customers.publish_sample_import(ws, u) else None)


# API ---------------------------------------------------------------------------------------

def form(**v):
    return {"field": "email", "customerId": UK, "after": "amended@example.com", "source": "Customer confirmation", "reason": "Confirmed on a call", "baseVersion": 1, **v}


def approve(person, cid, **v):
    return person.call("POST", f"/corrections/{cid}/decision", {"result": "Approve", "note": "Checked", "stage": "Pending review", "reviewedById": person.id, **v})


@pytest.mark.parametrize("user_id", ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_roles_reach_customers_as_granted(desk, user_id):
    p = desk.person(user_id)
    held = p.get("/me")["grants"]
    for path in ("/customers", f"/customers/{UK}", "/customers/match", "/corrections", "/search"):
        assert p.call("GET", path).status_code == (200 if "read" in held else 403), path
    new = {"name": "Role test", "phone": "+44 7700 900444", "country": "France"}
    works = "work" in held and user_id != "U4"  # U4 covers the United Kingdom only
    assert p.call("POST", "/customers", new).status_code == (200 if works else 403)
    assert p.call("POST", "/corrections", form()).status_code == (200 if "work" in held else 403)
    assert p.call("GET", "/customers/import").status_code == (200 if "importPreview" in held else 403)
    assert p.call("POST", "/customers/import").status_code == (200 if "importPublish" in held else 403)
    assert p.call("GET", f"/customers/{HOUSE}/duplicates").status_code == (200 if "merge" in held else 403)
    assert p.call("POST", f"/customers/{HOUSE}/keep-separate").status_code == (200 if "merge" in held else 403)


def test_french_number_finds_one_person_in_both_formats(desk):  # D07
    cs = desk.person("U2")
    made = cs.post("/customers", {"name": "Camille Sample", "phone": "+33 (0)6 31 25 07 93", "country": "France"})["id"]
    for value, code in (("06 31 25 07 93", "33"), ("0033 6 31 25 07 93", "auto")):
        assert [c["id"] for c in cs.get("/customers/match", value=value, code=code)["matches"]] == [made]
    assert "Existing customer found: Camille" in cs.refused("/customers", {"name": "Copy", "phone": "0033631250793", "country": "France"}, 422)
    assert "approved list" in cs.refused("/customers", {"name": "X", "phone": "+91 98765 43210", "country": "India"}, 422)


def test_four_people_adding_one_customer_create_one_record(desk):
    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(lambda u: desk.person(u).call("POST", "/customers", {"name": "Race", "email": "race@example.com", "country": "France"}).status_code, ["U1", "U2", "U3", "U5"]))
    assert codes.count(200) == 1 and desk.one("SELECT count(*) AS n FROM customers WHERE data->>'email'='race@example.com'")["n"] == 1


def test_only_one_of_two_simultaneous_decisions_applies(desk):
    boss = desk.person("U1")
    for n in range(3):
        cid = desk.person("U2").post("/corrections", form(after=f"race{n}@example.com", baseVersion=boss.get(f"/customers/{UK}")["version"]))["id"]
        with ThreadPoolExecutor(2) as pool:
            codes = list(pool.map(lambda r: approve(boss, cid, result=r).status_code, ["Approve", "Reject"]))
        assert sorted(codes) == [200, 422]
        row = boss.get(f"/corrections/{cid}")
        assert (boss.get(f"/customers/{UK}")["email"] == f"race{n}@example.com") == (row["status"] == "Approved")
        assert sum(h["action"] in ("Approved", "Rejected") for h in row["history"]) == 1


def test_repeated_approval_request_replays_the_same_result(desk):
    cid = desk.person("U2").post("/corrections", form())["id"]
    boss = desk.person("U1")
    body = {"result": "Approve", "note": "Checked", "stage": "Pending review", "reviewedById": "U1"}
    first, again = (boss.post(f"/corrections/{cid}/decision", body, key="same-click") for _ in range(2))
    assert again["replayed"] and again["auditId"] == first["auditId"] and boss.get(f"/customers/{UK}")["version"] == 2


def test_refused_self_review_is_kept_in_the_correction_history(desk):
    boss = desk.person("U1")
    cid = boss.post("/corrections", form())["id"]
    assert "different authorised reviewer" in approve(boss, cid).json()["error"]["message"]
    assert boss.get(f"/corrections/{cid}")["history"][-1]["action"] == "Refused"
    assert boss.get(f"/customers/{UK}")["email"] == "maya.demo@example.com"


def test_reviewer_who_loses_permission_mid_review_cannot_decide(desk):
    cid = desk.person("U2").post("/corrections", form())["id"]
    boss = desk.person("U1")
    assert boss.get(f"/corrections/{cid}")["mayDecide"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE role_id='super' AND grant_key='correction'"))
    assert approve(boss, cid).status_code == 403


def test_refund_identity_is_withheld_from_people_without_need(desk):
    asker, other, boss, money = (desk.person(i) for i in ("U2", "U3", "U1", "U7"))
    cid = asker.post("/corrections", form(field="financial", after="REF-DEMO-9", source="Finance reconciliation"))["id"]
    assert other.get(f"/corrections/{cid}")["after"] == "Restricted to reviewers" and asker.get(f"/corrections/{cid}")["after"] == "REF-DEMO-9"
    assert not other.get("/corrections", q="REF-DEMO-9")["rows"]
    assert approve(boss, cid).json()["status"] == "Finance verification"
    assert approve(money, cid, stage="Finance verification").json()["status"] == "Approved"
    assert money.get(f"/customers/{UK}")["financialReference"] == "REF-DEMO-9"
    assert "financialReference" not in other.get(f"/customers/{UK}")
    for path in ("/customers", "/search"):
        found = other.get(path, q="REF-DEMO-9")
        assert UK not in str(found), path


def test_merge_needs_confirmation_and_plan_is_fixed(desk):
    boss = desk.person("U1")
    body = form(field="merge", customerId=HOUSE, otherId=NOAH, source="Verified purchase and identity", reason="Purchase records match")
    assert "Verify the records and transfer plan" in boss.refused("/corrections", body, 422)
    cid = boss.post("/corrections", {**body, "survivorConfirmed": True})["id"]
    assert boss.get(f"/corrections/{cid}")["plan"] == corrections.MERGE_PLAN
    assert boss.get(f"/customers/{HOUSE}")["linked"] == []


def test_import_twice_and_at_once_publishes_one_ticket(desk):  # D09
    boss = desk.person("U1")
    with ThreadPoolExecutor(3) as pool:
        seen = list(pool.map(lambda _: boss.post("/customers/import").get("imported"), range(3)))
    assert seen.count(True) == 1 and boss.post("/customers/import")["imported"] is False
    assert desk.one("SELECT count(*) AS n FROM import_batches")["n"] == 1
    row = next(t for t in boss.get(f"/customers/{UK}")["tickets"] if t["id"] == "LEGACY-901")
    assert row["created"] == "2026-08-12T10:00:00+05:30" and [t["id"] for t in boss.get("/search", q="UK-LEGACY-901")["tickets"]] == ["LEGACY-901"]
