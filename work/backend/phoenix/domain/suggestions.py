"""Suggested questions from one email (reference: question-suggestions.js).

A small local recogniser: no model is called and nothing is recorded. The agent accepts, corrects or removes each
suggestion. Anything unclear, risky or unusually long is left to manual capture.
"""
import re

from ..js import size, trim
from .access import terminal
from .catalog import usable_category
from .email import latest_inbound
from .signals import fold, review_flags


def _js(pattern, flags=0):
    return re.compile(pattern, re.ASCII | flags)


_LITRE = _js(r"\b(\d{1,3})[\s-]*(?:litres?|liters?|l)\b")
_SHARED = _js(r"\b(\d{1,3})\s*(?:and|or|et|ou|vs\.?|versus|/)\s*\d{1,3}[\s-]*(?:litres?|liters?|l)\b")
_CAPACITY = _js(r"(\d+)\s*(?:litres?|liters?|l)")
_QUOTED = _js(r"\s*(?:>|--\s*$|[- ]*original message[- ]*$|[- ]*message d'origine[- ]*$|(?:on|le)\b.{1,500}(?:wrote|a écrit)\s*:|(?:from|de)\s*:)", re.I)
_UNSURE = _js(r"\b(?:broke\w*|damage\w*|leak\w*|fault\w*|fuite\w*|casse\w*|defect\w*|ignore previous|ignore all)\b")
_ENDS = _js(r"(?<=[?!;])\s*|(?<!\bvs)\.(?:\s+|\Z)|\r?\n+", re.I)
_BULLET = _js(r"(?:[-•*]|\d+[.)])\s+")
_ASKS = _js(r"\?|^(?:what|which|can|could|how|is |are |please|compare|quelle?|quels?|quelles?|pouvez|comment|est-ce|merci|quels sont)|\b(?:know|tell me|explain|looking for|savoir|renseigne\w*)\b")
_ORDERING = _js(r"\b(?:price|pricing|cost|shipping|deliver\w*|tracking|discount|prix|tarifs?|livraison|cout|commande|order|out of stock)\b")
_CARTRIDGE = _js(r"\b(?:cartridges?|cartouches?|coco[\s-]*cop)\b")
_POST = _js(r"\bpost[\s-]*(?:treat(?:ment)?|traitement|filter|filtre)s?\b")
_DIMENSIONS = _js(r"\b(?:dimensions?|height|width|depth|hauteur|largeur|profondeur)\b")
_SIZES = _js(r"\b(?:sizes?|capacit(?:y|ies|es?)|tailles?|volumes?|contenances?)\b")
_COMPARE = _js(r"\b(?:compare|comparison|difference|versus|vs|comparaison|comparer)\b")
_MODELS = _js(r"\b(?:models?|modeles?|versions?)\b")
_FITS = _js(r"\b(?:compatib\w*|fit|fits|convient|fonctionne)\b")
_SIZES_AND_MODELS = _js(r"\b(?:sizes|tailles|capacities|capacites)[\s,]+(?:(?:and|et|or|ou)\s+)?(?:models|modeles)\b")
_STANDARD = {"QCAT-1": "Available sizes", "QCAT-2": "Available models", "QCAT-3": "Cartridge compatibility", "QCAT-4": "Post-treatment options"}
LIMIT = 30


def _norm(value):
    return trim(re.sub("[‐‑–—]", "-", fold(value)))


def _body(message):
    """The new words of the email, without the quoted conversation below them."""
    lines, text = [], str(message.get("text") or "")
    for line in re.split(r"\r?\n", text):
        if _QUOTED.match(line):
            break
        lines.append(line)
    body = trim("\n".join(lines))
    subject = str(message.get("subject") or "")
    return body or (subject if not text and not re.match(r"(?:re|fwd?|tr)\s*:", subject, re.I) else "")


def _products(products, text):
    """Catalogue products named by capacity, name or SKU. A capacity shared by two products names neither."""
    found, words = [], " " + re.sub("[^a-z0-9-]+", " ", text) + " "
    capacities, shared = list(dict.fromkeys(_LITRE.findall(text))), _SHARED.search(text)
    if shared and shared[1] not in capacities:
        capacities.append(shared[1])
    for wanted in capacities:
        exact = [p for p in products if (m := _CAPACITY.fullmatch(_norm(p.get("capacity")))) and m[1] == wanted]
        if len(exact) == 1:
            found.append(exact[0]["id"])
    for p in products:
        name, sku = _norm(p["name"]), _norm(p.get("sku"))
        if name and name in text or sku and f" {sku} " in words:
            found.append(p["id"])
    return list(dict.fromkeys(found))


def _topics(text):
    if _ORDERING.search(text):
        return []
    cartridge, post, dimensions, sizes, comparison, models, fits = (bool(p.search(text)) for p in (_CARTRIDGE, _POST, _DIMENSIONS, _SIZES, _COMPARE, _MODELS, _FITS))
    litres, names = bool(_LITRE.search(text)), []
    if dimensions:
        names.append("Dimensions")
    if sizes or not (dimensions or cartridge or post or fits) and litres and (not models or comparison):
        names.append("Available sizes")
    if models and not comparison and (sizes and _SIZES_AND_MODELS.search(text) or not (fits or cartridge or post or dimensions)):
        names.append("Available models")
    if cartridge:
        names.append("Cartridge compatibility")
    elif fits and not (sizes or dimensions or post or litres):
        names.append("Compatibility")
    if post:
        names.append("Post-treatment options")
    return names[:1] if comparison and not cartridge and not post else names  # one comparison is one question


def _leaves(ws):
    """The approved enquiry topic behind each name. A name used twice identifies nothing."""
    leaves, kind = {}, ws.master("Query Types").get("QUE-2")
    if not kind or not kind["active"] or kind.get("deleted"):
        return leaves
    for n in ws.category_nodes:
        if not n.get("parentId") or n.get("queryTypeId") != "QUE-2" or not usable_category(ws, n):
            continue
        if n["id"] not in _STANDARD and (n["name"] in _STANDARD.values() or (ws.category_nodes.get(n["parentId"]) or {}).get("name") != "Product"):
            continue
        name = _STANDARD.get(n["id"], n["name"])
        leaves[name] = None if name in leaves else n
    return leaves


def suggest(ws, ticket, message_id=""):
    return read(ws, ticket, message_id)[0]


def read(ws, ticket, message_id=""):
    """The suggestions, and the sentences that also seem to ask something but match no approved topic."""
    settings = ws.setting("ai")
    if terminal(ticket) or settings["globalPaused"] or settings["mode"] != "Drafts for review":
        return [], []
    message = next((m for m in ws.messages.where(ticketId=ticket["id"]) if m["direction"] == "inbound" and m.get("state") != "Exception" and m["id"] == message_id), None) if message_id else latest_inbound(ws, ticket["id"])
    if not message or message["mailboxId"] != (ticket.get("email") or {}).get("mailboxId"):
        return [], []
    body = _body(message)
    if not body or size(body) > 10000:
        return [], []
    evidence = _norm(f"{message.get('subject') or ''} {body}")
    if any(review_flags(evidence).values()) or _UNSURE.search(evidence):
        return [], []
    leaves, products = _leaves(ws), [p for p in ws.products if p["active"] and not p.get("deleted") and p["brand"] in (ticket["brand"], "Both brands")]
    plain = lambda key: re.sub(r"[?.!]+$", "", key)  # noqa: E731
    asked = {(q.get("categoryId"), plain(_norm(q.get("text")))) for q in ticket.get("questions") or [] if q.get("sourceMessageId") == message["id"]}
    drafts, unmatched = [], []
    for raw in _ENDS.split(body):
        text = _BULLET.sub("", trim(raw), count=1) if _BULLET.match(trim(raw)) else trim(raw)
        key = _norm(text)
        if not key or not _ASKS.search(key):
            continue
        names = [] if size(text) > 500 else _topics(key)
        if not any(map(leaves.get, names)):
            unmatched.append(text if size(text) <= 500 else text[:500] + "…")
        for name in names:
            leaf = leaves.get(name)
            if not leaf or (leaf["id"], plain(key)) in asked:
                continue
            asked.add((leaf["id"], plain(key)))
            drafts.append({"queryTypeId": leaf["queryTypeId"], "mainCategoryId": leaf["parentId"], "childCategoryId": leaf["id"], "productIds": _products(products, key), "text": text, "status": "Follow-up", "origin": "Email suggestion", "sourceMessageId": message["id"]})
            if len(drafts) > LIMIT:
                return [], []  # a partial list would look complete
    return drafts, unmatched
