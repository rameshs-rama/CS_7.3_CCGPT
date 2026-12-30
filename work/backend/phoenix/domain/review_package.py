"""The complete review file for Super Admin (reference: cs-records.js demoDataExport, MD-11).

A controlled copy of the business history: 33 named datasets and how they link. It is not a backup, and
nothing outside the lists in review_fields.py can appear in it.
"""
import json
import re

from ..errors import Denied, Refused
from .catalog import category_choices
from .config import BRAND, STORE
from .downloads import PACKAGE, allowed, refuse, scope_of
from .exports import INTERNAL, communication_rows, refund_rows, ticket_rows
from .insights import question_rows
from .review_fields import DATASETS, NESTED

CRITERIA = "Full review · All markets"
SECTIONS = ("Products", "Query Channels", "Query Types", "Query Filters", "Customer Outreach", "Purchase Stores", "Countries", "Query Statuses")
_SECRET = re.compile("secret|password|token|credential|authorizationheader|api.?key|private.?key|cookie|session|rawpayload|requestheaders|responseheaders|configblob", re.I)
_RELATIONS = """tickets.related_ticket_ids[] tickets.ticket_id
tickets.question_ids[] questions.question_id
questions.ticket_id tickets.ticket_id
questions.customer_id customers.id
questions.category_id categories.id
questions.task_id followups.id
followups.questionId questions.question_id
questions.source_call_id calls.id
questions.source_message_id communications.source_message_id
tickets.customer_id customers.id
tickets.category_id categories.id
categories.parentId categories.id
communications.ticket_id tickets.ticket_id
serviceRequests.ticketId tickets.ticket_id
returns.requestId serviceRequests.id
returnWaivers.returnId returns.id
refunds.ticketId tickets.ticket_id
followups.ticketId tickets.ticket_id
aiDrafts.ticketId tickets.ticket_id
calls.ticketId tickets.ticket_id
users.roles[] roles.id"""
RELATIONS = [dict(zip(("from", "to"), line.split(), strict=True)) for line in _RELATIONS.splitlines()]


def _safe(value, names=NESTED, depth=0):
    if depth > 24:
        return "[Depth omitted]"
    if isinstance(value, dict):
        return {k: _safe(v, NESTED, depth + 1) for k, v in value.items() if k in names and not _SECRET.search(k)}
    return [_safe(v, NESTED, depth + 1) for v in value] if isinstance(value, (list, tuple)) else value


def build(ws, user):
    scope = scope_of(ws, user)
    if not scope or not allowed(ws, user, PACKAGE, scope):
        raise refuse("Complete JSON", "Denied", "Only an active Super Admin with export access can download the complete demo workspace.", "All markets", Denied)
    settings = [s for s in (ws.setting("ai"), ws.setting("ai_provider"), ws.setting("calls")) if s]
    if any(x.get("liveConnected") is True for x in (*ws.mailboxes, *ws.shops, *ws.gmail_setups, *settings)):
        raise Refused("This exporter is for demonstration records only, not live connected account data.")
    known = {t["id"] for t in ws.tickets if not t.get("test")}
    tickets = [t for t in ws.tickets if t["id"] in known]
    kept = lambda r: r.get("test") is not True and all(not r.get(k) or r[k] in known for k in ("ticketId", "relatedTicketId"))  # noqa: E731
    pick = lambda name, rows: [_safe(r, DATASETS[name]) for r in rows if r and kept(r)]  # noqa: E731
    whole = lambda rows: [_safe(r, r.keys()) for r in rows]  # noqa: E731
    orders = [{**o, "lines": [x for x in o["lines"] if x.get("eligible") is True and x.get("brand") == BRAND]} for o in ws.orders if (STORE.get(o["storeId"]) or {}).get("domain") == o.get("sourceDomain")]
    # Unclassified is an intake state, not a category anyone can choose. It is listed so every ticket's category can be found.
    categories = [*(n for n in ws.category_nodes if n["id"] != "CAT-15"), {"id": "CAT-15", "name": "Needs classification", "queryTypeId": None, "parentId": None, "active": False, "deleted": False, "classificationMarker": True, "selectable": False}]
    datasets = {
        "tickets": whole(ticket_rows(ws, tickets)), "questions": whole(question_rows(ws, tickets)), "customers": pick("customers", [{k: v for k, v in c.items() if k not in INTERNAL} for c in ws.customers]), "users": pick("users", ws.users), "roles": pick("roles", ws.roles), "categories": pick("categories", categories),
        "masterData": [{"name": name, "rows": pick("masters", rows)} for name, rows in [("Categories", category_choices(ws)), *((name, ws.master(name)) for name in SECTIONS)]], "activities": pick("audit", ({**e, "ticketId": t["id"]} for t in tickets for e in t.get("events") or [])), "communications": whole(communication_rows(ws, knowledge=True)),
        "serviceRequests": pick("serviceRequests", ws.requests), "returns": pick("returns", ws.returns), "returnWaivers": pick("returnWaivers", (w for r in ws.returns for w in r.get("waivers") or [])), "refunds": pick("refunds", refund_rows(ws)), "disputes": pick("disputes", ws.disputes),
        "followups": pick("followups", ws.tasks), "corrections": pick("corrections", ws.corrections), "unmatchedParcels": pick("unmatchedParcels", ws.unmatched), "knowledge": pick("knowledge", ws.knowledge), "aiDrafts": pick("aiDrafts", ws.ai_drafts), "aiEvents": pick("audit", ws.ai_events), "aiSettings": pick("aiSettings", [ws.setting("ai")]),
        "reviews": pick("reviews", ws.reviews), "reviewSuppressions": pick("reviewSuppressions", ws.review_suppressions), "shopifyOrders": pick("shopifyOrders", (o for o in orders if o["lines"])), "shopifyConnections": pick("shopifyConnections", ws.shops), "mailboxes": pick("mailboxes", ws.mailboxes), "gmailSetup": pick("gmailSetup", ws.gmail_setups),
        "aiSetup": pick("aiSetup", [ws.setting("ai_provider")]), "calls": pick("calls", ws.calls), "callSettings": pick("callSettings", [ws.setting("calls")]), "callEvents": pick("callEvents", ws.call_events), "audit": pick("audit", [*ws.admin_log, *ws.service_audit]), "importBatches": pick("importBatches", ws.import_batches)}
    return {"metadata": {"schemaVersion": 1, "questionPolicy": "One row per recorded question. Null ticket totals indicate missing question coverage. Ticket and contact counts use distinct IDs. Status is current at export.", "exportedAt": ws.now, "exportedBy": {"id": user["id"], "name": user["name"]},
                         "purpose": "Controlled demonstration review data", "simulation": True, "liveConnections": False, "restorableBackup": False, "includes": "Current demonstration records and retained business history; text entered during review may be included.",
                         "excludes": ["Test tickets and their linked operational records", "Credentials, API keys, tokens, sessions and reset material", "Raw provider payloads and file binaries", "Transient UI state, download URLs and unrecognised fields"],
                         "taxonomyPolicy": "Current mapping plus recorded snapshots; legacy snapshots are explicitly labelled."},
            "manifest": [{"dataset": name, "rows": len(rows)} for name, rows in datasets.items()], "relations": RELATIONS, "datasets": datasets}


class Package:
    """The same shape as a CSV file, so both are stored, listed and opened by one route."""

    def __init__(self, ws, user):
        made = build(ws, user)
        self.scope, self.name, self.criteria, self.format = scope_of(ws, user), PACKAGE, CRITERIA, "json"
        self.manifest, self.columns = made["manifest"], [m["dataset"] for m in made["manifest"]]
        self.count, self.text = sum(m["rows"] for m in made["manifest"]), json.dumps(made, ensure_ascii=False, indent=2)
