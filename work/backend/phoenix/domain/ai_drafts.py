"""Review-only reply drafts (reference: ai-assist-v7.js). A fixed demonstration text: no model, provider or network is used.

A draft is a suggestion bound to one state of the ticket, the messages, the settings and the published
guidance. When any of them moves on, the draft can no longer be approved, used or queued (MD-06).
"""
import copy
import json
import re
import unicodedata

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import canonical, trim, written
from .access import can, terminal
from .automation import ai_event, store_of
from .config import STORE
from .email import LABELS, LANGUAGES, actor_snapshot, may_reply, reply_review
from .knowledge import published
from .markets import holds, market_paused, service_log
from .signals import review_flags

SOURCE = "Deterministic demonstration — no model called"
CHANGED = "The draft changed. Reopen its latest version."
_TICKET = ("status", "type", "categoryId", "productId", "customerId", "order", "storeId", "country", "subject", "description", "email", "shopifyLink")
_EVIDENCE = ("id", "version", "title", "body", "storeId", "language", "productId", "categoryId", "reviewDueAt", "publishedAt", "publishedBy")
_TOPICS = {"Dimensions": ("Filter dimensions", "Dimensions du filtre"), "Compatibility": ("Product compatibility", "Compatibilité du produit"), "Available sizes": ("Available sizes", "Tailles disponibles"),
           "Available models": ("Available models", "Modèles disponibles"), "Cartridge compatibility": ("Cartridge compatibility", "Compatibilité des cartouches"), "Post-treatment options": ("Post-treatment options", "Options de post-traitement")}
_OPENING = {"English": "Hello, thank you for your message.\n\nWe will check the following before we reply in detail.\n", "French": "Bonjour, merci pour votre message.\n\nVoici les points que nous allons vérifier avant de vous répondre.\n"}
_GENERAL = {"English": "Hello, thank you for your question.\n\nCould you please confirm the exact filter model and the detail you would like us to check? This will help us review the relevant product guidance before providing a specific answer.",
            "French": "Bonjour, merci pour votre question.\n\nPourriez-vous confirmer le modèle exact de votre filtre et préciser le point que vous souhaitez vérifier ? Ces informations nous aideront à consulter la documentation du produit avant de vous apporter une réponse précise."}
_SENTENCE = re.compile(r"[?!;\n]+|[.](?!\d)", re.ASCII)
_ROUTINE = [re.compile(p, re.ASCII) for p in (
    r"(?:thank(?:s| you)(?: very much)?|merci(?: beaucoup)?)",
    r"(?:please )?(?:check|review|verify|confirm)(?: (?:one more|the|this|another|the same))?(?: (?:correct|right|recommended))? (?:detail|point|question|information|size|model|dimensions)(?: before (?:replying|answering))?",
    r"(?:i confirm |it is |c'est )?(?:the |le )?\d{1,3}\s*(?:litres?|liters?|l)(?: model| modele)?",
    r"(?:(?:our|my|the) )?(?:available )?(?:(?:counter|cabinet|shelf|kitchen|unit|filter) )?(?:height|width|depth|space|hauteur|largeur|profondeur) (?:is |est )?\d{1,4}(?:[.,]\d{1,2})?\s*(?:cm|mm|m|inches|inch|in)")]


# ---- who and when --------------------------------------------------------------------------

def _paused_market(ws, ticket):
    mailbox = STORE.get((ticket.get("email") or {}).get("mailboxId")) or {}
    return market_paused(ws, ticket["country"]) or market_paused(ws, mailbox.get("country"))


def _claimed(ws, user, ticket_id, version):
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    if _paused_market(ws, ticket):
        raise Refused("AI drafts are paused for archived markets. Use a human reply.")
    if not (can(ws, user, "read") and can(ws, user, "kbRead") and holds(ws, user, "work", ticket["country"]) and holds(ws, user, "aiDraft", ticket["country"])):
        raise Denied("Knowledge read, AI draft and ticket work permission within this market are required.")
    if ticket["version"] != version:
        raise Conflict("The ticket changed. Review its latest version first.")
    if ticket.get("workerId") != user["id"]:
        raise Denied("Claim this ticket before using AI assistance.")
    return ticket


def _enabled(settings):
    if settings["mode"] != "Drafts for review" or settings["globalPaused"]:
        raise Refused("AI drafts are paused or switched off.")
    if settings["knowledgeRequired"] is not True or any(settings[k] is not False for k in ("autoSend", "autoClose", "autoReviews")):
        raise Refused("Only review-only automation settings are supported.")


def may_see(ws, user, ticket):
    return can(ws, user, "kbRead") and holds(ws, user, "read", ticket["country"]) and holds(ws, user, "aiDraft", ticket["country"])


def offered(ws, user, ticket):
    """Whether the ticket and its conversation show the button."""
    return can(ws, user, "aiDraft") and can(ws, user, "kbRead") and holds(ws, user, "work", ticket["country"]) and bool(ws.messages.where(ticketId=ticket["id"]))


def draft_of(ws, user, draft_id):
    """A draft and its ticket, for somebody who may read both."""
    draft = ws.ai_drafts.get(draft_id)
    if not draft:
        raise NotFound("Draft not found.")
    ticket = ws.tickets.get(draft["ticketId"])
    if not may_see(ws, user, ticket):
        raise Denied("AI draft access is not available.")
    return draft, ticket


# ---- what the draft rests on ----------------------------------------------------------------

def _inbound(ws, ticket):
    return [m for m in ws.messages.where(ticketId=ticket["id"]) if m["direction"] == "inbound" and m.get("state") != "Exception"]


def _said(ws, ticket):
    """Everything the customer raised or the team noted, in every channel."""
    return {
        "questions": [{k: q.get(k) for k in ("id", "type", "queryTypeId", "categoryId", "category", "productIds", "text", "status", "answeredAt")} for q in ticket.get("questions") or []],
        "inbound": [{k: m.get(k) for k in ("key", "id", "subject", "text", "unread", "state")} for m in _inbound(ws, ticket)],
        "activity": [{k: e.get(k) for k in ("at", "recordedAt", "type", "text")} for e in ticket.get("events") or [] if e["type"] in ("Customer reply received", "Internal note")],
        "calls": [{"id": c["id"], "note": c.get("note") or "", "disposition": c.get("disposition") or "", "notes": [{"at": h["at"], "note": h["note"]} for h in c.get("history") or [] if h.get("note")]} for c in ws.calls.where(ticketId=ticket["id"])]}


def _snapshot(ws, ticket):
    return canonical({**{k: ticket.get(k) for k in _TICKET}, "storeId": store_of(ticket), "communications": _said(ws, ticket)})


def _routine(value):
    """A thank-you or a plain measurement. Every sentence has to be one; anything else is a person's decision."""
    plain = re.sub("[\u0300-\u036f]", "", unicodedata.normalize("NFD", str(value or ""))).lower()  # line breaks still separate sentences
    said = [s for s in map(trim, _SENTENCE.split(plain)) if s]
    return bool(said) and all(any(p.fullmatch(s) for p in _ROUTINE) for s in said)


def _basis(ws, ticket, language):
    """The matching published guidance, and every reason why a person must handle the reply instead."""
    store_id, mail, said, reasons = store_of(ticket), ticket.get("email") or {}, _said(ws, ticket), []
    questions, inbound = said["questions"], said["inbound"]
    if (STORE.get(store_id) or {}).get("country") != ticket["country"]:
        reasons.append("Confirm the support store and market.")
    if ticket["type"] == "Unclassified" or ticket.get("categoryId") == "CAT-15" or ticket.get("category") == "Needs classification":
        reasons.append("Classify this incoming email before preparing an evidence-based reply.")
    if (mail.get("unread") or 0) > 0 or any(m["unread"] for m in inbound):
        reasons.append("Read the new customer message and mark the conversation reviewed.")
    if len(mail.get("candidateCustomerIds") or []) > 1 or re.search("multiple|conflict|ambiguous", mail.get("customerMatch") or "", re.I):
        reasons.append("Resolve the conflicting customer identity before using AI guidance.")
    service = any(getattr(ws, name).where(ticketId=ticket["id"]) for name in ("requests", "returns", "refunds", "disputes"))
    words = [ticket.get("subject"), ticket.get("description"), ticket.get("category"), *(x for q in questions for x in (q["category"], q["text"])), *(x for m in inbound for x in (m["subject"], m["text"])), *(e["text"] for e in said["activity"]),
             *(x for c in said["calls"] for x in (c["note"], *(n["note"] for n in c["notes"])))]
    flags, manual = review_flags(" ".join(str(w or "") for w in words)), reply_review(ws, ticket)
    if flags["safety"] or manual.startswith("Safety"):
        reasons.append("Human safety review required. Review the latest customer messages and use the existing safety and escalation process before preparing a routine reply.")
    if ticket["type"] == "Complaint" or any(q["type"] == "Complaint" for q in questions) or service or flags["risky"] or manual.startswith("Service"):
        reasons.append("Human service review required. Follow the existing approval and safety workflows. Do not promise a refund, replacement, waiver or other remedy.")
    captured = {q.get("sourceMessageId") for q in ticket.get("questions") or []}
    if any(not _routine(m["text"]) for m in inbound[1:] if m["id"] not in captured):
        reasons.append("Human review required for a changed customer message. Capture new questions or handle the reply manually.")
    pending = [q for q in questions if q["status"] != "Answered"]
    if questions and not pending:
        reasons.append("All captured questions are answered. Check for any new questions before writing a reply.")
    sources, missing = {}, []
    for q in pending if questions else [{"categoryId": ticket.get("categoryId"), "productIds": [ticket["productId"]] if ticket.get("productId") else []}]:
        found = [published(ws, store_id=store_id, language=language, product_id=p, category_id=q["categoryId"] or "") for p in q["productIds"] or [""]]
        sources.update((s["id"], s) for rows in found for s in rows)
        if not all(found):
            missing.append(questions.index(q) + 1 if questions else 0)
    if missing:
        reasons.append("No current published guidance matches this store, language, category and product" + (" for " + ", ".join(f"Q{n}" for n in missing) if questions else "") + ".")
    return {"storeId": store_id, "sources": list(sources.values()), "reasons": reasons, "pending": pending}


def _evidence(source):
    return [source.get(k) for k in _EVIDENCE]


def _still_valid(ws, ticket, draft):
    settings = ws.setting("ai")
    _enabled(settings)
    if terminal(ticket):
        raise Refused("Reopen this ticket explicitly before using a reply draft.")
    if draft["ticketVersion"] != ticket["version"] or json.loads(draft["contextSnapshot"]) != json.loads(_snapshot(ws, ticket)):
        raise Conflict("The ticket or customer message changed. Generate a fresh draft.")
    if draft["settingsVersion"] != settings["version"]:
        raise Conflict("Automation settings changed. Generate a fresh draft.")
    current = _basis(ws, ticket, draft["language"])
    held = [_evidence(s) for s in current["sources"]]
    if any(_evidence(s) not in held for s in draft["sources"]):
        raise Conflict("Published guidance changed, expired or was archived. Generate a fresh draft.")
    if draft["requiresHandoff"] or current["reasons"]:
        raise Refused("Human handoff required: " + (draft["handoffReason"] or " ".join(current["reasons"])))


# ---- actions -------------------------------------------------------------------------------

def _acknowledgement(pending, language):
    """Approved labels only. Customer words, notes and guidance never reach a customer-facing draft."""
    names = [_TOPICS.get(str(q["category"]).split(" > ")[-1]) for q in pending]
    return _OPENING[language] + "\n".join("• " + (name[language == "French"] if name else f"Question {n}") for n, name in enumerate(names, 1))


def _step(ws, user, draft, action, **more):
    draft["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "action": action, "status": draft["status"], **more})
    draft.update(version=draft["version"] + 1, updatedAt=ws.now)


def generate(ws, user, ticket_id, *, version, language="English"):
    settings, ticket = ws.setting("ai"), _claimed(ws, user, ticket_id, version)
    _enabled(settings)
    if terminal(ticket):
        raise Refused("Reopen this ticket explicitly before preparing a reply.")
    if language not in LANGUAGES:
        raise Refused("Select English or French for this demonstration.")
    basis = _basis(ws, ticket, language)
    handoff, pending = bool(basis["reasons"]), basis["pending"]
    text = "Internal handoff suggestion — not a customer reply.\n" + "\n".join(basis["reasons"]) if handoff else _acknowledgement(pending, language) if pending else _GENERAL[language]
    draft = {"id": f"AI-DRAFT-{ws.next_id('ai_draft')}", "version": 1, "ticketId": ticket["id"], "storeId": basis["storeId"], "status": "Draft", "text": text, "originalText": text, "edited": False, "language": language, "ticketVersion": ticket["version"],
             "settingsVersion": settings["version"], "provider": settings["provider"], "contextSnapshot": _snapshot(ws, ticket), "sources": basis["sources"], "requiresHandoff": handoff, "handoffReasons": basis["reasons"], "handoffReason": " ".join(basis["reasons"]),
             "createdAt": ws.now, "updatedAt": ws.now, "createdBy": user["id"], "generatedBy": actor_snapshot(user), "history": [{"at": ws.now, "actorId": user["id"], "action": "Generated", "status": "Draft"}], "simulation": True, "sourceLabel": SOURCE,
             "model": None, "promptVersion": None, "templateVersion": "demo-question-acknowledgement-v1" if pending else "demo-acknowledgement-v1"}
    ws.ai_drafts.add(draft)
    ai_event(ws, user, "Draft generated", ticket, draft, handoff=handoff, detail=draft["handoffReason"] if handoff else "Draft uses published demonstration guidance.")
    return draft


def _open(ws, user, draft_id, version, draft_version):
    draft = ws.ai_drafts.get(draft_id)
    if not draft:
        raise NotFound("AI draft not found.")
    ticket = _claimed(ws, user, draft["ticketId"], version)
    if draft_version is not None and draft_version != draft["version"]:
        raise Conflict(CHANGED)
    return draft, ticket


def review(ws, user, draft_id, *, version, draft_version=None, action, text=None, reason=""):
    """Approving a draft approves its words only, never a remedy, refund or other service decision."""
    draft, ticket = _open(ws, user, draft_id, version, draft_version)
    if action not in ("approve", "reject"):
        raise Refused("Choose approve or reject.")
    if draft["status"] != "Draft":
        raise Refused("Only a draft awaiting review can be approved or rejected.")
    reason = written(reason)
    if action == "reject" and draft["requiresHandoff"] and reply_review(ws, ticket) and not reason:
        raise Refused("Record who is handling the escalation and the next action.")
    if action == "approve":
        _still_valid(ws, ticket, draft)
        words = written(draft["text"] if text is None else text)
        if not words:
            raise Refused("Review a non-empty reply before approving.")
        draft.update(text=words, status="Approved", approvedBy=user["id"], approvedAt=ws.now)
    else:
        draft.update(status="Rejected", rejectedBy=user["id"], rejectedAt=ws.now)
    draft.update(reviewedBy=actor_snapshot(user), edited=draft["text"] != draft["originalText"], reviewReason=reason)
    _step(ws, user, draft, action, reason=reason, edited=draft["edited"])
    ai_event(ws, user, "Draft approved" if action == "approve" else "Draft rejected", ticket, draft, edited=draft["edited"], detail=reason)
    return draft


def composer(ws, ticket_id, user_id):
    """The AI draft linked to this person's reply box. Only the desk writes it, so a screen cannot claim another origin."""
    link = ws.composer_links.get(f"{ticket_id}|{user_id}")
    return link if link and link["draftId"] else None


def _bind(ws, ticket_id, user, draft, action, discarded=""):
    key = f"{ticket_id}|{user['id']}"
    link = ws.composer_links.get(key) or ws.composer_links.add({"id": key, "ticketId": ticket_id, "staffId": user["id"], "draftId": "", "draftVersion": None, "history": []})
    if action:
        link["history"].append({"at": ws.now, "actor": actor_snapshot(user), "ticketId": ticket_id, "action": action, "previousDraftId": link["draftId"], "discardedText": discarded})
    link.update(draftId=draft["id"] if draft else "", draftVersion=draft["version"] if draft else None)


def use(ws, user, draft_id, *, version, draft_version=None, discarded=""):
    """Places approved words in this person's reply box. Nothing is queued or sent. Words already there stay on file."""
    draft, ticket = _open(ws, user, draft_id, version, draft_version)
    if draft["status"] != "Approved":
        raise Refused("Approve this draft before placing it in the reply composer.")
    _still_valid(ws, ticket, draft)
    draft.update(status="Used in reply", usedAt=ws.now, usedBy=user["id"], usedActor=actor_snapshot(user))
    _step(ws, user, draft, "Placed in reply composer", edited=draft["edited"])
    _bind(ws, ticket["id"], user, draft, "Replaced by an approved draft" if discarded and discarded != draft["text"] else "", discarded)
    ai_event(ws, user, "Draft used in reply", ticket, draft, edited=draft["edited"], detail="Text placed in the composer only. No message queued or sent.")
    return draft


def start_human(ws, user, ticket_id, *, version, discarded=""):
    """An empty reply with no AI origin. The earlier draft and what was in the box stay on file."""
    ticket = ws.tickets.get(ticket_id)
    if not ticket:
        raise NotFound("Ticket not found.")
    if not may_reply(ws, user, ticket):
        raise Denied("Email send and ticket work permission within this market are required.")
    if terminal(ticket):
        raise Refused("Reopen this ticket explicitly before preparing a reply.")
    if ticket["version"] != version:
        raise Conflict("This ticket changed. Reopen its latest conversation.")
    if ticket.get("workerId") != user["id"]:
        raise Denied("Claim this ticket before preparing a reply.")
    _bind(ws, ticket_id, user, None, "Started new human reply", discarded)
    service_log(ws, ticket, user, "Reply composer restarted", "Started an empty human reply; earlier AI draft and composer history retained.")


def provenance(ws, user, ticket_id, *, version, text, shown):
    """Checked again when a reply is queued. `shown` is the draft the sender's screen named, or None for a human reply."""
    link = composer(ws, ticket_id, user["id"])
    if (shown and (shown.get("draftId"), shown.get("draftVersion"))) != (link and (link["draftId"], link["draftVersion"])):
        raise Conflict("The reply draft changed after this composer opened. Reopen the conversation and review the current draft before queueing.")
    if not link:
        return None
    ticket, draft = _claimed(ws, user, ticket_id, version), ws.ai_drafts.get(link["draftId"])
    if not draft or draft["ticketId"] != ticket_id or draft["version"] != link["draftVersion"] or draft["status"] != "Used in reply":
        raise Conflict("The linked AI draft changed. Generate and review a fresh draft, or start a new human reply.")
    _still_valid(ws, ticket, draft)
    final = trim(text)
    return {"schemaVersion": 1, "kind": "ai-assisted-demo", "label": LABELS["ai-assisted-demo"], "draftId": draft["id"], "draftVersion": draft["version"], "generatedBy": draft["generatedBy"], "reviewedBy": draft["reviewedBy"], "usedBy": draft["usedActor"],
            "sentBy": actor_snapshot(user), "generatedAt": draft["createdAt"], "reviewedAt": draft["approvedAt"], "usedAt": draft["usedAt"], "finalConfirmedAt": ws.now, "providerPreference": draft["provider"], "model": None, "promptVersion": None,
            "templateVersion": draft["templateVersion"], "sourceLabel": draft["sourceLabel"], "simulation": True, "originalText": draft["originalText"], "approvedText": draft["text"], "finalText": final, "editedBeforeApproval": draft["edited"],
            "editedAfterApproval": final != draft["text"], "editedFromOriginal": final != draft["originalText"], "sources": copy.deepcopy(draft["sources"]), "ticketVersion": ticket["version"], "settingsVersion": draft["settingsVersion"]}


def release(ws, ticket_id, user):
    """A queued reply empties the reply box."""
    if composer(ws, ticket_id, user["id"]):
        _bind(ws, ticket_id, user, None, "")

