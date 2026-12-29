"""Calls: one mapped agent, honest outcomes and no lost callback (reference: cloudtalk-v7.js, MD-05, MD-06).

A simulation. Nothing here rings, records or contacts a provider. A phone match shows history; it never proves identity.
"""
import json
import re

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import future, js_json, ms, size, trim
from .access import eligible_user, require_action
from .concerns import add_contact
from .config import STORE, STORE_BY_COUNTRY
from .contacts import normal_phone
from .evidence import CALL_ACTIVE as ACTIVE
from .markets import service_log
from .signals import dispute_signal, review_flags
from .tasks import TaskBook

WRONG_NUMBER_REASONS = ("Confirmed wrong number", "Spam or automated call", "Invalid number", "Unrelated enquiry", "Other verified reason")
NO_CONTACT = "No further contact requested"
DISPOSITIONS = ("Question answered", "Callback required", "No answer", "Continue in ticket", "Wrong number", NO_CONTACT, "Cancelled before connection")
OUTCOMES = ("Agent answered", "Customer answered", "Completed", "No answer", "Busy", "Failed", "Outcome unknown", "Cancelled")
DONE = ("Completed", "No answer", "Busy", "Failed", "Missed", "Cancelled")
RINGING = ("Agent ringing", "Customer ringing", "Incoming ringing")
UNANSWERED = ("No answer", "Missed", "Busy", "Failed")
CALL_CHANNEL = "QUE-3"
STALE_CALL = "This call changed. Refresh its latest state before continuing."
_CUSTOMER_FACING = re.compile(r"(?:Contact|Call|Email|Reply|Send|Share|Confirm (?:delivery|refund)|Call follow-up)\b", re.I | re.ASCII)


def call_phone(value):
    phone = re.sub(r"[ ()\-.]", "", trim(value))
    if not re.fullmatch(r"\+[1-9][0-9]{7,14}", phone):
        raise Refused("Enter an international phone number beginning with + and country code (E.164).")
    digits = normal_phone(phone)
    if len(digits) < 8:
        raise Refused("Check the international phone number.")
    return "+" + digits


def call_channel(ws):
    """The approved channel for calls, if it is still in use."""
    channel = ws.master("Query Channels").get(CALL_CHANNEL)
    return channel if channel and channel["active"] and not channel.get("deleted") else None


# ---- who may act ----------------------------------------------------------------------------

def reader(ws, user):
    if not eligible_user(ws, user, "read"):
        raise Denied("Shared ticket read permission is required.")
    return user


def is_mapped(ws, user):
    return ws.setting("calls")["agentUserId"] == user["id"] and eligible_user(ws, user, "work")


def _mapped(ws, user, market_id):
    reader(ws, user)
    config, store = ws.setting("calls"), STORE.get(market_id)
    if not store or market_id not in config["enabledMarkets"]:
        raise Refused("This market is not enabled for the call pilot. UK and France each need explicit setup.")
    if not eligible_user(ws, user, "work", {"country": store["country"]}) or config["agentUserId"] != user["id"] or not trim(config["providerAgentId"]):
        raise Denied("An active mapped call agent with ticket work permission in this market is required.")
    return user


def _owned(ws, user, ticket):
    require_action(ws, user, "work", ticket)
    if ticket.get("workerId") != user["id"]:
        raise Denied("Start working on this ticket before making or linking a call.")


def find_call(ws, call_id):
    call = ws.calls.get(call_id)
    if not call:
        raise NotFound("Call not found.")
    return call


def _writable(ws, user, call):
    _mapped(ws, user, call["marketId"])
    if call["agentUserId"] != user["id"]:
        raise Denied("This call belongs to a different mapped agent.")
    ticket = ws.tickets.get(call.get("ticketId"))
    if ticket:
        require_action(ws, user, "work", ticket)
        if ticket.get("workerId") != user["id"]:
            raise Denied("Start working on the linked ticket before updating this call.")


def _fresh(call, version):
    if call["version"] != version:
        raise Conflict(STALE_CALL)


def _in_order(ws, call):
    if ms(ws.now) < ms(call["createdAt"]) or ms(ws.now) < ms(call.get("updatedAt") or call["createdAt"]):
        raise Refused("A call update cannot be earlier than its latest recorded event.")


# ---- records --------------------------------------------------------------------------------

def _history(ws, call, user, action, **detail):
    call["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "action": action, **detail})
    call["updatedAt"] = ws.now
    call["version"] += 1
    service_log(ws, ws.tickets.get(call.get("ticketId")), user, "Call · " + action, f"{call['id']} · {call['direction']} · {call['phone']}. Demonstration only; no real call.")


def _number(call_id):
    return int(call_id.rsplit("-", 1)[-1])


def tasks_of(ws, call, **match):
    return ws.tasks.where(sourceType="call", sourceId=call["id"], **match)


def _stop_on(ws, call):
    """An earlier request by this customer not to be contacted. It outlasts later calls (MD-05)."""
    return next((c for c in ws.calls.where(phone=call["phone"]) if c["disposition"] == NO_CONTACT), None)


def _commit(ws, call, user, step, title):
    book = TaskBook(ws, user)
    stop = _stop_on(ws, call) if step == "callback" else None
    if stop:
        # The new contact is still recorded and reviewed. It cannot undo the customer's own request.
        call.update(followupRequired=False, followupCompletedAt=ws.now, followupOutcome="No callback · no-contact request on " + stop["id"])
        for task in tasks_of(ws, call, step="callback", status="open"):
            book.finish(task, call["followupOutcome"], "cancelled")
        return
    book.create(ticket_id=call.get("ticketId"), source_type="call", source_id=call["id"], step=step, title=title, owner_id=call["agentUserId"], due_at=future(24, ws.now))


def _needs_work(call, waiting):
    return call["status"] in ACTIVE or not call["disposition"] or call["followupRequired"] and not call["followupCompletedAt"] or call["id"] in waiting


def _is_safety(call, note):
    if not review_flags(note)["safety"] and not dispute_signal(note):
        return False
    if not call.get("ticketId"):
        raise Refused("Safety review required. Verify the caller and link a ticket before saving this report.")
    return True


def _hold(ws, call, user, note):
    """A reported injury or bank dispute goes to a manager. The same words never open a second review."""
    if call.get("safetyReviewTaskId") and any(e["note"] == note for e in call["events"]):
        return
    ticket = ws.tickets.get(call["ticketId"])
    ticket["priority"] = "High"
    call["safetyReviewTaskId"] = add_contact(ws, ticket, user, f"{call['id']} · {note}", ws.now)["escalation"]["taskId"]


def _print(outcome, note="", phone="", market_id=""):
    return json.dumps([outcome, note, phone, market_id], ensure_ascii=False, separators=(",", ":"))


def _seen(ws, event_id, call_uuid, fingerprint):
    prior = next(iter(ws.call_events.where(eventId=event_id)), None)
    if prior and (prior["callUuid"] != call_uuid or prior["fingerprint"] != fingerprint):
        raise Conflict("This event identifier conflicts with a previously recorded call event.")
    return prior


def _event(ws, call, user, event_id, fingerprint, outcome, note):
    event = {"eventId": event_id, "callUuid": call["callUuid"], "fingerprint": fingerprint, "outcome": outcome, "at": ws.now, "actorId": user["id"], "note": note}
    ws.call_events.add(event)
    call["events"].append(dict(event))


# ---- setup ----------------------------------------------------------------------------------

def configure(ws, user, *, version, agent_id, markets, handover=False, reason=""):
    reader(ws, user)
    if not eligible_user(ws, user, "integrationsManage"):
        raise Denied("Integration management permission is required.")
    config, reason = ws.setting("calls"), trim(reason)
    if version != config["version"]:
        raise Conflict("Call setup changed. Reopen setup.")
    ids = list(dict.fromkeys(markets or []))
    if "us" not in ids or any(i not in STORE for i in ids):
        raise Refused("Keep the USA pilot enabled. Only UK and France may be added explicitly.")
    agent = ws.users.get(agent_id)
    if not agent or any(not eligible_user(ws, agent, "work", {"country": STORE[i]["country"]}) for i in ids):
        raise Refused("Choose one active agent with read and work permission for every enabled market.")
    waiting = {t["sourceId"] for t in ws.tasks.where(sourceType="call", status="open")}
    ws.calls.where(settled=None)  # brings in every unfinished call at once; finished ones stay in storage
    outstanding = [c for c in map(ws.calls.get, sorted(waiting | set(ws.calls.rows), key=_number)) if c and _needs_work(c, waiting)]
    if any(c["marketId"] not in ids for c in outstanding):
        raise Refused("Finish outstanding call work before disabling its market.")
    moving = [c for c in outstanding if c["agentUserId"] != agent["id"]]
    if moving and (handover is not True or not reason):
        raise Refused("Explicitly hand over outstanding call work with a reason before changing the mapped agent.")
    for call in moving:
        _in_order(ws, call)
    book = TaskBook(ws, user)
    for call in moving:
        previous = call["agentUserId"]
        call["originalAgentUserId"] = call.get("originalAgentUserId") or previous
        call["agentUserId"] = agent["id"]
        for task in tasks_of(ws, call, status="open"):
            book.revise(task, owner_id=agent["id"], due_at=task["dueAt"], reason=reason)
        if call["status"] in ACTIVE:
            call["status"] = "Outcome unknown"  # nobody saw how it ended
        _history(ws, call, user, "Outstanding call work handed over", previousAgentUserId=previous, agentUserId=agent["id"], reason=reason)
    before = json.loads(json.dumps(config))
    config.update(agentUserId=agent["id"], enabledMarkets=ids, version=config["version"] + 1)
    service_log(ws, None, user, "Call setup changed (demo)", f"Mapped {agent['name']}; markets {', '.join(ids)}. No CloudTalk account connected.")
    ws.call_events.add({"at": ws.now, "actorId": user["id"], "type": "Setup", "before": before, "after": json.loads(json.dumps(config)), "handoverReason": reason})
    return config


# ---- finding the caller ---------------------------------------------------------------------

def _uses(customer, phone):
    try:
        return call_phone(customer.get("phone")) == phone
    except Refused:
        return False


def phone_matches(ws, user, phone):
    reader(ws, user)
    phone = call_phone(phone)
    return [{"customerId": c["id"], "name": c["name"], "email": c["email"], "phone": c["phone"], "ticketIds": [t["id"] for t in ws.tickets.where(customerId=c["id"]) if not t.get("test")]}
            for c in ws.customers if _uses(c, phone)]


def pending_ticket(ws, call_id):
    return next(iter(ws.tickets.where(pendingCallId=call_id)), None)


def check_intake(ws, call_id, user, customer):
    """May a new ticket for this customer be saved from this call?"""
    call = find_call(ws, call_id)
    _writable(ws, user, call)
    if call.get("ticketId") or pending_ticket(ws, call_id):
        raise Refused("This call already has a ticket. Return to Calls and review the existing ticket.")
    if customer["country"] != STORE[call["marketId"]]["country"]:
        raise Refused("The call and customer markets differ. Review the customer before saving a call ticket.")
    matches = phone_matches(ws, user, call["phone"])
    if len(matches) == 1 and matches[0]["customerId"] != customer["id"]:
        raise Refused("This phone belongs to a different customer. Check the caller before recording this issue.")
    return call


def link_choices(ws, call):
    """Tickets of the call's market. A ticket saved from this call must be reviewed first."""
    pending = pending_ticket(ws, call["id"])
    rows = [pending] if pending else ws.tickets.where(country=STORE[call["marketId"]]["country"])
    return pending, [t for t in rows if (not t.get("pendingCallId") or t["pendingCallId"] == call["id"]) and not t.get("test")]


# ---- one call, from ringing to its result ---------------------------------------------------

def _new(ws, user, **values):
    config = ws.setting("calls")
    call = {"id": f"CALL-DEMO-{ws.next_id('call')}", "agentUserId": user["id"], "providerAgentId": config["providerAgentId"], "version": 1, "createdAt": ws.now, "updatedAt": ws.now,
            "history": [], "events": [], "disposition": "", "note": "", "followupRequired": False, "followupCompletedAt": None, "simulated": True, **values}
    ws.calls.add(call)
    return call


def start_outbound(ws, ticket_id, user, *, version, request_id, phone=""):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Select an existing ticket.")
    store = STORE_BY_COUNTRY.get(ticket["country"]) or {}
    _mapped(ws, user, store.get("id"))
    _owned(ws, user, ticket)
    customer = ws.customers.get(ticket["customerId"])
    if not customer:
        raise Refused("The linked customer is unavailable.")
    number = call_phone(phone or customer.get("phone"))
    if number != call_phone(customer.get("phone")):
        raise Refused("Use the customer’s recorded phone. Review contact corrections before calling another number.")
    request_id = trim(request_id)
    if not request_id:
        raise Refused("A local call request identifier is required.")
    existing = next(iter(ws.calls.where(requestId=request_id)), None)
    if existing:
        if (existing["ticketId"], existing["phone"], existing["agentUserId"]) != (ticket_id, number, user["id"]):
            raise Conflict("This request identifier already belongs to another call.")
        return existing
    if ticket["version"] != version:
        raise Conflict("This ticket changed. Review it before calling.")
    same = ws.calls.where(phone=number)
    if any(c["disposition"] in ("Wrong number", NO_CONTACT) for c in same):
        raise Refused("This number has a wrong-number or no-further-contact disposition. Review the customer contact before making any new call.")
    if any(c["status"] in ACTIVE for c in [*same, *ws.calls.where(agentUserId=user["id"])]):
        raise Refused("A call is active or its outcome is unknown. Check that call before redialling or starting another agent call.")
    call = _new(ws, user, callUuid="local-" + request_id, requestId=request_id, direction="Outbound", marketId=store["id"], phone=number, ticketId=ticket["id"], customerId=customer["id"],
                candidateCustomerIds=[customer["id"]], identityState="Ticket contact — call does not prove identity", status="Agent ringing")
    _commit(ws, call, user, "disposition", "Review call result and record disposition")
    _history(ws, call, user, "Agent-first call queued")
    return call


def _next_state(call, outcome, note):
    state = call["status"]
    if outcome == "Agent answered" and state == "Agent ringing":
        return "Customer ringing"
    if outcome == "Customer answered" and state in ("Customer ringing", "Incoming ringing"):
        return "In progress"
    if outcome == "Completed" and state == "In progress":
        return "Completed"
    if outcome == "Cancelled" and state in RINGING:
        if not note or size(note) > 2000:
            raise Refused("Record a cancellation reason within 2,000 characters.")
        return "Cancelled"
    if outcome in ("No answer", "Busy", "Failed") and state in RINGING:
        return outcome
    if outcome == "Outcome unknown" and state in ACTIVE:
        return "Outcome unknown"
    if state == "Outcome unknown" and outcome in ("Completed", "No answer", "Busy", "Failed") and note:
        return outcome
    raise Refused("Record a reconciliation note before confirming the unknown result." if state == "Outcome unknown" else "Follow the agent-first call stages before recording this outcome.")


def record_event(ws, call_id, user, *, version, event_id, outcome, note=""):
    """One provider event. A replay changes nothing; an old one never overwrites a newer state."""
    call, event_id, note = find_call(ws, call_id), trim(event_id), trim(note)
    _writable(ws, user, call)
    fingerprint = _print(outcome, note)
    if not event_id:
        raise Refused("A call event identifier is required.")
    if _seen(ws, event_id, call["callUuid"], fingerprint):
        return call
    _fresh(call, version)
    if outcome not in OUTCOMES:
        raise Refused("Select a supported simulated call outcome.")
    if ms(ws.now) < ms(call["updatedAt"]):
        raise Refused("An older event cannot overwrite the latest call state.")
    if call["status"] in DONE:
        raise Refused("The final call result is already recorded. Start a separate call if needed.")
    state = _next_state(call, outcome, note)
    busy = ("Agent ringing", "Customer ringing", "In progress", "Outcome unknown")
    if state == "In progress" and any(c["id"] != call["id"] and c["status"] in busy for c in ws.calls.where(agentUserId=user["id"])):
        raise Refused("Finish or reconcile the current agent call before answering this incoming call. It can remain ringing or be recorded as missed/no answer.")
    safety, before = _is_safety(call, note), call["status"]
    call["status"] = state
    if state in DONE:
        call["endedAt"] = ws.now
        if state == "Cancelled":
            call.update(cancelledAt=ws.now, cancellationReason=note)
        if state != "Completed" and not (state == "Cancelled" and before == "Agent ringing"):  # the customer's phone may have rung
            call["followupRequired"] = True
            _commit(ws, call, user, "callback", "Review unsuccessful call and customer follow-up")
    if safety:
        _hold(ws, call, user, note)
    _event(ws, call, user, event_id, fingerprint, outcome, note)
    _history(ws, call, user, "Simulated " + state, note=note)
    return call


def receive_incoming(ws, user, *, market_id, phone, call_uuid, event_id, outcome="Incoming ringing"):
    """An incoming contact. It never creates a ticket or decides who is calling."""
    _mapped(ws, user, market_id)
    phone, call_uuid, event_id, outcome = call_phone(phone), trim(call_uuid), trim(event_id), outcome or "Incoming ringing"
    if not call_uuid or not event_id:
        raise Refused("A call UUID and event identifier are required.")
    if outcome not in ("Incoming ringing", "Missed"):
        raise Refused("Use an incoming ringing or missed-call sample.")
    fingerprint, prior = _print(outcome, "", phone, market_id), next(iter(ws.calls.where(callUuid=call_uuid)), None)
    if _seen(ws, event_id, call_uuid, fingerprint):
        return prior
    if prior:
        if (prior["direction"], prior["phone"], prior["marketId"], prior["agentUserId"]) != ("Incoming", phone, market_id, user["id"]):
            raise Conflict("This call UUID already belongs to another caller or route.")
        if prior["status"] == outcome:
            _event(ws, prior, user, event_id, fingerprint, outcome, "Repeated provider event; no new ticket/task")
            return prior
        if prior["status"] != "Incoming ringing" or outcome != "Missed":
            raise Refused("An incoming event cannot overwrite the recorded call result.")
        if ms(ws.now) < ms(prior["updatedAt"]):
            raise Refused("An older event cannot overwrite the latest call state.")
        prior.update(status="Missed", followupRequired=True, endedAt=ws.now)
        _commit(ws, prior, user, "callback", "Return missed customer call")
        _event(ws, prior, user, event_id, fingerprint, outcome, "")
        _history(ws, prior, user, "Missed incoming call")
        return prior
    found = [m["customerId"] for m in phone_matches(ws, user, phone)]
    call = _new(ws, user, callUuid=call_uuid, direction="Incoming", marketId=market_id, phone=phone, ticketId=None, customerId=None, candidateCustomerIds=found, status=outcome, followupRequired=outcome == "Missed",
                identityState="One phone match — verify caller" if len(found) == 1 else "Multiple phone matches — verify caller" if found else "Unknown caller — verify contact")
    _event(ws, call, user, event_id, fingerprint, outcome, "")
    _commit(ws, call, user, "disposition", "Review caller and record call disposition")
    if call["followupRequired"]:
        call["endedAt"] = ws.now
        _commit(ws, call, user, "callback", "Return missed customer call")
    _history(ws, call, user, "Incoming sample received")
    return call


def link_call(ws, call_id, user, *, version, ticket_id, ticket_version, confirmed, evidence=""):
    """The agent, not a phone match, decides which ticket the caller belongs to."""
    call, ticket, evidence = find_call(ws, call_id), ws.tickets.get(ticket_id), trim(evidence)
    _writable(ws, user, call)
    _fresh(call, version)
    if call.get("ticketId"):
        raise Refused("This call is already linked. Preserve its history and use a separate call for another ticket.")
    if not ticket:
        raise Refused("Choose an existing ticket.")
    _owned(ws, user, ticket)
    pending = pending_ticket(ws, call_id)
    if pending and pending["id"] != ticket["id"]:
        raise Refused("Review the pending ticket first. Record a different conversation there before linking this call elsewhere.")
    if ticket.get("pendingCallId") and ticket["pendingCallId"] != call_id:
        raise Refused("The selected ticket is awaiting another caller verification. Review that call first.")
    if ticket["version"] != ticket_version:
        raise Conflict("The selected ticket changed. Review it before linking.")
    if ticket["country"] != STORE[call["marketId"]]["country"]:
        raise Refused("The call route and ticket market must match.")
    if confirmed is not True:
        raise Refused("Confirm the caller identity and selected ticket.")
    found = [m["customerId"] for m in phone_matches(ws, user, call["phone"])]
    changed = sorted(found) != sorted(call.get("candidateCustomerIds") or [])
    if len(found) == 1 and found[0] != ticket["customerId"]:
        raise Refused("The selected ticket belongs to another contact. Review the current caller match.")
    customer = ws.customers.get(ticket["customerId"])
    if not customer:
        raise Refused("The selected customer is unavailable.")
    if (len(found) != 1 or not _uses(customer, call["phone"]) or changed) and not evidence:
        raise Refused("Record identity evidence for an unknown, ambiguous or changed phone match.")
    _in_order(ws, call)
    call.update(ticketId=ticket["id"], customerId=ticket["customerId"], linkCandidateCustomerIds=found, identityCheckedAt=ws.now, identityEvidence=evidence, identityState="Explicitly linked by agent")
    if pending:
        questions = ticket.get("questions") or []
        for q in questions:  # the questions typed while this call was being taken
            if q.get("sourceCallId") or q.get("sourceMessageId") or q["createdAt"] != questions[0]["createdAt"]:
                continue
            q["sourceCallId"] = call_id
            q["history"].append({"at": ws.now, "actorId": user["id"], "action": "Verified call linked", "reason": call_id})
        ticket.pop("pendingCallId")
    book = TaskBook(ws, user)
    for task in tasks_of(ws, call):
        task["ticketId"] = ticket["id"]
        book.event(task, "Call explicitly linked to ticket", ticketId=ticket["id"])
    _history(ws, call, user, "Ticket linked")
    book.sync(ticket["id"])
    return call


# ---- wrap-up --------------------------------------------------------------------------------

def record_disposition(ws, call_id, user, *, version, disposition, note="", wrong_number_reason="", confirm_wrong_number=False):
    call, note = find_call(ws, call_id), trim(note)
    _writable(ws, user, call)
    _fresh(call, version)
    if call["status"] not in DONE:
        raise Refused("Confirm the call outcome before recording its disposition.")
    if call["disposition"]:
        raise Refused("This call disposition is already recorded. Its history is retained.")
    if disposition not in DISPOSITIONS:
        raise Refused("Choose a call disposition.")
    if disposition == "Question answered" and (call["status"] != "Completed" or not call.get("ticketId")):
        raise Refused("Question answered requires a completed call linked to the verified ticket.")
    if disposition == "Continue in ticket" and not call.get("ticketId"):
        raise Refused("Link the verified ticket before continuing there.")
    if disposition in ("Callback required", "Continue in ticket") and _stop_on(ws, call):
        raise Refused("A verified no-contact request is in effect. Record the actual result without promising a callback.")
    if disposition == "No answer" and call["status"] not in UNANSWERED:
        raise Refused("Use No answer for an unanswered call.")
    if disposition == "Wrong number":
        if wrong_number_reason not in WRONG_NUMBER_REASONS:
            raise Refused("Choose a verified reason before cancelling this callback.")
        if confirm_wrong_number is not True:
            raise Refused("Confirm that this callback should stop. No answer alone is not a wrong number.")
    if disposition == NO_CONTACT and size(note) < 3:
        raise Refused("Record evidence of the customer’s no-contact request, such as a call or message reference. A missed call alone is insufficient.")
    if size(note) > 2000:
        raise Refused("Keep the optional call note within 2,000 characters.")
    if disposition == "Cancelled before connection" and call["status"] != "Cancelled":
        raise Refused("Use this disposition only for a call cancelled before connection.")
    safety = review_flags(note)["safety"] or dispute_signal(note)
    if safety and not call.get("ticketId"):
        raise Refused("Safety review required. Verify the caller and link a ticket before saving. Your note will be restored when you reopen the disposition.")
    _in_order(ws, call)
    book = TaskBook(ws, user)
    if disposition == "Wrong number":
        callback = next(iter(tasks_of(ws, call, step="callback", status="open")), None) or {}
        call["wrongNumber"] = {"at": ws.now, "actorId": user["id"], "actor": user["name"], "wrongNumberReason": wrong_number_reason, "previousTaskId": callback.get("id") or "",
                               "originalDueAt": callback.get("originalDueAt") or "", "dueAt": callback.get("dueAt") or "", "suppressed": True}
    call.update(disposition=disposition, note=note)
    for task in tasks_of(ws, call, step="disposition"):
        book.finish(task, "Call disposition recorded")
    call["followupRequired"] = call["followupRequired"] or disposition in ("Callback required", "No answer", "Continue in ticket")
    if disposition in ("Wrong number", NO_CONTACT):
        call.update(followupCompletedAt=ws.now, followupOutcome=disposition)
        for task in tasks_of(ws, call, step="callback", status="open"):
            book.finish(task, disposition + (" · " + wrong_number_reason if disposition == "Wrong number" else ""), "cancelled")
    elif call["followupRequired"]:
        _commit(ws, call, user, "callback", "Complete agreed call follow-up")
    if safety:  # a finished call is not a safety decision
        _hold(ws, call, user, note)
    _history(ws, call, user, "Disposition recorded", **{"disposition": disposition, "note": note, **(call.get("wrongNumber") or {})})
    return call


def correct_wrong_number(ws, call_id, user, *, version, reason):
    """Undo one mistaken stop. The first reason stays, and other stops on this number stay in force (MD-05)."""
    call, reason = find_call(ws, call_id), trim(reason)
    _mapped(ws, user, call["marketId"])
    ticket = ws.tickets.get(call.get("ticketId"))
    if ticket:
        require_action(ws, user, "work", ticket)
        if ticket.get("workerId") != user["id"]:
            raise Denied("Start working on the linked ticket before correcting this call.")
    if call.get("wrongNumberCorrection"):
        return call
    _fresh(call, version)
    _in_order(ws, call)
    if call["disposition"] != "Wrong number" or not call.get("wrongNumber"):
        raise Refused("Choose an existing wrong-number disposition.")
    if not reason or size(reason) > 250:
        raise Refused("Enter a short correction reason (up to 250 characters).")
    same = [c for c in ws.calls.where(phone=call["phone"]) if c["id"] != call_id]
    blocked = next((c for kind in (NO_CONTACT, "Wrong number") for c in same if c["disposition"] == kind), None)
    book, stopped = TaskBook(ws, user), call["wrongNumber"]["previousTaskId"]
    prior = book.get(stopped)
    if stopped and (not prior or (prior["sourceId"], prior["step"], prior["sourceType"]) != (call_id, "callback", "call")):
        raise Refused("Check the original callback history before making a correction.")
    related = {call_id, *(c["id"] for c in same if (c.get("ticketId"), c.get("customerId")) == (call.get("ticketId"), call.get("customerId")))}
    active = next((t for t in ws.tasks.where(sourceType="call", step="callback", status="open") if t["sourceId"] in related), None)
    restored = not blocked and not active and bool(prior)
    correction = {"correctionReason": reason, "actorId": user["id"], "actor": user["name"], "at": ws.now, "previousTaskId": (prior or {}).get("id") or "", "originalDueAt": (prior or {}).get("originalDueAt") or "",
                  "callbackRestored": restored, "suppressed": bool(blocked)}
    if call["agentUserId"] != user["id"]:
        call["originalAgentUserId"] = call.get("originalAgentUserId") or call["agentUserId"]
        correction["previousAgentUserId"] = call["agentUserId"]
        call["agentUserId"] = user["id"]
    if restored:
        book.event(prior, "Callback restored", **{**correction, "cancelledAt": prior.get("cancelledAt"), "ownerId": user["id"], "reason": reason})
        prior.update(status="open", ownerId=user["id"], outcome="", completedAt=None, cancelledAt=None, completionRecordedAt=None, remindAt=ws.now)
        book.check([prior])
        book.sync(prior.get("ticketId"))
    call["wrongNumberCorrection"] = correction
    due = restored or not blocked and bool(active) and active["sourceId"] == call_id
    call.update(followupRequired=due, disposition="Callback required" if due else "Wrong number corrected", followupCompletedAt=None if due else ws.now,
                followupOutcome=f"No callback · {blocked['disposition']} on {blocked['id']}" if blocked else "" if due else "Callback already open · " + active["id"] if active else "No callback previously due")
    _history(ws, call, user, "Wrong number corrected", **{**correction, "note": f"{reason} · {call['followupOutcome'] or 'Callback active · ' + (prior or active)['id']}"})
    return call


def can_continue_in(ws, call, task):
    """Only an open promise to contact this customer can take over a callback."""
    return bool(task and (task.get("questionId") or _CUSTOMER_FACING.match(task.get("title") or "")) and call.get("ticketId") and task["ticketId"] == call["ticketId"] and task["sourceType"] == "ticket" and task["step"] == "followup"
                and task["status"] == "open" and eligible_user(ws, ws.users.get(task["ownerId"]), "work", ws.tickets.get(call["ticketId"])))


def task_state(task):
    return js_json([task["id"], task["ownerId"], task["status"], task["dueAt"], task["title"]])


def _covers(call, other):
    return other["id"] != call["id"] and other["direction"] == "Outbound" and other["phone"] == call["phone"] and other["status"] == "Completed" and bool(other["disposition"]) and other.get("ticketId") == call.get("ticketId") \
        and ms(other["createdAt"]) >= ms(call["createdAt"])


def followup_choices(ws, call):
    return [c for c in ws.calls.where(phone=call["phone"]) if _covers(call, c)], [t for t in ws.tasks.where(ticketId=call["ticketId"], status="open") if can_continue_in(ws, call, t)] if call.get("ticketId") else []


def complete_followup(ws, call_id, user, *, version, callback_id="", task_id="", task_was=None, accepted=False, note=""):
    """A later completed callback, or an open promise that accepts this call and its earlier deadline."""
    call, note = find_call(ws, call_id), trim(note)
    _writable(ws, user, call)
    _fresh(call, version)
    if not call["disposition"] or not call["followupRequired"] or call["followupCompletedAt"]:
        raise Refused("Record the call disposition and select an outstanding follow-up.")
    if callback_id and task_id:
        raise Refused("Select either a completed callback or a continued ticket task, not both.")
    callback, task = ws.calls.get(callback_id), ws.tasks.get(task_id)
    if callback:
        if not _covers(call, callback):
            raise Refused("Choose a later completed and wrapped-up callback for this caller and ticket.")
    elif task:
        if task_was and task_was != task_state(task):
            raise Conflict("The receiving task changed. Review its owner, action and deadline before continuing.")
        if not can_continue_in(ws, call, task):
            raise Refused("Choose an open ticket follow-up with an eligible owner.")
        if accepted is not True or not note or size(note) > 500:
            raise Refused("Confirm that the selected task covers this call and record a short continuation note within 500 characters.")
    else:
        raise Refused("Select the completed callback or an open ticket follow-up that continues this work.")
    safety = bool(task) and _is_safety(call, note)
    _in_order(ws, call)
    book = TaskBook(ws, user)
    if task:
        _take_over(ws, call, user, task, note, book)
    if safety:
        _hold(ws, call, user, note)
    call.update(followupCompletedAt=ws.now, followupOutcome="Completed callback " + callback["id"] if callback else "Continued in " + task["id"])
    book.finish_source("call", call_id, call["followupOutcome"])
    _history(ws, call, user, "Follow-up accounted for", callbackCallId=callback["id"] if callback else "", continuedTaskId=task["id"] if task else "")
    return call


def _take_over(ws, call, user, task, note, book):
    waiting = tasks_of(ws, call, status="open")
    book.check([task, *waiting])  # who missed what is settled before the promise moves
    before = {"title": task["title"], "dueAt": task["dueAt"], "ownerId": task["ownerId"]}
    for item in waiting:
        task.setdefault("callObligations", []).append({"callId": call["id"], "sourceTaskId": item["id"], "sourceTitle": item["title"], "sourceDueAt": item["dueAt"], "sourceOriginalDueAt": item["originalDueAt"], "sourceOwnerId": item["ownerId"],
                                                       "sourceFirstMissedAt": item["firstMissedAt"], "sourceOwnerAtFirstMiss": item["ownerAtFirstMiss"], "acceptedAt": ws.now, "acceptedBy": user["id"], "acceptanceNote": note})
    due = min((i["dueAt"] for i in waiting if i["dueAt"]), key=ms, default=None)
    if due and ms(due) < ms(task["dueAt"]):
        task.update(dueAt=due, remindAt=future(-1, due))
        question = next((q for q in ws.tickets.get(call["ticketId"]).get("questions") or [] if q.get("taskId") == task["id"]), None) if task.get("questionId") else None
        if question:
            question["dueAt"] = due
            question["history"].append({"at": ws.now, "actorId": user["id"], "action": "Earlier call commitment", "reason": note, "dueAt": due})
    task["title"] = f"Call follow-up {call['id']} · {task['title']}"
    book.event(task, "Call follow-up accepted", callId=call["id"], before=before, after={"title": task["title"], "dueAt": task["dueAt"], "ownerId": task["ownerId"]}, reason=note)
    book.check([task])
    call["continuedTaskId"] = task["id"]
