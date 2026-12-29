"""Master data, categories and products (reference: catalog.js, admin.js, portal.js 993-1003)."""
import hashlib
import re
import unicodedata

from ..errors import STALE, Conflict, Denied, NotFound, Refused
from ..js import canonical, has_hidden, same_look, size, squash, trim
from .access import has_grant
from .admin import admin_log
from .config import BRAND, COUNTRIES

UNCLASSIFIED = {"id": "CAT-15", "name": "Needs classification", "active": True}
SECTIONS = {
    "categories": ("Categories", "Manage main categories and their children. Agents select active choices only."),
    "products": ("Products", "Manage product names, SKUs, brands and capacities. Agents choose products from the approved list."),
    "query-channels": ("Query Channels", "Where the customer contacted the team."),
    "query-types": ("Query Types", "Controlled choices for complaints, enquiries and communication."),
    "query-filters": ("Query Filters", "Product capacities such as 6, 8 or 12 litres — not saved ticket views."),
    "customer-outreach": ("Customer Outreach", "New / Existing customer classification — not outbound campaigns."),
    "purchase-stores": ("Purchase Stores", "Brand and store references."),
    "countries": ("Countries", "Customer markets and RMA-enabled warehouse coverage."),
    "query-statuses": ("Query Statuses", "Fixed ticket lifecycle states. Names and availability are read-only so ticket filters, history and guarded transitions stay consistent."),
}
FIXED = "Query Statuses"
SIMPLE = [name for name, _ in SECTIONS.values() if name not in ("Categories", "Products")]


def visible(value, what, kept=None):
    """A name or code as typed, in one spelling. Characters nobody can see would allow lookalike duplicates."""
    if kept is not None and value == kept:
        return kept  # an older name does not block a change to something else
    value = re.sub(r"[\t\r\n]+", " ", unicodedata.normalize("NFC", trim(value)))
    if has_hidden(value):
        raise Refused(f"Remove hidden characters from the {what}.")
    return re.sub(r"\s+", " ", value)


def tree_stamp(ws, node_id, ids=None):
    """Identifies the exact categories a person was shown before removing them."""
    held = sorted((i, ws.category_nodes.revision(ws.category_nodes.get(i))) for i in ids or descendants(ws, node_id))
    return hashlib.sha256(canonical(held).encode()).hexdigest()[:20]


def require_masters(ws, user):
    if user.get("status") != "Active" or not has_grant(ws, user, "masters"):
        raise Denied("Master-data permission is required.")


def current_version(collection, record, revision):
    if revision is not None and collection.revision(record) != revision:
        raise Conflict(STALE)


# Category tree -----------------------------------------------------------------------------

def query_types(ws):
    return {q["id"]: q for q in ws.master("Query Types")}


def category_path(ws, node):
    node = ws.category_nodes.get(node) if isinstance(node, str) else node
    if not node:
        return ""
    parts = [node["name"]]
    while node.get("parentId"):
        above = ws.category_nodes.get(node["parentId"])
        if not above:
            return " > ".join(["Archived type", *parts])
        node = above
        parts.insert(0, node["name"])
    return " > ".join([query_types(ws).get(node["queryTypeId"], {}).get("name", "Archived type"), *parts])


def usable_category(ws, node):
    if not node or not node.get("active") or node.get("deleted") or not query_types(ws).get(node["queryTypeId"], {}).get("active"):
        return False
    return not node.get("parentId") or usable_category(ws, ws.category_nodes.get(node["parentId"]))


def descendants(ws, node_id):
    """The node and everything under it."""
    found = [node_id]
    for node in ws.category_nodes:
        if node.get("parentId") == node_id:
            found.extend(descendants(ws, node["id"]))
    return found


def category_choices(ws):
    """The approved list agents choose from (masters.Categories in the reference)."""
    return [{"id": n["id"], "name": category_path(ws, n), "active": usable_category(ws, n)} for n in ws.category_nodes if not n.get("deleted")] + [dict(UNCLASSIFIED)]


def _article_scopes(article, key):
    """An article's current, published and retained scopes. The title and text are never exposed."""
    held = [article, article.get("publishedSnapshot")]
    for event in article.get("history") or []:
        held += [event.get("before"), event.get("after"), event.get("snapshot")]
    return {h[key] for h in held if isinstance(h, dict) and h.get(key)}


def knowledge_references(ws, key, ids):
    ids = set(ids)
    return sum(bool(_article_scopes(a, key) & ids) for a in ws.knowledge)


class CategoryUsage:
    """Ticket and article references for the whole tree, gathered in one pass. A record counts once for
    each category it uses and once for everything above that category."""

    def __init__(self, ws):
        self.above, self.under = {}, {}
        paths = {}
        for n in ws.category_nodes:
            paths[category_path(ws, n)] = n["id"]
            node, line = n, []
            while node:
                line.append(node["id"])
                self.under.setdefault(node["id"], []).append(n["id"])
                node = ws.category_nodes.get(node.get("parentId"))
            self.above[n["id"]] = line
        self.counts = {}
        for a in ws.knowledge:
            self._add("articles", _article_scopes(a, "categoryId"))
        for t in ws.tickets:
            used = {t.get("categoryId"), paths.get(t.get("category"))}
            for q in t.get("questions") or []:
                used |= {q.get("categoryId"), (q.get("categorySnapshot") or {}).get("categoryId")}
            self._add("tickets", used)

    def _add(self, kind, used):
        for node_id in {x for i in used for x in self.above.get(i, ())}:
            self.counts[kind, node_id] = self.counts.get((kind, node_id), 0) + 1

    def of(self, node_id):
        tickets, articles = self.counts.get(("tickets", node_id), 0), self.counts.get(("articles", node_id), 0)
        return {"tickets": tickets, "articles": articles, "total": tickets + articles}


def category_identity(ws, ticket):
    """The ticket's category by stable ID with today's names."""
    node = ws.category_nodes.get(ticket.get("categoryId"))
    parent = (ws.category_nodes.get(node["parentId"]) if node.get("parentId") else node) if node else None
    type_id = str(ticket.get("queryTypeId") or (node or {}).get("queryTypeId") or "")
    type_name = query_types(ws).get(type_id, {}).get("name") or ticket.get("type")
    if not node or ticket.get("categoryId") == "CAT-15":
        return {"categoryId": str(ticket.get("categoryId") or "unclassified"), "queryTypeId": type_id, "queryTypeName": type_name or "Unknown", "parentId": "unclassified",
                "parentName": "Needs classification", "childId": "", "childName": "", "path": ticket.get("category") or "Needs classification", "unclassified": True}
    parent_name, child_name = parent["name"] if parent else "Missing parent", node["name"] if node.get("parentId") else ""
    return {"categoryId": node["id"], "queryTypeId": type_id, "queryTypeName": type_name or "Unknown", "parentId": parent["id"] if parent else node["parentId"], "parentName": parent_name,
            "childId": node["id"] if node.get("parentId") else "", "childName": child_name, "path": " > ".join(x for x in (type_name, parent_name, child_name) if x), "unclassified": False}


def capture_snapshot(ws, ticket, *, legacy=False, replace=False):
    """The category names as they were when recorded. Later renames never change them."""
    if ticket.get("categorySnapshot") and not replace:
        return ticket["categorySnapshot"]
    current, parts = category_identity(ws, ticket), str(ticket.get("category") or "").split(" > ")
    historic = legacy and len(parts) >= 2
    ticket["categorySnapshot"] = {
        **current, "parentName": parts[1] if historic else current["parentName"], "childName": " > ".join(parts[2:]) if historic and len(parts) > 2 else current["childName"],
        "path": ticket.get("category") or current["path"], "capturedAt": ws.now, "capturedBy": "Legacy backfill" if legacy else "Classification capture",
        "relationshipEvidence": "Parent relationship observed at backfill; original relationship before backfill is not proven." if legacy else "Category and parent selected when recorded."}
    return ticket["categorySnapshot"]


def assert_child_parent(ws, parent_id, query_type_id, current_parent_id=None):
    parent = ws.category_nodes.get(parent_id)
    if (not parent or parent.get("deleted") or parent.get("parentId") or parent["queryTypeId"] != query_type_id
            or not usable_category(ws, parent) and parent["id"] != current_parent_id):
        raise Refused("Choose an active main category for this query type.")
    return parent


def _category(ws, node_id):
    node = ws.category_nodes.get(node_id)
    if not node or node.get("deleted"):
        raise NotFound("Category not found. It may have been removed.")
    return node


def save_category(ws, user, node_id, values, revision=None):
    require_masters(ws, user)
    node = _category(ws, node_id) if node_id else None
    if node:
        current_version(ws.category_nodes, node, revision)
    child = bool(node["parentId"]) if node else values.get("child", False)
    query_id = node["queryTypeId"] if node else values.get("queryTypeId")
    name = visible(values.get("name"), "category name", (node or {}).get("name"))
    if not name:
        raise Refused("Enter a category name.")
    if size(name) > 80:
        raise Refused("Use at most 80 characters for the category name.")
    if re.search(r"[<>]", name):
        raise Refused("Use the name only. The portal builds the parent–child path.")
    if not query_types(ws).get(query_id, {}).get("active"):
        raise Refused("Select an active query type.")
    parent = assert_child_parent(ws, values.get("parentId"), query_id, node and node["parentId"]) if child else None
    parent_id = parent["id"] if parent else None
    if any(not n.get("deleted") and n["id"] != node_id and n["queryTypeId"] == query_id and n.get("parentId") == parent_id and same_look(n["name"]) == same_look(name) for n in ws.category_nodes):
        raise Refused("A category with this name already exists at this level.")
    created = node is None
    if node:
        node.update(name=name, parentId=parent_id)
    else:
        node = ws.category_nodes.add({"id": "CAT-" + str(ws.next_id()), "name": name, "queryTypeId": query_id, "parentId": parent_id, "active": True, "deleted": False})
    admin_log(ws, user, f"{'Created' if created else 'Updated'} {'child' if child else 'main'} category: {name}")
    return node


def set_category_active(ws, user, node_id, active, revision=None):
    require_masters(ws, user)
    node = _category(ws, node_id)
    current_version(ws.category_nodes, node, revision)
    if node["active"] == active:
        return node
    if active and node.get("parentId") and not usable_category(ws, ws.category_nodes.get(node["parentId"])):
        raise Refused("Restore the main category first.")
    node["active"] = active
    admin_log(ws, user, f"{'Restored' if active else 'Archived'} {category_path(ws, node)}")
    return node


def remove_category_tree(ws, user, node_id, *, delete, stamp=None):
    """Archive a tree, or delete one that nothing refers to."""
    require_masters(ws, user)
    _category(ws, node_id)
    if stamp is not None and stamp != tree_stamp(ws, node_id):
        raise Conflict("These categories changed after you opened this list. Review them again.")
    if delete and CategoryUsage(ws).of(node_id)["total"]:
        raise Refused("A ticket or knowledge article uses this category. Archive it instead.")
    for each in descendants(ws, node_id):
        node = ws.category_nodes.get(each)
        node["active"] = False
        if delete:
            node["deleted"] = True
    admin_log(ws, user, f"{'Deleted unused' if delete else 'Archived'} category tree: {node_id}")


# Products ----------------------------------------------------------------------------------

def product_references(ws, product_id):
    articles = knowledge_references(ws, "productId", [product_id])
    tickets = sum(t.get("productId") == product_id or any(product_id in (q.get("productIds") or []) for q in t.get("questions") or []) for t in ws.tickets)
    services = sum(any(i.get("productId") == product_id for i in [*(r.get("itemLines") or []), *(r.get("replacementLines") or [])]) for r in ws.requests)
    services += sum(any(i.get("productId") == product_id for i in r["items"]) for r in ws.returns)
    return {"articles": articles, "tickets": tickets, "services": services, "total": articles + tickets + services}


def capacity_choices(ws, current=""):
    return list(dict.fromkeys(["Not applicable", *[x["name"] for x in ws.master("Query Filters") if x["active"]], *([current] if current else [])]))


def _product(ws, product_id):
    product = ws.products.get(product_id)
    if not product or product.get("deleted"):
        raise NotFound("Product not found. It may have been removed.")
    return product


def save_product(ws, user, product_id, values, revision=None):
    require_masters(ws, user)
    product = _product(ws, product_id) if product_id else None
    if product:
        current_version(ws.products, product, revision)
    capacity = values.get("capacity")
    if capacity not in capacity_choices(ws, (product or {}).get("capacity")):
        raise Refused("Choose an approved capacity or keep the existing capacity.")
    if values.get("brand") != BRAND:
        raise Refused("Choose the Phoenix brand.")
    name, sku = visible(values.get("name"), "product name", (product or {}).get("name")), visible(values.get("sku"), "SKU", (product or {}).get("sku")).upper()
    if not name:
        raise Refused("Enter a product name.")
    if not sku:
        raise Refused("Enter a SKU.")
    if size(name) > 100 or size(sku) > 50:
        raise Refused("Use at most 100 characters for the name and 50 for the SKU.")
    if any(not p.get("deleted") and p["id"] != product_id and same_look(p["sku"]) == same_look(sku) for p in ws.products):
        raise Refused("This SKU already exists. Use a unique product code.")
    data = {"name": name, "sku": sku, "brand": BRAND, "capacity": "" if capacity == "Not applicable" else capacity}
    if product:
        product.update(data)
    else:
        product = ws.products.add({**data, "id": "PROD-" + str(ws.next_id()), "active": True, "deleted": False})
    admin_log(ws, user, f"{'Updated' if product_id else 'Created'} product {sku} · {name}")
    return product


def set_product_active(ws, user, product_id, active, revision=None):
    require_masters(ws, user)
    product = _product(ws, product_id)
    current_version(ws.products, product, revision)
    if product["active"] != active:
        product["active"] = active
        admin_log(ws, user, f"{'Restored' if active else 'Archived'} product {product['sku']}")
    return product


def delete_product(ws, user, product_id, revision=None):
    require_masters(ws, user)
    product = _product(ws, product_id)
    current_version(ws.products, product, revision)
    if product_references(ws, product_id)["total"]:
        raise Refused("A ticket, service request or knowledge article uses this product. Archive it instead.")
    product.update(active=False, deleted=True)
    admin_log(ws, user, f"Deleted unused product {product['sku']}")


# Simple lists ------------------------------------------------------------------------------

def _record(ws, section, record_id):
    record = ws.master(section).get(record_id)
    if not record:
        raise NotFound("Record not found.")
    return record


def _editable(section):
    if section not in SIMPLE:
        raise NotFound("Master data section not found.")
    if section == FIXED:
        raise Refused("Ticket lifecycle states are fixed. They cannot be added, renamed or archived.")


def save_master(ws, user, section, record_id, name, revision=None):
    require_masters(ws, user)
    _editable(section)
    rows, record = ws.master(section), _record(ws, section, record_id) if record_id else None
    name = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", visible(name, "name", (record or {}).get("name"))))
    if record:
        current_version(rows, record, revision)
    if not name:
        raise Refused("Enter a meaningful display name.")
    if size(name) > 100:
        raise Refused("Use at most 100 characters for the name.")
    if any(r["id"] != record_id and same_look(r["name"]) == same_look(name) for r in rows):
        raise Refused("A record with this name already exists.")
    if record:
        _rename(ws, section, record, name)
    else:
        record = rows.add({"id": "M-" + str(ws.next_id()), "name": name, "active": True})
    admin_log(ws, user, f"{section}: {name} saved")
    return record


def _rename(ws, section, record, name):
    """Labels change; recorded ticket snapshots and stable IDs do not."""
    before = record["name"]
    if before == name:
        return
    if section == "Countries" and (before in COUNTRIES or any(u["scope"] == before for u in ws.users) or any(c["country"] == before for c in ws.customers)
                                   or any(t["country"] == before for t in ws.tickets) or any(r["warehouse"] == before for r in [*ws.returns, *ws.unmatched])):
        raise Refused("This country is linked to store routing, people or warehouse records. Its name cannot be changed here. Keep the existing country and review a controlled migration with Super Admin.")
    if section == "Query Channels":
        for ticket in ws.tickets:
            if ticket.get("channel") == before and not ticket.get("channelId"):
                ticket["channelId"] = record["id"]
        record["aliases"] = [a for a in dict.fromkeys([*(record.get("aliases") or []), before]) if a != name]
    if section == "Query Filters":
        for product in ws.products:
            if product.get("capacity") == before:
                product.update(capacity=name, capacityId=record["id"])
    record["name"] = name


def set_master_active(ws, user, section, record_id, active, revision=None):
    require_masters(ws, user)
    _editable(section)
    if section == "Countries":
        raise Refused("Confirm the country route to archive or restore a market.")
    record = _record(ws, section, record_id)
    current_version(ws.master(section), record, revision)
    if record["active"] != active:
        record["active"] = active
        admin_log(ws, user, f"{section} {record['name']}: {'Restored' if active else 'Archived'}")
    return record


def search_text(*values):
    return squash(" ".join(str(v) for v in values if v))
