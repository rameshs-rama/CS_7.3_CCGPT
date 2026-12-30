"""What goes into each file (reference: cs-records.js, question-insights.js, portal.js exportsPage).

One row per recorded thing, in full. Rows are built from the live records, matched against the search,
then reduced to the person's download scope in downloads.py.
"""
import re

from ..errors import Conflict, Refused
from ..js import js_json, ms, trim
from . import ai_insights, insights
from .access import can, eligible_user
from .config import STORE
from .contacts import RecordSearch
from .downloads import allowed, columns_of, denied, project, readable_tickets, refuse, scope_of, search_words, without_tests
from .email import attribution_of
from .finance import refund_order_balance
from .returns import return_balance
from .tasks import TaskBook
from .timing import commitment_timing
from .withheld import shown_dispute, shown_refund

SETS = ("Tickets", "Questions", "Customers", "Activities", "Communications", "Service requests", "Returns", "Return waivers", "Refunds", "Disputes", "Follow-ups", "Calls")
INTERNAL = {"reviewOptOutBefore"}  # bookkeeping that means nothing outside the desk
_FORMULA = re.compile("[\\s\ufeff]*[=+@\\-\uff1d\uff0b\uff0d\uff20]|[\t\r\n]")
_LINK = "storeId sourceDomain orderId orderName lineId productId portalProductId handle sourceCustomerId portalCustomerId currency fulfilledAt sourceUpdatedAt sourceVersion verifiedAt verifiedBy identityEvidence reason synthetic caseProductId invalidatedAt invalidatedBy invalidationReason".split()
_KNOWLEDGE = "id version title body storeId language productId categoryId reviewDueAt ownerId publishedAt publishedBy synthetic sourceLabel".split()
_AUTHORSHIP = ("schemaVersion kind label draftId draftVersion generatedAt reviewedAt usedAt finalConfirmedAt providerPreference model promptVersion templateVersion sourceLabel simulation originalText approvedText finalText "
               "editedBeforeApproval editedAfterApproval editedFromOriginal ticketVersion settingsVersion").split()


def slug(dataset):
    return "support-" + dataset.lower().replace(" ", "-")


# ---- the file itself ------------------------------------------------------------------------

def cell(value):
    """Every value is quoted. Text that a spreadsheet would run as a formula is marked as text."""
    text = "" if value is None else value if isinstance(value, str) else js_json(value)
    return '"' + ("'" + text if _FORMULA.match(text) else text).replace('"', '""') + '"'


def csv_text(columns, rows):
    return "\ufeff" + "\r\n".join(",".join(map(cell, line)) for line in [columns, *([r.get(c) for c in columns] for r in rows)])


# ---- rows -----------------------------------------------------------------------------------

def _some(record, keys):
    return {k: "" if (record or {}).get(k) is None else record[k] for k in keys}


def _link(link):
    if not link:
        return None
    shot = link.get("snapshot") or {}
    return {**_some(link, _LINK), "snapshot": {**_some(shot, ("currency", "paymentStatus", "fulfillmentStatus", "lastCheckedAt")), "customer": _some(shot.get("customer"), ("id", "portalCustomerId", "name", "email", "phone")),
                                               "line": _some(shot.get("line"), ("id", "productId", "portalProductId", "title", "sku", "handle", "quantity", "brand", "eligible"))}}


def _minutes(start, end):
    a, b = ms(start), ms(end)
    return None if a is None or b is None or b < a else int((b - a) // 60000)


def ticket_rows(ws, tickets):
    parcels, out = {}, []
    for r in ws.returns:
        parcels.setdefault(r["ticketId"], []).append(r)
    for t in tickets:
        c, link, boxes, received = ws.customers.get(t.get("customerId")) or {}, _link(t.get("shopifyLink")), parcels.get(t["id"], []), t.get("received")
        lag = _minutes(received, t.get("recorded") or t.get("created"))
        wait = int((ms(t["resolvedAt"]) - ms(received)) // 60000) if str(t.get("slaBasis") or "").startswith("Customer receipt") and lag is not None and ms(t.get("resolvedAt")) is not None and ms(t["resolvedAt"]) >= ms(t["created"]) else None
        shop = lambda k, link=link: "" if (link or {}).get(k) is None else link[k]  # noqa: E731
        out.append({
            "ticket_id": t["id"], **insights.question_links(ws, t), "customer_id": t.get("customerId"), "customer": c.get("name") or "", "email": c.get("email") or "", "phone": c.get("phone") or "", "customer_aliases": c.get("aliases") or [], "brand": t.get("brand"), "country": t.get("country"),
            "order_number": t.get("order"), "rma_numbers": " | ".join(r.get("rma") or "" for r in boxes), "carrier_tracking": " | ".join(r.get("tracking") or "" for r in boxes), "type": t.get("type"), "query_type_id": t.get("queryTypeId") or "", "category": t.get("category"), "category_id": t.get("categoryId") or "",
            **insights.category_fields(ws, t), **{k: t.get(name) or "" for k, name in (("product", "product"), ("product_id", "productId"), ("sku", "sku"), ("capacity", "capacity"), ("channel", "channel"), ("channel_id", "channelId"), ("priority", "priority"))},
            "status": t["status"], "owner": t.get("owner"), "owner_id": t.get("ownerId") or "", "working_now": t.get("worker"), "working_now_id": t.get("workerId") or "", "handover": t.get("handover") or None, "handover_history": t.get("handoverHistory") or [], "resolved_by_id": t.get("resolvedById") or "",
            "closed_by_id": t.get("closedById") or "", "market_referrals": t.get("marketIntake") or [], "incoming_update": t.get("unreviewedContact") or None, "pending_updates": t.get("pendingContacts") or [], "subject": t.get("subject"), "customer_message": t.get("description") or "", "created_by": t.get("creator") or "",
            "created_at": t.get("created"), "received_at": received, "entry_lag_minutes": lag, "customer_resolution_minutes": wait, "sla_basis": t.get("slaBasis") or "Existing target retained", "recorded_at": t.get("recorded") or "", "resolved_at": t.get("resolvedAt") or "", "previous_resolutions": t.get("previousResolutions") or [],
            **{"shopify_" + k: shop(name) for k, name in (("store_id", "storeId"), ("source_domain", "sourceDomain"), ("order_id", "orderId"), ("order_name", "orderName"), ("line_id", "lineId"), ("product_id", "productId"), ("portal_product_id", "portalProductId"), ("product_handle", "handle"), ("source_customer_id", "sourceCustomerId"),
                                                          ("portal_customer_id", "portalCustomerId"), ("currency", "currency"), ("source_version", "sourceVersion"), ("verified_at", "verifiedAt"), ("verified_by", "verifiedBy"), ("identity_evidence", "identityEvidence"))}, "shopify_link_snapshot": link,
            "shopify_link_history": [{"at": h.get("at"), "actorId": h.get("actorId"), "action": h.get("action") or "", "reason": h.get("reason") or "", "before": _link(h.get("before")), "after": _link(h.get("after"))} for h in t.get("shopifyHistory") or []],
            "next_action": t.get("nextAction"), "task_owner": t.get("taskOwner"), "task_due": t.get("due"), "resolution_due": t.get("resolutionDue"), "last_editor": t.get("lastEditor"), "ticket_revision": t.get("version"), "evidence": t.get("evidence") or [],
            "classification_history": t.get("classificationHistory") or [], "source": t.get("source") or "Manual entry"})
    return out


def _authorship(source, open_sources):
    p = attribution_of({"direction": "outbound", **source})
    keep = lambda v, keys: {k: v[k] for k in keys if k in (v or {})}  # noqa: E731
    sources = [keep(s, _KNOWLEDGE if open_sources else ("id", "version")) for s in p.get("sources") or []]
    who = {k: p.get(k) or {} for k in ("generatedBy", "reviewedBy", "usedBy", "sentBy")}
    return {"reply_origin": p["kind"], "reply_origin_label": p["label"], "ai_draft_id": p.get("draftId") or "", "ai_draft_version": "" if p.get("draftVersion") is None else p["draftVersion"], **{f"{column}{part}": who[k].get(field) or "" for column, k in (("generated_by", "generatedBy"), ("reviewed_by", "reviewedBy"), ("used_by", "usedBy"), ("sent_by", "sentBy")) for part, field in (("_id", "id"), ("", "name"))},
            "final_confirmed_at": p.get("finalConfirmedAt") or "", "ai_provider_preference": p.get("providerPreference") or "", "ai_model": p.get("model") or "", "ai_prompt_version": p.get("promptVersion") or "", "ai_template_version": p.get("templateVersion") or "", "edited_before_approval": p.get("editedBeforeApproval") or False,
            "edited_after_approval": p.get("editedAfterApproval") or False, "edited_from_original": p.get("editedFromOriginal") or False, "knowledge_sources": sources, "reply_attribution": {**keep(p, _AUTHORSHIP), "sources": sources, **{k: keep(v, ("id", "name")) for k, v in who.items() if v}}}


def communication_rows(ws, *, knowledge=False, viewer=None):
    """One row per incoming message or sending attempt. An accepted attempt and the message it became are one row."""
    known = {t["id"]: t for t in ws.tickets if not t.get("test")}

    def readable(source):
        if not knowledge or not viewer:
            return knowledge
        may = lambda store: can(ws, viewer, "kbRead") if store == "all" else eligible_user(ws, viewer, "kbRead", {"country": (STORE.get(store) or {}).get("country")})  # noqa: E731
        articles = [(ws.knowledge.get(s["id"]), s) for s in (source.get("attribution") or {}).get("sources") or []]
        return all(a and may(a["storeId"]) and may(s.get("storeId") or a["storeId"]) for a, s in articles)
    included = lambda r: (not r.get("relatedTicketId") or r["relatedTicketId"] in known) and (not r.get("ticketId") or r["ticketId"] in known)  # noqa: E731
    names = lambda v: [x for x in v if isinstance(x, str)] if isinstance(v, list) else [str(v)] if v else []  # noqa: E731
    same = lambda r: (r["id"], r.get("mailboxId"), r.get("ticketId"), r.get("threadId"))  # noqa: E731
    attempts = [a for a in ws.outbox if included(a)]
    sent = {same(a) for a in attempts}
    messages, became = [], {}
    for m in ws.messages:
        if included(m) and m["direction"] == "outbound" and same(m) in sent:
            became.setdefault(same(m), m)
        elif included(m):
            messages.append(m)
    boxes = {m["id"]: m.get("email") for m in ws.mailboxes}

    def row(m, a):
        source, m, a, is_attempt = a or m, m or {}, a or {}, bool(a)
        t, incoming = known.get(source.get("ticketId")), m.get("direction") == "inbound"
        customer_id = (t or {}).get("customerId") or m.get("customerId")
        c = ws.customers.get(customer_id) or {} if customer_id else {}
        blank = lambda r, k: r.get(k) or ""  # noqa: E731
        return {
            "record_type": "Outbound attempt" if is_attempt else "Inbound message" if incoming else "Outbound message", "direction": "outbound" if is_attempt else m["direction"], "ticket_id": blank(source, "ticketId"), "related_ticket_id": blank(m, "relatedTicketId"), "customer_id": customer_id or "",
            "customer": blank(c, "name"), "customer_email": blank(c, "email"), "customer_phone": blank(c, "phone"), "market_route": next((i for i in (t or {}).get("marketIntake") or [] if i.get("key") == m.get("key")), None), "mailbox_id": blank(source, "mailboxId"), "thread_id": blank(source, "threadId"),
            "source_message_id": blank(m, "id"), "source_message_key": blank(m, "key"), "provider_message_id": m.get("providerMessageId") or a.get("providerMessageId") or (m["id"] if incoming else ""), "outbox_attempt_id": blank(a, "id"), "in_reply_to": blank(a, "inReplyTo"), "from": blank(source, "from"),
            "to": source.get("to") or (boxes.get(source.get("mailboxId")) if incoming else "") or "", "cc": names(source.get("cc")), "from_name": blank(m, "fromName"), "subject": blank(source, "subject"), "body": blank(source, "text"), "recorded_message_body": blank(m, "text"), "status": a.get("status") or blank(m, "state"),
            "message_state": blank(m, "state"), "exception_reason": blank(m, "reason"), "delivery_status": "Delivery not confirmed — demonstration only" if is_attempt else "Inbound or stored message; no delivery certification", "received_at": blank(m, "receivedAt"), "recorded_at": blank(m, "recordedAt"),
            "queued_at": blank(a, "queuedAt"), "created_at": blank(a, "createdAt"), "updated_at": blank(a, "updatedAt"), "result_at": blank(a, "resultAt"), "actor_id": blank(a, "actorId"), "actor": blank(a, "actor"), "ticket_version_at_queue": "" if a.get("baseVersion") is None else a["baseVersion"],
            "reply_language": blank(a, "language"), "responds_to_ids": a.get("respondsTo") or [], "requires_outcome": m.get("requiresOutcome") or False, "email_topic_link": m.get("topicLink") or None, "message_outcome": m.get("outcome") or None, "message_escalation": m.get("escalation") or None,
            "unread": m.get("unread") or False, "message_reviewed_by_id": blank(m, "reviewedBy"), "message_reviewed_at": blank(m, "reviewedAt"), "needs_review": m.get("needsReview") or False, "attachments": [_some(x, ("name", "type", "size", "status", "simulated")) for x in m.get("attachments") or []],
            "attempt_history": [_some(h, ("at", "actorId", "actor", "status", "action", "text", "reason", "channel", "evidence")) for h in a.get("history") or []], **_authorship(source, readable(source)), "simulated": source.get("simulated") is True}
    return [*(row(m, None) for m in messages), *(row(became.get(same(a)), a) for a in attempts)]


def task_rows(ws, tasks):
    book = TaskBook(ws)
    return [{"task_id": t["id"], "created_at": t.get("createdAt") or "", "ticket_id": t.get("ticketId"), "question_id": t.get("questionId") or "", "source_type": t["sourceType"], "source_id": t.get("sourceId"), "stage": t["step"], "action": t["title"], "owner_id": t["ownerId"], "owner": book.owner(t["ownerId"]),
             "original_due": t.get("originalDueAt"), "current_due": t["dueAt"], **commitment_timing(t, ws.tickets.get(t["ticketId"]) if t.get("ticketId") else None), "first_missed_deadline": t.get("firstMissedAt"), "owner_at_first_miss": book.owner(t["ownerAtFirstMiss"]) if t.get("ownerAtFirstMiss") else "",
             "completed_at": t.get("completedAt"), "completion_recorded_at": t.get("completionRecordedAt") or "", "cancelled_at": t.get("cancelledAt") or "", "status": t["status"], "reminder_at": t.get("remindAt"), "history_coverage": t.get("coverage"), "outcome": t.get("outcome") or "", "history": t.get("history")} for t in tasks]


def call_rows(ws):
    return [{**c, "market": (STORE.get(c.get("marketId")) or {}).get("name"), "agent": (ws.users.get(c.get("agentUserId")) or {}).get("name"), "callMode": "Demonstration only — no actual calls", "tasks": ws.tasks.where(sourceType="call", sourceId=c["id"])} for c in ws.calls]


def refund_rows(ws):
    return [{**r, "sharedOrderBalance": refund_order_balance(ws, r), "orderLedger": ws.refund_ledgers.get(r["ledgerId"]) if r.get("ledgerId") else None} for r in ws.refunds]


def ai_rows(ws, events):
    first = {}
    for item in ws.outbox:
        first.setdefault((item.get("attribution") or {}).get("draftId"), item["attribution"] if item.get("attribution") else {})
    out = []
    for e in events:
        draft = ws.ai_drafts.get(e["draftId"]) if e.get("draftId") else None
        out.append({"time": e["at"], "actor": e["actor"], "actor_id": e.get("actorId") or "", "generated_by_id": ((draft or {}).get("generatedBy") or {}).get("id") or (draft or {}).get("createdBy") or "", "reviewed_by_id": ((draft or {}).get("reviewedBy") or {}).get("id") or "",
                    "sent_by_id": (first.get(draft["id"], {}).get("sentBy") or {}).get("id") or "" if draft else "", "ticket": e["ticketId"], "ticketId": e["ticketId"], "draft": e.get("draftId"), "store": e["storeId"], "action": e["type"], "status": e.get("status"), "edited": e.get("edited") or False,
                    "handoff": e.get("handoff") or False, "detail": e.get("detail") or "", "simulation": True})
    return out


# ---- making a file --------------------------------------------------------------------------

class File:
    """Finished rows with everything the history has to say about them."""

    def __init__(self, ws, user, name, rows, criteria="", *, in_file=False, meta=None, all_rows=None, note="", searched=False):
        scope = scope_of(ws, user)
        if not scope or not allowed(ws, user, name, scope):
            raise denied(name, criteria)
        rows = without_tests(ws, rows)
        elsewhere = f"No matching rows in your download scope · {scope.label}."
        if not rows:  # a search is answered the same whether or not another market holds a match
            raise refuse(name, "Empty", elsewhere if searched and not scope.full else "There are no matching rows to export.", criteria)
        whole, rows = all_rows if all_rows is not None else rows, project(ws, scope, name, rows)
        if not rows:
            raise refuse(name, "No authorised rows", elsewhere, criteria)
        columns = columns_of(scope, name, whole)
        if not scope.full:
            criteria, in_file = " · ".join(filter(None, (criteria, f"Permitted fields only · {scope.label} · Other markets excluded"))), True
        if criteria and in_file:
            extra = {"report_scope": criteria, **(meta or {})}
            rows, columns = [{**r, **extra} for r in rows], [*columns, *extra]
        if (meta or {}).get("question_scope") and rows[0].get("question_id"):
            note = " · {} tickets · {} conversations".format(*(len({r.get(k) for r in rows} - {None, ""}) for k in ("ticket_id", "contact_id")))
        self.scope, self.name, self.rows, self.columns, self.criteria, self.note = scope, name, rows, columns, criteria, note
        self.format, self.count, self.text = "csv", len(rows), csv_text(columns, rows)


def _require(ws, user, name, criteria=""):
    """Without the right to this dataset nothing is worked out, and the attempt is kept."""
    scope = scope_of(ws, user)
    if not scope or not allowed(ws, user, name, scope):
        raise denied(name, criteria)
    return scope


def dataset(ws, user, chosen, q="", linked=False):
    """The Exports page: one of twelve datasets, narrowed by one search across all attributes."""
    if chosen not in SETS:
        raise Refused("Choose a dataset from the list.")
    name, q = slug(chosen), trim(q)
    mode = insights.search_scope(ws, q, linked) if chosen == "Questions" else "search"
    criteria = f"{chosen} · {search_words(ws, scope_of(ws, user), q) or 'All matching records'}" + ("" if mode == "search" else " · Including linked tickets" if linked else " · Exact ticket only")
    scope = _require(ws, user, name, criteria)
    look, everything, meta = RecordSearch(ws, q, show_financial=can(ws, user, "finance")), None, None
    if chosen == "Tickets":
        rows = ticket_rows(ws, [t for t in ws.tickets if not t.get("test") and look.ticket(t)])
    elif chosen == "Questions":
        search = insights.QuestionSearch(ws, q, linked)
        rows = [r for r in insights.question_rows(ws) if search.match(r)]
        if mode != "search" and search.ticket.get("country") not in scope.markets:
            rows = []
        meta = {"question_scope": mode}
    elif chosen == "Customers":
        everything = [{k: v for k, v in c.items() if k not in INTERNAL} for c in ws.customers]
        rows = [c for c in everything if look.customer(ws.customers.get(c["id"]))]
    else:
        everything = {"Activities": lambda: [{"ticket_id": t["id"], "customer_id": t.get("customerId"), **e} for t in ws.tickets if not t.get("test") for e in t.get("events") or []], "Communications": lambda: communication_rows(ws, knowledge=can(ws, user, "kbRead"), viewer=user), "Calls": lambda: call_rows(ws),
                      "Disputes": ws.disputes.all, "Service requests": ws.requests.all, "Returns": lambda: [{**r, "balance": return_balance(r)} for r in ws.returns], "Return waivers": lambda: [w for r in ws.returns for w in r.get("waivers") or []], "Follow-ups": lambda: task_rows(ws, ws.tasks), "Refunds": lambda: refund_rows(ws)}[chosen]()
        shown = {"Refunds": shown_refund, "Disputes": shown_dispute}.get(chosen, lambda ws, user, r: r)  # a search never confirms what its owner may not read
        rows = [r for r in everything if look.row(shown(ws, user, r))] if q else everything
    return File(ws, user, name, rows, criteria, in_file=chosen == "Questions", meta=meta, all_rows=everything and without_tests(ws, everything), searched=bool(q))


def ticket_list(ws, user, name, tickets, criteria, meta=None):
    _require(ws, user, name, criteria)
    return File(ws, user, name, ticket_rows(ws, tickets), criteria, in_file=True, meta=meta)


def follow_ups(ws, user, name, tasks, criteria):
    _require(ws, user, name, criteria)
    return File(ws, user, name, task_rows(ws, tasks), criteria, in_file=True)


def calls(ws, user):
    _require(ws, user, "Call logs")
    rows = call_rows(ws)
    return File(ws, user, "Call logs", rows, all_rows=rows)


def ai_activity(ws, user, start, end, store, seen=None):
    """The rows on screen and no others: if the activity moved on, the report is read again first (MD-08)."""
    name = "ai-demo-activity"
    label = ai_insights.store_words(ws, user, store)
    criteria = f"{label} · {start or 'All dates'} · {end or 'today'} · IST"
    _require(ws, user, name, criteria)
    r = ai_insights.report(ws, user, start, end, store)
    if seen is not None and seen != ai_insights.snapshot(r):
        raise ai_insights.moved_on()
    return File(ws, user, name, ai_rows(ws, r["events"]), criteria, in_file=True)


def questions(ws, user, part, f, words, *, mode, kind="enquiries", select=None, seen=""):
    """The question report as shown, worked out again from the person's own download markets when these are narrower."""
    today = insights.day_of(ws.now)
    if seen and seen != today:  # the 7, 30 and 60 day windows end today: past midnight they are no longer the ones on screen
        raise Conflict("A new day has started. Review the updated report before downloading.")
    dates = f"{f['from']}-{f['to']}"
    name = {"questions": f"voc-questions-{dates}", "summary": f"voc-summary-{dates}", "rankings": f"voc-top-{kind}-through-{today}", "selection": f"voc-selection-{dates}"}.get(part)
    if not name:
        raise Refused("Choose a report file from the list.")
    said = [{"exact_ticket": "Exact ticket only", "ticket_with_linked": "Including linked tickets"}.get(mode), words, search_words(ws, scope_of(ws, user), f.get("q")), "Question recorded · IST"]
    asked = lambda *more: " · ".join(filter(None, [*said, *more]))  # noqa: E731
    dated = asked(f"7/30/60 days through {today} IST" if part == "rankings" else f"{f['from']} to {f['to']} IST")
    scope = _require(ws, user, name, dated)
    if f.get("q") and (exact := insights.exact_ticket(ws, f["q"])) and exact.get("country") not in scope.markets:
        raise refuse(f"voc-questions-{dates}", "Empty", "There are no matching rows to export.", dated)
    report = insights.question_report(ws, f, None if scope.full else readable_tickets(ws, scope))
    meta = {"question_scope": mode, "time_basis": "Question recorded · IST"}
    if part == "rankings":
        return File(ws, user, name, insights.ranking_rows(report, ws.now, kind), dated, in_file=True, meta=meta)
    period, rows, picked = report["range"], report["rows"], ""
    if part == "summary":
        rows = insights.summary_rows(report, ws.now)
    elif part == "selection":
        found, period = select(report)
        rows, picked = (found or {}).get("rows") or [], (found or {}).get("name") or ""
        name = f"voc-selection-{period['from']}-{period['to']}"
    return File(ws, user, name, rows, asked(f"{period['from']} to {period['to']} IST", picked), in_file=True, meta=meta)
