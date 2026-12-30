"""Who may act (reference: workflow-access.js, operations.js managerMayDecide, portal.js nav rules).

Capability, authority, market scope and record state are separate checks. `roles` lets the
administration checks evaluate a proposed role definition before it is saved.
"""
from ..errors import Denied, Refused
from .returns import ends_return, find_waiver, waiver_askers
from .revisions import up_to

GLOBAL_SCOPES = ("All markets", "All warehouses")
GLOBAL_ROLES = ("super", "head")
NO_RETURN = "Replace without a return"
NO_PERMISSION = "Your current role and country scope do not permit this action. Ask an eligible team member to continue."


def role_index(ws, roles=None):
    return {r["id"]: r for r in (ws.roles.all() if roles is None else roles)}


def grants_of(ws, user, roles=None):
    held = role_index(ws, roles)
    return {g for rid in (user or {}).get("roles", []) for g in held.get(rid, {}).get("grants", [])}


def has_grant(ws, user, grant, roles=None):
    return grant in grants_of(ws, user, roles)


def can(ws, user, grant):
    return bool(user) and user.get("status") == "Active" and has_grant(ws, user, grant)


def user_in_scope(user, record):
    return bool(user) and (any(r in GLOBAL_ROLES for r in user["roles"]) or user["scope"] in GLOBAL_SCOPES
                           or bool((record or {}).get("country")) and user["scope"] == record["country"])


def eligible_user(ws, user, grant, record=None, roles=None):
    return (bool(user) and user.get("status") == "Active" and has_grant(ws, user, "read", roles)
            and has_grant(ws, user, grant, roles) and (not record or user_in_scope(user, record)))


def manager_may_decide(user, record):
    return (bool(user) and user.get("status") == "Active"
            and (any(r in GLOBAL_ROLES for r in user["roles"])
                 or "cm" in user["roles"] and user["scope"] in ("All markets", record["country"])))


def approvers(ws, ticket):
    """Everyone who may decide a service request for this market."""
    return [u for u in ws.users if u["status"] == "Active" and has_grant(ws, u, "read") and manager_may_decide(u, ticket)]


def eligible_users(ws, grant, ticket):
    return [u for u in ws.users if eligible_user(ws, u, grant, ticket)]


def preferred_owner(ws, grant, ticket):
    """The person whose role is this work, else the first who may do it."""
    pool = eligible_users(ws, grant, ticket)
    return next((u["id"] for u in pool if grant in u["roles"]), pool[0]["id"] if pool else "")


def role_names(ws, user):
    return " + ".join(r["name"] for r in (ws.roles.get(i) for i in user["roles"]) if r)


def current_user(ws, supplied):
    current = ws.users.get((supplied or {}).get("id"))
    if not current or current["status"] != "Active":
        raise Denied("An active staff account is required.")
    return current


TERMINAL = ("Resolved", "Closed")


def terminal(ticket):
    return ticket.get("status") in TERMINAL


def assert_active_work(ticket):
    if terminal(ticket):
        raise Refused("Reopen this ticket using Change status before adding a follow-up or requesting a service action.")


def require_action(ws, supplied, grant, ticket=None, allow_terminal=False):
    current = current_user(ws, supplied)
    if not eligible_user(ws, current, grant, ticket):
        raise Denied(NO_PERMISSION)
    if ticket and not allow_terminal:
        assert_active_work(ticket)
    return current


def assert_commitment_editor(ticket, user):
    if (ticket or {}).get("handover"):
        raise Refused("Complete or decline the pending takeover before changing the status, owner or deadline.")
    if ticket and (ticket.get("workerId") or ticket.get("worker")) and (user or {}).get("id") != ticket.get("workerId"):
        raise Denied("Request takeover from the current agent before changing the status, owner or deadline.")


def person_id(user):
    """The human behind an account. Two accounts of one person never count as independent."""
    return user.get("personId") or user["id"]


def exception_askers(ws, request):
    """Everyone who asked for this no-return exception, in this revision or an earlier one, also one that was rejected. None of them may decide it."""
    return [q.get("requesterId") for q in up_to(ws, request) if q.get("kind") == "Replacement" and q.get("condition") == NO_RETURN]


def same_person(ws, left_id, right_id):
    left, right = ws.users.get(left_id), ws.users.get(right_id)
    if not left or not right:
        return left_id == right_id
    return left["id"] == right["id"] or person_id(left) == person_id(right)


def own_whole_waiver(ws, r, waiver, user):
    """Waiving a whole return needs a second person: nobody who asked for it, under any account, may decide it."""
    askers = waiver_askers(r, waiver)
    return ends_return(r, waiver) and (any(not ws.users.get(a) for a in askers) or any(same_person(ws, a, user["id"]) for a in askers))


def require_grant(ws, user, grant):
    """Screen-level capability, without a record."""
    if not can(ws, user, grant):
        raise Denied("This screen is not available for your current role. Ask an administrator if you need access.")
    return user


# Screens. Order and labels follow the approved navigation.
NAV = [
    ("WORK", "My work", "dashboard", "◫"), ("", "Email inbox", "inbox", "✉"), ("", "Calls", "calls", "☎"),
    ("", "Customers", "customers", "◎"), ("", "New Query", "new", "＋"), ("", "All Tickets", "tickets", "▤"),
    ("", "Ticket Requests", "requests", "✓"), ("", "Follow-ups", "tasks", "◷"), ("", "Logistics", "logistics", "↗"),
    ("", "Review requests", "reviews", "☆"), ("", "Knowledge Base", "knowledge", "▧"), ("REPORTS", "Insights", "insights", "▥"),
    ("", "AI insights", "ai-insights", "◇"), ("", "Exports", "exports", "↓"), ("SETTINGS", "Connections", "connections", "⌘"),
    ("", "Automation settings", "automation", "⚙"), ("", "Developer tools", "developer-tools", "⌨"),
    ("", "Version 7.4 plan", "v7-plan", "▧"), ("", "Master data", "masters", "≡"),
    ("", "Category Management", "category-shortcut", "▸"), ("", "Product Management", "product-shortcut", "▦"),
    ("", "User Management", "users", "♙"), ("", "User Profile Requests", "resets", "⌑"), ("", "Profile & Security", "profile", "◇"),
]
_NAV_GRANT = {"knowledge": "kbRead", "ai-insights": "aiInsights", "automation": "automationManage", "developer-tools": "developerTools",
              "connections": "integrationsManage", "resets": "accounts"}
_WITHOUT_READ = {"knowledge", "developer-tools", "v7-plan", "profile"}
_MASTERS = {"masters", "category-shortcut", "product-shortcut"}


def navigation(ws, user):
    held = grants_of(ws, user) if user.get("status") == "Active" else set()
    visible = []
    for group, label, page, icon in NAV:
        shown = ("read" in held or page in _WITHOUT_READ or page in _MASTERS and "masters" in held
                 or page == "users" and held & {"users", "roles"} or page == "resets" and "accounts" in held)
        if page in _NAV_GRANT and _NAV_GRANT[page] not in held:
            shown = False
        if page in ("category-shortcut", "product-shortcut") and "masters" not in held:
            shown = False
        if page == "users" and not held & {"users", "roles"}:
            shown = False
        if shown:
            visible.append({"group": group, "label": label, "page": page, "icon": icon})
    return visible


def task_owner_eligible(ws, user, task, roles=None):
    """May this person own the follow-up? Used for hand-overs, routing and access removal."""
    if not user or user.get("status") != "Active" or not has_grant(ws, user, "read", roles):
        return False
    ticket = ws.tickets.get(task.get("ticketId"))
    parcel = None if ticket else ws.unmatched.get(task.get("sourceId"))
    record = ticket or ({"country": parcel.get("warehouse")} if parcel else None)
    if record and not user_in_scope(user, record):
        return False
    kind, step = task.get("sourceType"), task.get("step")
    holds = lambda grant: has_grant(ws, user, grant, roles)  # noqa: E731
    if kind == "review":
        return holds("reviewSend")
    if kind == "return" and step == "date-check":
        ret = ws.returns.get(task["sourceId"])
        pending = next((c for c in (ret or {}).get("dateChecks") or [] if c["status"] == "Pending"), {})
        return bool(ret) and manager_may_decide(user, record) and user_in_scope(user, {"country": ret["warehouse"]}) and user["id"] != pending.get("actorId")
    if kind == "call":
        call = ws.calls.get(task["sourceId"])
        country = {"us": "United States", "uk": "United Kingdom", "fr": "France"}.get((call or {}).get("marketId"))
        return bool(call) and ws.setting("calls").get("agentUserId") == user["id"] and holds("work") and user_in_scope(user, {"country": country})
    if kind == "request" and step == "decision":
        request = ws.requests.get(task["sourceId"])
        if request and request.get("kind") == "Replacement" and request.get("condition") == NO_RETURN:
            if not ws.users.get(request.get("requesterId")) or any(same_person(ws, asker, user["id"]) for asker in exception_askers(ws, request)):
                return False
    if kind == "waiver" and step == "decision":
        waiver = find_waiver(ws, task["sourceId"])
        if waiver and own_whole_waiver(ws, ws.returns.get(waiver["returnId"]), waiver, user):
            return False
    if kind in ("request", "waiver", "refund") and step == "decision":
        return bool(record) and manager_may_decide(user, record)
    if step == "email-escalation":
        return bool(record) and manager_may_decide(user, record) and holds("work")
    if step == "email-initial-classification":
        return holds("work") and holds("emailSend")
    if step == "classification" or task.get("title") == "Classify customer issue":
        return bool(record) and manager_may_decide(user, record) and holds("work")
    if kind == "waiver" and step == "information":
        return holds("work") or holds("logistics")
    if step in ("customer-update", "rejection", "remedy", "alternative") or kind == "refund" and step == "information":
        return holds("work")
    if kind == "refund":
        return holds("finance")
    if kind == "dispute":
        return holds("dispute")
    if kind in ("return", "parcel") or step == "fulfil":
        return holds("logistics")
    return holds("work")


def holds_active(ws, user, grant, record=None):
    """v7-config `permitted`: an active account with the capability inside its market."""
    return can(ws, user, grant) and (not record or user_in_scope(user, record))
