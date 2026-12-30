"""Accounts, roles and password-reset reviews (reference: admin.js, portal.js editUser/editRole)."""
import re
import unicodedata

from ..errors import STALE, Conflict, Denied, NotFound, Refused
from ..js import has_hidden, same_look, squash, trim, written
from .access import GLOBAL_ROLES, GLOBAL_SCOPES, eligible_user, grants_of, has_grant, same_person, task_owner_eligible, terminal
from .config import COUNTRIES, GRANTS
from .markets import check_market_staff

DECISION_ROLES = (*GLOBAL_ROLES, "cm")
SENSITIVE = {"users", "roles", "accounts", "masters", "correction", "merge", "importPublish", "finance", "dispute", "export",
             "kbPublish", "automationManage", "integrationsManage", "developerTools"}
STATUSES = ("Active", "Invited", "Inactive")
# The browser's own rule for an email field, plus a dot in the domain.
EMAIL = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def normal_email(value):
    return re.sub(r"^mailto:", "", trim(value).lower())


def admin_log(ws, user, text, **extra):
    entry = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "text": text, **extra}
    ws.admin_log.add(entry)
    return entry


def advanced(ws, roles):
    return any(i in DECISION_ROLES or any(g in SENSITIVE for g in (ws.roles.get(i) or {}).get("grants", [])) for i in roles or [])


def scope_is_global(roles):
    return any(r in GLOBAL_ROLES for r in roles)


def scope_choices(ws):
    return ["All markets", "All warehouses", "Test environment", *[c["name"] for c in ws.master("Countries")]]


def assert_delegation(ws, actor, kind, current, proposed):
    """Who may appoint whom. The acting account is read again on every save; refusals stay in Admin activity."""
    user = ws.users.get(actor["id"])

    def refuse(reason):
        subject = kind + " " + ((current or {}).get("id") or "(new)")
        entry = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "text": f"Blocked {subject} change. {reason}"}
        raise Denied(reason, record=lambda fresh: fresh.admin_log.add(entry))

    if user["status"] != "Active" or not has_grant(ws, user, "users" if kind == "user" else "roles"):
        refuse("Current administration permission is required.")
    is_super, mine = "super" in user["roles"], grants_of(ws, user)
    outside = lambda grants: any(g not in mine for g in grants)  # noqa: E731
    beyond = lambda roles: any(not ws.roles.get(i) or outside(ws.roles.get(i)["grants"]) for i in roles)  # noqa: E731
    global_actor = user["scope"] in GLOBAL_SCOPES
    if kind == "user":
        if current and current["id"] == user["id"] and (set(user["roles"]) != set(proposed["roles"]) or any(user.get(k) != proposed.get(k) for k in ("scope", "status", "email"))):
            refuse("Ask another Super Admin to change your own access or login email.")
        if not is_super and (advanced(ws, (current or {}).get("roles")) or advanced(ws, proposed["roles"])):
            refuse("Only a separate Super Admin can assign or change privileged accounts.")
        if not is_super and (beyond((current or {}).get("roles", [])) or beyond(proposed["roles"])):
            refuse("A Super Admin must assign or change access beyond your own permissions.")
        if not is_super and not global_actor and any(t["scope"] != user["scope"] for t in (current, proposed) if t):
            refuse("Choose an account within your market scope.")
        return
    if current and current["id"] in user["roles"] and set(current["grants"]) != set(proposed["grants"]):
        refuse("Ask another Super Admin to change permissions for a role you hold.")
    if not is_super and ((current or {}).get("builtin") or current and advanced(ws, [current["id"]]) or any(g in SENSITIVE for g in proposed["grants"])
                         or current and any(current["id"] in m["roles"] and (advanced(ws, m["roles"]) or not global_actor and m["scope"] != user["scope"]) for m in ws.users)):
        refuse("Only a separate Super Admin may change protected roles, privileged users or assignments outside your market.")
    if not is_super and (outside(proposed["grants"]) or outside((current or {}).get("grants", []))):
        refuse("A Super Admin must grant or change access beyond your own permissions.")


def assert_user_access_change(ws, current, proposed, roles=None):
    """Open work is handed over before its owner loses the access it needs."""
    if not current:
        return
    tasks = [t for t in ws.tasks.where(ownerId=current["id"]) if t["status"] == "open"]
    tickets = [t for t in ws.tickets.either(ownerId=current["id"], workerId=current["id"]) if not terminal(t)]
    loses = current["status"] == "Active" and proposed["status"] != "Active" or has_grant(ws, current, "read") and not has_grant(ws, proposed, "read", roles)
    blocked = [t["id"] for t in tasks if loses or task_owner_eligible(ws, current, t) and not task_owner_eligible(ws, proposed, t, roles)]
    blocked += [t["id"] for t in tickets if loses or eligible_user(ws, current, "work", t) and not eligible_user(ws, proposed, "work", t, roles)]
    if blocked:
        raise Refused(f"Hand over {current['name']}’s open work before removing access ({', '.join(blocked[:4])}). Keep the existing deadlines and history.",
                      details={"openWork": len(blocked)})


def _identity(user):
    return {k: user.get(k) for k in ("id", "name", "email", "roles", "scope", "status")}


def _check_revision(collection, record, revision):
    if record and revision is not None and collection.revision(record) != revision:
        raise Conflict(STALE)


def save_user(ws, actor, user_id, values, revision=None):
    """Create or change an account. Returns (record, access_changed)."""
    current = ws.users.get(user_id) if user_id else None
    if user_id and not current:
        raise NotFound("Staff account not found.")
    if not has_grant(ws, actor, "users"):
        raise Denied("User management permission is required.")
    name, email = trim(values["name"]), trim(values["email"]).lower()
    if not name:
        raise Refused("Enter the staff name.")
    if not email:
        raise Refused("Enter the work email.")
    if not EMAIL.match(email):
        raise Refused("Enter a valid work email.")
    roles = [r["id"] for r in ws.roles if r["id"] in values["roles"]]
    if not roles:
        raise Refused("Assign at least one role.")
    if len(roles) != len(set(values["roles"])) or values["status"] not in STATUSES or values["scope"] not in scope_choices(ws):
        raise Refused("Choose a listed role, scope and account state.")
    if any(u["id"] != user_id and trim(u["email"]).lower() == email for u in ws.users):
        raise Refused("This work email already belongs to a user.")
    status = values["status"]
    if current and "super" in current["roles"] and ("super" not in roles or status != "Active") and not any(
            u["id"] != user_id and "super" in u["roles"] and u["status"] == "Active" for u in ws.users):
        raise Refused("Keep at least one active Super Admin.")
    scope = "All markets" if scope_is_global(roles) else values["scope"]
    if "cm" in roles and scope in ("All warehouses", "Test environment"):
        raise Refused("Choose an operational market or All markets for the Country Manager.")
    change = {"name": name, "email": email, "scope": scope, "status": status, "roles": roles}
    proposed = {**(current or {}), **change}
    assert_delegation(ws, actor, "user", current, proposed)
    _check_revision(ws.users, current, revision)
    assert_user_access_change(ws, current, proposed)
    before, access_changed = _identity(current) if current else None, False
    if current:
        check_market_staff(ws, [proposed if u["id"] == user_id else u for u in ws.users], None)
        if current["name"] != name:
            _rename_owner(ws, user_id, name)
        if normal_email(current["email"]) != normal_email(email) or current["status"] != status:
            _expire_resets(ws, actor, user_id)
        access_changed = current["scope"] != scope or current["status"] != status or set(current["roles"]) != set(roles)
        if access_changed:
            current["downloadRevision"] = current.get("downloadRevision", 0) + 1
            current["extraDownloadMarkets"] = []
        access_changed = access_changed or current["email"] != email
        current.update(change)
    else:
        current = ws.users.add({**change, "id": "U" + str(ws.next_id())})
    admin_log(ws, actor, f"{'Updated' if before else 'Created'} {name}: {', '.join(roles)} · {scope}", type="Account", before=before, after=_identity(current))
    return current, access_changed


def _rename_owner(ws, user_id, name):
    for ticket in ws.tickets.either(ownerId=user_id, workerId=user_id):
        if ticket.get("ownerId") == user_id:
            ticket["owner"] = name
        if ticket.get("workerId") == user_id:
            ticket["worker"] = name
    for record in [*ws.requests, *ws.returns, *ws.unmatched]:
        if record.get("ownerId") == user_id:
            record["owner"] = name


def _expire_resets(ws, actor, user_id):
    for request in ws.resets.where(requesterId=user_id):
        if request["status"] == "Pending verification" and not request.get("invalidatedAt"):
            request.update(invalidatedAt=ws.now, status="Expired")
            request.setdefault("reviewHistory", []).append({"at": ws.now, "actorId": actor["id"], "action": "Account changed", "previousStatus": "Pending verification", "status": "Expired"})
            admin_log(ws, actor, request["id"] + " expired after an account change. A fresh request is required.")


def _role_log(previous, role):
    before = {"id": previous["id"], "name": previous["name"], "grants": list(previous["grants"])} if previous else None
    after = {"id": role["id"], "name": role["name"], "grants": list(role["grants"])}
    old = before["grants"] if before else []
    diff = lambda a, b: ", ".join(GRANTS.get(g, g) for g in a if g not in b) or "None"  # noqa: E731
    name = f"{before['name']} → {after['name']}" if before and before["name"] != after["name"] else after["name"]
    text = f"{'Updated' if before else 'Created'} role {name} ({role['id']}). Added permissions: {diff(after['grants'], old)}. Removed permissions: {diff(old, after['grants'])}."
    return {"type": "Role permissions", "text": text, "before": before, "after": after}


def save_role(ws, actor, role_id, values, revision=None):
    """Create or change a role. Returns (record, grants_changed)."""
    current = ws.roles.get(role_id) if role_id else None
    if role_id and not current:
        raise NotFound("Role not found.")
    if not has_grant(ws, actor, "roles"):
        raise Denied("Current role-management permission is required.")
    name = re.sub(r"[\t\r\n]+", " ", unicodedata.normalize("NFKC", trim(values["name"])))
    if not name:
        raise Refused("Enter a meaningful role name.")
    if has_hidden(name):
        raise Refused("Remove hidden characters from the role name.")
    name = re.sub(r"\s+", " ", name)
    if any(r["id"] != role_id and same_look(r["name"]) == same_look(name) for r in ws.roles):
        raise Refused("A role with this name already exists.")
    if any(g not in GRANTS for g in values["grants"]):
        raise Refused("Choose a listed permission.")
    grants = [g for g in GRANTS if role_id == "super" or g in values["grants"]]
    assert_delegation(ws, actor, "role", current, {"name": name, "grants": grants})
    _check_revision(ws.roles, current, revision)
    if role_id == "cs" and "read" not in grants:
        raise Refused("Shared ticket visibility must remain enabled for CS.")
    if role_id == "super" and name != "Super Admin":
        raise Refused("Keep the built-in Super Admin identity.")
    if current:
        proposed = [{**r, "name": name, "grants": grants} if r["id"] == role_id else r for r in ws.roles]
        for member in [u for u in ws.users if role_id in u["roles"]]:
            assert_user_access_change(ws, member, member, proposed)
    if "work" in grants and "read" not in grants:
        raise Refused("To create or update tickets, also select Read shared customers and tickets. No permissions were added automatically.")
    if current:
        check_market_staff(ws, ws.users.all(), proposed)
    changed = bool(current) and set(current["grants"]) != set(grants)
    log = _role_log(current, {"id": role_id or "", "name": name, "grants": grants}) if current else None
    if current:
        if changed:
            current["downloadRevision"] = current.get("downloadRevision", 0) + 1
        current.update(name=name, grants=grants)
    else:
        current = ws.roles.add({"id": "role-" + str(ws.next_id()), "builtin": False, "name": name, "grants": grants})
        log = _role_log(None, current)
    text = log.pop("text")
    admin_log(ws, actor, text, **log)
    return current, changed


def set_extra_markets(ws, actor, target_id, markets, revision=None):
    """Extra CSV markets for a Country Manager. Approval scope never changes (MD-11)."""
    target = ws.users.get(target_id)
    if ("super" not in actor["roles"] or not has_grant(ws, actor, "users") or not target or target["id"] == actor["id"] or target["status"] != "Active"
            or "cm" not in target["roles"] or scope_is_global(target["roles"]) or not has_grant(ws, target, "export") or not has_grant(ws, target, "read")):
        raise Denied("A separate Super Admin must assign markets to an active Country Manager with export access.")
    if any(m not in COUNTRIES for m in markets):
        raise Refused("Choose a configured market.")
    _check_revision(ws.users, target, revision)
    before = target.get("extraDownloadMarkets") or []
    target["extraDownloadMarkets"] = list(dict.fromkeys(m for m in markets if m != target["scope"]))
    target["downloadRevision"] = target.get("downloadRevision", 0) + 1
    admin_log(ws, actor, f"{target['name']} · Additional export markets changed from {', '.join(before) or 'none'} to {', '.join(target['extraDownloadMarkets']) or 'none'}. Approval scope unchanged.", type="Download access")
    return target


def staff_matches(ws, member, query):
    needle = squash(query)
    names = " + ".join(r["name"] for r in (ws.roles.get(i) for i in member["roles"]) if r)
    return any(needle in squash(v) for v in (member["name"], member["email"], member["id"], member["scope"], member["status"], *member["roles"], names))


# Password-reset reviews ------------------------------------------------------------------

PENDING = "Pending verification"


def reset_complete(request):
    return bool(re.match(r"^(Verified|Reviewed)(?:\s|$)", request.get("status") or ""))


def reset_identity(ws, request):
    """What a reviewer may record now, from the current account state."""
    if reset_complete(request):
        return {"eligible": False, "final": True, "state": request["status"], "accountId": request.get("accountId"),
                "message": "Review complete. This decision is read-only. A new reset needs a fresh request and independent verification."}
    email = trim(request.get("email")).lower()
    matches = [u for u in ws.users if trim(u["email"]).lower() == email]
    if len(matches) != 1:
        return {"eligible": False, "state": "Reviewed — ambiguous account" if matches else "Reviewed — no account", "accountId": None,
                "message": "More than one staff account matches. Resolve the account identity before recording a verified reset." if matches
                else "No matching staff account. Verify the requester before creating or changing an account."}
    account = matches[0]
    if request.get("invalidatedAt") or not request.get("requesterId") or account["id"] != request["requesterId"] or request["status"] in ("Expired", "Reviewed — fresh request required"):
        return {"eligible": False, "state": "Reviewed — fresh request required", "accountId": None,
                "message": "This request has expired or its original account changed. Ask the staff member to submit a fresh request."}
    if account["status"] != "Active":
        return {"eligible": False, "state": "Reviewed — account not active", "accountId": account["id"],
                "message": f"This staff account is {account['status']}. Review its account state before recording a verified reset."}
    return {"eligible": True, "state": "Verified — link not sent (demo)", "accountId": account["id"],
            "message": f"Matched active staff account: {account['name']}. Record a verified reset only after checking the requester’s identity. No link is sent by this prototype."}


def record_reset_review(ws, actor, request_id, evidence=""):
    if actor["status"] != "Active" or not has_grant(ws, actor, "accounts"):
        raise Denied("Account reset permission is required.")
    request = ws.resets.get(request_id)
    if not request:
        raise NotFound("Reset request not found.")
    if reset_complete(request):
        return request, reset_identity(ws, request)
    if any(same_person(ws, actor["id"], request[k]) for k in ("requesterId", "accountId") if request.get(k)):
        reason = "A different reviewer must verify this request."

        def record(fresh):
            row = fresh.resets.get(request_id)
            row.setdefault("reviewHistory", []).append({"at": fresh.now, "actorId": actor["id"], "action": "Self-review refused", "previousStatus": row["status"], "status": row["status"]})
            admin_log(fresh, actor, f"{request_id} · Self-review refused. {reason}")
        raise Denied(reason, record=record)
    identity = reset_identity(ws, request)
    if request["status"] != identity["state"] or (request.get("accountId") or None) != identity["accountId"]:
        entry = {"at": ws.now, "actorId": actor["id"], "previousStatus": request["status"], "status": identity["state"], "accountId": identity["accountId"]}
        if written(evidence):
            entry["evidence"] = trim(evidence)
        request["reviewHistory"] = [*(request.get("reviewHistory") or []), entry]
    request.update(status=identity["state"], accountId=identity["accountId"])
    admin_log(ws, actor, f"{request_id}: {request['status']}")
    return request, identity


def request_reset(ws, user, signed_out=False):
    """A fresh request replaces the person's earlier pending ones.

    Anyone can type an email on the signed-out page, so that request never cancels one
    that is already waiting, and it is labelled for the reviewer.
    """
    if signed_out:
        waiting = next((r for r in ws.resets.where(requesterId=user["id"]) if r["status"] == PENDING and not r.get("invalidatedAt")), None)
        return waiting or ws.resets.add({"id": "RESET-" + str(ws.next_id()), "email": user["email"], "requesterId": user["id"], "requestedAt": ws.now, "status": PENDING, "origin": "Signed-out page"})
    new_id = "RESET-" + str(ws.next_id())
    for row in ws.resets.where(requesterId=user["id"]):
        if row["status"] == PENDING:
            row["invalidatedAt"] = ws.now
            row.setdefault("reviewHistory", []).append({"at": ws.now, "actorId": user["id"], "previousStatus": row["status"], "status": "Expired", "action": "Superseded by " + new_id})
            row["status"] = "Expired"
            admin_log(ws, user, f"{row['id']} expired on reissue of {new_id}")
    return ws.resets.add({"id": new_id, "email": user["email"], "requesterId": user["id"], "requestedAt": ws.now, "status": PENDING})
