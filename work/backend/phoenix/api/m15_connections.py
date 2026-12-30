"""M15 Connections: mailbox and store set-up rehearsals, AI provider set-up, and the Shopify order lookup used on tickets."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from ..domain import automation, connections, orders
from ..domain.access import can
from ..domain.config import STORE, STORES
from ..domain.customers import find_customer, require_read
from ..errors import Denied, NotFound
from ..js import ist_date
from .http import Session, read, write

router = APIRouter(tags=["M15 Connections"])
ACTIVITY = 12
STEPS = {"Not started", "Disconnected"}


class Setup(BaseModel):
    """Unknown fields reach the rules, which refuse them: one may hold a credential."""
    model_config = ConfigDict(extra="allow")

    def unknown(self):
        return tuple(self.model_extra or ())


class MailboxStep(Setup):
    version: int
    action: str = Field(max_length=20)
    email: str = Field("", max_length=320)
    confirmed: bool = False
    historyStart: str = Field("", max_length=20)
    routingStoreId: str = Field("", max_length=10)
    result: str = Field("", max_length=40)


class Provider(Setup):
    version: int
    settingsVersion: int
    provider: str = Field(max_length=40)
    modelPreset: str = Field(max_length=60)
    monthlyBudgetUSD: float


class ProviderTest(Setup):
    version: int
    result: str = Field(max_length=40)


class StoreCheck(Setup):
    outcome: str = Field(max_length=20)


class Link(Setup):
    version: int
    storeId: str = Field(max_length=10)
    orderId: str = Field(max_length=120)
    lineId: str = Field(max_length=120)
    sourceVersion: int
    customerId: str = Field(max_length=60)
    identityConfirmed: bool = False
    productConfirmed: bool = False
    identityEvidence: str = Field("", max_length=2000)
    reason: str = Field("", max_length=2000)


def _named(body):
    """What is kept for safe retries. An unexpected field is only ever named, so a pasted key is not carried further."""
    return {**{k: v for k, v in body.model_dump(mode="json").items() if k not in (body.model_extra or {})}, "unknown": sorted(body.unknown())}


def _known(identity):
    """An address is written to the audit only when it names one of the three stores."""
    return identity if identity in STORE else "unknown"


def _history(record):
    return [{k: e.get(k) for k in ("at", "actor", "type")} for e in reversed(record["history"])]


def _provider(ws, detail=False):
    setup = ws.setting("ai_provider")
    out = {k: setup.get(k) for k in ("version", "provider", "modelPreset", "status", "credentialStatus")}
    if detail:
        settings = ws.setting("ai")
        out.update(monthlyBudgetUSD=setup["monthlyBudgetUSD"], settingsVersion=settings["version"], preferred=settings["provider"], providers=automation.PROVIDERS, presets=automation.PRESETS, results=list(automation.RESULTS), history=_history(setup))
    return out


@router.get("/connections")
def overview(session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        if not can(ws, user, "integrationsManage"):
            raise Denied("Your role can use authorised ticket features. Connection changes require the separate integration-management permission.")
        config, agent = ws.setting("calls"), ws.users.get(ws.setting("calls")["agentUserId"])
        reads = can(ws, user, "read")
        recent = [e for e in ws.service_audit.latest(1, ACTIVITY if reads else ACTIVITY * 20)[0] if reads or not e.get("ticketId")][:ACTIVITY]  # ticket events belong to people who may read tickets
        return {"stores": [{**{k: s[k] for k in ("id", "name", "domain", "email", "country")}, "mailbox": ws.mailboxes.get(s["id"])["status"], "setup": ws.gmail_setups.get(s["id"])["status"],
                            **{k: ws.shops.get(s["id"])[k] for k in ("status", "readAllOrders")}} for s in STORES],
                "ai": _provider(ws) if can(ws, user, "automationManage") else None,
                "calls": {"agent": agent["name"] if agent else "Needs setup", "markets": [STORE[m]["market"] for m in config["enabledMarkets"]], "maySetUp": reads},
                "activity": [{k: e.get(k) for k in ("at", "actor", "type", "text")} for e in recent]}
    return read(session, build)


@router.get("/connections/mailboxes/{mailbox_id}")
def mailbox(mailbox_id: str, session=Session):
    def build(ctx):
        ws, store, setup = ctx.ws, STORE.get(mailbox_id), ctx.ws.gmail_setups.get(mailbox_id)
        if not can(ws, ctx.user, "integrationsManage"):
            raise Denied("Your role cannot change this setup.")
        if not store or not setup:
            raise NotFound("Mailbox not found.")
        state = setup["status"]
        steps = ["authorise", *(["configure"] if setup["authorisedEmail"] else []), *(["test"] if state in ("Routing saved", "Test passed", "Test failed") else []), *(["finish"] if state == "Test passed" else []),
                 *(["pause"] if state == "Demo ready" else []), *(["disconnect"] if state not in STEPS else [])]
        return {**{k: setup.get(k) for k in ("id", "version", "email", "status", "historyStart", "effectiveHistoryStart")}, "name": store["name"], "country": store["country"], "domain": store["domain"], "mailbox": ws.mailboxes.get(mailbox_id)["status"],
                "test": {k: setup["test"][k] for k in ("result", "at")} if setup.get("test") else None, "steps": steps, "today": ist_date(ws.now), "results": list(connections.TEST_RESULTS), "history": _history(setup)}
    return read(session, build)


@router.post("/connections/mailboxes/{mailbox_id}")
def mailbox_step(mailbox_id: str, body: MailboxStep, request: Request, session=Session):
    def run(ctx):
        ctx.about("mailbox", _known(mailbox_id), "Gmail setup: " + body.action)
        setup = connections.mailbox_step(ctx.ws, ctx.user, mailbox_id, body.action, version=body.version, email=body.email, confirmed=body.confirmed, history_start=body.historyStart, store_id=body.routingStoreId,
                                         result=connections.TEST_RESULTS.get(body.result, body.result), extra=body.unknown())
        return {"id": mailbox_id, "status": setup["status"], "version": setup["version"]}
    return write(request, session, "connections.mailbox", {"id": mailbox_id, **_named(body)}, run)


@router.post("/connections/stores/{store_id}/check")
def store_check(store_id: str, body: StoreCheck, request: Request, session=Session):
    def run(ctx):
        ctx.about("store", _known(store_id), "Store check: " + body.outcome)
        connections.refuse_credentials(body.unknown())
        shop = connections.refresh_store(ctx.ws, ctx.user, store_id, body.outcome)
        return {"id": store_id, "status": shop["status"], "readAllOrders": shop["readAllOrders"]}
    return write(request, session, "connections.store", {"id": store_id, **_named(body)}, run)


@router.get("/connections/ai")
def provider_form(session=Session):
    def build(ctx):
        if not can(ctx.ws, ctx.user, "automationManage"):
            raise Denied("Your role cannot change this setup.")
        return _provider(ctx.ws, detail=True)
    return read(session, build)


@router.post("/connections/ai")
def save_provider(body: Provider, request: Request, session=Session):
    def run(ctx):
        ctx.about("setting", "ai-provider", "AI provider preferences saved")
        setup = automation.configure_provider(ctx.ws, ctx.user, version=body.version, settings_version=body.settingsVersion, provider=body.provider, preset=body.modelPreset, budget=body.monthlyBudgetUSD, extra=body.unknown())
        return {"status": setup["status"], "version": setup["version"]}
    return write(request, session, "connections.ai", _named(body), run)


@router.post("/connections/ai/test")
def test_provider(body: ProviderTest, request: Request, session=Session):
    def run(ctx):
        ctx.about("setting", "ai-provider", "AI connection rehearsal")
        setup = automation.test_provider(ctx.ws, ctx.user, version=body.version, result=automation.RESULTS.get(body.result, body.result), extra=body.unknown())
        return {"status": setup["status"], "version": setup["version"]}
    return write(request, session, "connections.ai_test", _named(body), run)


# ---- Shopify customer and order lookup ------------------------------------------------------

@router.get("/shopify/lookup")
def lookup_form(ticket: str = "", session=Session):
    """What the search starts with: the ticket customer's email."""
    def build(ctx):
        ws = ctx.ws
        require_read(ws, ctx.user)
        orders.require_lookup(ws, ctx.user)
        t = ws.tickets.get(ticket) if ticket else None
        if ticket and not t:
            raise NotFound("Ticket not found.")
        return {"stores": [{"id": s["id"], "name": s["name"]} for s in STORES], "email": (ws.customers.get(t["customerId"]) or {}).get("email") or "" if t else ""}
    return read(session, build)


@router.get("/shopify/orders")
def search(q: str = "", store: str = "all", session=Session):
    def build(ctx):
        found = orders.search_orders(ctx.ws, ctx.user, q[:300], store)
        name = lambda i: STORE[i]["name"]  # noqa: E731
        return {"query": found["query"], "needsCountryCode": found["needsCountryCode"], "errors": [{"store": name(e["storeId"]), "code": e["code"], "message": e["message"]} for e in found["errors"]],
                "coverage": [{"store": name(c["storeId"]), **{k: c[k] for k in ("history", "status", "lastCheckedAt")}} for c in found["coverage"]],
                "rows": [{**{k: o[k] for k in ("id", "name", "createdAt", "sourceDomain", "identityState", "currency", "paymentStatus", "fulfillmentStatus")}, "store": name(o["storeId"]), **_buyer(o),
                          "customers": len(o["localCustomerIds"]), "tickets": len(o["ticketIds"]), "lines": [{"title": x["title"], "quantity": x["quantity"]} for x in o["lines"]]} for o in found["rows"]]}
    return read(session, build)


def _buyer(order):
    buyer = {} if order.get("customerDataStatus") == "Redacted" else order.get("customer") or {}
    return {"customer": buyer.get("name") or "", "email": buyer.get("email") or ""}


@router.get("/shopify/orders/{order_id}")
def review_order(order_id: str, ticket: str = "", session=Session):
    def build(ctx):
        ws = ctx.ws
        order, store, lines = orders.order_to_review(ws, ctx.user, order_id)
        out = {**{k: order.get(k) for k in ("id", "name", "storeId", "sourceDomain", "currency", "paymentStatus", "fulfillmentStatus", "sourceUpdatedAt", "lastCheckedAt", "version")}, "store": store["name"], **_buyer(order),
               "lines": [{k: x.get(k) for k in ("id", "title", "sku", "quantity", "portalProductId")} for x in lines], "ticket": None, "known": None}
        t = ws.tickets.get(ticket) if ticket else None
        if ticket and not t:
            raise NotFound("Ticket not found.")
        if t:
            c = find_customer(ws, t["customerId"])
            out["ticket"] = {**{k: t.get(k) or "" for k in ("id", "version", "customerId", "productId", "order")}, "customer": c["name"], "linked": bool(t.get("shopifyLink"))}
        else:
            c = ws.customers.get((order.get("customer") or {}).get("portalCustomerId"))
            out["known"] = {**{k: c[k] for k in ("id", "name", "email", "phone")}, "tickets": sum(not x.get("test") for x in ws.tickets.where(customerId=c["id"]))} if c else None
        return out
    return read(session, build)


@router.post("/tickets/{ticket_id}/shopify-link")
def link(ticket_id: str, body: Link, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", ticket_id, "Shopify order linked")
        connections.refuse_credentials(body.unknown())
        done = orders.link_order(ctx.ws, ticket_id, ctx.user, version=body.version, store_id=body.storeId, order_id=body.orderId, line_id=body.lineId, source_version=body.sourceVersion, customer_id=body.customerId, confirmed=True,
                                 identity_confirmed=body.identityConfirmed, product_confirmed=body.productConfirmed, evidence=body.identityEvidence, reason=body.reason)
        return {"id": ticket_id, "duplicate": done["duplicate"], "version": ctx.ws.tickets.get(ticket_id)["version"]}
    return write(request, session, "ticket.shopify_link", {"id": ticket_id, **_named(body)}, run)
