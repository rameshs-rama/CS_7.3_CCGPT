"""Ticket facts shared by every screen that lists tickets (reference: portal.js ticketRows, log)."""


def ticket_log(ws, ticket, user, kind, text, **extra):
    """portal.js log(): an entry on the ticket that also moves its revision."""
    ticket.setdefault("events", []).append({"at": ws.now, "recordedAt": ws.now, "actorId": user["id"], "actor": user["name"], "type": kind, "text": text, **extra})
    ticket.update(lastEditor=user["name"], version=ticket["version"] + 1)


def staff_label(ws, user_id, fallback=""):
    """The person's name, with the account ID when two people share a name."""
    user = ws.users.get(user_id)
    if not user:
        return fallback
    return user["name"] + (f" · {user_id}" if any(u["id"] != user_id and u["name"] == user["name"] for u in ws.users) else "")


def current_requests(ws, ticket_id):
    return [r for r in ws.requests.where(ticketId=ticket_id) if not r.get("supersededBy")]


def question_summary(ticket):
    questions = ticket.get("questions") or []
    waiting = sum(q["status"] != "Answered" for q in questions)
    return f"{len(questions)} question{'' if len(questions) == 1 else 's'} · {f'{waiting} pending' if waiting else 'all answered'}" if questions else ""


def ticket_row(ws, ticket):
    return {**{k: ticket.get(k) for k in ("id", "customerId", "subject", "category", "status", "brand", "country", "created", "nextAction")},
            "customer": ws.customers.get(ticket["customerId"])["name"], "order": ticket.get("order") or (ticket.get("shopifyLink") or {}).get("orderName") or "",
            "owner": staff_label(ws, ticket.get("ownerId"), ticket.get("owner") or ""), "worker": staff_label(ws, ticket.get("workerId"), ticket.get("worker") or ""),
            "questions": question_summary(ticket),
            "decisions": [{"kind": r["kind"], "status": r["status"], "reason": (r.get("decisionReason") or r.get("reason")) if r["status"] == "Rejected" else ""} for r in current_requests(ws, ticket["id"])]}
