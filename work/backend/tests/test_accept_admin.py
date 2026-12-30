"""Staff acceptance for administration: M19 Master data, M20 Categories, M21 Products, M22 Users, M23 Reset requests and M24 Profile.

One test for each row of the approved Staff-UAT list, with real accounts through the real API.
"""
from phoenix.domain.config import BRAND
from phoenix.js import ms
from reference import ANCHOR
from test_m05_new_query import CARTRIDGE, MAYA, SIZES, body
from test_m06_tickets import page, send, start, stored
from test_m07_requests import decision, exception, ready
from test_m11_knowledge import ARTICLE, publish, write
from test_m14_exports import dataset, fetch, rows as csv_rows
from test_m19_m20_m21_masters import rows, tree
from test_m22_m23_m24_admin import NEW, form

UK = "COUNTRY-V7-0"
VOMITING = "My child swallowed fragments from the filter and is vomiting."
MINUTE = 60000


# ---- shared steps ----------------------------------------------------------------------------

def pause_uk(desk, shift="Continuous"):
    """Ramesh pauses the UK with Divya as lead and Ramesh as backup."""
    desk.person("U1").call("PUT", f"/masters/countries/{UK}/route", {"leadId": "U5", "backupId": "U1", "shift": shift, "revision": desk.version("masters", UK)}, expect=200)


def contact(desk, child=SIZES, status="Follow-up", **more):
    return desk.person("U2").post("/contacts", body(desk, [(child, status)], childCategoryId=child, **more))["id"]


def urgent_beside_routine(desk, text=VOMITING, now=ANCHOR, received="2026-12-29T14:30", routine_due=30, **more):
    """In the paused UK an urgent report reaches the lead at once with a backup, and a routine question beside it keeps the usual time."""
    urgent = contact(desk, CARTRIDGE, "Answered", description=text, received=received, **more)
    routine = contact(desk, received=received)
    now = ms(now)
    held, usual = stored(desk, urgent), stored(desk, routine)
    alarm, = held["marketIntake"]
    calm, = usual["marketIntake"]
    assert (alarm["urgent"], alarm["ownerId"], alarm["leadId"], alarm["backupId"], ms(alarm["dueAt"]) - now) == (True, "U5", "U5", "U1", 0)
    assert (calm["urgent"], calm["ownerId"], calm["backupId"]) == (False, "U5", "U1")
    assert ms(calm["dueAt"]) - now == routine_due * MINUTE if isinstance(routine_due, int) else ms(calm["dueAt"]) == ms(routine_due)
    task = desk.one("SELECT data FROM tasks WHERE data->>'ticketId'=:t AND data->>'step'='email-escalation'", t=urgent)["data"]
    assert (task["ownerId"], task["backupId"], task["status"]) == ("U5", "U1", "open") and ms(task["dueAt"]) == now
    assert held["priority"] == "High" and usual.get("priority") != "High" and held["description"] == text
    assert desk.rows("SELECT 1 FROM tasks WHERE data->>'ticketId'=:t AND data->>'step'='email-escalation'", t=routine) == []
    assert task["id"] in [r["id"] for r in desk.person("U5").get("/reminders")["rows"]] and task["id"] in [r["id"] for r in desk.person("U1").get("/reminders")["rows"]]
    rithika = desk.person("U2")
    start(rithika, urgent)
    send(rithika, "state", {"status": "Resolved", "note": "Answered", "confirmed": True}, urgent, expect=422)
    return urgent, routine


def delegate(desk, grants=("read", "work", "users"), name="French staffing"):
    """A new colleague in France whose role may manage users there, and nothing more."""
    boss = desk.person("U1")
    role = boss.post("/admin/roles", {"name": name, "grants": list(grants)})["id"]
    return desk.person(boss.post("/admin/users", {**NEW, "email": "delegate@example.com", "roles": [role]})["id"]), role


def delegate_stays_within_limits(desk):
    """Privileged changes tried by the delegate are refused and leave the accounts as they were."""
    person, role = delegate(desk)
    saved = desk.rows("SELECT id,data FROM users ORDER BY id")
    held = desk.rows("SELECT user_id,role_id,valid_to FROM user_roles ORDER BY user_id,role_id")
    person.refused("/admin/users", {**NEW, "email": "peer@example.com", "roles": ["super"]}, 403)
    person.refused("/admin/users/U2", form(desk, "U2", status="Inactive"), 403, "PUT")
    person.refused(f"/admin/users/{person.id}", form(desk, person.id, roles=[role, "super"]), 403, "PUT")
    person.refused("/admin/roles", {"name": "Mine", "grants": ["read", "finance"]}, 403)
    assert desk.rows("SELECT id,data FROM users ORDER BY id") == saved and desk.rows("SELECT user_id,role_id,valid_to FROM user_roles ORDER BY user_id,role_id") == held


def set_status(desk, user_id, status):
    desk.person("U1").call("PUT", f"/admin/users/{user_id}", form(desk, user_id, status=status), expect=200)


def ask_reset(desk, user_id):
    return desk.person(user_id, fresh=True).post("/me/reset-request")["id"]


def verify(desk, reset):
    return desk.person("U1").post(f"/admin/resets/{reset}/review", {"evidence": "Called back on the known number"})


def reset_record(desk, reset):
    return desk.one("SELECT data FROM reset_requests WHERE id=:i", i=reset)["data"]


def product(desk, **values):
    return desk.person("U1").post("/masters/products", {"brand": BRAND, "capacity": "12 litres", **values})["id"]


def delete(desk, slug, key, expect=200):
    mark = "stamp=" + tree(desk, key) if slug == "categories" else f"revision={desk.version('products', key)}"
    answer = desk.person("U1").call("DELETE", f"/masters/{slug}/{key}?{mark}", expect=expect).json()
    return answer if expect == 200 else answer["error"]["message"]


def switch(desk, slug, key, active):
    desk.person("U1").call("PUT", f"/masters/{slug}/{key}/state", {"active": active, "revision": desk.version("categories" if slug == "categories" else "products", key)}, expect=200)


# ---- M19 Master data -------------------------------------------------------------------------

def test_uat_a15_routine_call_in_a_paused_market(desk):
    """A15 · A routine call for a paused market keeps its ticket and goes to the lead chosen for the pause."""
    pause_uk(desk)
    ticket = contact(desk)
    kept = stored(desk, ticket)
    assert kept["customerId"] == MAYA and kept["ownerId"] == "U5" and len(page(desk.person("U2"), ticket)["questions"]) == 1
    referral = page(desk.person("U2"), ticket)["referral"]
    assert referral["archived"] and "Divya" in str(referral["items"]) and "Ramesh" in str(referral["items"])
    assert ticket in str(desk.person("U5").get("/tickets", owner="U5", q=ticket)["rows"])
    urgent_beside_routine(desk)


def test_uat_a16_archived_capacity(desk):
    """A16 · Archiving "8 litres" removes it from the free list, while the 8-litre product still brings its own fixed capacity.

    On screen: the capacity box is filled in and locked once the product is chosen.
    """
    boss, rithika = desk.person("U1"), desk.person("U2")
    eight = next(r for r in rows(boss, "query-filters").values() if r["name"] == "8 litres")
    assert "8 litres" in rithika.get("/intake/" + MAYA)["choices"]["capacities"]
    boss.call("PUT", f"/masters/query-filters/{eight['id']}/state", {"active": False, "revision": eight["revision"]}, expect=200)
    offer = rithika.get("/intake/" + MAYA)["choices"]
    assert "8 litres" not in offer["capacities"] and next(p for p in offer["products"] if p["id"] == "SKU-1")["capacity"] == "8 litres"
    ticket = contact(desk, productId="SKU-1", capacity="8 litres")
    assert (stored(desk, ticket)["productId"], stored(desk, ticket)["capacity"]) == ("SKU-1", "8 litres")
    rithika.refused("/contacts", body(desk, capacity="8 litres"), 422)
    pause_uk(desk)
    urgent_beside_routine(desk)


def test_uat_a17_staffed_minutes_over_a_weekend(desk):
    """A17 · Thirty staffed minutes that start on Friday at 17:55 IST end on Monday at 09:25 IST."""
    friday = "2026-12-25T12:25:00.000Z"
    desk.at(friday)
    pause_uk(desk, "Weekdays 09:00 to 18:00 IST")
    urgent_beside_routine(desk, now=friday, received="2026-12-25T17:55", routine_due="2026-12-28T09:25:00+05:30")


def test_uat_a20_paused_market_swallowed_fragments(desk):
    """A20 · In a paused market a child being ill reaches the lead and the backup at once, not after the routine half hour."""
    pause_uk(desk)
    urgent, _ = urgent_beside_routine(desk)
    assert stored(desk, urgent)["channel"] == "Call" and page(desk.person("U2"), urgent)["questions"][0]["done"]


def test_uat_a21_paused_market_sick_after_use(desk):
    """A21 · "I became sick" is urgent as well: due now and High, while the routine call beside it keeps thirty minutes."""
    pause_uk(desk)
    urgent, _ = urgent_beside_routine(desk, "I became sick after using this cartridge.")
    assert stored(desk, urgent)["channel"] == "Call" and page(desk.person("U2"), urgent)["questions"][0]["done"]


def test_uat_a22_paused_market_french_chat(desk):
    """A22 · A French chat about vomiting and fever is recognised as urgent and routed at once to the lead and the backup."""
    pause_uk(desk)
    urgent, _ = urgent_beside_routine(desk, "Je vomis depuis ce matin et mon enfant a de la fièvre.", channelId="QUE-2")
    assert stored(desk, urgent)["channel"] == "Chat" and page(desk.person("U2"), urgent)["questions"][0]["done"]


# ---- M20 Category Management -----------------------------------------------------------------

def test_uat_a11_archived_parent(desk):
    """A11 · An archived main category takes no new child. Restored, it does, and the child shows the full path.

    On screen: the archived row has no Add child button.
    """
    boss, rithika = desk.person("U1"), desk.person("U2")
    widget = {"name": "Widget", "queryTypeId": "QUE-2", "child": True, "parentId": "MAIN-7"}
    offered = lambda: {c["id"] for c in rithika.get("/intake/" + MAYA)["choices"]["categories"]}  # noqa: E731
    switch(desk, "categories", "MAIN-7", False)
    assert not rows(boss, "categories")["MAIN-7"]["usable"] and not {"MAIN-7", SIZES} & offered()
    boss.refused("/masters/categories", widget, 422)
    assert "Widget" not in [r["name"] for r in rows(boss, "categories").values()]
    switch(desk, "categories", "MAIN-7", True)
    made = boss.post("/masters/categories", widget)["id"]
    row = rows(boss, "categories")[made]
    assert (row["path"], row["parentId"]) == ("Enquiry > Product > Widget", "MAIN-7") and {"MAIN-7", SIZES, made} <= offered()
    ticket = contact(desk, made, "Answered")
    assert "Archive it instead" in delete(desk, "categories", made, 422)
    switch(desk, "categories", made, False)
    assert made in rows(boss, "categories") and made not in offered() and stored(desk, ticket)["categoryId"] == made


def test_uat_qa20_unused_child_then_unused_group(desk):
    """QA20 · Deleting one unused child keeps its group, deleting the group takes its children, and Available sizes stays."""
    boss = desk.person("U1")
    group = boss.post("/masters/categories", {"name": "QA20 unlinked group", "queryTypeId": "QUE-2"})["id"]
    add = lambda name: boss.post("/masters/categories", {"name": name, "queryTypeId": "QUE-2", "child": True, "parentId": group})["id"]  # noqa: E731
    single = add("QA20 single")
    delete(desk, "categories", single)
    assert single not in rows(boss, "categories") and rows(boss, "categories")[group]["usable"]
    cascading = add("QA20 cascading")
    delete(desk, "categories", group)
    left = rows(boss, "categories")
    assert not {group, single, cascading} & set(left) and left[SIZES]["name"] == "Available sizes" and left[SIZES]["usable"]
    # Once a ticket uses a child, neither the child nor its group can be deleted, only archived.
    group = boss.post("/masters/categories", {"name": "QA20 used group", "queryTypeId": "QUE-2"})["id"]
    used = add("QA20 used")
    contact(desk, used, "Answered", mainCategoryId=group, questions=[{**body(desk, [(used, "Answered")])["questions"][0], "mainCategoryId": group}])
    for key in (used, group):
        assert "Archive it instead" in delete(desk, "categories", key, 422)
    switch(desk, "categories", group, False)
    assert {used, group} <= set(rows(boss, "categories"))


# ---- M21 Product Management ------------------------------------------------------------------

def test_uat_a12_article_keeps_its_scope(desk):
    """A12 · A product and a category named by a published article cannot be deleted, and a new title keeps both exact links."""
    boss = desk.person("U1")
    item = product(desk, name="Base limited", sku="TEST-A3")
    group = boss.post("/masters/categories", {"name": "Base specific", "queryTypeId": "QUE-2"})["id"]
    article = write(boss, title="Base option only", body="Synthetic test article for this one model.", productId=item, categoryId=group)["id"]
    publish(boss, article)
    for slug, key in (("products", item), ("categories", group)):
        assert "Archive it instead" in delete(desk, slug, key, 422)
    shown = boss.get(ARTICLE + article + "/form")
    assert (shown["productId"], shown["categoryId"]) == (item, group)
    write(boss, article, title="Updated title only")
    publish(boss, article)
    kept = desk.one("SELECT data FROM knowledge_articles WHERE id=:i", i=article)["data"]
    for version in (kept, kept["publishedSnapshot"]):
        assert (version["title"], version["productId"], version["categoryId"]) == ("Updated title only", item, group)
    for slug, key in (("products", item), ("categories", group)):
        assert "Archive it instead" in delete(desk, slug, key, 422)


def test_uat_a14_renamed_product(desk):
    """A14 · A call keeps the product name, SKU and capacity of that day. The new name is shown separately as the current label."""
    boss = desk.person("U1")
    item = product(desk, name="Super capacity", sku="TEST-A3")
    ticket = contact(desk, status="Answered", productId=item, capacity="12 litres")
    boss.call("PUT", f"/masters/products/{item}", {"name": "Different name", "sku": "TEST-Z3", "brand": BRAND, "capacity": "8 litres", "revision": desk.version("products", item)}, expect=200)
    kept = stored(desk, ticket)
    assert (kept["product"], kept["sku"], kept["capacity"], kept["productId"]) == ("Super capacity", "TEST-A3", "12 litres", item)
    line = {name: next(r for r in csv_rows(fetch(desk, dataset(desk, name))) if r["ticket_id"] == ticket) for name in ("Tickets", "Questions")}
    assert (line["Tickets"]["product"], line["Tickets"]["sku"], line["Tickets"]["capacity"]) == ("Super capacity", "TEST-A3", "12 litres")
    assert "Super capacity" in line["Questions"]["recorded_product_names"] and "Different name" in line["Questions"]["product_names"]
    assert "Different name" not in line["Questions"]["recorded_product_names"] and "Super capacity" not in line["Questions"]["product_names"]
    assert (rows(boss, "products")[item]["name"], rows(boss, "products")[item]["sku"]) == ("Different name", "TEST-Z3")
    assert "Archive it instead" in delete(desk, "products", item, 422)


def test_uat_qa21_product_in_new_query(desk):
    """QA21 · In New Query a product is offered after it is made, gone while archived, back when restored and gone once deleted."""
    offered = lambda: item in {p["id"] for p in desk.person("U2").get("/intake/" + MAYA)["choices"]["products"]}  # noqa: E731
    item = product(desk, name="QA21 sample", sku="QA21-TRIAL")
    seen = [offered()]
    for step in (lambda: switch(desk, "products", item, False), lambda: switch(desk, "products", item, True), lambda: delete(desk, "products", item)):
        step()
        seen.append(offered())
    assert seen == [True, False, True, False]
    assert "Archive it instead" in delete(desk, "products", "SKU-1", 422)


# ---- M22 User Management ---------------------------------------------------------------------

def test_uat_a05_search_by_role(desk):
    """A05 · Searching for CS Executive lists exactly the people shown with that role, four in the first data."""
    boss = desk.person("U1")
    shown = [u["id"] for u in boss.get("/admin/users")["users"] if "CS Executive" in u["roleNames"]]
    assert [u["id"] for u in boss.get("/admin/users", q="CS Executive")["users"]] == shown and len(shown) == 4
    assert sorted(shown) == sorted(r["user_id"] for r in desk.rows("SELECT user_id FROM user_roles WHERE role_id='cs' AND valid_to IS NULL"))
    delegate_stays_within_limits(desk)


def test_uat_a06_search_by_email(desk):
    """A06 · A full email address finds only that person."""
    found = desk.person("U1").get("/admin/users", q="rithika.demo@example.com")["users"]
    assert [(u["id"], u["email"]) for u in found] == [("U2", "rithika.demo@example.com")]
    delegate_stays_within_limits(desk)


def test_uat_a07_delegate_appoints_finance(desk):
    """A07 · A delegate for France cannot give anyone the Finance role. That is for the Super Admin, and the attempt is on record."""
    person, _ = delegate(desk)
    peer = {**NEW, "email": "peer@example.com", "roles": ["finance"]}
    assert "Super Admin" in person.refused("/admin/users", peer, 403)
    assert desk.rows("SELECT 1 FROM users WHERE email='peer@example.com'") == []
    last = desk.rows("SELECT data FROM admin_log ORDER BY seq DESC LIMIT 1")[0]["data"]
    assert last["actorId"] == person.id and last["text"].startswith("Blocked")
    assert desk.person("U1").post("/admin/users", peer)["id"]  # the same appointment is open to the Super Admin


def test_uat_a10_permission_swap_is_audited(desk):
    """A10 · Swapping work for export on a role records who did it, which role, both sets, the difference and the time."""
    boss = desk.person("U1")
    role = boss.post("/admin/roles", {"name": "Limited", "grants": ["read", "work"]})["id"]
    boss.call("PUT", f"/admin/roles/{role}", {"name": "Limited", "grants": ["read", "export"], "revision": desk.version("roles", role)}, expect=200)
    row = boss.get("/admin/activity")["rows"][0]
    assert (row["actorId"], ms(row["at"])) == ("U1", ms(ANCHOR)) and role in row["text"]
    assert (sorted(row["before"]["grants"]), sorted(row["after"]["grants"])) == (["read", "work"], ["export", "read"])
    assert "Added permissions" in row["text"] and "Removed permissions" in row["text"]
    held = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == role)
    assert sorted(held["grants"]) == ["export", "read"]
    delegate_stays_within_limits(desk)


# ---- M23 User Profile Requests ---------------------------------------------------------------

def test_uat_a08_completed_reset_is_final(desk):
    """A08 · A verified reset stays exactly as decided while the account is switched off and on, and a new request is checked on its own."""
    staff = desk.person("U1").post("/admin/users", NEW)["id"]
    first = ask_reset(desk, staff)
    assert verify(desk, first)["status"].startswith("Verified")
    decided, audits = reset_record(desk, first), "SELECT count(*) n FROM admin_log WHERE data->>'text' LIKE :t"
    assert decided["reviewHistory"][-1]["actorId"] == "U1" and desk.one(audits, t=first + ":%")["n"] == 1
    for status in ("Inactive", "Active"):
        set_status(desk, staff, status)
        assert verify(desk, first)["changed"] is False and reset_record(desk, first) == decided
    second = ask_reset(desk, staff)
    assert second != first and verify(desk, second)["status"].startswith("Verified")
    assert reset_record(desk, first) == decided and desk.one(audits, t=first + ":%")["n"] == 1 and desk.one(audits, t=second + ":%")["n"] == 1


def test_uat_a09_pending_reset_after_inactivity(desk):
    """A09 · A reset left waiting while the account was inactive cannot be verified later. The person must ask again."""
    staff = desk.person("U1").post("/admin/users", NEW)["id"]
    done = ask_reset(desk, staff)
    verify(desk, done)
    decided, waiting = reset_record(desk, done), ask_reset(desk, staff)
    set_status(desk, staff, "Inactive")
    assert verify(desk, done)["changed"] is False
    set_status(desk, staff, "Active")
    refused = verify(desk, waiting)
    stopped = reset_record(desk, waiting)
    assert "submit a fresh request" in refused["message"] and stopped["status"] == "Reviewed — fresh request required"
    fresh = ask_reset(desk, staff)
    assert verify(desk, fresh)["status"].startswith("Verified")
    assert reset_record(desk, done) == decided and reset_record(desk, waiting) == stopped


# ---- M24 Profile & Security ------------------------------------------------------------------

def cannot_decide(desk, person):
    """A real decision, with a valid form taken from the right manager, is still refused."""
    waiting = exception(desk, ready(desk))["id"]
    person.refused(f"/requests/{waiting}/decision", decision(desk.person("U4"), waiting), 403)
    assert desk.one("SELECT data FROM service_requests WHERE id=:i", i=waiting)["data"]["status"] == "Pending decision"


def test_uat_a03_developer_with_cs_duties(desk):
    """A03 · A developer who also gets CS duties for France sees both sets of permissions and no right to approve service requests."""
    alone = set(desk.person("U-DEVELOPER").get("/me")["grants"])
    desk.person("U1").call("PUT", "/admin/users/U-DEVELOPER", form(desk, "U-DEVELOPER", roles=["cs", "developer"], scope="France"), expect=200)
    person = desk.person("U-DEVELOPER", fresh=True)
    me, cs = person.get("/me"), set(desk.person("U3").get("/me")["grants"])
    assert set(me["grants"]) == alone | cs and {"work", "read", "developerTools"} <= set(me["grants"]) and me["scope"] == "France"
    assert not any(me["serviceApprover"].values())
    assert {"new", "developer-tools"} <= {n["page"] for n in me["navigation"]} and person.get("/developer")
    cannot_decide(desk, person)


def test_uat_a04_work_needs_read(desk):
    """A04 · A role that may work on tickets but not read them is refused. With both, the person sees the real permissions and can record a query.

    On screen: the permission list in Profile & Security.
    """
    boss = desk.person("U1")
    assert "also select Read" in boss.refused("/admin/roles", {"name": "Limited", "grants": ["work"]}, 422)
    assert "Limited" not in [r["name"] for r in boss.get("/admin/roles")["roles"]]
    role = boss.post("/admin/roles", {"name": "Limited", "grants": ["read", "work"]})["id"]
    staff = desk.person(boss.post("/admin/users", {**NEW, "roles": [role]})["id"])
    me = staff.get("/me")
    assert sorted(me["grants"]) == ["read", "work"] and "new" in {n["page"] for n in me["navigation"]} and not any(me["serviceApprover"].values())
    customer = staff.post("/customers", {"name": "Camille Sample", "phone": "+33 6 31 25 07 93", "country": "France"})["id"]
    assert staff.get("/intake/" + customer)["allowed"]
    entry = body(desk, [(SIZES, "Answered")], customer=customer)
    assert stored(desk, staff.post("/contacts", entry)["id"])["customerId"] == customer
    # The same service role beside a technical one, in the market of the request, still approves nothing.
    both = desk.person(boss.post("/admin/users", {**NEW, "email": "both@example.com", "scope": "United Kingdom", "roles": [role, "developer"]})["id"])
    assert not any(both.get("/me")["serviceApprover"].values())
    cannot_decide(desk, both)
