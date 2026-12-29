"""M19 Master data, M20 Category Management, M21 Product Management."""
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text as sql

from phoenix.domain import catalog, markets
from phoenix.domain.config import BRAND

LOG = "db.adminLog.unshift({at:now,actorId:user.id,actor:user.name,text:%s});"
# portal.js submit handlers on the reference modules.
CATEGORY = """const n=db.categoryNodes.find(x=>x.id===input.id),child=n?!!n.parentId:input.child,queryId=n?.queryTypeId||input.queryTypeId,p=child?db.categoryNodes.find(x=>x.id===input.parentId):null,name=input.name.trim().replace(/\\s+/g,' ');
if(!name)throw Error('Enter a category name.');if(/[<>]/.test(name))throw Error('Use the name only. The portal builds the parent–child path.');if(!db.masters['Query Types'].some(t=>t.id===queryId&&t.active))throw Error('Select an active query type.');
if(child)assertChildParent(db,input.parentId,queryId,n?.parentId);if(db.categoryNodes.some(x=>!x.deleted&&x.id!==input.id&&x.queryTypeId===queryId&&x.parentId===(p?.id||null)&&x.name.toLowerCase()===name.toLowerCase()))throw Error('A category with this name already exists at this level.');
if(n){n.name=name;n.parentId=p?.id||null;}else db.categoryNodes.push({id:'CAT-'+(++db.next),name,queryTypeId:queryId,parentId:p?.id||null,active:true,deleted:false});syncCategories(db);""" + LOG % "(n?'Updated ':'Created ')+(child?'child':'main')+' category: '+name" + "return db.masters.Categories;"
CATEGORY_TOGGLE = "const n=db.categoryNodes.find(x=>x.id===input);if(!n.active&&n.parentId&&!usableCategory(db,db.categoryNodes.find(x=>x.id===n.parentId)))throw Error('Restore the main category first.');n.active=!n.active;syncCategories(db);" + LOG % "(n.active?'Restored ':'Archived ')+categoryPath(db,n)" + "return db.masters.Categories;"
CATEGORY_DELETE = "if(categoryUsage(db,input))throw Error('A ticket or knowledge article uses this category. Archive it instead.');const ids=descendants(db,input);db.categoryNodes.filter(n=>ids.includes(n.id)).forEach(n=>{n.active=false;n.deleted=true;});syncCategories(db);" + LOG % "'Deleted unused category tree: '+input" + "return db.masters.Categories;"
PRODUCT = """const p=db.masters.Products.find(p=>p.id===input.id);if(!capacityChoices(db,p?.capacity).includes(input.capacity))throw Error('Choose an approved capacity or keep the existing capacity.');if(input.brand!==BRAND)throw Error('Choose the Phoenix brand.');
const name=input.name.trim().replace(/\\s+/g,' '),sku=input.sku.trim().toUpperCase();if(!name)throw Error('Enter a product name.');if(!sku)throw Error('Enter a SKU.');if(db.masters.Products.some(x=>!x.deleted&&x.id!==input.id&&x.sku.toUpperCase()===sku))throw Error('This SKU already exists. Use a unique product code.');
const data={name,sku,brand:input.brand,capacity:input.capacity==='Not applicable'?'':input.capacity};if(p)Object.assign(p,data);else db.masters.Products.push({...data,id:'PROD-'+(++db.next),active:true,deleted:false});""" + LOG % "(p?'Updated':'Created')+' product '+sku+' · '+name" + "return true;"
MASTER = """const [m,id,raw]=input,rows=db.masters[m],r=rows.find(x=>x.id===id);assertMasterEditable(m);const name=raw.trim().normalize('NFKC').replace(/\\s+/g,' ');if(!name)throw Error('Enter a meaningful display name.');
if(rows.some(x=>x.id!==id&&x.name.trim().normalize('NFKC').replace(/\\s+/g,' ').toLowerCase()===name.toLowerCase()))throw Error('A record with this name already exists.');if(r)renameMaster(db,m,r,name);else rows.push({id:'M-'+(++db.next),name,active:true});syncCategories(db);""" + LOG % "m+': '+name+' saved'" + "return db.masters.Categories;"


def category(pair, node_id=None, **v):
    v = {"id": node_id, "name": "", "queryTypeId": "QUE-2", "child": False, "parentId": None, **v}
    return pair.step(CATEGORY, lambda ws, u, i: catalog.save_category(ws, u, node_id, v) and catalog.category_choices(ws), input=v)


def toggle(pair, node_id):
    return pair.step(CATEGORY_TOGGLE, lambda ws, u, i: catalog.set_category_active(ws, u, i, not ws.category_nodes.get(i)["active"]) and catalog.category_choices(ws), input=node_id)


def test_category_changes_match_the_reference(pair):
    pair.acting("U1")
    category(pair, name="Temporary  parent")
    parent = pair.state["categoryNodes"][-1]["id"]
    for name in ("First", "Second"):
        category(pair, name=name, child=True, parentId=parent)
    child = pair.state["categoryNodes"][-1]["id"]
    assert "already exists" in category(pair, name="first", child=True, parentId=parent)
    assert "active main category" in category(pair, name="Nested", child=True, parentId=child)
    assert "active main category" in category(pair, name="Wrong type", child=True, parentId=parent, queryTypeId="QUE-1")
    assert "name only" in category(pair, name="<b>x")
    toggle(pair, parent)
    assert "active main category" in category(pair, name="Third", child=True, parentId=parent)
    category(pair, child, name="Second renamed", child=True, parentId=parent)
    toggle(pair, child)
    assert "Restore the main category" in toggle(pair, child)
    toggle(pair, parent)
    toggle(pair, child)
    category(pair, child, name="Moved", child=True, parentId="MAIN-7")
    pair.step(CATEGORY_DELETE, lambda ws, u, i: catalog.remove_category_tree(ws, u, i, delete=True) or catalog.category_choices(ws), input=parent)
    assert "Archive it instead" in pair.step(CATEGORY_DELETE, lambda ws, u, i: catalog.remove_category_tree(ws, u, i, delete=True), input="MAIN-7")
    pair.step("(db.categoryNodes.map(n=>categoryReferences(db,n.id)))", lambda ws, u, i: [catalog.CategoryUsage(ws).of(n["id"]) for n in ws.category_nodes])


def test_product_changes_match_the_reference(pair):
    pair.acting("U1")
    save = lambda i=None, **v: pair.step(PRODUCT, lambda ws, u, g: bool(catalog.save_product(ws, u, i, g)), input={"id": i, "name": "Super  capacity", "sku": "test-a3", "brand": BRAND, "capacity": "12 litres", **v})  # noqa: E731
    save()
    created = pair.state["masters"]["Products"][-1]["id"]
    assert "already exists" in save(sku="TEST-A3 ")
    assert "Phoenix brand" in save(sku="B", brand="RAMA")
    assert "approved capacity" in save(sku="B", capacity="99 litres")
    save(created, name="Different name", sku="TEST-Z3", capacity="8 litres")
    pair.step("(db.masters.Products.map(p=>productInUse(db,p.id)))", lambda ws, u, i: [bool(catalog.product_references(ws, p["id"])["total"]) for p in ws.products])


def test_master_renames_match_the_reference(pair):
    pair.acting("U1")
    save = lambda *v: pair.step(MASTER, lambda ws, u, i: catalog.save_master(ws, u, *i) and catalog.category_choices(ws), input=list(v))  # noqa: E731
    save("Query Channels", "QUE-1", "Service mail")
    save("Query Channels", None, "Email")
    save("Query Channels", "QUE-1", "Post")
    save("Query Filters", next(f["id"] for f in pair.state["masters"]["Query Filters"] if f["name"] == "8 litres"), "8 L")
    save("Query Types", "QUE-2", "Question")
    assert "already exists" in save("Query Channels", None, " post ")
    assert "linked to store routing" in save("Countries", "COUNTRY-V7-0", "UK")
    assert "lifecycle states are fixed" in save("Query Statuses", None, "Parked")


def test_market_pause_route_change_and_restore_match_the_reference(pair):
    route = lambda c, **o: pair.step("(setMarket(db,input[0],user,input[1],now))", lambda ws, u, i: markets.set_market(ws, u, c, restore=o.get("restore", False), lead_id=o.get("leadId"), backup_id=o.get("backupId"), shift=o.get("shift")), input=[c, o])  # noqa: E731
    uk = "COUNTRY-V7-0"
    good = {"leadId": "U5", "backupId": "U4", "shift": "Weekdays 09:00 to 18:00 IST"}
    pair.acting("U5")
    assert "Super Admin must set" in route(uk, **good)
    pair.acting("U1")
    for bad in ({"backupId": "U5"}, {"leadId": "U2"}, {"shift": "Nights"}):
        assert "different active" in route(uk, **{**good, **bad})
    route(uk, **good)
    route(uk, **{**good, "leadId": "U1"})
    route(uk, restore=True)
    assert "already active" in route(uk, restore=True)


@pytest.mark.parametrize("received", ["2026-12-25T12:25:00.000Z", "2026-12-25T12:29:59.000Z", "2026-12-26T06:00:00.000Z", "2026-12-28T03:00:00.000Z", "2026-12-28T03:30:00.000Z", "2026-12-28T12:30:00.000Z", "2026-12-31T20:00:00.000Z"])
def test_staffed_deadline_matches_the_reference(pair, received):  # A17
    for shift in markets.SHIFTS:
        due = pair.step("(staffedDue(input[0],input[1]))", lambda ws, u, i: markets.staffed_due(*i), input=[received, shift], state=False)
        if received.startswith("2026-12-25T12:25") and shift != "Continuous":
            assert due == "2026-12-28T03:55:00.000Z"  # Monday 09:25 IST


def tree(desk, node_id):
    """What the deletion dialog would have been showing."""
    return next(r["stamp"] for r in desk.person("U1").get("/masters/categories")["rows"] if r["id"] == node_id)


# API -------------------------------------------------------------------------------------

@pytest.mark.parametrize("user_id", ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_roles_read_or_change_master_data_as_granted(desk, user_id):
    person = desk.person(user_id)
    held = person.get("/me")["grants"]
    assert person.call("GET", "/masters/categories").status_code == (200 if {"read", "masters"} & set(held) else 403)
    writes = [("POST", "/masters/query-channels", {"name": "Letter"}), ("PUT", "/masters/query-channels/QUE-1/state", {"active": False, "revision": desk.version("masters", "QUE-1", "Query Channels")}), ("POST", "/masters/categories", {"name": "X", "queryTypeId": "QUE-2"}),
              ("PUT", "/masters/categories/MAIN-7/state", {"active": False, "revision": desk.version("categories", "MAIN-7")}), ("DELETE", "/masters/categories/MAIN-7?stamp=" + tree(desk, "MAIN-7"), None), ("PUT", "/masters/products/SKU-1/state", {"active": False, "revision": desk.version("products", "SKU-1")}), ("DELETE", f"/masters/products/SKU-1?revision={desk.version('products', 'SKU-1')}", None)]
    if "masters" not in held:
        for method, path, body in writes:
            person.refused(path, body, 403, method)
        assert desk.one("SELECT (SELECT max(row_version) FROM masters)+(SELECT max(row_version) FROM categories)+(SELECT max(row_version) FROM products) AS v")["v"] == 3
    if "super" not in [r["id"] for r in person.get("/me")["roles"]]:
        person.refused("/masters/countries/COUNTRY-V7-0/route", {"leadId": "U5", "backupId": "U4", "shift": "Continuous", "revision": desk.version("masters", "COUNTRY-V7-0")}, 403, "PUT")


def rows(person, slug, **q):
    return {r["id"]: r for r in person.get("/masters/" + slug, **q)["rows"]}


def test_archived_parent_blocks_new_children_until_restored(desk):  # A11
    boss = desk.person("U1")
    boss.call("PUT", "/masters/categories/MAIN-7/state", {"active": False, "revision": desk.version("categories", "MAIN-7")}, expect=200)
    listed = rows(boss, "categories")
    assert not listed["MAIN-7"]["usable"] and "Parent archived" in {r["state"] for r in listed.values() if r["parentId"] == "MAIN-7"}
    widget = {"name": "Widget", "queryTypeId": "QUE-2", "child": True, "parentId": "MAIN-7"}
    boss.refused("/masters/categories", widget, 422)
    boss.call("PUT", "/masters/categories/MAIN-7/state", {"active": True, "revision": desk.version("categories", "MAIN-7")}, expect=200)
    made = boss.post("/masters/categories", widget)["id"]
    assert rows(boss, "categories")[made]["path"] == "Enquiry > Product > Widget" and rows(boss, "categories")[made]["parentId"] == "MAIN-7"


def test_unused_child_then_unused_tree_are_deleted_and_used_ones_kept(desk):  # QA20
    boss = desk.person("U1")
    parent = boss.post("/masters/categories", {"name": "QA20 unlinked group", "queryTypeId": "QUE-2"})["id"]
    add = lambda n: boss.post("/masters/categories", {"name": n, "queryTypeId": "QUE-2", "child": True, "parentId": parent})["id"]  # noqa: E731
    single = add("QA20 single")
    boss.call("DELETE", f"/masters/categories/{single}?stamp={tree(desk, single)}", expect=200)
    assert parent in rows(boss, "categories") and single not in rows(boss, "categories")
    cascading = add("QA20 cascading")
    boss.call("DELETE", f"/masters/categories/{parent}?stamp={tree(desk, parent)}", expect=200)
    left = rows(boss, "categories")
    assert parent not in left and cascading not in left and any(r["name"] == "Available sizes" and r["usable"] for r in left.values())
    assert "Archive it instead" in boss.refused("/masters/categories/MAIN-7?stamp=" + tree(desk, "MAIN-7"), None, 422, "DELETE")


def test_product_lifecycle_and_mixed_case_sku(desk):  # QA21, A16
    boss = desk.person("U1")
    form = {"name": "QA21 sample", "sku": "qa21-Trial", "brand": BRAND, "capacity": "12 litres"}
    made = boss.post("/masters/products", form)["id"]
    assert rows(boss, "products")[made]["sku"] == "QA21-TRIAL"
    boss.refused("/masters/products", {**form, "sku": "QA21-TRIAL"}, 422)
    for active in (False, True):
        boss.call("PUT", f"/masters/products/{made}/state", {"active": active, "revision": desk.version("products", made)}, expect=200)
        assert rows(boss, "products")[made]["active"] is active
    boss.call("DELETE", f"/masters/products/{made}?revision={desk.version('products', made)}", expect=200)
    assert made not in rows(boss, "products")
    assert "Archive it instead" in boss.refused(f"/masters/products/SKU-1?revision={desk.version('products', 'SKU-1')}", None, 422, "DELETE")
    eight = next(r for r in rows(boss, "query-filters").values() if r["name"] == "8 litres")
    boss.call("PUT", f"/masters/query-filters/{eight['id']}/state", {"active": False, "revision": eight["revision"]}, expect=200)
    assert "8 litres" not in boss.get("/masters/products")["capacities"]
    boss.refused("/masters/products", {**form, "capacity": "8 litres"}, 422)
    keep = rows(boss, "products")["SKU-1"]
    boss.call("PUT", "/masters/products/SKU-1", {"name": keep["name"], "sku": keep["sku"], "brand": BRAND, "capacity": "8 litres", "revision": keep["revision"]}, expect=200)


def test_two_people_cannot_create_the_same_sku_at_once(desk):
    boss = desk.person("U1")
    form = {"name": "Twin", "sku": "TWIN", "brand": BRAND, "capacity": "Not applicable"}
    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(lambda _: boss.call("POST", "/masters/products", form).status_code, range(4)))
    assert codes.count(200) == 1 and desk.one("SELECT count(*) AS n FROM products WHERE sku='TWIN'")["n"] == 1


def test_deleting_a_category_races_with_new_use_safely(desk):
    """Either the ticket keeps its category or the deletion is refused; never both."""
    from phoenix.commands import command
    from phoenix.errors import Refused
    boss = desk.person("U1")
    for n in range(4):
        made = boss.post("/masters/categories", {"name": f"Race {n}", "queryTypeId": "QUE-2"})["id"]

        def use(ctx):
            node = ctx.ws.category_nodes.get(made)
            if not catalog.usable_category(ctx.ws, node):
                raise Refused("Category removed")
            ctx.ws.tickets.get("DEMO-104")["categoryId"] = made

        shown = tree(desk, made)

        def attempt(kind):
            if kind == "delete":
                return boss.call("DELETE", f"/masters/categories/{made}?stamp={shown}").status_code == 200
            try:
                return bool(command("test.use", None, {}, use))
            except Refused:
                return False
        with ThreadPoolExecutor(2) as pool:
            done = list(pool.map(attempt, ["delete", "use"]))
        assert done.count(True) == 1, done


def test_stale_edit_is_refused_and_history_label_survives_rename(desk):
    boss = desk.person("U1")
    before = rows(boss, "query-channels")["QUE-1"]
    boss.call("PUT", "/masters/query-channels/QUE-1", {"name": "Service mail", "revision": before["revision"]}, expect=200)
    assert "changed while" in boss.refused("/masters/query-channels/QUE-1", {"name": "Other", "revision": before["revision"]}, 409, "PUT")
    assert rows(boss, "query-channels")["QUE-1"]["aliases"] == ["Email"]
    assert desk.one("SELECT data->>'channel' AS c FROM tickets WHERE id='DEMO-104'")["c"] == "Email"
    boss.refused("/masters/query-statuses", {"name": "Parked"}, 422)


def test_paused_market_protects_its_reviewers(desk):
    boss = desk.person("U1")
    boss.call("PUT", "/masters/countries/COUNTRY-V7-0/route", {"leadId": "U5", "backupId": "U4", "shift": "Continuous", "revision": desk.version("masters", "COUNTRY-V7-0")}, expect=200)
    user = next(u for u in boss.get("/admin/users")["users"] if u["id"] == "U4")
    body = {**{k: user[k] for k in ("name", "email", "status", "roles", "revision")}, "scope": "France"}
    with desk.engine.begin() as conn:  # no open work, so only the market rule applies
        conn.execute(sql("UPDATE tasks SET data=jsonb_set(data,'{status}','\"completed\"') WHERE owner_id='U4'"))
        conn.execute(sql("UPDATE tickets SET data=jsonb_set(data,'{status}','\"Closed\"') WHERE owner_id='U4' OR worker_id='U4'"))
    assert "archived-market lead or backup" in boss.refused("/admin/users/U4", body, 422, "PUT")
    boss.post("/masters/countries/COUNTRY-V7-0/restore", {"revision": desk.version("masters", "COUNTRY-V7-0")})
    boss.call("PUT", "/admin/users/U4", body, expect=200)
