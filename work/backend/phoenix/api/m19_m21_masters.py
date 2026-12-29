"""M19 Master data, M20 Category Management, M21 Product Management."""
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from ..domain import catalog, markets
from ..domain.access import can
from ..domain.config import BRAND
from ..errors import Denied, NotFound
from ..js import squash
from .http import Session, read, write

router = APIRouter(tags=["M19-M21 Master data"])


class Name(BaseModel):
    name: str = Field(max_length=300)


class State(BaseModel):
    active: bool
    revision: int


class Route(BaseModel):
    leadId: str = Field(max_length=50)
    backupId: str = Field(max_length=50)
    shift: str = Field(max_length=50)
    revision: int


class Revision(BaseModel):
    revision: int


class Tree(BaseModel):
    stamp: str = Field(max_length=40)


class Category(BaseModel):
    name: str = Field(max_length=300)
    queryTypeId: str | None = Field(None, max_length=50)
    parentId: str | None = Field(None, max_length=50)
    child: bool = False


class Product(BaseModel):
    name: str = Field(max_length=300)
    sku: str = Field(max_length=200)
    brand: str = Field(max_length=100)
    capacity: str = Field(max_length=100)


# A change always names the version the person was looking at.
class NameChange(Name):
    revision: int


class CategoryChange(Category):
    revision: int


class ProductChange(Product):
    revision: int


def _viewer(ctx):
    if not can(ctx.ws, ctx.user, "read") and not can(ctx.ws, ctx.user, "masters"):
        raise Denied("Master data is not available for your current role.")
    return can(ctx.ws, ctx.user, "masters")


def _shared(ctx):
    edit = _viewer(ctx)
    return {"sections": [{"slug": s, "name": n} for s, (n, _) in catalog.SECTIONS.items()], "mayEdit": edit}


def section_name(slug):
    if slug not in catalog.SECTIONS:
        raise NotFound("Master data section not found.")
    return catalog.SECTIONS[slug][0]


@router.get("/masters/categories")
def categories(q: str = "", session=Session):
    def build(ctx):
        ws, shared = ctx.ws, _shared(ctx)
        types, usage, needle = catalog.query_types(ws), catalog.CategoryUsage(ws), squash(q)
        nodes = [n for n in ws.category_nodes if not n.get("deleted")]
        rows, live = [], {n["id"]: catalog.category_path(ws, n) for n in nodes}
        for root in [n for n in nodes if not n.get("parentId")]:
            children = [n for n in nodes if n.get("parentId") == root["id"]]
            if needle and not any(needle in squash(live[n["id"]] + " " + n["id"]) for n in (root, *children)):
                continue
            for n in (root, *children):
                usable = catalog.usable_category(ws, n)
                state = "Archived" if not n["active"] else "Query type archived" if not types.get(n["queryTypeId"], {}).get("active") else "Active" if usable else "Parent archived"
                ids = usage.under[n["id"]]
                tree = [live[i] for i in ids if i in live]
                rows.append({**{k: n.get(k) for k in ("id", "name", "queryTypeId", "parentId", "active")}, "path": live[n["id"]], "typeName": types.get(n["queryTypeId"], {}).get("name"),
                             "usable": usable, "state": state, "children": 0 if n.get("parentId") else len(children), "usage": usage.of(n["id"]), "tree": tree, "revision": ws.category_nodes.revision(n), "stamp": catalog.tree_stamp(ws, n["id"], ids)})
        return {**shared, "help": catalog.SECTIONS["categories"][1], "rows": rows, "queryTypes": [{"id": t["id"], "name": t["name"]} for t in types.values() if t["active"]]}
    return read(session, build)


@router.get("/masters/products")
def products(q: str = "", session=Session):
    def build(ctx):
        ws, shared, needle = ctx.ws, _shared(ctx), squash(q)
        rows = [{**{k: p.get(k) for k in ("id", "name", "sku", "brand", "capacity", "active")}, "revision": ws.products.revision(p)} for p in ws.products if not p.get("deleted")]
        return {**shared, "help": catalog.SECTIONS["products"][1], "rows": [r for r in rows if needle in catalog.search_text(r["id"], r["name"], r["sku"], r["brand"], r["capacity"])],
                "brands": [BRAND], "capacities": catalog.capacity_choices(ws)}
    return read(session, build)


@router.get("/masters/products/{product_id}/references")
def product_use(product_id: str, session=Session):
    def build(ctx):
        _viewer(ctx)
        return catalog.product_references(ctx.ws, product_id)
    return read(session, build)


@router.get("/masters/{slug}")
def records(slug: str, q: str = "", session=Session):
    name = section_name(slug)

    def build(ctx):
        ws, shared, needle = ctx.ws, _shared(ctx), squash(q)
        rows = []
        for r in ws.master(name):
            if needle not in catalog.search_text(r["id"], r["name"], *(r.get("aliases") or [])):
                continue
            row = {"id": r["id"], "name": r["name"], "active": r["active"], "aliases": r.get("aliases") or [], "revision": ws.master(name).revision(r)}
            if name == "Countries":
                row["routing"] = r.get("routing") and {k: r["routing"][k] for k in ("leadId", "backupId", "shift")}
                row["candidates"] = [{"id": u["id"], "name": u["name"], "email": u["email"]} for u in markets.route_candidates(ws, r["name"])] if shared["mayEdit"] else []
            rows.append(row)
        return {**shared, "help": catalog.SECTIONS[slug][1], "rows": rows, "fixed": name == catalog.FIXED,
                "mayRoute": shared["mayEdit"] and "super" in ctx.user["roles"], "shifts": markets.SHIFTS}
    return read(session, build)


def _run(request, session, action, kind, identity, body, change):
    def run(ctx):
        ctx.about(kind, identity or "(new)")
        row = change(ctx.ws, ctx.user)
        if row:
            ctx.about(kind, row["id"])
        return {"id": row["id"] if row else identity}
    data = body.model_dump() if body else {}
    return write(request, session, action, {"id": identity, "kind": kind, **data}, run)


@router.post("/masters/categories")
def create_category(body: Category, request: Request, session=Session):
    return _run(request, session, "category.save", "category", None, body, lambda ws, u: catalog.save_category(ws, u, None, body.model_dump()))


@router.put("/masters/categories/{node_id}")
def update_category(node_id: str, body: CategoryChange, request: Request, session=Session):
    return _run(request, session, "category.save", "category", node_id, body, lambda ws, u: catalog.save_category(ws, u, node_id, body.model_dump(), body.revision))


@router.put("/masters/categories/{node_id}/state")
def category_state(node_id: str, body: State, request: Request, session=Session):
    return _run(request, session, "category.state", "category", node_id, body, lambda ws, u: catalog.set_category_active(ws, u, node_id, body.active, body.revision))


@router.post("/masters/categories/{node_id}/archive-tree")
def archive_tree(node_id: str, body: Tree, request: Request, session=Session):
    return _run(request, session, "category.archive-tree", "category", node_id, body, lambda ws, u: catalog.remove_category_tree(ws, u, node_id, delete=False, stamp=body.stamp))


@router.delete("/masters/categories/{node_id}")
def delete_category(node_id: str, request: Request, stamp: str = Query(max_length=40), session=Session):
    return _run(request, session, "category.delete", "category", node_id, Tree(stamp=stamp), lambda ws, u: catalog.remove_category_tree(ws, u, node_id, delete=True, stamp=stamp))


@router.post("/masters/products")
def create_product(body: Product, request: Request, session=Session):
    return _run(request, session, "product.save", "product", None, body, lambda ws, u: catalog.save_product(ws, u, None, body.model_dump()))


@router.put("/masters/products/{product_id}")
def update_product(product_id: str, body: ProductChange, request: Request, session=Session):
    return _run(request, session, "product.save", "product", product_id, body, lambda ws, u: catalog.save_product(ws, u, product_id, body.model_dump(), body.revision))


@router.put("/masters/products/{product_id}/state")
def product_state(product_id: str, body: State, request: Request, session=Session):
    return _run(request, session, "product.state", "product", product_id, body, lambda ws, u: catalog.set_product_active(ws, u, product_id, body.active, body.revision))


@router.delete("/masters/products/{product_id}")
def delete_product(product_id: str, request: Request, revision: int, session=Session):
    return _run(request, session, "product.delete", "product", product_id, Revision(revision=revision), lambda ws, u: catalog.delete_product(ws, u, product_id, revision))


@router.put("/masters/countries/{country_id}/route")
def pause_market(country_id: str, body: Route, request: Request, session=Session):
    return _run(request, session, "market.route", "country", country_id, body,
                lambda ws, u: markets.set_market(ws, u, country_id, lead_id=body.leadId, backup_id=body.backupId, shift=body.shift, revision=body.revision))


@router.post("/masters/countries/{country_id}/restore")
def restore_market(country_id: str, body: Revision, request: Request, session=Session):
    return _run(request, session, "market.restore", "country", country_id, body, lambda ws, u: markets.set_market(ws, u, country_id, restore=True, revision=body.revision))


@router.post("/masters/{slug}")
def create_record(slug: str, body: Name, request: Request, session=Session):
    return _run(request, session, "master.save", slug, None, body, lambda ws, u: catalog.save_master(ws, u, section_name(slug), None, body.name))


@router.put("/masters/{slug}/{record_id}")
def update_record(slug: str, record_id: str, body: NameChange, request: Request, session=Session):
    return _run(request, session, "master.save", slug, record_id, body, lambda ws, u: catalog.save_master(ws, u, section_name(slug), record_id, body.name, body.revision))


@router.put("/masters/{slug}/{record_id}/state")
def record_state(slug: str, record_id: str, body: State, request: Request, session=Session):
    return _run(request, session, "master.state", slug, record_id, body, lambda ws, u: catalog.set_master_active(ws, u, section_name(slug), record_id, body.active, body.revision))
