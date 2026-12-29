"""Archived-market routing (reference: market-routing.js, BR-12)."""
from ..errors import STALE, Conflict, Denied, Refused
from ..js import from_ms, ms
from .access import GLOBAL_SCOPES, can, has_grant


def holds(ws, user, grant, country):
    return can(ws, user, grant) and (user["scope"] in GLOBAL_SCOPES or "super" in user["roles"] or user["scope"] == country)


def monitor_ok(ws, user, country, roles=None):
    """An active manager who can work tickets and reply for this market."""
    if not user or user.get("status") != "Active" or not any(r in ("super", "cm", "head") for r in user["roles"]):
        return False
    in_market = user["scope"] in GLOBAL_SCOPES or "super" in user["roles"] or user["scope"] == country
    return in_market and all(has_grant(ws, user, g, roles) for g in ("read", "work", "emailSend"))


def pending_market(ticket):
    return [i for i in ticket.get("marketIntake") or [] if not i.get("acknowledgedAt")]


def held(ws, country):
    return [t for t in ws.tickets if not t.get("test") and any(i["country"] == country for i in pending_market(t))]


def check_market_staff(ws, users, roles):
    """Access changes may not leave an archived market without its lead or backup."""
    people = {u["id"]: u for u in users}
    for country in ws.master("Countries"):
        routing = country.get("routing")
        if not routing or country.get("active") is not False and not held(ws, country["name"]):
            continue
        for user_id in (routing["leadId"], routing["backupId"]):
            if not monitor_ok(ws, people.get(user_id), country["name"], roles):
                raise Refused("Reassign the archived-market lead or backup in Master data before changing access for " + country["name"] + ".")


def service_log(ws, ticket, user, kind, text, at=None):
    """v7Log: the same event on the ticket and in the service audit."""
    at = at or ws.now
    event = {"at": at, "recordedAt": at, "actorId": user["id"] if user else "system", "actor": user["name"] if user else "Email service (demo)", "type": kind, "text": text}
    if ticket:
        ticket.setdefault("events", []).append(event)
        ticket["lastEditor"] = event["actor"]
        ticket["version"] = ticket.get("version", 0) + 1
    ws.service_audit.add({**event, "ticketId": ticket["id"] if ticket else ""})
    return event


SHIFTS = ("Continuous", "Weekdays 09:00 to 18:00 IST")


def market_row(ws, country):
    return next((c for c in ws.master("Countries") if c["name"] == country), None)


def market_paused(ws, country):
    return (market_row(ws, country) or {}).get("active") is False


def route_candidates(ws, country):
    found = [u for u in ws.users if monitor_ok(ws, u, country)]
    return sorted(found, key=lambda u: "head" not in u["roles"])


def set_market(ws, user, country_id, *, restore=False, lead_id=None, backup_id=None, shift=None, revision=None):
    """Pause a market with a monitored route, change that route, or restore the market (BR-12)."""
    rows = ws.master("Countries")
    country = rows.get(country_id)
    if not country or not has_grant(ws, user, "masters") or "super" not in user["roles"]:
        raise Denied("Super Admin must set the country route.")
    if revision is not None and rows.revision(country) != revision:
        raise Conflict(STALE)
    name = country["name"]
    if restore:
        if country["active"]:
            raise Refused("This market is already active.")
        country["active"] = True
        for ticket in held(ws, name):
            for item in pending_market(ticket):
                if item["country"] == name and not item.get("restoredAt"):
                    item["restoredAt"] = ws.now
            service_log(ws, ticket, user, "Market restored", "Existing messages retained once. Acknowledge any outstanding handoff.")
    else:
        if shift not in SHIFTS or not lead_id or not backup_id or lead_id == backup_id or not all(monitor_ok(ws, ws.users.get(i), name) for i in (lead_id, backup_id)):
            raise Refused("Choose a different active, in-scope lead and backup, and confirm staffed hours.")
        previous = country.get("routing")
        country["active"] = False
        country["routing"] = {"leadId": lead_id, "backupId": backup_id, "shift": shift, "queue": "Archived market - review", "at": ws.now, "actorId": user["id"]}
        if previous:
            for ticket in held(ws, name):
                for item in pending_market(ticket):
                    if item["country"] == name:
                        item.update(leadId=lead_id, backupId=backup_id, ownerId=backup_id if item.get("escalatedAt") else lead_id)
                service_log(ws, ticket, user, "Archive reviewers changed", f"{lead_id} / {backup_id} - original deadlines retained.")
    record = {**country["routing"], "action": "Restored" if restore else "Archive route confirmed", "actorId": user["id"], "at": ws.now}
    country.setdefault("routeHistory", []).append(record)
    service_log(ws, None, user, record["action"], " / ".join([name, record["leadId"], record["backupId"], record["shift"]]))
    return country


def staffed_due(received, shift, minutes=30):
    """Received time plus staffed minutes. Weekday cover is 09:00 to 18:00 IST, Monday to Friday."""
    at, left = ms(received), minutes * 60000
    if shift == "Continuous":
        return from_ms(at + left)
    offset, day = 330 * 60000, 86400000
    while left > 0:
        midnight = (at + offset) // day * day - offset
        weekday = ((midnight + offset) // day + 3) % 7  # 0 is Monday
        end = midnight + 18 * 3600000
        if weekday > 4 or at >= end:
            at = midnight + day
            continue
        at = max(at, midnight + 9 * 3600000)
        slice_ = min(end - at, left)
        at, left = at + slice_, left - slice_
    return from_ms(at)
