"""Who may download what (reference: approved-exports.js, export-access-v7.js; MD-03, MD-11).

A download has its own scope: the markets and the fields a person's exporting roles allow. It is worked out
from the live account when a file is made, when it is listed and every time it is opened. A file belongs to
the person who made it and stops working as soon as their account, roles, markets or grants change.
"""
import hashlib
import re

from ..errors import Denied, Refused
from ..js import canonical, trim
from .access import can, role_index
from .config import COUNTRIES, STORE
from .review_fields import DATASETS

PACKAGE = "support-v7-complete-demo-data"
_OPERATIONAL = {k: tuple(v.split()) for k, v in {
    "tickets": "ticket_id customer_id country order_number type channel category status product owner created_at received_at subject priority working_now question_count parent_category_name child_category_name entry_lag_minutes customer_resolution_minutes resolved_at closed_at",
    "questions": "question_id ticket_id customer_id country channel order_number ticket_created_at ticket_status question_text type category_id parent_category_name child_category_name product_names query_type_id created_at created_by status immediate answered_at owner due_at task_status "
                 "task_original_due_at case_due question_due recovery_due first_missed_deadline",
    "customers": "id name country createdAt updatedAt emailOptOut reviewOptOut",
    "activities": "ticket_id customer_id type at recordedAt actor actorId action status",
    "communications": "ticket_id customer_id actor actor_id direction created_at received_at record_type delivery_status recorded_at reply_origin reply_language reply_attribution message_outcome",
    "service-requests": "id ticketId kind type owner status decisionReason decidedAt requestedAt revision replacementPath stockStatus",
    "returns": "id ticketId rma warehouse tracking stage owner receivedAt registeredAt due condition",
    "return-waivers": "id ticketId rma returnId status owner requestedAt decidedAt outcome revision",
    "refunds": "id ticketId order country currency final status requestedAt requestId",
    "disputes": "id ticketId country currency amount status kind due nextCheck providerDeadline owner createdAt",
    "follow-ups": "task_id ticket_id question_id created_at source_type stage action owner original_due current_due first_missed_deadline owner_at_first_miss completed_at status case_due question_due recovery_due ticket_entry_minutes customer_wait_minutes resolution_delay_minutes followup_compliance",
    "calls": "id ticketId marketId market agent createdAt endedAt status direction disposition followupRequired",
    "ai": "time actor actor_id ticket ticketId draft store action status edited handoff simulation",
    "summary": "days rank from_ist to_ist group group_id name questions tickets conversations answered_immediately answered_later pending overdue immediate_pct pending_pct",
}.items()}
_PROJECTIONS = {
    "finance": {"refunds": (*_OPERATIONAL["refunds"], "goods", "paid", "shipping", "sharedOrderBalance", "requesterId", "approverId"),
                "disputes": (*_OPERATIONAL["disputes"], "provider", "reference", "providerPaymentId", "submittedAt", "settlement", "bankCredit", "capturedAmount"),
                "tickets": ("ticket_id", "country", "order_number", "status", "created_at")},
    "logistics": {**{k: _OPERATIONAL[k] for k in ("returns", "return-waivers", "service-requests")}, "tickets": ("ticket_id", "country", "order_number", "product", "sku", "rma_numbers", "carrier_tracking", "status")},
    "steward": {"customers": ("id", "name", "email", "phone", "country", "createdAt", "updatedAt", "version", "provisional")},
}
_LISTS = {"questions": ("product_names", "related_ticket_ids"), "tickets": ("related_ticket_ids",)}
_NEVER = {"tickets": ("closed_at",), "communications": ("reply_attribution", "message_outcome"), "refunds": ("sharedOrderBalance",),
          "customers": ("createdAt", "updatedAt", "emailOptOut"), "service-requests": ("type", "replacementPath", "stockStatus")}  # allowed, but the desk has nothing of the kind to put there
# Records written straight into a file. Storage does not keep the order of their fields, so the approved order is named here.
_ORDER = {k: tuple(dict.fromkeys([*first.split(), *_OPERATIONAL[k], *DATASETS[schema]])) for k, (first, schema) in {
    "customers": ("id name email phone country aliases version provisional", "customers"),
    "activities": ("ticket_id customer_id at actor type text recordedAt actorId emailMessageId", "audit"),
    "service-requests": ("id ticketId kind revision status reason condition items owner due actor final itemLines replacementLines requesterId approverId ownerId orderSnapshot submittedScope approvedScope", "serviceRequests"),
    "returns": ("id ticketId requestId rma warehouse stage tracking owner due items proof sent dispatch receiptHistory waivers receiptVersion ownerId balance", "returns"),
    "return-waivers": ("", "returnWaivers"),
    "refunds": ("id ticketId currency goods shipping paid attempt history order customerId brand requestId status final revision requesterId attempts sourceHistoryIncomplete version ledgerId proposedOrderCap ledgerBaseVersion requestedScope authorization sharedOrderBalance orderLedger", "refunds"),
    "disputes": ("id ticketId status owner due proof submitted providerDeadline ownerId orderReference brand country version history", "disputes"),
    "calls": ("", "calls"),
}.items()}
_SECRET = re.compile("secret|password|token|credential|authorizationheader|api.?key|private.?key|cookie|session|rawpayload|requestheaders|responseheaders|configblob|fingerprint|__proto__|constructor|prototype", re.I)
_TICKET_REFS = ("ticketId", "ticket_id", "ticket", "relatedTicketId", "related_ticket_id", "id")


def kind_of(name):
    if name == "Call logs":
        return "calls"
    if name.startswith(("voc-top-", "voc-summary-")):
        return "summary"
    if name.startswith("voc-"):
        return "questions"
    return {"ai-demo-activity": "ai", "missed-follow-ups": "follow-ups", "filtered-tickets": "tickets", "insights-created-cohort": "tickets"}.get(name, name.removeprefix("support-"))


def grants_for(name):
    if name.startswith(("voc-", "insights-", "missed-follow-ups")):
        return ("insights",)
    return {"ai-demo-activity": ("aiInsights",), "support-communications": ("kbRead",)}.get(name, ())


class Scope:
    """What one person may download right now."""

    def __init__(self, ws, user, exporting, held):
        self.user = user
        self.full = "super" in exporting and user["scope"] == "All markets"
        self.management = self.full or any(r in ("head", "cm") for r in exporting)
        everywhere = user["scope"] == "All markets" or user["scope"] == "All warehouses" and "logistics" in exporting
        base = COUNTRIES if everywhere else [c for c in COUNTRIES if c == user["scope"]]
        self.markets = list(dict.fromkeys([*base, *(c for c in user.get("extraDownloadMarkets") or [] if c in COUNTRIES)]))
        self.fields = _OPERATIONAL if self.management else {k: v for r in exporting for k, v in _PROJECTIONS.get(r, {}).items()}
        roles = [[r, sorted((held.get(r) or {}).get("grants") or []), (held.get(r) or {}).get("downloadRevision") or 0] for r in sorted(user["roles"])]  # saving a person may store the same roles in another order
        self.stamp = hashlib.sha256(canonical([user["id"], user["scope"], self.markets, user.get("downloadRevision") or 0, roles]).encode()).hexdigest()
        self.label = "All markets" if self.full else ", ".join(self.markets)


def scope_of(ws, user):
    if not can(ws, user, "read") or not can(ws, user, "export"):
        return None
    held = role_index(ws)
    scope = Scope(ws, user, [r for r in user["roles"] if "export" in (held.get(r) or {}).get("grants", [])], held)
    return scope if scope.markets and scope.fields else None


def allowed(ws, user, name, scope=None):
    scope = scope or scope_of(ws, user)
    if not scope:
        return False
    if name == PACKAGE:
        return scope.full
    return kind_of(name) in scope.fields and all(can(ws, user, g) for g in grants_for(name))


def readable_tickets(ws, scope):
    """The tickets a report may be worked out from before it is downloaded."""
    if not scope or not scope.management:
        return []
    return ws.tickets.all() if scope.full else [t for t in ws.tickets if t.get("country") in scope.markets]


def search_words(ws, scope, query):
    """A search term is repeated in a file only for full review access, or when it is the number of a ticket in scope."""
    words = trim(query or "")
    if not words:
        return ""
    if scope and scope.full:
        return "Search " + words
    found = next((t for t in ws.tickets if not t.get("test") and t["id"].lower() == words.lower()), None)
    return f"Search {found['id']}" if found and scope and found.get("country") in scope.markets else "Search applied"


def without_tests(ws, rows):
    excluded = {t["id"] for t in ws.tickets if t.get("test")}
    return [r for r in rows if not any(isinstance(r.get(k), str) and r[k] in excluded for k in _TICKET_REFS)] if excluded else rows


def clean(value):
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items() if not _SECRET.search(k)}
    return [clean(v) for v in value] if isinstance(value, (list, tuple)) else value


def project(ws, scope, name, rows):
    """The rows and fields this person may take away. Everything else is left out, not blanked."""
    if scope.full:
        return [clean(r) for r in rows]
    key = kind_of(name)
    if key == "summary":  # already worked out from the permitted tickets only
        return [{k: r[k] for k in scope.fields[key] if k in r} for r in rows]
    inside = lambda t: bool(t) and not t.get("test") and t.get("country") in scope.markets  # noqa: E731
    roots, out = {}, []
    if key in _LISTS:
        for t in ws.tickets:
            if inside(t):
                roots.setdefault(t.get("contactId") or t["id"], t["id"])
    for row in rows:
        ticket_id = row.get("ticket_id") or row.get("ticketId") or ""
        ticket = ws.tickets.get(ticket_id) if ticket_id else None
        call = ws.calls.get(row["source_id"]) if row.get("source_type") == "call" and row.get("source_id") else None
        region = (STORE.get((call or {}).get("marketId") or row.get("marketId") or row.get("store") or row.get("storeId")) or {}).get("country")
        if ticket_id and not inside(ticket) or row.get("ticketId") and row.get("ticket_id") and row["ticketId"] != row["ticket_id"]:
            continue
        if any(m not in scope.markets for m in (row.get("country"), region) if m) or not ticket_id and (row.get("country") or region) not in scope.markets:
            continue
        kept = {k: row[k] for k in scope.fields[key] if isinstance(row.get(k), (str, int, float, bool))}
        if key == "questions":
            kept["product_names"] = [v for v in row.get("product_names") or [] if isinstance(v, str)]
        if key in _LISTS:
            contact = row.get("contact_id")
            kept["related_ticket_ids"] = [i for i in row.get("related_ticket_ids") or [] if inside(ws.tickets.get(i))]
            kept["contact_id"] = contact if inside(ws.tickets.get(contact)) else roots.get((ticket or {}).get("contactId") or contact) or ticket_id
        if kept:
            out.append(kept)
    return out


def columns_of(scope, name, rows):
    """Everything this person may take from the dataset, always in the same order, whether or not a row fills it. `rows` are the whole records."""
    key = kind_of(name)
    found = dict.fromkeys(k for r in rows for k in r)
    if key in _ORDER:
        found = [*(k for k in _ORDER[key] if k in found or not scope.full), *sorted(k for k in found if k not in _ORDER[key])]
    if scope.full:
        return [k for k in found if not _SECRET.search(k)]
    lists = [*_LISTS.get(key, ()), *(("contact_id",) if key in _LISTS else ())]
    mine = [k for k in scope.fields[key] if k not in lists and k not in _NEVER.get(key, ())]
    return [*(k for k in found if k in mine), *(k for k in mine if k not in found), *lists]


def may_open(ws, user, entry):
    scope = scope_of(ws, user)
    return bool(entry and scope and entry["actorId"] == user["id"] and entry["grantStamp"] == scope.stamp and allowed(ws, user, entry["name"], scope))


def audit(ws, user, name, action, criteria="", count=0, fields=()):
    scope = scope_of(ws, user)
    words = [action, name, criteria or "All records", scope.label if scope else "No scope", f"{count} rows", ", ".join(fields) or "No fields"]
    ws.admin_log.add({"at": ws.now, "actor": user["name"], "actorId": user["id"], "type": "Download", "action": action, "status": action, "text": " · ".join(words)})


def refuse(name, action, message, criteria="", kind=Refused):
    """A download that did not happen is part of the history too."""
    return kind(message, record=lambda fresh: audit(fresh, fresh.actor, name, action, criteria))


def denied(name, criteria=""):
    return refuse(name, "Denied", "This dataset is outside your download permissions.", criteria, Denied)
