"""Voice of the Customer (reference: category-analytics.js, question-analytics.js; MD-09, MD-10).

Tickets, questions and conversations are three different things and are never added together. A group is
always found by its stable ID and shown with today's name; what was recorded at the time stays beside it.
"""
import json
import re
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from ..errors import Refused
from ..js import from_ms, ist_date, ms, trim
from .access import eligible_user, manager_may_decide, terminal
from .catalog import category_identity
from .collate import alphabetical
from .contacts import normal_phone
from .reminders import missed_tasks, overdue
from .tasks import TaskBook
from .timing import commitment_timing, missed_summary

DAY, IST = 86400000, 19800000
_EPOCH, _FIRST = date(1970, 1, 1).toordinal(), date(1000, 1, 1).toordinal()  # the desk's calendar starts in the year 1000
POLICY = "Current category IDs and current parent mapping; recorded names and parent IDs remain in ticket exports. Master edits can restate historical rollups; ticket reclassification is audited separately."
WINDOWS = (7, 30, 60)
TOP = 10
KINDS = ("enquiries", "complaints")
STATUSES = (("Answered", "All answered"), ("Immediate", "Answered immediately"), ("Later", "Answered later"), ("Follow-up", "Follow-up pending"))
_DAY = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)
_SNAPSHOT = "categoryId queryTypeId queryTypeName parentId parentName childId childName path unclassified capturedAt capturedBy relationshipEvidence".split()
_HISTORY = "at actorId action historicalReason reason status taskId ownerId dueAt".split()


# ---- dates ----------------------------------------------------------------------------------

def day_of(moment):
    """The calendar day in IST."""
    return from_ms(ms(moment) + IST)[:10]


def shift(day, days):
    if not _DAY.fullmatch(day or "") or ms(day) is None:
        raise Refused("Choose a valid report date.")
    return date.fromordinal(max(_FIRST, date.fromisoformat(day).toordinal() + days)).isoformat()


def _midnight(day):
    """The start of that day in IST. Counted in whole days, so the earliest years work too."""
    return (date.fromisoformat(day).toordinal() - _EPOCH) * DAY - IST


def date_range(start, end):
    if any(not _DAY.fullmatch(d or "") or ms(d) is None for d in (start, end)):
        raise Refused("Choose valid From and To dates.")
    first, last = _midnight(start), _midnight(end) + DAY
    if last <= first:
        raise Refused("The To date must be on or after the From date.")
    days = (last - first) // DAY
    return {"from": start, "to": end, "start": first, "end": last, "days": days, "previousFrom": shift(start, -days), "previousTo": shift(start, -1)}


def _within(value, period):
    at = ms(value)
    return at is not None and period["start"] <= at < period["end"]


# ---- what a ticket or question belongs to ---------------------------------------------------

def channel_identity(ws, value):
    """A present ID or name first. An old name counts only while it can mean one channel."""
    rows = ws.master("Query Channels")
    current = rows.get(value) or next((c for c in rows if c["name"] == value), None)
    if current:
        return current
    past = [c for c in rows if value in (c.get("aliases") or [])]
    return past[0] if len(past) == 1 else None


class Filters:
    """The chosen categories, product and channel, resolved once for a whole report."""

    def __init__(self, ws, values):
        self.ws, self.v = ws, {k: v for k, v in values.items() if v}
        self.wanted = channel_identity(ws, self.v["channel"]) if "channel" in self.v else None
        self._channels = {}

    def _channel(self, record):
        if "channel" not in self.v:
            return True
        if not self.wanted:
            return not record.get("channelId") and record.get("channel") == self.v["channel"]
        name = record.get("channel")
        if name not in self._channels:
            self._channels[name] = (channel_identity(self.ws, name) or {}).get("id")
        return (record.get("channelId") or self._channels[name]) == self.wanted["id"]

    def match(self, ticket):
        v = self.v
        if not v:
            return True
        c = category_identity(self.ws, ticket) if any(k in v for k in ("categoryId", "parentId", "childId", "queryTypeId")) else {}
        return (all(c[k] == v[k] for k in ("categoryId", "parentId", "childId", "queryTypeId") if k in v) and ("productId" not in v or (ticket.get("productId") or "") == v["productId"]) and self._channel(ticket)
                and ("brand" not in v or v["brand"] == "All brands" or ticket.get("brand") == v["brand"]) and ("country" not in v or v["country"] == "All countries" or ticket.get("country") == v["country"]) and ("type" not in v or ticket.get("type") == v["type"]))


def _type_id(ws, kind):
    """Complaints and enquiries are followed by ID, so renaming a query type never empties a report."""
    return ws.setting("reporting").get(kind + "QueryTypeId") or next((q["id"] for q in ws.master("Query Types") if q["name"].lower() == kind), None)


def _is_kind(ws, kind):
    known = _type_id(ws, kind)
    return (lambda t: t.get("queryTypeId") == known) if known else (lambda t: (t.get("type") or "").lower() == kind)


def refresh_scope(ws, filters):
    """A category that moved or changed type leaves the filter, and the screen says so."""
    allowed = lambda n: not filters.get("queryTypeId") or n["queryTypeId"] == filters["queryTypeId"]  # noqa: E731
    parent, child = filters.get("parentId"), filters.get("childId")
    p, c = ws.category_nodes.get(parent) if parent else None, ws.category_nodes.get(child) if child else None
    parent_gone = bool(parent) and parent != "unclassified" and not (p and not p.get("parentId") and allowed(p))
    child_gone = bool(child) and not (c and c.get("parentId") and (not parent or c["parentId"] == parent) and allowed(c))
    if not parent_gone and not child_gone:
        return filters, ""
    return {**filters, **({"parentId": ""} if parent_gone else {}), "childId": "", "categoryId": ""}, f"The category list changed. We cleared the previous {'category' if parent_gone else 'child category'} filter. Check the selection before downloading."


# ---- the ticket report ----------------------------------------------------------------------

def ticket_cohort(ws, start, end, filters):
    period, keep = date_range(start, end), Filters(ws, filters)
    return [t for t in ws.tickets if not t.get("test") and _within(t.get("created"), period) and keep.match(t)]


def rank_categories(ws, rows, level="parent", limit=TOP):
    groups = {}
    for t in rows:
        c = category_identity(ws, t)
        key = c["parentId"] if level == "parent" else c["childId"] or "direct:" + c["parentId"]
        g = groups.setdefault(key, {"id": key, **{k: c[k] for k in ("parentId", "parentName", "childId", "childName", "queryTypeId", "queryTypeName")}, "name": c["parentName"] if level == "parent" else c["childName"] or c["parentName"] + " (no child)", "count": 0, "ticketIds": []})
        g["count"] += 1
        g["ticketIds"].append(t["id"])
    return sorted(groups.values(), key=lambda g: (-g["count"], alphabetical(g["name"]), alphabetical(g["id"])))[:limit]


def _median(values):
    values = sorted(values)
    return (values[(len(values) - 1) // 2] + values[len(values) // 2]) / 2 if values else None


def cohort_metrics(ws, rows):
    hour, now = 3600000, ms(ws.now)
    clock = [(t, ms(t.get("created")), ms(t.get("resolvedAt")), ms(t.get("resolutionDue")), ms(t.get("received"))) for t in rows]
    solved = [(t, made, done, due) for t, made, done, due, _ in clock if made is not None and done is not None and done >= made]
    valid = [(done, due) for _, _, done, due in solved if due is not None]
    # How long the customer waited is shown beside the time since entry. The two are never mixed.
    receipts = [(made, done, got) for t, made, done, _, got in clock if str(t.get("slaBasis") or "").startswith("Customer receipt") and got is not None and made is not None and made >= got]
    waits, lags = [(done - got) / hour for made, done, got in receipts if done is not None and done >= made], [(made - got) / 60000 for made, _, got in receipts]
    complaint, enquiry = _is_kind(ws, "complaint"), _is_kind(ws, "enquiry")
    return {"receiptWaitHours": _median(waits), "receiptCount": len(waits), "entryLagMinutes": _median(lags), "lagCount": len(lags), "tickets": len(rows), "complaints": sum(map(complaint, rows)), "enquiries": sum(map(enquiry, rows)),
            "late": sum(done > due for done, due in valid), "onTimeRate": sum(done <= due for done, due in valid) / len(valid) * 100 if valid else None, "resolvedDenominator": len(valid),
            "medianHours": _median((done - made) / hour for _, made, done, _ in solved), "medianDenominator": len(solved), "openOverdue": sum(not terminal(t) and due is not None and due < now for t, _, _, due, _ in clock),
            "unclassified": sum(category_identity(ws, t)["unclassified"] for t in rows), "timestampCoverage": sum(made is not None and got is not None for _, made, _, _, got in clock) / len(rows) * 100 if rows else None}


def ticket_report(ws, filters):
    period, today, complaint = date_range(filters.get("from"), filters.get("to")), day_of(ws.now), _is_kind(ws, "complaint")
    rows, before = ticket_cohort(ws, period["from"], period["to"], filters), ticket_cohort(ws, period["previousFrom"], period["previousTo"], filters)
    both = lambda found: {"parents": rank_categories(ws, found, "parent"), "children": rank_categories(ws, found, "child")}  # noqa: E731
    windows = []
    for days in WINDOWS:
        start, end = shift(today, -days), shift(today, -1)
        found = [t for t in ticket_cohort(ws, start, end, filters) if complaint(t)]
        windows.append({"days": days, "from": start, "to": end, "total": len(found), **both(found)})
    return {"range": period, "rows": rows, "previous": before, "metrics": cohort_metrics(ws, rows), "previousMetrics": cohort_metrics(ws, before), **both([t for t in rows if complaint(t)]), "windows": windows}


# ---- one row per question -------------------------------------------------------------------

def valid_questions(ticket):
    return [q for q in ticket.get("questions") or [] if q.get("id") and not q.get("test")]


def _kept(record, keys):
    return {k: record[k] for k in keys if isinstance((record or {}).get(k), (str, bool, int, float))}


def _history_entry(entry):
    out = _kept(entry, _HISTORY)
    for when in ("before", "after"):
        step = entry.get(when)
        if step:
            out[when] = _kept(step, ("ownerId", "dueAt", "categoryId", "category"))
            if isinstance(step.get("productIds"), list):
                out[when]["productIds"] = [p for p in step["productIds"] if isinstance(p, str)]
    return out


def category_fields(ws, record):
    """Today's names and the recorded ones, side by side."""
    c, s = category_identity(ws, record), record.get("categorySnapshot") or {}
    return {"parent_category_id": c["parentId"], "parent_category_name": c["parentName"], "child_category_id": c["childId"], "child_category_name": c["childName"], "current_category_path": c["path"], "category_mapping_policy": POLICY,
            "recorded_parent_category_id": s.get("parentId") or "", "recorded_parent_category_name": s.get("parentName") or "", "recorded_child_category_id": s.get("childId") or "", "recorded_child_category_name": s.get("childName") or "",
            "recorded_category_path": s.get("path") or record.get("category") or "", "category_snapshot_captured_at": s.get("capturedAt") or "", "category_snapshot_basis": s.get("relationshipEvidence") or "No snapshot captured; original path only.",
            "category_snapshot": dict(s) if s else None}


def question_links(ws, ticket):
    """How a ticket and its questions count: the conversation they belong to and what was captured."""
    questions, contact = valid_questions(ticket), ticket.get("contactId")
    other, known = ws.tickets.get(contact) if contact else None, lambda i: (ws.tickets.get(i) or {"test": True}).get("test")
    return {"contact_id": contact if contact and not (other and other.get("test")) else ticket["id"], "related_ticket_ids": [i for i in dict.fromkeys(ticket.get("relatedTicketIds") or []) if i and not known(i) and i != ticket["id"]],
            "question_ids": [q["id"] for q in questions], "question_coverage": "Captured" if questions else "No questions recorded", "question_count": len(questions) or None,
            "immediate_answer_count": sum(q.get("status") == "Answered" and q.get("immediate") is True for q in questions) if questions else None, "open_question_count": sum(q.get("status") == "Follow-up" for q in questions) if questions else None}


def _question_channel(ws, question, ticket):
    call, source = question.get("sourceCallId"), question.get("sourceCallId") or question.get("sourceMessageId")
    if not source:
        channel = channel_identity(ws, ticket.get("channelId") or ticket.get("channel")) or {}
        return {"channel": channel.get("name") or ticket.get("channel") or "", "channel_id": ticket.get("channelId") or channel.get("id") or ""}
    name = "Call" if call else "Email"
    channel = ws.master("Query Channels").get("QUE-3" if call else "QUE-1") or channel_identity(ws, name) or {}
    return {"channel": channel.get("name") or name, "channel_id": channel.get("id") or ""}


def question_rows(ws, tickets=None):
    """One recorded question is one row. A subject, category or message never stands in for a question."""
    text, names = lambda v: v if isinstance(v, str) else "", {u["id"]: u["name"] for u in ws.users}  # noqa: E731
    out = []
    for t in ws.tickets if tickets is None else tickets:
        questions = [] if t.get("test") else valid_questions(t)
        if not questions:
            continue
        links, customer = question_links(ws, t), ws.customers.get(t.get("customerId")) or {}
        for q in questions:
            info, category = category_identity(ws, q), category_fields(ws, q)
            category["category_snapshot"] = _kept(q["categorySnapshot"], _SNAPSHOT) if q.get("categorySnapshot") else None
            products, recorded = [p for p in dict.fromkeys(map(text, q.get("productIds") or [])) if p], q.get("productNames") or []
            at = (q.get("productIds") or []).index
            recorded = [text(recorded[at(p)]) if at(p) < len(recorded) else "" for p in products]
            task = ws.tasks.get(q.get("taskId"))
            task = task if task and not task.get("test") and task.get("ticketId") == t["id"] and task.get("questionId") == q["id"] else None
            held = task or {}
            owner, due = held.get("ownerId") or q.get("ownerId") or "", held.get("dueAt") or q.get("dueAt") or ""
            out.append({
                "question_id": q["id"], "ticket_id": t["id"], "contact_id": links["contact_id"], "related_ticket_ids": links["related_ticket_ids"], "customer_id": t.get("customerId") or "", "customer": customer.get("name") or "", "email": customer.get("email") or "",
                "phone": customer.get("phone") or "", "country": t.get("country") or "", **_question_channel(ws, q, t), "ticket_channel": t.get("channel") or "", "brand": t.get("brand") or "", "order_number": t.get("order") or "", "primary": q.get("primary") is True,
                "source_call_id": text(q.get("sourceCallId")), "source_message_id": text(q.get("sourceMessageId")), "ticket_created_at": t.get("created") or "", "ticket_status": t.get("status") or "", "question_text": text(q.get("text")), "type": info["queryTypeName"],
                "query_type_id": info["queryTypeId"], "recorded_type": text(q.get("type")), "category_id": info["categoryId"], **category, "product_ids": products,
                "product_names": [(ws.products.get(p) or {}).get("name") or recorded[i] or p for i, p in enumerate(products)], "recorded_product_names": recorded, "status": text(q.get("status")), "immediate": q.get("status") == "Answered" and q.get("immediate") is True,
                "created_at": text(q.get("createdAt")), "created_by_id": q.get("createdById") or "", "created_by": names.get(q.get("createdById")) or "", "answered_at": text(q.get("answeredAt")), "answered_by_id": q.get("answeredById") or "", "answered_by": names.get(q.get("answeredById")) or "",
                "owner_id": owner, "owner": names.get(owner) or "", "due_at": due, "task_id": held.get("id") or "", "task_status": held.get("status") or "", "task_original_due_at": held.get("originalDueAt") or "", "task_completed_at": held.get("completedAt") or "",
                **commitment_timing(task, t), "first_missed_deadline": held.get("firstMissedAt") or "", "owner_at_first_miss_id": held.get("ownerAtFirstMiss") or "", "origin": text(q.get("origin")), "history": [_history_entry(h) for h in q.get("history") or []]})
    return out


# ---- searching questions --------------------------------------------------------------------

def exact_ticket(ws, query):
    q = trim(query or "").lower()
    return next((t for t in ws.tickets if not t.get("test") and t["id"].lower() == q), None) if q else None


def search_scope(ws, query, linked=False):
    return ("ticket_with_linked" if linked else "exact_ticket") if exact_ticket(ws, query) else "search"


def _compact(value):
    """Lower case without any spaces, so 1002 GB and 1002gb are one search."""
    return re.sub(r"\s", "", str(value or "").lower())


def _words(value):
    if isinstance(value, dict):
        for v in value.values():
            yield from _words(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            yield from _words(v)
    elif value is not None:
        yield _compact({True: "true", False: "false"}[value] if isinstance(value, bool) else value)


class QuestionSearch:
    """A search never brings in the other questions of the same ticket. A ticket number means that ticket (MD-10)."""

    def __init__(self, ws, query, linked=False):
        self.ws, self.linked, self.needle = ws, linked, _compact(query)
        self.ticket = exact_ticket(ws, query)
        self.hidden = bool(re.fullmatch(r"demo-\d+", self.needle, re.ASCII)) and any(t.get("test") and t["id"].lower() == self.needle for t in ws.tickets)
        self.short, self.full = bool(re.fullmatch(r"q\d+", self.needle, re.ASCII)), bool(re.fullmatch(r"[\w-]+-q\d+", self.needle, re.ASCII))
        phone = normal_phone(self.needle) if re.fullmatch(r"[+\d().-]+", self.needle, re.ASCII) else ""
        self.phone = phone if len(phone) >= 5 else ""

    def match(self, row):
        if not self.needle:
            return True
        if self.ticket:
            if row["ticket_id"] == self.ticket["id"]:
                return True
            other = self.ws.tickets.get(row["ticket_id"])
            return bool(self.linked and other and (self.ticket.get("contactId") or self.ticket["id"]) == (other.get("contactId") or other["id"]))
        if self.hidden:
            return False
        if self.short:
            return row["question_id"].lower().endswith("-" + self.needle)
        if self.full:
            return row["question_id"].lower() == self.needle
        aliases = (self.ws.customers.get(row["customer_id"]) or {}).get("aliases") or []
        return any(self.needle in w for w in _words([row, aliases])) or bool(self.phone) and self.phone in normal_phone(row["phone"])


# ---- the question report --------------------------------------------------------------------

def _distinct(rows, key):
    return len({r[key] for r in rows})


def question_metrics(rows, now):
    at, contacts = ms(now), _distinct(rows, "contact_id")
    answered, immediate, waiting = sum(r["status"] == "Answered" for r in rows), sum(r["immediate"] for r in rows), [r for r in rows if r["status"] == "Follow-up"]
    return {"questions": len(rows), "tickets": _distinct(rows, "ticket_id"), "contacts": contacts, "answered": answered, "immediate": immediate, "answeredLater": answered - immediate, "pending": len(waiting),
            "overdue": sum(ms(r["due_at"]) is not None and ms(r["due_at"]) < at for r in waiting), "immediateRate": 100 * immediate / len(rows) if rows else None, "pendingRate": 100 * len(waiting) / len(rows) if rows else None, "perContact": len(rows) / contacts if contacts else None}


def _ordered(groups):
    return sorted(groups, key=lambda g: (-g["count"], -len(g["rows"]), alphabetical(g["name"]), alphabetical(g["id"])))


def _groups(rows, keys):
    """A ticket counts once in each group and may belong to several."""
    found = {}
    for row in rows:
        for key, name in keys(row):
            found.setdefault(key, {"id": key, "name": name, "rows": []})["rows"].append(row)
    return _ordered([{**g, "count": _distinct(g["rows"], "ticket_id")} for g in found.values()])


def _topics(rows):
    return _groups(rows, lambda r: [(r["category_id"], r["current_category_path"])])


def _pairs(entries):
    entries = sorted(entries, key=lambda e: alphabetical(e[0]))
    return [(a[0], b[0], json.dumps([a[0], b[0]], ensure_ascii=False, separators=(",", ":")), f"{a[1]} + {b[1]}") for i, a in enumerate(entries) for b in entries[i + 1:]]


def _together(rows):
    """Topics raised in one conversation, whichever ticket holds them. Each pair counts once per conversation."""
    contacts, found = {}, {}
    for row in rows:
        contacts.setdefault(row["contact_id"], {}).setdefault(row["category_id"], []).append(row)
    for topics in contacts.values():
        for a, b, key, name in _pairs([(k, rows[0]["current_category_path"]) for k, rows in topics.items()]):
            g = found.setdefault(key, {"id": key, "name": name, "rows": [], "count": 0})
            g["count"] += 1
            g["rows"] += [*topics[a], *topics[b]]
    return _ordered(found.values())


def _question_filter(ws, f):
    search = QuestionSearch(ws, f.get("q"), f.get("includeLinked") is True)
    status = {"Immediate": lambda r: r["immediate"], "Later": lambda r: r["status"] == "Answered" and not r["immediate"]}.get(f.get("status"), lambda r: r["status"] == f["status"])
    fields = [(row, f[key]) for key, row in (("queryTypeId", "query_type_id"), ("parentId", "parent_category_id"), ("childId", "child_category_id"), ("categoryId", "category_id")) if f.get(key)]
    return lambda r: all(r[k] == v for k, v in fields) and (not f.get("productId") or f["productId"] in r["product_ids"]) and (not f.get("status") or status(r)) and search.match(r)


def question_report(ws, f, visible=None):
    """`visible` limits the whole report to these tickets, for a download with a narrower scope than the screen."""
    today = day_of(ws.now)
    period = date_range(f.get("from") or shift(today, -29), f.get("to") or today)
    market, channel, keep = Filters(ws, {"country": f.get("country"), "brand": f.get("brand")}), Filters(ws, {"channel": f.get("channel")}), _question_filter(ws, f)
    tickets = [t for t in (ws.tickets if visible is None else visible) if not t.get("test") and market.match(t)]
    created = [t for t in tickets if _within(t.get("created"), period)]
    covered = sum(bool(valid_questions(t)) for t in created)
    every = [r for r in question_rows(ws, tickets) if channel.match({"channel": r["channel"], "channelId": r["channel_id"]}) and keep(r)]
    dated = sorted((r for r in every if ms(r["created_at"]) is not None), key=lambda r: -ms(r["created_at"]))
    cohort = lambda p: [r for r in dated if _within(r["created_at"], p)]  # noqa: E731
    rows, before = cohort(period), cohort(date_range(period["previousFrom"], period["previousTo"]))
    kinds = {kind: (lambda r, known=_type_id(ws, kind), kind=kind: r["query_type_id"] == known if known else r["type"].lower() == kind) for kind in ("enquiry", "complaint")}
    windows = []
    for days in WINDOWS:
        found = cohort(date_range(shift(today, 1 - days), today))
        windows.append({"days": days, "from": shift(today, 1 - days), "to": today, **{name: _topics([r for r in found if kinds[kind](r)])[:TOP] for name, kind in (("enquiries", "enquiry"), ("complaints", "complaint"))}})
    enquiries, made = [r for r in rows if kinds["enquiry"](r)], {t["id"] for t in created}
    same, products = sum(r["ticket_id"] in made for r in rows), lambda r: list(zip(r["product_ids"], r["product_names"], strict=True))  # noqa: E731
    return {"ticketCohort": {"questions": same, "tickets": len(created), "perTicket": same / len(created) if created else None}, "range": period, "rows": rows, "previous": before, "metrics": question_metrics(rows, ws.now), "previousMetrics": question_metrics(before, ws.now),
            "coverage": {"tickets": len(created), "covered": covered, "withoutQuestions": len(created) - covered, "missingTime": len(every) - len(dated)}, "windows": windows, "topics": _topics(rows),
            "parents": _groups(rows, lambda r: [("unclassified:" + r["query_type_id"] if r["parent_category_id"] == "unclassified" else r["parent_category_id"], f"{r['type']} > {r['parent_category_name']}")]),
            "products": _groups(enquiries, products), "comparisons": _groups(enquiries, lambda r: [(key, name) for _, _, key, name in _pairs(products(r))]), "together": _together(rows)}


# ---- missed follow-ups and safety beside the ticket report -----------------------------------

def in_scope(ws, filters, owner="", source=""):
    """Ticket filters also apply to linked tasks. Whoever owned the task at its first miss stays responsible in the count."""
    keep, by_ticket = Filters(ws, filters), any(filters.get(k) for k in ("categoryId", "parentId", "childId", "queryTypeId", "productId", "channel", "type"))
    any_market = all(filters.get(k) in (None, "", every) for k, every in (("brand", "All brands"), ("country", "All countries")))

    def scoped(task):
        ticket = ws.tickets.get(task["ticketId"]) if task.get("ticketId") else None
        if (ticket or {}).get("test") or not ticket and (by_ticket or not any_market):
            return False
        return (not ticket or keep.match(ticket)) and (not owner or (task.get("ownerAtFirstMiss") or task["ownerId"]) == owner) and (not source or task["sourceType"] == source)
    return scoped


def missed_report(ws, filters, owner="", source=""):
    """The period is the first missed deadline, whatever happened to the task or its ticket since."""
    period, book, scoped = date_range(filters["from"], filters["to"]), TaskBook(ws), in_scope(ws, filters, owner, source)
    rows = missed_tasks(ws, period["from"], period["to"], scoped)
    return {"rows": rows, "previous": len(missed_tasks(ws, period["previousFrom"], period["previousTo"], scoped)), "completed": sum(t["status"] == "completed" for t in rows), "overdue": sum(overdue(ws, t) and scoped(t) for t in book.open()),
            "tickets": len({t["ticketId"] for t in rows if t.get("ticketId")}), "unknown": sum(t.get("coverage") != "complete" and scoped(t) for t in ws.tasks), "timing": missed_summary(rows, ws.tickets)}


def safety_summary(ws, user, start, end, match=lambda task: True):
    """One case per ticket for each recorded SKU, dated by its first flag. A flag never proves a cause."""
    cases, groups = {}, {}
    for task in ws.tasks:
        ticket = ws.tickets.get(task["ticketId"]) if task.get("safetyReview") and task.get("ticketId") else None
        if ticket and not ticket.get("test") and manager_may_decide(user, ticket) and eligible_user(ws, user, "insights", ticket):
            cases.setdefault(ticket["id"], []).append(task)
    for ticket_id, tasks in cases.items():
        ticket, first, reviews = ws.tickets.get(ticket_id), tasks[0]["safetyReview"], [t["safetyReview"] for t in tasks]
        if not match(tasks[0]) or not start <= ist_date(first["at"]) <= end:
            continue
        asked = [(ws.products.get(p) or {}).get("sku") for q in ticket.get("questions") or [] for p in q.get("productIds") or []]
        line = ((ticket.get("shopifyLink") or {}).get("snapshot") or {}).get("line") or {}
        for sku in dict.fromkeys(s for s in (ticket.get("sku"), line.get("sku"), *asked) if s) or ["Not identified"]:
            row = groups.setdefault((ticket["country"], sku), {"country": ticket["country"], "sku": sku, **dict.fromkeys(("cases", "open", "reviewed", "actions", "cleared", "awaitingOutcome", "completed", "reviewMinutes"), 0)})
            row["cases"] += 1
            row["open" if any(not r.get("reviewedAt") for r in reviews) else "awaitingOutcome" if any(not r.get("customerOutcome") for r in reviews) else "completed"] += 1
            if first.get("reviewedAt"):
                row["reviewMinutes"] += max(0, ms(first["reviewedAt"]) - ms(first["at"])) / 60000
                row["reviewed"] += 1
            if any(r.get("decision") == "Escalation action completed" for r in reviews):
                row["actions"] += 1
            elif all(r.get("decision") == "Reviewed and cleared" for r in reviews):
                row["cleared"] += 1
    return [{**r, "meanMinutes": int(r["reviewMinutes"] / r["reviewed"] + .5) if r["reviewed"] else None, "repeats": None if r["sku"] == "Not identified" else r["cases"] - 1} for r in groups.values()]


# ---- summaries for download -----------------------------------------------------------------

def _percent(value):
    return "" if value is None else fixed(value, 1)


def fixed(value, digits):
    """Number.toFixed: the exact binary value, halves away from zero."""
    return str(Decimal(value).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def _summary_row(group, g, period, now):
    m = question_metrics(g["rows"], now)
    return {"from_ist": period["from"], "to_ist": period["to"], "group": group, "group_id": g["id"], "name": g["name"], "questions": m["questions"], "tickets": m["tickets"], "conversations": m["contacts"], "answered_immediately": m["immediate"], "answered_later": m["answeredLater"],
            "pending": m["pending"], "overdue": m["overdue"], "immediate_pct": _percent(m["immediateRate"]), "pending_pct": _percent(m["pendingRate"])}


def summary_rows(report, now):
    """Every group, beyond the ten on screen. The groups overlap and must not be added together."""
    groups = [("All questions", [{"id": "all", "name": "All matching questions", "rows": report["rows"]}]), ("Main category", report["parents"]), ("Topic", report["topics"]), ("Product enquiries", report["products"]), ("Product comparison", report["comparisons"]), ("Topics together", report["together"])]
    return [_summary_row(group, g, report["range"], now) for group, items in groups for g in items]


def ranking_rows(report, now, kind):
    if kind not in KINDS:
        raise Refused("Choose complaints or enquiries.")
    return [{"days": w["days"], "rank": i + 1, **_summary_row(kind, g, w, now)} for w in report["windows"] for i, g in enumerate(w[kind])]
