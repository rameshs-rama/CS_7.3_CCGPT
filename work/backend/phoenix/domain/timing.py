"""When things happened and when they are due (reference: intake-history.js, MD-03, MD-04).

An event keeps two times: when it occurred and when it was entered. Earlier contact needs a
reason and evidence, and can never complete later work or move a case deadline.
"""
import re

from ..errors import Refused
from ..js import from_ms, ms, size, written

HISTORY_REASONS = ("Earlier email", "Earlier phone call", "Migration", "Delayed evidence", "Other verified history")
ANSWER_CHANNELS = ("Email", "Phone", "Chat", "In person")
_LOCAL = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d", re.ASCII)


def minute(value):
    at = ms(value)
    return None if at is None else at // 60000


def _minutes(start, end):
    left, right = ms(start), ms(end)
    return (right - left) // 60000 if left is not None and right is not None and right >= left else None


def predates(at, created):
    left, right = minute(at), minute(created)
    return left is not None and right is not None and left < right


def ist_input(value):
    """The instant of a date and time typed in IST, or None when it is not a real date."""
    return ms(value + "+05:30") if isinstance(value, str) and _LOCAL.fullmatch(value) else None


def future_time(value, now):
    at = ist_input(value)
    if at is None or at <= ms(now):
        raise Refused("Select a future follow-up time (IST).")
    return value + "+05:30"


def validate_due(value, now):
    """The next deadline somebody agrees to."""
    try:
        return future_time(value, now)
    except Refused as error:
        raise Refused("Choose a future deadline in IST.") from error


def manual_activity(ticket, *, at, recorded_at, kind, reason=None, reference=None, allow_history=False, corrected_from=None, task_id=None):
    event, entry = ms(at), ms(recorded_at)
    if event is None and re.fullmatch(_LOCAL.pattern + r"\+05:30", str(at or ""), re.ASCII):
        raise Refused("Check the calendar date of this activity.")
    if event is None or entry is None or event > entry:
        raise Refused("Select a valid occurrence time up to now (IST).")
    detail = {"at": at, "recordedAt": recorded_at}
    if corrected_from and corrected_from != at and ms(corrected_from) is not None:
        detail["correctedFrom"] = corrected_from
    if not predates(at, ticket.get("created")):
        return detail
    if not allow_history or reason not in HISTORY_REASONS:
        raise Refused("This activity predates the ticket. Correct the date or choose Record earlier contact and select a reason.")
    evidence = written(reference)
    if not 3 <= size(evidence) <= 250:
        raise Refused("Enter an email, call or evidence reference (3 to 250 characters).")
    if task_id or kind == "Remedy outcome confirmed":
        raise Refused("Earlier evidence cannot complete a later task or remedy. Record it separately without selecting a task.")
    if any(e.get("type") == kind and e.get("historicalReference") == evidence and ms(e["at"]) == event for e in ticket.get("events") or []):
        raise Refused("This earlier contact is already recorded. Check Conversation & activity.")
    return {**detail, "historicalReason": reason, "historicalReference": evidence}


def outside_proof(values, since, now):
    """Evidence of a reply given outside the desk: channel, real time and an identifiable reference."""
    reference, at = written(values.get("reference")), ist_input(values.get("contactAt"))
    earliest, latest = ms(since), ms(now)
    if at is None or latest is None or at > latest or earliest is None or earliest > latest or at // 60000 < earliest // 60000:
        raise Refused("Choose an actual contact time from receipt or escalation review up to now (IST).")
    if values.get("channel") not in ANSWER_CHANNELS or not 3 <= size(reference) <= 250 or values.get("confirmed") is not True:
        raise Refused("Confirm the actual channel and enter a short evidence reference.")
    return {"kind": "Outside reply", "channel": values["channel"], "reference": reference, "at": from_ms(max(at, earliest)), "recordedAt": now}


def historical_proof(ticket, reason, proof, kind):
    return {**proof, **manual_activity(ticket, at=proof["at"], recorded_at=proof["recordedAt"], kind=kind, allow_history=bool(reason), reason=reason, reference=proof["reference"])}


def check_answer_time(proof, questions):
    if proof and (ms(proof["at"]) is None or any(predates(proof["at"], q["createdAt"]) for q in questions)):
        raise Refused("This reply predates a selected question. Check the time or record it as earlier activity without completing later work.")
    return proof


def case_timing(ticket):
    """Entry delay, customer wait and lateness, each on its own clock. Impossible intervals are left out."""
    recorded = ticket.get("recorded") or ticket.get("created")
    entry, resolved = _minutes(ticket.get("received"), recorded), _minutes(recorded, ticket.get("resolvedAt")) is not None
    trusted, due = entry is not None and not str(ticket.get("slaBasis") or "").startswith("Receipt unavailable"), ms(ticket.get("resolutionDue"))
    return {"ticket_entry_minutes": entry if trusted else None,
            "customer_wait_minutes": _minutes(ticket.get("received"), ticket.get("resolvedAt")) if trusted and resolved else None,
            "resolution_delay_minutes": max(0, (ms(ticket["resolvedAt"]) - due) // 60000) if resolved and due is not None else None}


def commitment_timing(task, ticket):
    task, ticket = task or {}, ticket or {}
    if not task or task.get("coverage") != "complete":
        compliance = "Unverified"
    elif task.get("firstMissedAt"):
        compliance = "Missed"
    else:
        compliance = {"completed": "On time", "cancelled": "Cancelled"}.get(task["status"], "Open")
    return {**case_timing(ticket), "case_due": task.get("caseDueAt") or ticket.get("resolutionDue") or "", "question_due": task.get("questionDueAt") or "",
            "recovery_due": task.get("recoveryDueAt") or "", "followup_compliance": compliance}


def missed_summary(tasks, tickets):
    known = {t["id"]: t for t in tickets}
    cases = [case_timing(known[i]) for i in dict.fromkeys(t.get("ticketId") for t in tasks) if i in known]

    def metric(key):
        values = [c[key] for c in cases if c[key] is not None]
        return f"{int(sum(values) / len(values) + 0.5)} min ({len(values)}/{len(cases)})" if values else f"No valid times (0/{len(cases)})"
    return {"entry": metric("ticket_entry_minutes"), "wait": metric("customer_wait_minutes"), "delay": metric("resolution_delay_minutes"), "missed": sum(bool(t.get("firstMissedAt")) for t in tasks)}
