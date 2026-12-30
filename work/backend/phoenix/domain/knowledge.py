"""Reviewed guidance (reference: knowledge-v7.js). A published text stays in force until a newer one is published."""
import copy
import re

from ..errors import Conflict, Denied, NotFound, Refused
from ..js import from_ms, ms, trim, written
from .access import GLOBAL_SCOPES, can
from .catalog import category_path, usable_category
from .config import STORE, STORES
from .markets import holds
from .signals import fold

LABEL = "Synthetic demonstration knowledge — not verified company policy"
FIELDS = ("title", "body", "storeId", "language", "productId", "categoryId", "reviewDueAt", "ownerId")
LANGUAGES = ("English", "French")
STATUSES = ("All", "Published", "Draft", "Archived")
_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
_ZONE = re.compile(r"(?:Z|[+-]\d{2}:\d{2})$")


def due(value):
    """A review date stays valid through that day in IST."""
    raw = str(value or "")
    if _DAY.fullmatch(raw):
        if ms(raw) is None and 1 <= int(raw[5:7]) <= 12 and 1 <= int(raw[8:]) <= 31:
            raise Refused("Choose a valid calendar review date.")
        raw += "T23:59:59.999+05:30"
    if not _ZONE.search(raw) or ms(raw) is None:
        raise Refused("Choose a valid review date or a date and time with a timezone.")
    return from_ms(ms(raw))


def usable_product(ws, product_id):
    product = ws.products.get(product_id)
    return bool(product and product["active"] and not product.get("deleted"))


def everywhere(user):
    return "super" in user["roles"] or user["scope"] in GLOBAL_SCOPES


def _reader(ws, user, grant="kbRead"):
    if not can(ws, user, "kbRead") or not can(ws, user, grant):
        raise Denied("An active account with the required knowledge permission is needed.")
    return user


def _visible(ws, user, store_id):
    return store_id == "all" or store_id in STORE and holds(ws, user, "kbRead", STORE[store_id]["country"])


def may_write(ws, user, store_id, grant):
    return everywhere(user) if store_id == "all" else holds(ws, user, grant, STORE[store_id]["country"])


def _writable(ws, user, store_id, grant):
    if store_id != "all" and store_id not in STORE:
        raise Refused("Choose All stores, UK, USA or France.")
    if not may_write(ws, user, store_id, grant):
        raise Denied("This article is outside your permitted market. All-store articles require global scope.")


def _article(ws, user, article_id, version, grant):
    """The article as it is now. Both its draft and its published market must belong to this person."""
    article = ws.knowledge.get(article_id)
    if not article or not _seen(ws, user, article):
        raise NotFound("The knowledge article was not found.")
    if not _visible(ws, user, article["storeId"]):
        raise Denied("A revision of this article for another market is in progress. An authorised editor of that market must finish it.")
    if article["version"] != version:
        raise Conflict("This article changed. Refresh it before saving this decision.")
    if article["status"] == "Archived":
        raise Refused("Archived articles are retained for history and cannot be edited or published.")
    for store_id in _markets(article):
        _writable(ws, user, store_id, grant)
    return article


def _markets(article):
    return [article["storeId"], *([article["publishedSnapshot"]["storeId"]] if article.get("publishedSnapshot") else [])]


def _seen(ws, user, article):
    """Guidance in force stays readable while its next version is written for a market this person cannot read."""
    return any(_visible(ws, user, s) for s in _markets(article))


def _checked(ws, values):
    out = {k: trim(values.get(k)) for k in FIELDS}
    if not written(out["title"]) or not written(out["body"]):
        raise Refused("Enter an article title and answer or guidance.")
    if out["storeId"] != "all" and out["storeId"] not in STORE:
        raise Refused("Choose a configured article market.")
    if out["language"] not in LANGUAGES:
        raise Refused("Choose English or French.")
    if out["productId"] and not usable_product(ws, out["productId"]):
        raise Refused("Choose an active product from the portal catalogue.")
    if out["categoryId"] and not usable_category(ws, ws.category_nodes.get(out["categoryId"])):
        raise Refused("Choose an active approved category from the portal catalogue.")
    out["reviewDueAt"] = due(out["reviewDueAt"])
    owner = ws.users.get(out["ownerId"])
    if not can(ws, owner, "kbRead") or not can(ws, owner, "kbEdit"):
        raise Refused("Choose an active knowledge editor as article owner.")
    _writable(ws, owner, out["storeId"], "kbEdit")
    return out


def _content(article):
    return {k: article[k] for k in FIELDS}


def _note(ws, article, user, action, **detail):
    held = [article["storeId"], *((x or {}).get("storeId") for x in (article.get("publishedSnapshot"), detail.get("snapshot"), detail.get("before"), detail.get("after")))]
    article["history"].append({"at": ws.now, "actorId": user["id"], "actor": user["name"], "action": action, "version": article["version"], "storeIds": list(dict.fromkeys(filter(None, held))), **copy.deepcopy(detail)})


def readable(ws, user, article):
    """What this person may see of it. A market outside their scope is said to be missing, never shown."""
    out = copy.deepcopy(article)
    if not _visible(ws, user, article["storeId"]):
        source = article["publishedSnapshot"]
        out.update({k: source[k] for k in FIELDS}, version=source["version"], status="Archived" if article["status"] == "Archived" else "Published", updatedAt=source["publishedAt"], draftScopeRestricted=True)
    if article.get("publishedSnapshot") and not _visible(ws, user, article["publishedSnapshot"]["storeId"]):
        del out["publishedSnapshot"], out["publishedVersion"]
        out["publishedScopeRestricted"] = True

    def shown(entry):
        held = entry.get("storeIds") or [s for s in ((entry.get(k) or {}).get("storeId") for k in ("snapshot", "before", "after")) if s]
        return all(_visible(ws, user, s) for s in held) if held else not out.get("publishedScopeRestricted")
    out["history"] = [e for e in out["history"] if shown(e)]
    if len(out["history"]) != len(article["history"]):
        out["historyScopeRestricted"] = True
    return out


def articles(ws, user, *, query="", status="All", market="all"):
    _reader(ws, user)
    if status not in STATUSES:
        raise Refused("Choose a supported article status.")
    if market != "all" and market not in STORE:
        raise Refused("Choose a configured market.")
    if market != "all" and not holds(ws, user, "kbRead", STORE[market]["country"]):
        raise Denied("This knowledge market is outside your scope.")
    wanted, found = fold(trim(query)), [readable(ws, user, a) for a in ws.knowledge if _seen(ws, user, a)]
    # A store finds what is in force there, also while its next version is being written for another one.
    return [a for a in found if status in ("All", a["status"]) and (market == "all" or {"all", market} & set(_markets(a))) and (not wanted or wanted in _words(ws, a))]


def _words(ws, a):
    """What the list shows of an article can be searched, with or without accents."""
    category, product = ws.category_nodes.get(a["categoryId"]), ws.products.get(a["productId"])
    return fold(" ".join((a["title"], a["body"], a["id"], category_path(ws, category) or "General guidance", (product or {}).get("name") or "All products", (product or {}).get("sku") or "", market_name(a["storeId"]), a["language"])))


def article(ws, user, article_id):
    _reader(ws, user)
    found = ws.knowledge.get(article_id)
    if not found or not _seen(ws, user, found):
        raise NotFound("Article is unavailable for this role.")
    return readable(ws, user, found)


def may(ws, user, shown, grant):
    """Whether to offer a change. `shown` is what this person can read of the article."""
    return can(ws, user, grant) and not shown.get("publishedScopeRestricted") and not shown.get("draftScopeRestricted") and all(may_write(ws, user, s, grant) for s in _markets(shown))


def save_draft(ws, user, values, *, article_id="", version=None, confirm_broader=False):
    _reader(ws, user, "kbEdit")
    existing = _article(ws, user, article_id, version, "kbEdit") if article_id else None
    start = _content(existing) if existing else {"storeId": "all", "language": "English", "ownerId": user["id"]}
    new = _checked(ws, {**start, **{k: v for k, v in values.items() if k in FIELDS and v is not None}})
    if existing and any(existing[k] and not new[k] for k in ("categoryId", "productId")) and confirm_broader is not True:
        raise Refused("Confirm the wider scope before removing a category or product restriction.")
    if existing and existing["storeId"] != "all" and new["storeId"] == "all" and confirm_broader is not True:
        raise Refused("Confirm the wider scope before applying this guidance to all three stores.")
    _writable(ws, user, new["storeId"], "kbEdit")
    if existing:
        before = _content(existing)
        existing.update(new, status="Draft", version=existing["version"] + 1, updatedAt=ws.now)
        _note(ws, existing, user, "Draft saved", before=before, after=_content(existing), retainedPublishedVersion=existing.get("publishedVersion"))
        return existing
    made = {"id": f"KB-V7-NEW-{ws.next_id('knowledge')}", "version": 1, "status": "Draft", **new, "synthetic": True, "sourceLabel": LABEL, "createdAt": ws.now, "updatedAt": ws.now, "history": []}
    _note(ws, made, user, "Draft created", snapshot=_content(made))
    return ws.knowledge.add(made)


def keep_version(ws, article):
    """The approved text exactly as published. The database lets nobody change or remove it afterwards."""
    source = article["publishedSnapshot"]
    ws.knowledge_versions.add({**copy.deepcopy(source), "id": f"{source['id']}@{source['version']}", "articleId": source["id"]})


def publish(ws, user, article_id, version):
    _reader(ws, user, "kbPublish")
    found = _article(ws, user, article_id, version, "kbPublish")
    new = _checked(ws, found)
    if ms(new["reviewDueAt"]) <= ms(ws.now):
        raise Refused("The review date has expired. Review the article and set a future review date before publishing.")
    if found["status"] == "Published":
        raise Refused("This revision is already published. Save a draft before publishing changes.")
    found.update(new, version=found["version"] + 1, status="Published", updatedAt=ws.now)
    found["publishedVersion"] = found["version"]
    found["publishedSnapshot"] = {"id": found["id"], "version": found["version"], **_content(found), "publishedAt": ws.now, "publishedBy": user["id"], "synthetic": True, "sourceLabel": LABEL}
    _note(ws, found, user, "Published", snapshot=found["publishedSnapshot"])
    keep_version(ws, found)
    return found


def archive(ws, user, article_id, version, reason):
    _reader(ws, user, "kbPublish")
    found, reason = _article(ws, user, article_id, version, "kbPublish"), written(reason)
    if not reason:
        raise Refused("Record why this article is being archived.")
    found.update(status="Archived", version=found["version"] + 1, updatedAt=ws.now, archivedAt=ws.now)
    _note(ws, found, user, "Archived", reason=reason, retainedPublishedVersion=found.get("publishedVersion"))
    return found


def published(ws, *, store_id, language, product_id="", category_id=""):
    """Approved, unexpired guidance for one question. A general article fits every product and category."""
    if store_id not in STORE or language not in LANGUAGES:
        return []

    def fits(s):
        return (s["storeId"] in ("all", store_id) and s["language"] == language and ms(s["reviewDueAt"]) > ms(ws.now) and s["productId"] in ("", product_id) and s["categoryId"] in ("", category_id)
                and (not s["productId"] or usable_product(ws, s["productId"])) and (not s["categoryId"] or usable_category(ws, ws.category_nodes.get(s["categoryId"]))))
    return [copy.deepcopy(a["publishedSnapshot"]) for a in ws.knowledge if a["status"] != "Archived" and a.get("publishedSnapshot") and fits(a["publishedSnapshot"])]


def market_name(store_id):
    return STORE[store_id]["name"] if store_id in STORE else "All three stores"


def markets_for(user, everything=True):
    """The store choices this person is offered."""
    return [*([("all", "All three stores")] if everything else []), *((s["id"], s["name"]) for s in STORES if everywhere(user) or s["country"] == user["scope"])]
