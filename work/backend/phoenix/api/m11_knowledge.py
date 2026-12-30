"""M11 Knowledge Base: reviewed guidance, and the reply drafts that may rest on it."""
import uuid
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import drafts
from ..domain import ai_drafts, knowledge
from ..domain.access import can, eligible_user, terminal
from ..domain.catalog import category_path, usable_category
from ..domain.email import LANGUAGES, reply_review
from ..domain.markets import holds
from ..domain.tickets import staff_label
from ..errors import Conflict, Denied, NotFound, Refused
from ..js import future, ist_date, ms, trim
from .http import Session, read, write
from .m02_email import question_rows

router = APIRouter(tags=["M11 Knowledge Base"])
TITLE, BODY, REPLY = 300, 50000, 20000


class Versioned(BaseModel):
    version: int


class Article(BaseModel):
    """A field left out keeps its saved value, so an archived product or category is never dropped by accident."""
    version: int | None = None
    title: str | None = Field(None, max_length=TITLE)
    body: str | None = Field(None, max_length=BODY)
    storeId: str | None = Field(None, max_length=10)
    language: str | None = Field(None, max_length=20)
    productId: str | None = Field(None, max_length=60)
    categoryId: str | None = Field(None, max_length=60)
    reviewDueAt: str | None = Field(None, max_length=40)
    ownerId: str | None = Field(None, max_length=60)
    confirmBroaderScope: bool = False


class Archive(Versioned):
    reason: str = Field(max_length=2000)


class Generate(Versioned):
    language: str = Field("English", max_length=20)


class Review(Versioned):
    draftVersion: int
    action: Literal["approve", "reject"]
    text: str | None = Field(None, max_length=REPLY)
    reason: str = Field("", max_length=2000)


class Use(Versioned):
    draftVersion: int
    replaces: bool = False  # the person was told that unsent words in the reply box give way


class Human(Versioned):
    text: str = Field("", max_length=drafts.LIMIT)


# ---- articles -------------------------------------------------------------------------------

def _state(ws, a):
    source = a.get("publishedSnapshot")
    if not source:
        return "Not published"
    if a["status"] == "Archived":
        return "Archived source; history only"
    return "Approved source expired; review required" if ms(source["reviewDueAt"]) <= ms(ws.now) else "Approved source within its review period"


def _scope(ws, a):
    node, product = ws.category_nodes.get(a["categoryId"]), ws.products.get(a["productId"])
    return {"category": (node or {}).get("name") or "General guidance", "categoryPath": category_path(ws, node) or a["categoryId"] or "General guidance", "product": (product or {}).get("name") or a["productId"] or "All products", "store": knowledge.market_name(a["storeId"])}


def _article(ws, user, a, detail=False):
    source, live = a.get("publishedSnapshot"), a["status"] != "Archived"
    out = {**{k: a[k] for k in ("id", "version", "title", "status", "language", "reviewDueAt")}, **_scope(ws, a), "owner": staff_label(ws, a["ownerId"], "Unassigned"), "publishedVersion": a.get("publishedVersion"), "restricted": bool(a.get("publishedScopeRestricted")), "revising": bool(a.get("draftScopeRestricted")),
           "publishedDue": source and source["reviewDueAt"], "publishedState": _state(ws, a) if source else "", "may": {"edit": live and knowledge.may(ws, user, a, "kbEdit")}}
    if detail:
        publisher = knowledge.may(ws, user, a, "kbPublish")
        out["may"].update(publish=publisher and a["status"] == "Draft", archive=publisher and live)
        out.update(body=a["body"], published=source and {k: source[k] for k in ("body", "publishedAt", "language", "reviewDueAt")}, historyRestricted=bool(a.get("historyScopeRestricted")),
                   history=[{"action": h["action"], "text": h.get("reason") or "", "actor": staff_label(ws, h["actorId"], h["actor"]), "at": h["at"]} for h in reversed(a["history"])])
    return out


@router.get("/knowledge")
def articles(q: str = "", status: str = "All", market: str = "all", session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        rows = knowledge.articles(ws, user, query=q[:200], status=status, market=market)
        return {"articles": [_article(ws, user, a) for a in rows], "statuses": knowledge.STATUSES, "markets": knowledge.markets_for(user), "may": {"create": can(ws, user, "kbEdit"), "draft": can(ws, user, "aiDraft")}}
    return read(session, build)


def _form(ws, user, a):
    """The choices of the article form. A saved product or category that was archived stays selected and says so."""
    if not can(ws, user, "kbRead") or not can(ws, user, "kbEdit"):
        raise Denied("Knowledge editing permission is required.")
    if a and a.get("draftScopeRestricted"):
        raise Denied("A revision of this article for another market is in progress. An authorised editor of that market must finish it.")
    stores = knowledge.markets_for(user, knowledge.everywhere(user))
    categories = [(n["id"], category_path(ws, n)) for n in ws.category_nodes if usable_category(ws, n) and n["id"] != "CAT-15"]
    products = [(p["id"], f"{p['name']} · {p.get('sku') or ''}") for p in ws.products if knowledge.usable_product(ws, p["id"])]
    if a:
        scope = _scope(ws, a)
        for rows, key, name in ((categories, a["categoryId"], scope["categoryPath"]), (products, a["productId"], scope["product"])):
            if key and key not in dict(rows):
                rows.insert(0, (key, f"{name} (unavailable · reassign)"))
        values = {k: a[k] for k in ("title", "body", "storeId", "language", "categoryId", "productId", "ownerId")}
    else:
        values = {"title": "", "body": "", "storeId": stores[0][0] if stores else "all", "language": "English", "categoryId": "", "productId": "", "ownerId": user["id"]}
    editors = [(u["id"], f"{u['name']} · {u['scope']}") for u in ws.users if can(ws, u, "kbRead") and can(ws, u, "kbEdit")]
    return {"id": a and a["id"], "version": a and a["version"], **values, "ownerId": values["ownerId"] if values["ownerId"] in dict(editors) else "", "reviewDueAt": ist_date(a["reviewDueAt"] if a else future(90 * 24, ws.now)),
            "stores": stores, "languages": knowledge.LANGUAGES, "categories": categories, "products": products, "editors": editors, "limits": {"title": TITLE, "body": BODY}}


@router.get("/knowledge/new")
def new_form(session=Session):
    return read(session, lambda ctx: _form(ctx.ws, ctx.user, None))


@router.get("/knowledge/articles/{article_id}")
def article(article_id: str, session=Session):
    return read(session, lambda ctx: _article(ctx.ws, ctx.user, knowledge.article(ctx.ws, ctx.user, article_id), detail=True))


@router.get("/knowledge/articles/{article_id}/form")
def edit_form(article_id: str, session=Session):
    return read(session, lambda ctx: _form(ctx.ws, ctx.user, knowledge.article(ctx.ws, ctx.user, article_id)))


def _write(request, session, action, article_id, body, fn):
    def run(ctx):
        ctx.about("knowledge_article", article_id or None)
        done = fn(ctx)
        ctx.about("knowledge_article", done["id"])
        return {"id": done["id"], "version": done["version"], "status": done["status"]}
    return write(request, session, action, {"article": article_id, **body.model_dump(mode="json")}, run)


def _save(ctx, body, article_id=""):
    return knowledge.save_draft(ctx.ws, ctx.user, body.model_dump(exclude={"version", "confirmBroaderScope"}), article_id=article_id, version=body.version, confirm_broader=body.confirmBroaderScope)


@router.post("/knowledge")
def create(body: Article, request: Request, session=Session):
    return _write(request, session, "knowledge.create", "", body, lambda ctx: _save(ctx, body))


@router.post("/knowledge/articles/{article_id}")
def save(article_id: str, body: Article, request: Request, session=Session):
    return _write(request, session, "knowledge.save", article_id, body, lambda ctx: _save(ctx, body, article_id))


@router.post("/knowledge/articles/{article_id}/publish")
def publish(article_id: str, body: Versioned, request: Request, session=Session):
    return _write(request, session, "knowledge.publish", article_id, body, lambda ctx: knowledge.publish(ctx.ws, ctx.user, article_id, body.version))


@router.post("/knowledge/articles/{article_id}/archive")
def archive(article_id: str, body: Archive, request: Request, session=Session):
    return _write(request, session, "knowledge.archive", article_id, body, lambda ctx: knowledge.archive(ctx.ws, ctx.user, article_id, body.version, body.reason))


# ---- reply drafts ---------------------------------------------------------------------------

@router.get("/tickets/{ticket_id}/ai-drafts")
def ticket_drafts(ticket_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        t = ws.tickets.get(ticket_id)
        if not t:
            raise NotFound("Ticket not found.")
        if not ai_drafts.may_see(ws, user, t):
            raise Denied("AI draft access is not available for this ticket.")
        settings = ws.setting("ai")
        return {"id": t["id"], "version": t["version"], "subject": t["subject"], "worker": staff_label(ws, t.get("workerId"), t.get("worker") or ""), "provider": settings["provider"], "mode": settings["mode"], "paused": settings["globalPaused"], "questions": question_rows(t),
                "language": "French" if t["country"] == "France" else "English", "languages": LANGUAGES,
                "drafts": [{"id": d["id"], "createdAt": d["createdAt"], "status": "Needs human handling" if d["requiresHandoff"] else d["status"]} for d in reversed(ws.ai_drafts.where(ticketId=t["id"]))]}
    return read(session, build)


@router.get("/ai-drafts/{draft_id}")
def draft(draft_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        d, t = ai_drafts.draft_of(ws, user, draft_id)
        name = lambda who: staff_label(ws, who["id"], who["name"]) if who else ""  # noqa: E731
        kept = drafts.load(ctx.conn, user["id"], "reply", t["id"]) if d["status"] == "Approved" else None
        return {**{k: d[k] for k in ("id", "version", "ticketId", "status", "language", "sourceLabel", "provider", "templateVersion", "requiresHandoff", "handoffReason", "text", "originalText")}, "ticketVersion": t["version"], "active": t.get("workerId") == user["id"] and not terminal(t),
                "requestedBy": name(d["generatedBy"]), "reviewedBy": name(d.get("reviewedBy")), "usedBy": name(d.get("usedActor")), "escalation": bool(d["requiresHandoff"] and reply_review(ws, t)), "questions": question_rows(t), "limit": REPLY,
                "sources": [{**{k: s[k] for k in ("id", "title", "version", "reviewDueAt", "language")}, "store": knowledge.market_name(s["storeId"])} for s in d["sources"]], "replaces": bool(trim(((kept or {}).get("body") or {}).get("text"))),
                "history": [{"action": h["action"], "text": h.get("reason") or "", "actor": staff_label(ws, h["actorId"], h.get("actor") or ""), "at": h["at"]} for h in reversed(d["history"])]}
    return read(session, build)


@router.get("/ai-drafts/{draft_id}/sources/{source_id}")
def source(draft_id: str, source_id: str, session=Session):
    """The text exactly as cited. Later edits of the article do not change it."""
    def build(ctx):
        d, _ = ai_drafts.draft_of(ctx.ws, ctx.user, draft_id)
        found = next((s for s in d["sources"] if s["id"] == source_id), None)
        if not found:
            raise NotFound("Cited source not found.")
        return {**{k: found[k] for k in ("title", "version", "language", "publishedAt", "reviewDueAt", "body")}, "draftId": d["id"], "store": knowledge.market_name(found["storeId"])}
    return read(session, build)


def _draft_result(ctx, d):
    ctx.about("ticket", d["ticketId"])
    return {"id": d["id"], "ticketId": d["ticketId"], "version": d["version"], "status": d["status"]}


@router.post("/tickets/{ticket_id}/ai-drafts")
def generate(ticket_id: str, body: Generate, request: Request, session=Session):
    def run(ctx):
        ctx.about("ticket", ticket_id)
        return _draft_result(ctx, ai_drafts.generate(ctx.ws, ctx.user, ticket_id, version=body.version, language=body.language))
    return write(request, session, "ai.draft", {"ticket": ticket_id, **body.model_dump()}, run)


@router.post("/ai-drafts/{draft_id}/review")
def review(draft_id: str, body: Review, request: Request, session=Session):
    def run(ctx):
        ctx.about("ai_draft", draft_id)
        done = ai_drafts.review(ctx.ws, ctx.user, draft_id, version=body.version, draft_version=body.draftVersion, action=body.action, text=body.text, reason=body.reason)
        drafts.discard(ctx.conn, ctx.user["id"], "ai-draft", draft_id)  # the unsaved edit is now part of the draft, or was given up
        return _draft_result(ctx, done)
    return write(request, session, "ai." + body.action, {"draft": draft_id, **body.model_dump()}, run)


@router.post("/ai-drafts/{draft_id}/use")
def use(draft_id: str, body: Use, request: Request, session=Session):
    def run(ctx):
        ws, user = ctx.ws, ctx.user
        ctx.about("ai_draft", draft_id)
        _, t = ai_drafts.draft_of(ws, user, draft_id)
        if not ws.messages.where(ticketId=t["id"]) or not (eligible_user(ws, user, "emailSend", t) and holds(ws, user, "emailSend", t["country"])):
            raise Refused("An email conversation and reply permission are required.")
        kept = drafts.load(ctx.conn, user["id"], "reply", t["id"])
        words = trim(((kept or {}).get("body") or {}).get("text"))
        done = ai_drafts.use(ws, user, draft_id, version=body.version, draft_version=body.draftVersion, discarded=words)
        if words and words != done["text"] and not body.replaces:
            raise Conflict("Your reply box has unsent words. Read the notice below, then choose Use in reply again.")
        drafts.keep(ctx.conn, user["id"], "reply", t["id"], {"text": done["text"], "language": done["language"], "key": str(uuid.uuid4()), "origin": done["id"]})
        return _draft_result(ctx, done)
    return write(request, session, "ai.use", {"draft": draft_id, **body.model_dump()}, run)


@router.post("/tickets/{ticket_id}/human-reply")
def human_reply(ticket_id: str, body: Human, request: Request, session=Session):
    """`text` is what the screen showed. The stored copy goes too, even if it arrives a moment later under the same key."""
    def run(ctx):
        ctx.about("ticket", ticket_id)
        ai_drafts.start_human(ctx.ws, ctx.user, ticket_id, version=body.version, discarded=body.text)
        drafts.discard(ctx.conn, ctx.user["id"], "reply", ticket_id)
        return {"id": ticket_id, "version": ctx.ws.tickets.get(ticket_id)["version"], "entry": {"text": body.text}}
    return write(request, session, "email.restart", {"ticket": ticket_id, **body.model_dump()}, run)
