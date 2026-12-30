"""Unit of work over the aggregates.

A Workspace is opened inside one database transaction. Collections load records on demand,
keep a single live dict per record, and write back only what changed. Every update is guarded
by `row_version`, so a record that moved underneath us raises Conflict instead of being
overwritten. Domain functions receive the workspace and never touch SQL.

Stores: PgStore for the application, MemoryStore for domain and parity tests.
"""
import copy
import json
import re
import unicodedata
from dataclasses import dataclass, field

from sqlalchemy import text as sql

from .errors import STALE, Conflict
from .js import canonical


@dataclass(frozen=True)
class Child:
    """A list inside a record that is stored in its own table."""
    key: str
    table: str
    parent: str
    append_only: bool = False


@dataclass(frozen=True)
class Spec:
    table: str
    path: str                       # where the collection lives in the reference state
    key: str = "id"                 # record field holding the identity ("" for logs)
    columns: dict = field(default_factory=dict)   # record field -> generated column
    children: tuple = ()
    newest_first: bool = False
    derived: dict = field(default_factory=dict)   # name -> (generated column, function(record)) for values found inside the record
    among: dict = field(default_factory=dict)     # name -> (SQL condition on {p}, function(record)) for one value among several in the record

    def indexed(self, name):
        return name in self.columns or name in self.derived or name in self.among

    def column(self, name):
        return self.derived[name][0] if name in self.derived else self.columns[name]

    def value(self, record, name):
        return self.derived[name][1](record) if name in self.derived else record.get(name)

    def matches(self, record, name, value):
        return value in self.among[name][1](record) if name in self.among else (self.value(record, name) or "") == (value or "")


# One order, however it was typed. Migration 0008 holds the same two lists for the database.
_DASH = re.compile("[\u02d7\u058a\u05be\u1400\u1806\u2010-\u2015\u2043\u2212\u2e3a\u2e3b\ufe58]")
_NOT_SEEN = re.compile("[\x01-\x20\x7f-\xa0\xad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\U0001d159\U0001d173-\U0001d17a\U000e0000-\U000e0fff]")


def reference_key(value):
    """The spelling two references are compared by: #1001, # 1001 and 1001 are one order. Characters nobody can see do not count."""
    text = _NOT_SEEN.sub("", _DASH.sub("-", unicodedata.normalize("NFKC", str(value or "")))).lstrip("#")
    return text.lower() if text.isascii() else "".join(c.lower()[0] for c in text)  # letter by letter, as the database does


def _on_link(ticket):
    link = ticket.get("shopifyLink") or {}
    return None if link.get("invalidatedAt") else reference_key(link.get("orderName"))


def _purchase_refs(ticket):
    """Every order this ticket names or was ever linked to. An ended link still tells which purchase a payment belongs to."""
    links = [ticket.get("shopifyLink"), *(e.get(k) for e in ticket.get("shopifyHistory") or [] for k in ("before", "after"))]
    return {reference_key(v) for v in (ticket.get("order"), *((x or {}).get("orderName") for x in links)) if reference_key(v)}


def _attempt_refs(refund):
    return {reference_key(a.get("reference")) for a in refund.get("attempts") or [] if reference_key(a.get("reference"))}


SPECS = {
    "roles": Spec("roles", "roles"),
    "users": Spec("users", "users", columns={"status": "status"}),
    "resets": Spec("reset_requests", "resets", columns={"requesterId": "requester_id"}),
    "products": Spec("products", "masters.Products"),
    "category_nodes": Spec("categories", "categoryNodes", columns={"parentId": "parent_id"}),
    "customers": Spec("customers", "customers", columns={"mergedInto": "merged_into"}),
    "tickets": Spec("tickets", "tickets",
                    columns={"customerId": "customer_id", "status": "status", "ownerId": "owner_id", "workerId": "worker_id",
                             "contactId": "contact_id", "productId": "product_id", "categoryId": "category_id", "country": "country", "pendingCallId": "pending_call_id"},
                    derived={"linkedOrder": ("linked_order", _on_link)}, among={"purchaseRefs": ("purchase_refs @> ARRAY[{p}]", _purchase_refs)},
                    children=(Child("questions", "questions", "ticket_id"),
                              Child("events", "ticket_events", "ticket_id", append_only=True))),
    "tasks": Spec("tasks", "tasks", columns={"ticketId": "ticket_id", "status": "status", "sourceType": "source_type",
                                              "sourceId": "source_id", "step": "step", "ownerId": "owner_id"}),
    "requests": Spec("service_requests", "requests", columns={"ticketId": "ticket_id", "kind": "kind", "previousId": "previous_id"},
                     derived={"orderRef": ("order_ref", lambda r: reference_key((r.get("orderSnapshot") or {}).get("order"))), "storeOrder": ("store_order", lambda r: (r.get("orderSnapshot") or {}).get("orderId")),
                              "shipmentRef": ("shipment_ref", lambda r: reference_key((r.get("shipment") or {}).get("reference"))), "escalated": ("escalated", lambda r: "yes" if r.get("escalatedAt") else None)}),
    "returns": Spec("returns", "returns", columns={"ticketId": "ticket_id", "requestId": "request_id"},
                    derived={"rmaRef": ("rma_ref", lambda r: reference_key(r.get("rma"))), "dispatchRef": ("dispatch_ref", lambda r: reference_key(r.get("dispatch")))},
                    children=(Child("waivers", "return_waivers", "return_id"),)),
    "unmatched": Spec("unmatched_parcels", "unmatched", columns={"status": "status"}),
    "refund_ledgers": Spec("refund_ledgers", "refundLedgers"),
    "refunds": Spec("refunds", "refunds", columns={"ticketId": "ticket_id", "ledgerId": "ledger_id", "requestId": "request_id"},
                    derived={"orderRef": ("order_ref", lambda r: reference_key(r.get("order")))}, among={"attemptRefs": ("id IN (SELECT refund_id FROM payment_attempts WHERE reference_key={p})", _attempt_refs),
                                                                                                     "creditRefs": ("id IN (SELECT refund_id FROM payment_attempts WHERE credit_dispute_id={p})", lambda r: {a.get("creditDisputeId") for a in r.get("attempts") or []})},
                    children=(Child("attempts", "payment_attempts", "refund_id"),)),
    "disputes": Spec("disputes", "disputes", columns={"ticketId": "ticket_id"}, derived={"orderRef": ("order_ref", lambda d: reference_key(d.get("orderReference"))), "externalRef": ("external_ref", lambda d: reference_key(d.get("externalReference")))}),
    "corrections": Spec("protected_changes", "corrections", columns={"customerId": "customer_id", "status": "status"}),
    "import_batches": Spec("import_batches", "importBatches"),
    "exports": Spec("exports", "exportHistory", columns={"actorId": "actor_id"}, newest_first=True),
    "mailboxes": Spec("mailboxes", "v7.mailboxes"),
    "gmail_setups": Spec("mailbox_connections", "v7.onboarding.gmail"),
    "messages": Spec("email_messages", "v7.messages", key="key", columns={"ticketId": "ticket_id", "id": "message_id", "mailboxId": "mailbox_id", "threadId": "thread_id"}),
    "outbox": Spec("outbound_messages", "v7.outbox", columns={"ticketId": "ticket_id"}),
    "shops": Spec("shops", "v7.shops"),
    "orders": Spec("store_orders", "v7.orders", columns={"storeId": "store_id", "name": "name"}),
    "knowledge": Spec("knowledge_articles", "v7.knowledge"),
    "knowledge_versions": Spec("knowledge_versions", "v7.knowledgeVersions", columns={"articleId": "article_id"}),
    "ai_drafts": Spec("ai_drafts", "v7.ai.drafts", columns={"ticketId": "ticket_id"}),
    "composer_links": Spec("composer_links", "v7.composerLinks", columns={"ticketId": "ticket_id"}),
    "ai_events": Spec("ai_events", "v7.ai.events", columns={"ticketId": "ticket_id", "type": "type"}),
    "calls": Spec("calls", "v7.cloudtalk.calls", columns={"ticketId": "ticket_id", "phone": "phone", "agentUserId": "agent_id", "callUuid": "call_uuid", "requestId": "request_id", "settled": "settled"}),
    "call_events": Spec("call_events", "v7.cloudtalk.events", key="", columns={"eventId": "event_id"}),
    "reviews": Spec("reviews", "v7.reviews", columns={"ticketId": "ticket_id", "customerId": "customer_id"}),
    "review_suppressions": Spec("review_suppressions", "v7.reviewSuppressions", key=""),
    "service_audit": Spec("service_audit", "v7.audit", key=""),
    "admin_log": Spec("admin_log", "adminLog", key="", newest_first=True),
}
MASTER_SECTIONS = ("Query Channels", "Query Types", "Query Filters", "Customer Outreach",
                   "Purchase Stores", "Countries", "Query Statuses")
SETTINGS = {  # single-record configuration documents
    "ai": "v7.ai.settings", "ai_provider": "v7.onboarding.ai", "calls": "v7.cloudtalk.config",
    "reviews": "v7.reviewSettings", "shopify": "v7.shopifyClock", "reporting": "reportingTaxonomy",
}
SEQUENCES = {"record": "next", "task": "taskNext", "email": "v7.emailNext", "call": "v7.cloudtalk.next", "ai_event": "v7.ai.eventNext", "ai_draft": "v7.ai.draftNext", "knowledge": "v7.knowledgeNext", "review": "v7.reviewNext"}
MISSING = object()


class Collection:
    def __init__(self, ws, name, spec, section=None):
        self.ws, self.name, self.spec, self.section = ws, name, spec, section
        self.rows, self.meta, self.new = {}, {}, []
        self.complete, self.asked, self.removed = False, set(), []

    # Reads ------------------------------------------------------------------------
    def _take(self, loaded):
        for identity, record, meta in loaded:
            if identity not in self.rows and identity not in self.removed:
                self.rows[identity] = record
                self.meta[identity] = {**meta, "before": canonical(record)}

    def get(self, identity):
        if not identity:
            return None
        if identity not in self.rows and not self.complete and identity not in self.removed:
            self._take(self.ws.store.fetch(self, {self.spec.key: identity}))
        return self.rows.get(identity)

    def all(self):
        if not self.complete:
            self._take(self.ws.store.fetch(self, {}))
            self.complete = True
        return self._ordered(self.rows.values())

    def where(self, **match):
        """Records matching every field. Uses an index when the field has a column."""
        indexed = {k: v for k, v in match.items() if self.spec.indexed(k)}
        if indexed and not self.complete:
            question = canonical(indexed)
            if question not in self.asked:
                self._take(self.ws.store.fetch(self, indexed))
                self.asked.add(question)
        elif not self.complete:
            self.all()
        return self._ordered(r for r in self.rows.values() if all(self.spec.matches(r, k, v) for k, v in match.items()))

    def latest(self, page, size):
        """One page, newest first: (records, page shown, pages, total). For lists that only grow."""
        total = self.ws.store.count(self)
        pages = max(1, -(-total // size))
        page = min(max(1, page), pages)
        return [r for _, r, _ in self.ws.store.fetch(self, {}, newest=(size, (page - 1) * size))], page, pages, total

    def either(self, **match):
        """Records matching any of the fields, in stored order."""
        found = {id(r): r for k, v in match.items() for r in self.where(**{k: v})}
        return self._ordered(found.values())

    def revision(self, record):
        """The stored version a screen sends back so a stale save is refused."""
        return self.meta.get(record[self.spec.key], {}).get("row_version", 1)

    def place(self, record):
        """Where a stored record comes in the order it was made. None for one that is not stored yet."""
        return self.meta.get(record[self.spec.key], {}).get("seq")

    def _ordered(self, records):
        order = {id(r): self.meta.get(k, {}).get("seq") or float("inf") for k, r in self.rows.items()}
        ranked = sorted(enumerate(records), key=lambda p: (order[id(p[1])], p[0]))
        found = [r for _, r in ranked]
        return found[::-1] if self.spec.newest_first else found

    def __iter__(self):
        return iter(self.all())

    def __len__(self):
        return len(self.all())

    # Writes -----------------------------------------------------------------------
    def add(self, record, front=None):
        """New records follow the older ones. `front`, a growing number, places this one before everything stored so far."""
        for child in self.spec.children:
            record.setdefault(child.key, [])
        identity = record[self.spec.key] if self.spec.key else object()
        if self.spec.key and self.get(identity) is not None:
            raise Conflict(f"{identity} already exists.")
        self.rows[identity] = record
        self.new.append(identity)
        if front:
            self.meta[identity] = {"seq": -front}
        return record

    def remove(self, record):
        identity = record[self.spec.key]
        self.rows.pop(identity)
        if identity in self.new:
            self.new.remove(identity)
        else:
            self.removed.append(identity)

    def changes(self):
        for identity in self.new:
            yield "insert", identity, None, self.rows[identity]
        for identity, record in list(self.rows.items()):
            meta = self.meta.get(identity)
            if meta and identity not in self.new and canonical(record) != meta["before"]:
                yield "update", identity, meta, record
        for identity in self.removed:
            yield "delete", identity, self.meta.get(identity), None

    def settle(self):
        """After a flush the current content becomes the baseline."""
        self.new, self.removed = [], []


class Workspace:
    def __init__(self, store, now, actor=None):
        self.store, self.now, self.actor = store, now, actor
        self._collections, self._settings = {}, {}
        self.audit_changes = []

    def __getattr__(self, name):
        if name in SPECS:
            if name not in self._collections:
                self._collections[name] = Collection(self, name, SPECS[name])
            return self._collections[name]
        raise AttributeError(name)

    def master(self, section):
        """Controlled values. Category choices come from the tree: see catalog.category_choices."""
        if section == "Products":
            return self.products
        if section not in MASTER_SECTIONS:
            raise KeyError(section)
        key = "masters:" + section
        if key not in self._collections:
            self._collections[key] = Collection(self, key, Spec("masters", "masters." + section), section)
        return self._collections[key]

    def setting(self, name):
        """A live configuration document. Mutate it in place; it is saved with the transaction."""
        if name not in SETTINGS:
            raise KeyError(name)
        if name not in self._settings:
            value, version = self.store.fetch_setting(name)
            self._settings[name] = {"value": value, "version": version, "before": canonical(value)}
        return self._settings[name]["value"]

    def next_id(self, sequence="record"):
        return self.store.next_id(sequence)

    def dirty(self):
        for name, collection in self._collections.items():
            for change in collection.changes():
                yield (name, collection, *change)

    def flush(self):
        summary = self.store.write(self)
        self.audit_changes.extend(summary)
        for collection in self._collections.values():
            collection.settle()
        return summary


# PostgreSQL ---------------------------------------------------------------------------

# Configuration holds no personal data, so its audit entries keep the old and new values.
KEEP_VALUES = {"masters", "categories", "products"}


class PgStore:
    def __init__(self, conn, changed_by=None, repair=None):
        self.conn, self.changed_by = conn, changed_by
        self.json = (lambda v: json.dumps(repair(v))) if repair else json.dumps

    def _q(self, statement, **params):
        return self.conn.execute(sql(statement), params)

    def next_id(self, sequence):
        return self._q(f"SELECT nextval('{sequence}_ids')").scalar_one()

    def count(self, col):
        return self._q(f"SELECT count(*) FROM {col.spec.table}").scalar_one()

    def fetch(self, col, match, newest=None):
        spec, where, params = col.spec, [], {}
        if col.section:
            where.append("section=:section")
            params["section"] = col.section
        key_column = spec.key or "id"
        for n, (name, value) in enumerate(match.items()):
            if name in spec.among:
                where.append(spec.among[name][0].format(p=f"CAST(:p{n} AS text)"))
                params[f"p{n}"] = value
                continue
            column = key_column if name == spec.key else spec.column(name)
            if value in (None, ""):
                where.append(f"{column} IS NULL")
            else:
                where.append(f"{column}=:p{n}")
                params[f"p{n}"] = value
        clause = " WHERE " + " AND ".join(where) if where else ""
        rows = self._q(f"SELECT {key_column} AS k,seq,row_version,data FROM {spec.table}{clause} ORDER BY seq{' DESC LIMIT :size OFFSET :skip' if newest else ''}", **params, **(dict(zip(("size", "skip"), newest)) if newest else {})).all()
        if not rows:
            return []
        found = [(r.k, dict(r.data), {"seq": r.seq, "row_version": r.row_version}) for r in rows]
        keys = [k for k, _, _ in found]
        for child in spec.children:
            groups = {k: [] for k in keys}
            order = "position" if child.append_only else "seq"
            identity = "position" if child.append_only else "id"
            for r in self._q(f"SELECT {child.parent} AS parent,{identity} AS k,row_version,data FROM {child.table} WHERE {child.parent}=ANY(:keys) ORDER BY {child.parent},{order}", keys=keys):
                groups[r.parent].append((r.k, r.row_version, r.data))
            for k, record, meta in found:
                record[child.key] = [d for _, _, d in groups[k]]
                meta.setdefault("children", {})[child.key] = {c: (v, canonical(d)) for c, v, d in groups[k]}
        if spec.table in ("users", "roles"):
            self._attach_links(spec.table, found, keys)
        return found

    def _attach_links(self, table, found, keys):
        link, owner, value, name = (("user_roles", "user_id", "role_id", "roles") if table == "users"
                                    else ("role_grants", "role_id", "grant_key", "grants"))
        groups = {k: [] for k in keys}
        for r in self._q(f"SELECT {owner} AS o,{value} AS v FROM {link} WHERE valid_to IS NULL AND {owner}=ANY(:keys) ORDER BY {owner},position", keys=keys):
            groups[r.o].append(r.v)
        for k, record, meta in found:
            record[name] = groups[k]
            meta["links"] = list(groups[k])

    def _save_links(self, table, identity, record, before):
        link, owner, value, name = (("user_roles", "user_id", "role_id", "roles") if table == "users"
                                    else ("role_grants", "role_id", "grant_key", "grants"))
        after = list(dict.fromkeys(record.get(name, [])))
        for gone in [v for v in before if v not in after]:
            self._q(f"UPDATE {link} SET valid_to=now(),changed_by=:by WHERE {owner}=:o AND {value}=:v AND valid_to IS NULL", o=identity, v=gone, by=self.changed_by)
        for position, v in enumerate(after):
            if v in before:
                self._q(f"UPDATE {link} SET position=:p WHERE {owner}=:o AND {value}=:v AND valid_to IS NULL AND position<>:p", o=identity, v=v, p=position)
            else:
                self._q(f"INSERT INTO {link}({owner},{value},position,changed_by) VALUES(:o,:v,:p,:by)", o=identity, v=v, p=position, by=self.changed_by)

    def fetch_setting(self, name):
        row = self._q("SELECT data,row_version FROM settings_docs WHERE key=:k", k=name).one()
        return row.data["value"], row.row_version

    def write(self, ws):
        summary = []
        for name, col, kind, identity, meta, record in list(ws.dirty()):
            summary.append(self._write_one(name, col, kind, identity, meta, record))
        for name, held in ws._settings.items():
            after = canonical(held["value"])
            if after != held["before"]:
                done = self._q("UPDATE settings_docs SET data=CAST(:d AS jsonb),row_version=row_version+1,stored_at=now() WHERE key=:k AND row_version=:v RETURNING row_version",
                               d=self.json({"value": held["value"]}), k=name, v=held["version"]).first()
                if not done:
                    raise Conflict(STALE)
                summary.append({"table": "settings_docs", "id": name, "change": "update", "rowVersion": done.row_version})
                held.update(version=done.row_version, before=after)
        return summary

    def _write_one(self, name, col, kind, identity, meta, record):
        spec = col.spec
        table, children = spec.table, spec.children
        if kind == "delete":
            for child in children:
                self._q(f"DELETE FROM {child.table} WHERE {child.parent}=:k", k=identity)
            where, params = self._key(col, identity)
            if not self._q(f"DELETE FROM {table} WHERE {where} AND row_version=:v RETURNING 1", **params, v=meta["row_version"]).first():
                raise Conflict(STALE)
            return {"table": table, "id": identity, "change": "delete"}
        body = {k: v for k, v in record.items() if k not in {c.key for c in children}}
        links = {"users": "roles", "roles": "grants"}.get(table)
        if links:
            body.pop(links, None)
        if kind == "insert":
            columns, params = ["data"], {"data": self.json(body)}
            if spec.key:
                columns.append(spec.key)
                params[spec.key] = identity
            if col.section:
                columns.append("section")
                params["section"] = col.section
            placed = col.meta.get(identity, {}).get("seq")
            if placed:
                columns.append("seq")
                params["seq"] = placed
            values = ",".join("CAST(:data AS jsonb)" if c == "data" else ":" + c for c in columns)
            row = self._q(f"INSERT INTO {table}({','.join(columns)}) {'OVERRIDING SYSTEM VALUE ' if placed else ''}VALUES({values}) RETURNING seq,row_version", **params).one()
            meta = {"seq": row.seq, "row_version": row.row_version, "children": {}, "links": []}
            col.meta[identity] = meta
        else:
            where, params = self._key(col, identity)
            row = self._q(f"UPDATE {table} SET data=CAST(:data AS jsonb),row_version=row_version+1,stored_at=now() WHERE {where} AND row_version=:v RETURNING row_version",
                          **params, data=self.json(body), v=meta["row_version"]).first()
            if not row:
                raise Conflict(STALE)
            meta["row_version"] = row.row_version
        for child in children:
            self._write_children(child, identity, meta, record.get(child.key, []))
        if links:
            self._save_links(table, identity, record, meta["links"])
            meta["links"] = list(record.get(links, []))
        fields = None
        if kind == "update":
            old = json.loads(meta["before"])
            fields = sorted(k for k in {*old, *record} if canonical(old.get(k, None)) != canonical(record.get(k, None)))
        meta["before"] = canonical(record)
        entry = {"table": table, "id": str(identity) if spec.key else str(meta["seq"]), "change": kind, "rowVersion": meta["row_version"]}
        if fields is not None:
            entry["fields"] = fields
            if table in KEEP_VALUES:
                entry["was"] = {k: old.get(k) for k in fields}
                entry["now"] = {k: record.get(k) for k in fields}
        return entry

    def _key(self, col, identity):
        if col.section:
            return "section=:section AND id=:k", {"section": col.section, "k": identity}
        return f"{col.spec.key or 'id'}=:k", {"k": identity}

    def _write_children(self, child, parent, meta, rows):
        known = meta.setdefault("children", {}).setdefault(child.key, {})
        if child.append_only:
            for position, record in enumerate(rows):
                now = canonical(record)
                if position in known:
                    if known[position][1] != now:
                        raise RuntimeError(f"{child.table} is append-only; entry {position} of {parent} was edited")
                    continue
                self._q(f"INSERT INTO {child.table}({child.parent},position,data) VALUES(:p,:n,CAST(:d AS jsonb))", p=parent, n=position, d=self.json(record))
                known[position] = (1, now)
            if len(rows) < len(known):
                raise RuntimeError(f"{child.table} is append-only; entries of {parent} were removed")
            return
        seen = set()
        for record in rows:
            identity, now = record["id"], canonical(record)
            seen.add(identity)
            if identity not in known:
                self._q(f"INSERT INTO {child.table}(id,{child.parent},data) VALUES(:k,:p,CAST(:d AS jsonb))", k=identity, p=parent, d=self.json(record))
                known[identity] = (1, now)
            elif known[identity][1] != now:
                row = self._q(f"UPDATE {child.table} SET data=CAST(:d AS jsonb),row_version=row_version+1,stored_at=now() WHERE id=:k AND row_version=:v RETURNING row_version",
                              k=identity, d=self.json(record), v=known[identity][0]).first()
                if not row:
                    raise Conflict(STALE)
                known[identity] = (row.row_version, now)
        for identity in [k for k in known if k not in seen]:
            self._q(f"DELETE FROM {child.table} WHERE id=:k", k=identity)
            del known[identity]


# Memory (tests) -------------------------------------------------------------------------

def dig(state, path):
    for part in path.split("."):
        if part not in state:
            return MISSING
        state = state[part]
    return state


class MemoryStore:
    """Holds a reference-shaped state. Used to compare the port with the reference modules."""

    def __init__(self, state):
        self.state = state
        self.counters = {k: 0 if dig(state, v) is MISSING else dig(state, v) for k, v in SEQUENCES.items()}

    def next_id(self, sequence):
        self.counters[sequence] = self.counters.get(sequence, 0) + 1
        return self.counters[sequence]

    def fetch(self, col, match):
        rows = dig(self.state, col.spec.path)
        rows = [] if rows is MISSING else rows
        if col.spec.newest_first:
            rows = rows[::-1]
        found = []
        for n, r in enumerate(rows):
            if all(col.spec.matches(r, k, v) for k, v in match.items()):
                r = copy.deepcopy(r)
                for child in col.spec.children:
                    r.setdefault(child.key, [])
                found.append((r[col.spec.key] if col.spec.key else ("row", n), r, {"seq": n + 1}))
        return found

    def fetch_setting(self, name):
        return copy.deepcopy(dig(self.state, SETTINGS[name])), 1

    def write(self, ws):
        summary = []
        touched = {name for name, *_ in ws.dirty()}
        for name in touched:
            col = ws._collections[name]
            rows = copy.deepcopy(col.all())
            self._put(col.spec.path, rows)
            for _, identity, meta, record in [(k, i, m, r) for k, i, m, r in col.changes()]:
                summary.append({"table": col.spec.table, "id": str(identity)})
            for n, (identity, record) in enumerate(col.rows.items()):
                col.meta.setdefault(identity, {"seq": n + 1})["before"] = canonical(record)
        for name, held in ws._settings.items():
            self._put(SETTINGS[name], copy.deepcopy(held["value"]))
        for sequence, key in SEQUENCES.items():
            self._put(key, self.counters[sequence])
        return summary

    def _put(self, path, value):
        *parents, last = path.split(".")
        node = self.state
        for part in parents:
            node = node.setdefault(part, {})
        node[last] = value
