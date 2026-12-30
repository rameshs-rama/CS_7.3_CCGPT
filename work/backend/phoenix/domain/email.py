"""Email inbox (reference: email-v7.js, reply-attribution.js, the inbox part of v7-ui.js; MD-04, MD-06, MD-07).

One message is stored once per mailbox. A reply is one attempt with fixed words, sender and
recipients, and only its accepted result settles the customer messages it was chosen to answer.
Nothing leaves this desk: every provider result is recorded by a person.
"""
import re
import unicodedata

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import can_be_seen, from_ms, future, js_json, ms, size, stamp, trim
from .access import current_user, eligible_user, has_grant, task_owner_eligible, terminal
from .catalog import capture_snapshot, category_path, usable_category
from .classification import FIELDS
from .concerns import bind_reply_outcome, incoming, pending_escalations, screen_message, unanswered_mail
from .config import BRAND, STORE
from .evidence import pending_reply
from .markets import market_paused, market_row, route_contact, service_log
from .signals import review_flags
from .tasks import TaskBook

ADDRESS = re.compile(r"[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+")
CLASSIFY = "email-initial-classification"
RESULTS = {"accepted": "Accepted", "failed": "Failed", "unknown": "Outcome unknown"}
LANGUAGES = ("English", "French")
OTHER_CHANNELS = ("Phone", "Chat", "In person")
LABELS = {"human-composed": "Human-composed", "ai-assisted-demo": "AI-assisted demo · human reviewed", "external-email-unknown": "External email · authorship unknown", "customer-inbound": "Customer email"}
ACKNOWLEDGEMENTS = {
    "French": "Bonjour, merci de nous avoir contactés. Nous examinons votre demande et vous tiendrons informé(e).",
    "English": "Hello, thank you for contacting Phoenix. We are reviewing your query and will keep you updated.",
}
HOLDING = ("We are reviewing your query and will keep you updated", "Nous examinons votre demande et vous tiendrons informé",
           "We will check the following before we reply in detail", "Voici les points que nous allons vérifier avant de vous répondre")


def _norm(value):
    return trim(value).lower()


def _instant(value):
    at = ms(stamp(value)) if value else None
    if at is None:
        raise Refused("A valid email timestamp is required.")
    return from_ms(at)


def _next(ws, prefix):
    """The next free number. Records brought in from elsewhere keep theirs."""
    while True:
        found = f"{prefix}{ws.next_id('email')}"
        if not (ws.tickets.get(found) or ws.customers.get(found) or ws.outbox.get(found)):
            return found


def _aliases(customer):
    return [_norm(a if isinstance(a, str) else a.get("email") or a.get("value")) for a in (customer or {}).get("aliases") or []]


def _uses(customer, email):
    return _norm((customer or {}).get("email")) == email or email in _aliases(customer)


def _open_mailbox(ws, mailbox_id):
    mailbox = ws.mailboxes.get(mailbox_id)
    store = STORE.get((mailbox or {}).get("storeId"))
    if not store or mailbox["email"] != store["email"]:
        raise Refused("Choose an approved international support mailbox.")
    if mailbox["status"] != "Connected":
        raise Refused("This mailbox is not connected. Reconnect or resume it before continuing.")
    return mailbox


def may_reply(ws, user, ticket):
    return eligible_user(ws, user, "work", ticket) and eligible_user(ws, user, "emailSend", ticket)


def _writer(ws, ticket_id, supplied):
    user, ticket = current_user(ws, supplied), ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    if not may_reply(ws, user, ticket):
        raise Denied("Email send and ticket work permission within this market are required.")
    return user, ticket


def arrived(message):
    return ms(message.get("receivedAt") or message.get("recordedAt") or message.get("at")) or 0


def _order(message):
    return arrived(message), str(message["id"]).lower()


def conversation(ws, ticket_id):
    return sorted(ws.messages.where(ticketId=ticket_id), key=_order)


def latest_inbound(ws, ticket_id):
    return max(incoming(ws, ticket_id), key=_order, default=None)


# ---- receiving -----------------------------------------------------------------------------

def _held_because(values, approved):
    if not approved or values.get("domestic") is True or "rama" in _norm(values.get("business")):
        return "Outside portal scope — international Phoenix gravity-filter support only"
    if values.get("spam"):
        return "Spam — review separately"
    if values.get("autoSubmitted") and _norm(values["autoSubmitted"]) != "no":
        return "Automated message — no ticket or automatic reply"
    return ""


def _attachment(a):
    size = float(a.get("size") or 0)
    return {"name": str(a.get("name") or "Unnamed attachment"), "type": str(a.get("type") or "application/octet-stream"), "size": int(size) if size.is_integer() else size,
            "status": a["status"] if a.get("status") in ("Available", "Blocked", "Failed") else "Pending scan", "simulated": True}


def _valid_attachments(rows):
    if not isinstance(rows, list) or len(rows) > 25:
        raise Refused("Provide a valid attachment list with at most 25 attachments; review larger messages at the source.")
    for a in rows:
        try:
            fine = isinstance(a, dict) and 0 <= float(a.get("size") or 0) < float("inf")
        except (TypeError, ValueError):
            fine = False
        if not fine:
            raise Refused("Each attachment must contain valid metadata and a non-negative finite size. Review malformed attachments at the source.")


def message_key(mailbox_id, message_id):
    return js_json([mailbox_id, message_id])


def _open_ticket(ws, user, message, mailbox, has_receipt, paused, routing):
    """A new enquiry: one ticket for the receiving market, with one person asked to classify it."""
    store, sender = STORE[mailbox["storeId"]], message["from"]
    known = [c for c in ws.customers if _uses(c, sender)]
    match = "Email match — order ownership unverified" if len(known) == 1 else "Multiple matches — customer review required" if known else "New contact — identity unverified"
    customer = known[0] if len(known) == 1 else None
    if not customer:
        customer = {"id": _next(ws, "CUS-EMAIL-"), "name": message["fromName"] or sender, "email": sender, "phone": "", "country": store["country"], "aliases": [], "version": 1, "provisional": True}
        ws.customers.add(customer)
    due = future(24, message["receivedAt"])
    channel = ws.master("Query Channels").get("QUE-1")
    ticket = {
        "id": _next(ws, "EMAIL-"), "customerId": customer["id"], "subject": message["subject"], "description": message["text"], "category": "Needs classification", "categoryId": "CAT-15", "queryTypeId": "",
        "type": "Unclassified", "brand": BRAND, "storeId": store["id"], "country": store["country"], "order": "", "channel": (channel or {}).get("name") or "Email", "channelId": "QUE-1",
        "source": "Email integration (simulated)", "status": "Open", "owner": "Unassigned", "ownerId": "", "worker": "", "workerId": "", "created": ws.now, "received": message["receivedAt"], "recorded": ws.now,
        "creator": "Email service (demo)", "lastEditor": "Email service (demo)", "version": 1, "priority": "Normal", "nextAction": "Review email and classify issue", "due": due, "taskOwner": "Unassigned",
        "resolutionDue": due, "slaBasis": "Customer receipt · 24 hours" if has_receipt else "Receipt unavailable · entry time used", "resolvedAt": None, "productId": "", "product": "", "sku": "", "capacity": "",
        "events": [], "evidence": [], "test": False,
        "email": {"initialClassification": True, "mailboxId": mailbox["id"], "threadId": message["threadId"], "customerMatch": match, "candidateCustomerIds": [c["id"] for c in known],
                  "orderVerified": False, "needsReview": True, "unread": 0, "replyAttention": False}}
    capture_snapshot(ws, ticket)
    ws.tickets.add(ticket)
    step = {"ticketId": ticket["id"], "sourceType": "ticket", "step": CLASSIFY}
    eligible = [u for u in ws.users if task_owner_eligible(ws, u, step) and eligible_user(ws, u, "emailSend", ticket)]
    reviewer = (next((u for u in eligible if u["id"] == routing["leadId"]), None) if paused else None) or next((u for u in eligible if "cs" in u["roles"]), None) \
        or next((u for u in eligible if any(r in ("super", "head", "cm") for r in u["roles"])), None)
    if reviewer:
        ticket.update(owner=reviewer["name"], ownerId=reviewer["id"], taskOwner=reviewer["name"])
        TaskBook(ws, user).create(ticket_id=ticket["id"], step=CLASSIFY, title="Review incoming email classification", owner_id=reviewer["id"], due_at=due)
    return ticket


def receive_email(ws, user, values):
    """Store one message. A replay changes nothing, and a doubtful one waits outside the tickets."""
    user = current_user(ws, user)
    if not has_grant(ws, user, "read") or not (has_grant(ws, user, "work") or has_grant(ws, user, "integrationsManage")):
        raise Denied("Email intake review permission is required.")
    if not all(trim(values.get(k)) for k in ("mailboxId", "id", "threadId")):
        raise Refused("Mailbox, provider message ID and thread ID are required.")
    key = message_key(values["mailboxId"], values["id"])
    prior = ws.messages.get(key)
    if prior:
        return {"message": prior, "ticket": ws.tickets.get(prior.get("ticketId")), "ticketId": prior.get("ticketId"), "duplicate": True, "exception": prior["state"] == "Exception", "created": False}
    if len(values.get("text") or "") > 250000 or len(values.get("subject") or "") > 1000:
        raise Refused("This demo accepts email bodies up to 250,000 characters and subjects up to 1,000 characters. Review oversized content at its source.")
    files = values.get("attachments") or []
    _valid_attachments(files)
    sender = _norm(values.get("from"))
    if not ADDRESS.fullmatch(sender):
        raise Refused("A valid sender email address is required.")
    received = _instant(values.get("receivedAt") or ws.now)
    if ms(received) > ms(ws.now):
        raise Refused("Received time cannot be in the future.")
    mailbox = ws.mailboxes.get(values["mailboxId"])
    store = STORE.get((mailbox or {}).get("storeId"))
    reason = _held_because(values, bool(store) and mailbox["email"] == store["email"])
    if not reason:
        _open_mailbox(ws, values["mailboxId"])
    message = {"key": key, "id": values["id"], "mailboxId": values["mailboxId"], "threadId": values["threadId"], "from": sender, "fromName": trim(values.get("fromName")),
               "subject": trim(values.get("subject") or "(No subject)") or "(No subject)", "text": values.get("text") or "", "receivedAt": received, "recordedAt": ws.now, "direction": "inbound", "simulated": True,
               "ticketId": None, "customerId": None, "unread": True, "needsReview": True, "state": "Needs review", "reason": "", "orderVerified": False, "attachments": [_attachment(a) for a in files]}
    linked = next((m for m in ws.messages.where(mailboxId=values["mailboxId"], threadId=values["threadId"]) if m.get("ticketId") and m["state"] != "Exception"), None)
    ticket = ws.tickets.get(linked["ticketId"]) if linked else None
    if linked and not ticket:
        reason = "Conversation link unavailable — review before linking"
    if ticket and not reason and not any(m.get("from") == sender for m in incoming(ws, ticket["id"])) and not _uses(ws.customers.get(ticket["customerId"]), sender):
        reason = "Different sender in a known conversation — verify identity before linking"
    if reason:
        message.update(state="Exception", reason=reason, relatedTicketId=ticket["id"] if ticket else None)
        ws.messages.add(message)
        service_log(ws, None, user, "Email exception", reason)
        return {"message": message, "ticket": None, "ticketId": None, "duplicate": False, "exception": True, "created": False}
    paused, routing = market_paused(ws, store["country"]), (market_row(ws, store["country"]) or {}).get("routing")
    if paused and not routing:
        raise Refused("A monitored archive route is required for this mailbox.")
    created = ticket is None
    if created:
        ticket = _open_ticket(ws, user, message, mailbox, bool(values.get("receivedAt")), paused, routing)
    email = ticket.get("email") or {"mailboxId": mailbox["id"], "threadId": message["threadId"], "customerMatch": "Existing conversation — order ownership unverified", "candidateCustomerIds": [],
                                    "orderVerified": False, "needsReview": False, "unread": 0}
    email.update(unread=(email.get("unread") or 0) + 1, replyAttention=terminal(ticket))
    ticket["email"] = email
    message.update(ticketId=ticket["id"], customerId=ticket["customerId"], state="Needs review" if created else "Linked", candidateCustomerIds=list(email["candidateCustomerIds"]))
    ws.messages.add(message)
    mailbox["lastSyncedAt"] = ws.now
    late = "\nClosed/resolved conversation needs review; reopen explicitly if needed." if terminal(ticket) else ""
    event = service_log(ws, ticket, user, "Email ticket created" if created else "Customer email received", f"{message['subject']}\n{message['text']}{late}")
    event.update(at=received, emailMessageId=message["id"])
    screen_message(ws, ticket, message, user, created)
    route = route_contact(ws, ticket, message, user, created)
    return {"message": message, "ticket": ticket, "ticketId": ticket["id"], "duplicate": False, "exception": False, "created": created, **({"route": route} if route else {})}


def mark_reviewed(ws, ticket_id, user, *, version):
    """Reading is not answering: every message still needs its own outcome."""
    user, ticket = current_user(ws, user), ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    if not eligible_user(ws, user, "work", ticket):
        raise Denied("Ticket work permission within this market is required.")
    if ticket["version"] != version:
        raise Conflict("This ticket changed. Read its latest messages before marking the conversation reviewed.")
    if ticket.get("workerId") != user["id"]:
        raise Denied("Claim this ticket before marking the conversation reviewed.")
    messages = incoming(ws, ticket_id)
    if not ticket.get("email") or not messages:
        raise Refused("An incoming email conversation is required.")
    unread = [m for m in messages if m.get("unread")]
    for message in unread:
        message["unread"] = False
        if not message.get("reviewedAt") and not message.get("reviewedBy"):
            message.update(reviewedAt=ws.now, reviewedBy=user["id"])
    ticket["email"].update(unread=0, replyAttention=terminal(ticket) and bool(unanswered_mail(ws, ticket_id)), lastReviewedAt=ws.now, lastReviewedBy=user["id"])
    service_log(ws, ticket, user, "Email conversation reviewed", f"{len(unread)} incoming message(s) marked reviewed. Classification and ticket status are unchanged.")


def classify_email(ws, ticket_id, user, *, version, query_type_id, main_category_id, child_category_id="", product_id=""):
    """The first classification of an incoming email. Later corrections belong to a manager."""
    user, ticket = _writer(ws, ticket_id, user)
    if not (ticket.get("email") or {}).get("initialClassification") or ticket["categoryId"] != "CAT-15" or ticket["type"] != "Unclassified":
        raise Refused("Initial email classification is complete. Use the existing manager classification correction workflow.")
    if terminal(ticket):
        raise Refused("Reopen this ticket explicitly before classifying it.")
    if ticket["version"] != version:
        raise Conflict("This ticket changed. Review its latest version before classifying.")
    if ticket.get("workerId") != user["id"]:
        raise Denied("Claim this ticket before classifying it.")
    query = ws.master("Query Types").get(query_type_id)
    if not query or not query["active"] or query.get("deleted"):
        raise Refused("Select an active query type.")
    main = ws.category_nodes.get(main_category_id)
    if not main or main.get("parentId") or main["queryTypeId"] != query["id"] or not usable_category(ws, main):
        raise Refused("Select an active main category for this query type.")
    children = [n for n in ws.category_nodes.where(parentId=main["id"]) if usable_category(ws, n)]
    node = next((n for n in children if n["id"] == child_category_id), None) if children else main
    if not node or not children and child_category_id:
        raise Refused("Select an active child category for this main category.")
    product = ws.products.get(product_id)
    if product_id and (not product or product.get("deleted") or not product["active"] or product["brand"] not in (ticket["brand"], "Both brands")):
        raise Refused("Select an active product for this brand.")
    if any(r["status"] == "Approved" for r in ws.requests.where(ticketId=ticket_id)):
        raise Refused("An approved service request exists. Use the manager classification correction workflow.")
    detail = lambda name: (product or {}).get(name) or ""  # noqa: E731
    before = {k: ticket.get(k) or "" for k in FIELDS}
    after = {"type": query["name"], "queryTypeId": query["id"], "category": category_path(ws, node), "categoryId": node["id"], "productId": product_id or "", "product": detail("name"), "sku": detail("sku"), "capacity": detail("capacity")}
    ticket.update(after)
    ticket["email"].update(initialClassification=False, needsReview=False)
    before["categorySnapshot"] = ticket.get("categorySnapshot")
    after["categorySnapshot"] = dict(capture_snapshot(ws, ticket, replace=True))
    ticket.setdefault("classificationHistory", []).append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "reason": "Initial incoming email classification", "before": before, "after": after})
    for message in ws.messages.where(ticketId=ticket_id):
        if message["state"] == "Needs review":
            message.update(state="Linked", needsReview=False)
    book = TaskBook(ws, user)
    for task in ws.tasks.where(ticketId=ticket_id, step=CLASSIFY, status="open"):
        book.finish(task, "Initial email classification completed")
    service_log(ws, ticket, user, "Email classified", f"Initial classification: {after['category']}. Original customer message retained; order ownership remains unverified.")


# ---- replying ------------------------------------------------------------------------------

def _compact(value):
    return "".join(c for c in unicodedata.normalize("NFKD", str(value or "")).lower() if unicodedata.category(c)[0] in "LN")


def is_holding(text, original=""):
    """A holding message stays one with a signature, a new layout or small edits around it."""
    body = _compact(text)
    return any(x and x in body for x in map(_compact, (*ACKNOWLEDGEMENTS.values(), original, *HOLDING)))


def reply_review(ws, ticket):
    """Which human review the sender must confirm because of what the customer reported."""
    kinds = {m["escalation"]["kind"] for m in [*(m for m in incoming(ws, ticket["id"]) if not m.get("outcome")), *(ticket.get("pendingContacts") or [])] if m.get("escalation")}
    told = [e["text"] for e in ticket.get("events") or [] if e["type"] == "Customer reply received"] + [c.get("note") or "" for c in ws.calls.where(ticketId=ticket["id"])]
    other = review_flags(" ".join(told))
    if "Safety" in kinds or other["safety"]:
        return "Safety escalation reviewed"
    return "Service escalation reviewed" if "Service" in kinds or other["risky"] else ""


def _refuse_old_address(ws, ticket, recipients):
    """An address kept as history may belong to someone else by now (MD-12)."""
    customer = ws.customers.get(ticket["customerId"])
    if customer and any(_norm(a) != _norm(customer.get("email")) and _norm(a) in _aliases(customer) for a in recipients):
        raise Refused("This address is retained for history only. Verify the current customer address and use a new conversation or another confirmed contact channel.")


def actor_snapshot(user):
    return {"id": user["id"], "name": user["name"]}


def human_attribution(user, text, now):
    return {"schemaVersion": 1, "kind": "human-composed", "label": LABELS["human-composed"], "sentBy": actor_snapshot(user), "reviewedBy": actor_snapshot(user), "finalConfirmedAt": now, "finalText": trim(text),
            "editedBeforeApproval": False, "editedAfterApproval": False, "editedFromOriginal": False, "providerPreference": None, "model": None, "promptVersion": None,
            "sourceLabel": "Composed in the portal and finally reviewed by a person. No linked AI draft.", "simulation": True, "sources": []}


def attribution_of(message):
    """Who wrote a stored message. Without evidence nothing is claimed."""
    if message.get("attribution"):
        return message["attribution"]
    kind = "customer-inbound" if message["direction"] == "inbound" else "external-email-unknown"
    return {"schemaVersion": 1, "kind": kind, "label": LABELS[kind], "model": None, "promptVersion": None,
            "sourceLabel": "Incoming customer message" if kind == "customer-inbound" else "No portal draft or staff authorship evidence is attached. Do not infer AI or human origin from the sender address."}


def queue_reply(ws, ticket_id, user, *, version, text, cc=(), final_confirmed=False, escalation_review="", responds_to=None, language=None, acknowledgement=False, composer=None):
    """Reserve one attempt. Until its result is known no second reply can be queued. `composer` names the AI draft the sender saw, if any."""
    from . import ai_drafts  # it builds on this module
    user, ticket = _writer(ws, ticket_id, user)
    if terminal(ticket):
        raise Refused("Reopen this ticket explicitly before sending a new reply.")
    if ticket["version"] != version:
        raise Conflict("This ticket changed. Review its latest version before sending.")
    if ticket.get("workerId") != user["id"]:
        raise Denied("Claim this ticket before sending a reply.")
    text = trim(text)
    if not can_be_seen(text):
        raise Refused("Write a reply before sending.")
    mailbox, latest = _open_mailbox(ws, (ticket.get("email") or {}).get("mailboxId")), latest_inbound(ws, ticket_id)
    if not latest or latest["mailboxId"] != mailbox["id"]:
        raise Refused("An eligible incoming conversation is required.")
    if any(o["status"] in ("Queued", "Outcome unknown") for o in ws.outbox.where(ticketId=ticket_id)):
        raise Refused("A reply is queued or its outcome is unknown. Check it before sending another reply.")
    copies = list(dict.fromkeys(filter(None, map(_norm, cc.split(",") if isinstance(cc, str) else cc))))
    _refuse_old_address(ws, ticket, [latest["from"], *copies])
    if any(not ADDRESS.fullmatch(x) for x in copies):
        raise Refused("Each CC must be a valid email address.")
    if final_confirmed is not True:
        raise Refused("Confirm that you reviewed the final reply and recipients before queueing.")
    attribution = ai_drafts.provenance(ws, user, ticket_id, version=version, text=text, shown=composer) or human_attribution(user, text, ws.now)
    review = reply_review(ws, ticket)
    if review and escalation_review != review:
        raise Refused("Confirm human review of this escalation before queueing a reply.")
    if pending_escalations(ws, ticket):
        raise Refused("A manager must record a decision on each open escalation before a reply can be queued.")
    language = language or STORE[mailbox["storeId"]].get("language") or "English"
    if language not in LANGUAGES:
        raise Refused("Choose the language of the current reply.")
    waiting = unanswered_mail(ws, ticket_id)
    holding = acknowledgement is True or is_holding(text, attribution.get("originalText") or "")
    chosen = [] if holding else [m["id"] for m in waiting] if responds_to is None else list(dict.fromkeys(responds_to))
    if any(i not in {m["id"] for m in waiting} for i in chosen):
        raise Refused("The selected customer messages changed. Review the conversation.")
    if not holding and waiting and not chosen:
        raise Refused("Select the messages this reply answers or mark it as an acknowledgement only.")
    first = {"at": ws.now, "actorId": user["id"], "status": "Queued", **({"action": "Acknowledgement only · no answer credit"} if holding else {})}
    item = {"language": language, "acknowledgementOnly": holding, "respondsTo": chosen, "reviewedTaskIds": [m["escalation"]["taskId"] for m in waiting if m.get("escalation")], "id": _next(ws, "OUT-EMAIL-"),
            "ticketId": ticket_id, "mailboxId": mailbox["id"], "threadId": latest["threadId"], "inReplyTo": latest["id"], "from": mailbox["email"], "to": latest["from"], "cc": copies, "text": text,
            "subject": latest["subject"], "status": "Queued", "actorId": user["id"], "actor": user["name"], "baseVersion": version, "queuedAt": ws.now, "createdAt": ws.now, "updatedAt": ws.now,
            "history": [first], "simulated": True, "attribution": attribution}
    if review:
        reviewed = ", ".join(f"{m['id']} · {m['escalation']['reviewedBy']}" for m in waiting if m.get("escalation")) or latest["id"]
        item["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "status": "Queued", "action": review, "text": "Human review confirmed for " + reviewed})
    ai_drafts.release(ws, ticket_id, user)
    ws.outbox.add(item)
    service_log(ws, ticket, user, "Email queued (simulated)", f"Reply queued from {item['from']} to {item['to']}. No real message has been sent.")
    return item


def record_result(ws, item_id, user, result):
    """What the provider did with one attempt. Accepted is not delivered, and not a completed remedy."""
    user, item = current_user(ws, user), ws.outbox.get(item_id)
    if not item:
        raise NotFound("Queued reply not found.")
    user, ticket = _writer(ws, item["ticketId"], user)
    if item["actorId"] != user["id"] and not has_grant(ws, user, "integrationsManage"):
        raise Denied("Only the sending agent or integration administrator can simulate this result.")
    status = RESULTS.get(result)
    if not status:
        raise Refused("Choose accepted, failed or unknown.")
    if ms(ws.now) < max(ms(item["queuedAt"]), ms(item.get("updatedAt") or item["queuedAt"])):
        raise Refused("The result cannot be earlier than the last recorded email attempt or update.")
    if item["status"] == status:
        return item
    if item["status"] not in ("Queued", "Outcome unknown"):
        raise Refused("This reply already has a final result.")
    if status == "Accepted" and item["status"] == "Queued":
        _refuse_old_address(ws, ticket, [item["to"], *item["cc"]])
    item.update(status=status, resultAt=ws.now, updatedAt=ws.now)
    item["history"].append({"at": ws.now, "actorId": user["id"], "status": status})
    if status == "Accepted":
        bind_reply_outcome(ws, item, {"kind": "Accepted demo reply", "actorId": item["actorId"], "channel": "Email", "reference": item["id"], "at": ws.now, "recordedAt": ws.now})
        ticket["email"]["replyAttention"] = terminal(ticket) and bool(unanswered_mail(ws, ticket["id"]))
        ws.messages.add({"key": message_key(item["mailboxId"], item["id"]), **{k: item[k] for k in ("id", "mailboxId", "threadId", "ticketId", "from", "to", "subject", "text", "attribution")}, "cc": list(item["cc"]),
                         "customerId": ticket["customerId"], "direction": "outbound", "state": "Accepted", "unread": False, "needsReview": False, "recordedAt": ws.now, "receivedAt": None, "simulated": True})
    service_log(ws, ticket, user, f"Email {status.lower()} (simulated)", f"{item['id']}: {status}. " + (
        "Simulated provider acceptance only; delivery and remedy completion are not confirmed." if status == "Accepted" else "No resend or ticket lifecycle change was performed."))
    return item


def record_alternative(ws, ticket_id, user, *, version, attempt_id, channel, evidence, confirmed):
    """The customer was answered another way. The email attempt keeps its own result."""
    user, ticket = _writer(ws, ticket_id, user)
    if ticket["version"] != version:
        raise Conflict("Start work and open the current conversation before recording contact.")
    if terminal(ticket) or ticket.get("workerId") != user["id"]:
        raise Refused("Start work and open the current conversation before recording contact.")
    item, evidence = pending_reply(ws, ticket_id), trim(evidence)
    if not item or item["id"] != attempt_id:
        raise Refused("Reply status changed. Review the latest conversation.")
    if channel not in OTHER_CHANNELS or not evidence or size(evidence) > 2000 or confirmed is not True:
        raise Refused("Confirm the alternative contact and provide evidence of the answer shared with the customer.")
    if ms(ws.now) < ms(item.get("updatedAt") or item["queuedAt"]):
        raise Refused("Contact cannot predate the latest email update.")
    item["history"].append({"action": "Alternative contact confirmed", "at": ws.now, "actorId": user["id"], "actor": user["name"], "status": item["status"], "channel": channel, "evidence": evidence, "text": f"{channel} · {evidence}"})
    item["updatedAt"] = ws.now
    bind_reply_outcome(ws, item, {"kind": "Alternative contact", "actorId": user["id"], "channel": channel, "reference": evidence, "at": ws.now, "recordedAt": ws.now})
    service_log(ws, ticket, user, "Alternative contact confirmed", f"{item['id']} · {channel} · {evidence}")
