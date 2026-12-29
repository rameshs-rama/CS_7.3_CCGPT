"""M22 User Management, M23 User Profile Requests, M24 Profile & Security."""
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text as sql

from phoenix import settings
from phoenix.domain import admin
from phoenix.domain.config import GRANTS
from phoenix.seed import LOCAL_PASSWORD

# portal.js:842-845 submit handlers, run on the reference modules.
SAVE_USER = """const id=input.id,u=db.users.find(x=>x.id===id),v={...input.v};let roles=db.roles.map(r=>r.id).filter(r=>input.roles.includes(r));
if(!roles.length)throw Error('Assign at least one role.');
if(db.users.some(x=>x.id!==id&&x.email.toLowerCase()===v.email.toLowerCase()))throw Error('This work email already belongs to a user.');
if(u?.roles.includes('super')&&(!roles.includes('super')||v.status!=='Active')&&!db.users.some(x=>x.id!==id&&x.roles.includes('super')&&x.status==='Active'))throw Error('Keep at least one active Super Admin.');
v.scope=effectiveScope({...v,roles});
if(roles.includes('cm')&&['All warehouses','Test environment'].includes(v.scope))throw Error('Choose an operational market or All markets for the Country Manager.');
assertDelegation(db,user,'user',u,{...u,...v,roles},now);assertUserAccessChange(db,u,{...u,...v,roles});
if(u)checkMarketStaff(db,db.users.map(x=>x===u?{...u,...v,roles}:x),db.roles);
if(u){if(u.name!==v.name){db.tickets.forEach(t=>{if(t.ownerId===u.id)t.owner=v.name;if(t.workerId===u.id)t.worker=v.name;});for(const r of [...db.requests,...db.returns,...db.unmatched])if(r.ownerId===u.id)r.owner=v.name;}
 if(normalEmail(u.email)!==normalEmail(v.email)||u.status!==v.status)for(const r of db.resets)if(r.requesterId===u.id&&r.status==='Pending verification'&&!r.invalidatedAt){r.invalidatedAt=now;r.status='Expired';(r.reviewHistory??=[]).push({at:now,actorId:user.id,action:'Account changed',previousStatus:'Pending verification',status:r.status});db.adminLog.unshift({at:now,actorId:user.id,actor:user.name,text:r.id+' expired after an account change. A fresh request is required.'});}
 if(u.scope!==v.scope||u.status!==v.status||String(u.roles)!==String(roles)){u.downloadRevision=(u.downloadRevision||0)+1;u.extraDownloadMarkets=[];}
 Object.assign(u,v,{roles});}else db.users.push({...v,id:'U'+(++db.next),roles});
db.adminLog.unshift({at:now,actorId:user.id,actor:user.name,text:(u?'Updated ':'Created ')+v.name+': '+roles.join(', ')+' · '+v.scope});return true;"""
SAVE_ROLE = """const id=input.id,r=db.roles.find(x=>x.id===id),name=input.name;
if(db.roles.some(x=>x.id!==id&&x.name.toLowerCase()===name.toLowerCase()))throw Error('A role with this name already exists.');
const grants=r?.id==='super'?Object.keys(GRANTS):Object.keys(GRANTS).filter(g=>input.grants.includes(g));
assertDelegation(db,user,'role',r,{name,grants},now);if(r?.id==='cs'&&!grants.includes('read'))throw Error('Shared ticket visibility must remain enabled for CS.');
if(r?.id==='super'&&name!=='Super Admin')throw Error('Keep the built-in Super Admin identity.');
assertRoleAccessChange(db,r,{...r,name,grants});if(r)checkMarketStaff(db,db.users,db.roles.map(x=>x===r?{...r,grants}:x));
const next={...(r||{id:'role-'+(++db.next),builtin:false}),name,grants},log=roleChangeLog(r,next,user,now,GRANTS);
if(r){if(String(r.grants)!==String(next.grants))next.downloadRevision=(r.downloadRevision||0)+1;Object.assign(r,next);}else db.roles.push(next);db.adminLog.unshift(log);return true;"""


def user_step(pair, user_id, roles, **v):
    v = {"name": "New Staff", "email": "new.staff@example.com", "scope": "France", "status": "Active", **v}

    def ours(ws, actor, given):
        admin.save_user(ws, actor, user_id, {**v, "roles": roles})
        for row in ws.admin_log:  # the port also keeps complete before/after values (M22.04)
            if row.get("type") == "Account":
                for extra in ("type", "before", "after"):
                    row.pop(extra)
        return True
    return pair.step(SAVE_USER, ours, input={"id": user_id, "v": v, "roles": roles})


def role_step(pair, role_id, name, grants):
    return pair.step(SAVE_ROLE, lambda ws, u, i: bool(admin.save_role(ws, u, role_id, {"name": name, "grants": grants})), input={"id": role_id, "name": name, "grants": grants})


def seeded(pair, user_id):
    user = next(u for u in pair.state["users"] if u["id"] == user_id)
    return {k: user[k] for k in ("name", "email", "scope", "status")}, user["roles"]


def test_account_administration_matches_the_reference_step_by_step(pair):
    pair.acting("U1")
    assert user_step(pair, None, ["cs"]) is True
    created = pair.state["users"][-1]["id"]
    assert "already belongs" in user_step(pair, None, ["cs"])
    assert "Assign at least one role" in user_step(pair, None, [], email="b@example.com")
    v, roles = seeded(pair, "U2")
    assert user_step(pair, "U2", roles, **{**v, "name": "Rithika K"}) is True
    for change in ({"status": "Inactive"}, {"scope": "France"}):
        assert "open work" in user_step(pair, "U2", roles, **{**v, **change})
    v, roles = seeded(pair, "U1")
    assert "Keep at least one active Super Admin" in user_step(pair, "U1", ["cs"], **v)
    assert "change your own access" in user_step(pair, "U1", roles, **{**v, "email": "me2@example.com"})
    assert "operational market" in user_step(pair, None, ["cm"], email="cm@example.com", scope="All warehouses")
    assert user_step(pair, None, ["head"], email="head@example.com") is True
    assert pair.state["users"][-1]["scope"] == "All markets"
    # Reset requests expire on a status change and never revive (A08, A09).
    pair.acting(created).step("""(()=>{const at=now,id='RESET-'+(++db.next);db.resets.push({id,email:user.email,requesterId:user.id,requestedAt:at,status:'Pending verification'});return true;})()""",
                              lambda ws, u, i: bool(admin.request_reset(ws, u)))
    v, roles = seeded(pair.acting("U1"), created)
    for status in ("Inactive", "Active"):
        assert user_step(pair, created, roles, **{**v, "status": status}) is True
    assert pair.state["resets"][-1]["status"] == "Expired"


def test_role_administration_and_delegates_match_the_reference(pair):
    pair.acting("U1")
    assert "also select Read" in role_step(pair, None, "Limited", ["work"])
    assert role_step(pair, None, "Limited", ["read", "work"]) is True
    limited = pair.state["roles"][-1]["id"]
    assert role_step(pair, limited, "Limited", ["read", "export"]) is True
    log = pair.state["adminLog"][0]
    assert log["before"]["grants"] == ["read", "work"] and log["after"]["grants"] == ["read", "export"]
    assert "already exists" in role_step(pair, None, "limited", ["read"])
    assert "remain enabled for CS" in role_step(pair, "cs", "CS Executive", ["work"])
    assert "Super Admin" in role_step(pair, "super", "Owner", [])
    assert "Hand over" in role_step(pair, "logistics", "Logistics", ["read"])
    assert role_step(pair, None, "Staffing", ["read", "work", "users", "roles"]) is True
    staffing = pair.state["roles"][-1]["id"]
    assert user_step(pair, None, [staffing], name="Delegate", email="delegate@example.com") is True
    delegate = pair.state["users"][-1]["id"]
    assert role_step(pair, None, "Basic", ["read", "work"]) is True
    basic = pair.state["roles"][-1]["id"]
    pair.acting(delegate)
    assert "privileged accounts" in user_step(pair, None, ["finance"], email="peer@example.com")
    assert "beyond your own permissions" in user_step(pair, None, ["cs"], email="peer@example.com")
    assert "within your market scope" in user_step(pair, None, [basic], email="peer@example.com", scope="United Kingdom")
    assert user_step(pair, None, [basic], email="peer@example.com") is True
    assert "protected roles" in role_step(pair, "cs", "CS Executive", ["read"])
    assert "role you hold" in role_step(pair, staffing, "Staffing", ["read"])
    v, roles = seeded(pair, delegate)
    assert "change your own access" in user_step(pair, delegate, [*roles, "super"], **v)


def test_reset_review_matches_the_reference(pair):
    review = "(()=>{const r=db.resets.find(r=>r.id===input),done=resetComplete(r),i=recordResetReview(db,r,user,now);if(!done)db.adminLog.unshift({at:now,actorId:user.id,actor:user.name,text:r.id+': '+r.status});return i;})()"
    issue = """(()=>{const at=now,id='RESET-'+(++db.next);for(const r of db.resets.filter(r=>r.requesterId===user.id&&r.status==='Pending verification')){r.invalidatedAt=at;(r.reviewHistory??=[]).push({at,actorId:user.id,previousStatus:r.status,status:'Expired',action:'Superseded by '+id});r.status='Expired';db.adminLog.unshift({at,actorId:user.id,actor:user.name,text:r.id+' expired on reissue of '+id});}db.resets.push({id,email:user.email,requesterId:user.id,requestedAt:at,status:'Pending verification'});return id;})()"""
    decide = lambda who, ref: pair.acting(who).step(review, lambda ws, u, i: admin.record_reset_review(ws, u, i)[1], input=ref)  # noqa: E731
    first = pair.acting("U2").step(issue, lambda ws, u, i: admin.request_reset(ws, u)["id"])
    second = pair.step(issue, lambda ws, u, i: admin.request_reset(ws, u)["id"])
    assert "fresh request" in decide("U1", first)["message"]
    assert decide("U1", second)["eligible"] is True
    assert decide("U1", second)["final"] is True
    own = pair.acting("U1").step(issue, lambda ws, u, i: admin.request_reset(ws, u)["id"])
    assert "different reviewer" in decide("U1", own)
    assert "permission" in decide("U3", own)
    for row in list(pair.state["resets"]):
        decide("U1", row["id"])


# API ------------------------------------------------------------------------------------

NEW = {"name": "New Staff", "email": "new.staff@example.com", "scope": "France", "status": "Active", "roles": ["cs"]}


def form(desk, user_id, **change):
    row = next(u for u in desk.person("U1").get("/admin/users")["users"] if u["id"] == user_id)
    return {**{k: row[k] for k in ("name", "email", "scope", "status", "roles", "revision")}, **change}


def captured_token(request_id):
    folder = settings.get_settings().var_dir / "mail" / settings.get_settings().mode
    return json.loads((folder / f"{request_id}.json").read_text())["path"].split("#")[1]


@pytest.fixture(autouse=True)
def private_var(tmp_path, monkeypatch):
    monkeypatch.setenv("PHOENIX_VAR_DIR", str(tmp_path))


@pytest.mark.parametrize("user_id,allowed", [("U1", True)] + [(u, False) for u in ("U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER")])
def test_every_seed_role_gets_only_its_administration_screens(desk, user_id, allowed):
    person = desk.person(user_id)
    pages = {n["page"] for n in person.get("/me")["navigation"]}
    held = set(person.get("/me")["grants"])
    checks = {"/admin/users": "users" in held, "/admin/roles": bool({"users", "roles"} & held), "/admin/activity": "users" in held, "/admin/resets": "accounts" in held}
    for path, ok in checks.items():
        assert person.call("GET", path).status_code == (200 if ok else 403), (user_id, path)
    assert ("users" in pages) == checks["/admin/roles"] and ("resets" in pages) == checks["/admin/resets"]
    assert checks["/admin/users"] == allowed
    if not allowed:
        before = desk.one("SELECT count(*) AS n FROM users")
        person.refused("/admin/users", {**NEW, "email": "sneaky@example.com"}, 403)
        person.refused("/admin/roles", {"name": "Mine", "grants": ["read"]}, 403)
        person.refused(f"/admin/users/{user_id}", form(desk, user_id, roles=["super"]), 403, "PUT")
        assert desk.one("SELECT count(*) AS n FROM users") == before
        assert desk.one("SELECT count(*) AS n FROM audit_log WHERE actor_id=:u AND outcome='refused'", u=user_id)["n"] == 3


def test_search_by_role_label_and_email(desk):  # A05, A06
    boss = desk.person("U1")
    everyone = boss.get("/admin/users")["users"]
    assigned = [u["id"] for u in everyone if "CS Executive" in u["roleNames"]]
    assert [u["id"] for u in boss.get("/admin/users", q="CS Executive")["users"]] == assigned and len(assigned) == 4
    assert [u["id"] for u in boss.get("/admin/users", q=" Rithika.DEMO@example.com ")["users"]] == ["U2"]


def test_french_delegate_cannot_appoint_finance(desk):  # A07
    boss = desk.person("U1")
    role = boss.post("/admin/roles", {"name": "French staffing", "grants": ["read", "work", "users"]})["id"]
    delegate = desk.person(boss.post("/admin/users", {**NEW, "roles": [role]})["id"])
    assert "Super Admin" in delegate.refused("/admin/users", {**NEW, "email": "peer@example.com", "roles": ["finance"]}, 403)
    assert not desk.rows("SELECT 1 FROM users WHERE email='peer@example.com'")
    assert desk.rows("SELECT data->>'text' AS t FROM admin_log ORDER BY seq DESC LIMIT 1")[0]["t"].startswith("Blocked user (new) change.")


def test_role_swap_records_actor_ids_and_differences(desk):  # A10
    boss = desk.person("U1")
    role = boss.post("/admin/roles", {"name": "Limited", "grants": ["read", "work"]})["id"]
    boss.call("PUT", f"/admin/roles/{role}", {"name": "Limited", "grants": ["read", "export"], "revision": desk.version("roles", role)}, expect=200)
    row = boss.get("/admin/activity")["rows"][0]
    assert (row["actorId"], row["before"]["grants"], row["after"]["grants"]) == ("U1", ["read", "work"], ["read", "export"]) and role in row["text"] and row["at"]
    assert "Added permissions: " + GRANTS["export"] in row["text"] and "Removed permissions: " + GRANTS["work"] in row["text"]


def test_combined_developer_and_cs_profile_has_no_approval_right(desk):  # A03
    desk.person("U1").call("PUT", "/admin/users/U-DEVELOPER", form(desk, "U-DEVELOPER", roles=["cs", "developer"], scope="France"), expect=200)
    me = desk.person("U-DEVELOPER", fresh=True).get("/me")
    assert {"work", "read", "developerTools"} <= set(me["grants"]) and not any(me["serviceApprover"].values())


def test_work_only_role_is_refused_then_works_with_read(desk):  # A04
    boss = desk.person("U1")
    assert "also select Read" in boss.refused("/admin/roles", {"name": "Limited", "grants": ["work"]}, 422)
    role = boss.post("/admin/roles", {"name": "Limited", "grants": ["read", "work"]})["id"]
    me = desk.person(boss.post("/admin/users", {**NEW, "roles": [role]})["id"]).get("/me")
    assert me["grants"] == ["read", "work"] and "new" in {n["page"] for n in me["navigation"]} and not any(me["serviceApprover"].values())


def test_completed_reset_is_final_and_pending_reset_expires_after_account_change(desk):  # A08, A09
    boss, staff_id = desk.person("U1"), None
    staff_id = boss.post("/admin/users", NEW)["id"]
    first = desk.person(staff_id).post("/me/reset-request")["id"]
    assert boss.post(f"/admin/resets/{first}/review", {"evidence": "Called back"})["status"].startswith("Verified")
    frozen = desk.one("SELECT data FROM reset_requests WHERE id=:i", i=first)
    pending = desk.person(staff_id, fresh=True).post("/me/reset-request")["id"]
    for status in ("Inactive", "Active"):
        boss.call("PUT", f"/admin/users/{staff_id}", form(desk, staff_id, status=status), expect=200)
        assert boss.post(f"/admin/resets/{first}/review")["changed"] is False
    assert desk.one("SELECT data FROM reset_requests WHERE id=:i", i=first) == frozen
    assert "fresh request" in boss.post(f"/admin/resets/{pending}/review")["message"]
    fresh = desk.person(staff_id, fresh=True).post("/me/reset-request")["id"]
    assert boss.post(f"/admin/resets/{fresh}/review")["status"].startswith("Verified") and fresh != first


def test_self_review_is_refused_and_kept_in_history(desk):
    boss = desk.person("U1")
    own = boss.post("/me/reset-request")["id"]
    assert "different reviewer" in boss.refused(f"/admin/resets/{own}/review", {}, 403)
    row = desk.one("SELECT data FROM reset_requests WHERE id=:i", i=own)["data"]
    assert row["status"] == "Pending verification" and [h["action"] for h in row["reviewHistory"]] == ["Self-review refused"]


def test_verified_reset_link_works_once_and_ends_sessions(desk):
    http, boss, staff = TestClient(desk.app), desk.person("U1"), desk.person("U3")
    ref = staff.post("/me/reset-request")["id"]
    reply = boss.post(f"/admin/resets/{ref}/review")
    token = captured_token(ref)
    assert token not in json.dumps(reply) and "No reset email" in reply["delivery"]
    everything = desk.rows("SELECT response::text AS r FROM idempotency_keys UNION ALL SELECT changes::text FROM audit_log UNION ALL SELECT data::text FROM reset_requests UNION ALL SELECT token_hash FROM reset_tokens")
    assert not any(token in (r["r"] or "") for r in everything)
    assert http.post("/v1/session/password", json={"token": token, "password": "short"}).status_code == 422
    assert http.post("/v1/session/password", json={"token": token, "password": "a-longer-password"}).status_code == 200
    assert http.post("/v1/session/password", json={"token": token, "password": "another-password"}).json()["error"]["code"] == "link_invalid"
    assert staff.call("GET", "/me").status_code == 401
    login = lambda p: http.post("/v1/session", json={"email": "brinda.demo@example.com", "password": p}).status_code  # noqa: E731
    assert login(LOCAL_PASSWORD) == 401 and login("a-longer-password") == 200


def test_reset_link_expires_and_dies_with_an_account_change(desk):
    http, boss = TestClient(desk.app), desk.person("U1")
    staff_id = boss.post("/admin/users", NEW)["id"]
    use = lambda t: http.post("/v1/session/password", json={"token": t, "password": "a-longer-password"}).status_code  # noqa: E731
    ref = desk.person(staff_id).post("/me/reset-request")["id"]
    boss.post(f"/admin/resets/{ref}/review")
    boss.call("PUT", f"/admin/users/{staff_id}", form(desk, staff_id, email="moved@example.com"), expect=200)
    assert use(captured_token(ref)) == 422
    ref = desk.person(staff_id, fresh=True).post("/me/reset-request")["id"]
    boss.post(f"/admin/resets/{ref}/review")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE reset_tokens SET expires_at=now()-interval '1 second'"))
    assert use(captured_token(ref)) == 422


def test_invitation_does_not_activate_the_account(desk):
    http, boss = TestClient(desk.app), desk.person("U1")
    staff_id = boss.post("/admin/users", {**NEW, "status": "Invited"})["id"]
    old = captured_token("INVITE-" + staff_id)
    boss.post(f"/admin/users/{staff_id}/invitation")
    assert http.post("/v1/session/password", json={"token": old, "password": "a-longer-password"}).status_code == 422
    assert "must activate" in http.post("/v1/session/password", json={"token": captured_token("INVITE-" + staff_id), "password": "a-longer-password"}).json()["message"]
    login = lambda: http.post("/v1/session", json={"email": NEW["email"], "password": "a-longer-password"}).status_code  # noqa: E731
    assert login() == 401
    boss.call("PUT", f"/admin/users/{staff_id}", form(desk, staff_id, status="Active"), expect=200)
    assert login() == 200


def test_forgotten_password_never_reveals_accounts_and_is_throttled(desk):
    http = TestClient(desk.app)
    known = http.post("/v1/session/forgotten", json={"email": "brinda.demo@example.com"})
    unknown = http.post("/v1/session/forgotten", json={"email": "nobody@example.com"})
    assert known.json() == unknown.json() and known.status_code == unknown.status_code == 200
    for _ in range(10):
        http.post("/v1/session/forgotten", json={"email": "brinda.demo@example.com"})
    assert desk.one("SELECT count(*) AS n FROM reset_requests WHERE requester_id='U3'")["n"] <= 5


def test_access_change_ends_open_sessions_and_stale_edits_are_refused(desk):
    boss, logistics = desk.person("U1"), desk.person("U6")
    stale = form(desk, "U6", name="Dispatch team")
    boss.call("PUT", "/admin/users/U6", form(desk, "U6", name="Warehouse team"), expect=200)
    assert logistics.call("GET", "/me").status_code == 200  # a name alone does not end a session
    assert "changed while you were working" in boss.refused("/admin/users/U6", stale, 409, "PUT")
    boss.call("PUT", "/admin/users/U6", form(desk, "U6", roles=["logistics", "finance"]), expect=200)
    assert logistics.call("GET", "/me").status_code == 401


def test_two_super_admins_cannot_remove_each_other_at_once(desk):
    boss = desk.person("U1")
    second = boss.post("/admin/users", {**NEW, "roles": ["super"], "scope": "All markets"})["id"]
    bodies = [(boss, second, form(desk, second, roles=["cs"])), (desk.person(second), "U1", form(desk, "U1", roles=["cs"]))]
    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(lambda b: b[0].call("PUT", f"/admin/users/{b[1]}", b[2]).status_code, bodies))
    assert codes.count(200) == 1, codes
    assert desk.one("SELECT count(*) AS n FROM user_roles l JOIN users u ON u.id=l.user_id WHERE role_id='super' AND valid_to IS NULL AND u.status='Active'")["n"] == 1


def test_sensitive_change_needs_a_recent_password(desk):
    boss = desk.person("U1")
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE sessions SET step_up_at=now()-interval '16 minutes' WHERE user_id='U1'"))
    reply = boss.call("POST", "/admin/users", NEW)
    assert reply.status_code == 403 and reply.json()["error"]["code"] == "step_up_required"
    boss.refused("/session/step-up", {"password": "wrong"}, 403)
    boss.post("/session/step-up", {"password": LOCAL_PASSWORD})
    boss.post("/admin/users", NEW)


def test_download_markets_need_a_separate_super_admin(desk):
    boss = desk.person("U1")
    path = "/admin/users/U4/download-markets"
    assert boss.call("PUT", path, {"markets": ["France", "United Kingdom"], "revision": form(desk, "U4")["revision"]}, expect=200).json()["extraDownloadMarkets"] == ["France"]
    boss.refused(path, {"markets": ["India"], "revision": 1}, 422, "PUT")
    boss.refused("/admin/users/U2/download-markets", {"markets": ["France"], "revision": 1}, 403, "PUT")
    desk.person("U5").refused(path, {"markets": [], "revision": 1}, 403, "PUT")
    me = desk.person("U4").get("/me")
    assert me["serviceApprover"] == {"United Kingdom": True, "United States": False, "France": False}
