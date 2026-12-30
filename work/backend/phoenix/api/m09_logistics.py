"""M09 Logistics: returns, receipts, parcels, replacement shipments and cancellation checks. Money is in m09_finance."""

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, StrictInt

from ..domain import cancellations, dispatch, logistics, requests, waivers
from ..domain.access import approvers, can, eligible_user, eligible_users, manager_may_decide, require_action, same_person, user_in_scope
from ..domain.customers import require_read
from ..domain.replacements import path_of, scope_confirmed, waiver_approved
from ..domain.returns import inspection_satisfied, pending_receipt_check, return_balance, waiver_pending
from ..domain.tasks import TaskBook
from ..domain.tickets import current_requests, staff_label
from ..errors import Denied, Refused
from ..js import future, ist_local
from .http import Session, read, write
from .m06_tickets import _people
from .m07_requests import PAGE, _balance, _lines, _matching, _paged, request_view

router = APIRouter(tags=["M09 Logistics"])
NO_LOGISTICS = "This action needs Logistics access for this country."
TEXT = 4000


class Rma(BaseModel):
    rma: str = Field("", max_length=120)
    warehouse: str = Field("", max_length=60)
    tracking: str = Field("", max_length=200)
    sent: str = Field("", max_length=40)
    due: str = Field("", max_length=30)
    proof: str = Field("", max_length=1000)


class Receipt(BaseModel):
    baseline: int
    scope: str = Field("", max_length=64)
    quantities: list[StrictInt] = Field(max_length=50)
    receivedAt: str = Field("", max_length=30)
    condition: str = Field("", max_length=60)
    proof: str = Field("", max_length=1000)
    due: str = Field("", max_length=30)
    review: bool = False
    reference: str = Field("", max_length=200)
    ownerId: str = Field("", max_length=60)


class DateDecision(BaseModel):
    token: str = Field(max_length=64)
    result: str = Field("", max_length=20)
    note: str = Field("", max_length=TEXT)
    orderDate: str = Field("", max_length=30)


class FollowUp(BaseModel):
    revision: int
    tracking: str = Field("", max_length=200)
    result: str = Field("", max_length=60)
    ownerId: str = Field("", max_length=60)
    due: str = Field("", max_length=30)
    note: str = Field("", max_length=TEXT)


class Shipment(BaseModel):
    reference: str = Field("", max_length=200)
    proof: str = Field("", max_length=1000)
    due: str = Field("", max_length=30)
    destination: bool = False


class Cancellation(BaseModel):
    token: str = Field(max_length=64)
    stop: str = Field("", max_length=40)
    cancel: str = Field("", max_length=40)
    refundTreatment: str = Field("", max_length=40)
    alternativeRequestId: str = Field("", max_length=60)
    proof: str = Field("", max_length=TEXT)
    due: str = Field("", max_length=30)


class Parcel(BaseModel):
    reference: str = Field("", max_length=200)
    receivedAt: str = Field("", max_length=30)
    warehouse: str = Field("", max_length=60)
    due: str = Field("", max_length=30)
    proof: str = Field("", max_length=TEXT)


class Match(BaseModel):
    token: str = Field(max_length=64)
    returnId: str = Field("", max_length=60)
    evidence: str = Field("", max_length=TEXT)


def _listed(ctx, collection, q, page, row):
    """Newest first, a page at a time. A search reads every record it may match."""
    require_read(ctx.ws, ctx.user)
    if q.strip():
        wanted = _matching(ctx, q)
        rows, shown = _paged([r for r in reversed(collection.all()) if wanted(r)], page)
    else:
        rows, at, pages, total = collection.latest(page, PAGE)
        shown = {"total": total, "page": at, "pages": pages}
    return {**shown, "rows": [row(r) for r in rows]}


# ---- returns -------------------------------------------------------------------------------

def _return_task(ws, r):
    task = next((x for x in TaskBook(ws).open(r["ticketId"]) if x["sourceType"] == "return" and x["sourceId"] == r["id"]), None)
    return {"owner": TaskBook(ws).owner(task["ownerId"]), "due": task["dueAt"]} if task else None


def _return_row(ws, r):
    balance = return_balance(r)
    total = lambda key: sum(i[key] for i in balance)  # noqa: E731
    return {**{k: r.get(k) for k in ("id", "rma", "ticketId", "warehouse", "tracking")}, "stage": "Pending receipt check" if pending_receipt_check(r) else r["stage"], "received": total("received"), "expected": total("expected"),
            "waived": total("waived"), "remaining": total("remaining"), "hold": bool(r.get("hold")), "task": _return_task(ws, r)}


@router.get("/returns")
def return_list(q: str = "", page: int = 1, session=Session):
    return read(session, lambda ctx: _listed(ctx, ctx.ws.returns, q, page, lambda r: _return_row(ctx.ws, r)))


def _may_review(ws, r, user, entry):
    """Shown to the managers of this market and warehouse, except whoever counted the parcel."""
    return bool(entry) and manager_may_decide(user, ws.tickets.get(r["ticketId"])) and user_in_scope(user, {"country": r["warehouse"]}) and not same_person(ws, entry["actorId"], user["id"])


def _check(ws, r, e):
    return {**{k: e.get(k) for k in ("status", "reference", "actor", "receivedAt", "proof", "condition", "due", "at", "decidedBy", "decidedAt", "note", "orderDate")}, "zone": logistics.warehouse_zone(r["warehouse"]),
            "owner": staff_label(ws, e["ownerId"], ""), "items": [{"quantity": n, "sku": i["sku"]} for n, i in zip(e["quantities"], r["items"])]}


def _receipt(h):
    before = {b["lineId"]: b.get("received") or 0 for b in h["before"]} if h.get("before") else None
    return {**{k: h.get(k) for k in ("type", "at", "receivedAt", "actor")}, **{k: h.get(k) or "" for k in ("note", "proof", "condition")},
            "items": [{**{k: i.get(k) for k in ("name", "sku", "expected", "received")}, "before": before.get(i["lineId"], 0) if before is not None else None} for i in h["items"]]}


@router.get("/returns/{return_id}")
def return_detail(return_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = waivers.find_return(ws, return_id)
        t, q = ws.tickets.get(r["ticketId"]), ws.requests.get(r["requestId"])
        balance, check, asks, active = _balance(r), pending_receipt_check(r), waivers.may_ask(ws, user, t), t["status"] not in ("Resolved", "Closed")
        handles = active and eligible_user(ws, user, "logistics", t)
        out = {**{k: r.get(k) for k in ("id", "ticketId", "requestId", "rma", "stage", "warehouse", "tracking", "hold", "condition", "dispatch")}, "sent": bool(r.get("sent")), "balance": balance,
               "task": _return_task(ws, r), "inspected": inspection_satisfied(r), "received": any(i["received"] for i in r["items"]),
               "release": path_of(q) if q["kind"] == "Replacement" else q["condition"], "outgoing": _lines(q["replacementLines"]) if q["kind"] == "Replacement" else [], "confirmed": scope_confirmed(q),
               "waivers": [{"id": w["id"], "status": w["status"], "items": " + ".join(f"{i['quantity']} × {i['name']}" for i in w["lines"])} for w in r.get("waivers") or []],
               "receipts": [_receipt(h) for h in r.get("receiptHistory") or []], "zone": logistics.warehouse_zone(r["warehouse"]), "dateChecks": [_check(ws, r, e) for e in r.get("dateChecks") or []], "matching": bool(check),
               "may": {"waive": asks and not check and any(i["remaining"] for i in balance) and not any(waiver_pending(w) for w in r.get("waivers") or []), "receive": handles and not check, "follow": active and (handles or eligible_user(ws, user, "work", t)),
                       "dispatch": q["kind"] == "Replacement" and eligible_user(ws, user, "logistics", t), "review": active and _may_review(ws, r, user, check)}}
        if out["may"]["waive"]:
            managers = approvers(ws, t)
            others = waivers.decision_owners(ws, r, {"lines": [{"lineId": i["lineId"], "quantity": i["remaining"]} for i in balance], "requesterId": user["id"]}, t)
            out["form"] = {"independent": _people(ws, others), "version": t["version"], "due": ist_local(future(24, ws.now)), "owners": _people(ws, managers), "ownerId": managers[0]["id"] if managers else ""}
        return out
    return read(session, build)


def _for_logistics(ws, user, ticket):
    if not eligible_user(ws, user, "logistics", ticket):
        raise Denied(NO_LOGISTICS)


@router.get("/requests/{request_id}/forms/rma")
def rma_form(request_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        r = requests.find_request(ws, request_id)
        t = ws.tickets.get(r["ticketId"])
        _for_logistics(ws, user, t)
        known = dispatch.linked_return(ws, r)
        if known:
            return {"returnId": known["id"]}
        if r["status"] != "Approved" or r.get("supersededBy"):
            raise Refused("A current approved scope is required.")
        houses = logistics.active_warehouses(ws, user)
        return {"returnId": None, "request": request_view(ws, user, r), "warehouses": houses, "warehouse": t["country"] if t["country"] in houses else "", "sent": logistics.INSTRUCTIONS, "due": ist_local(future(24, ws.now))}
    return read(session, build)


@router.post("/requests/{request_id}/returns")
def register(request_id: str, body: Rma, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", request_id, body.rma)
        r = logistics.register_rma(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user, rma=body.rma, warehouse=body.warehouse, tracking=body.tracking, sent=body.sent, due_at=body.due, proof=body.proof)
        ctx.about("return", r["id"])
        return {"id": r["id"]}
    return write(request, session, "return.register", {"request": request_id, **body.model_dump(mode="json")}, run)


@router.get("/returns/{return_id}/forms/receipt")
def receipt_form(return_id: str, session=Session):
    def build(ctx):
        ws = ctx.ws
        r = waivers.find_return(ws, return_id)
        user = logistics.receiver(ws, r, ctx.user)
        if pending_receipt_check(r):
            raise Refused("Review the pending early arrival before recording another receipt.")
        managers, matched = logistics.supervisors(ws, r, user), (r.get("parcelMatches") or [None])[-1]
        arrived = matched["receivedAt"] if matched and matched.get("receivedAt") and not r.get("receivedAt") else ws.now
        return {"baseline": r.get("receiptVersion") or 0, "scope": logistics.receipt_scope(r), "items": _lines_received(r), "receivedAt": ist_local(arrived), "conditions": logistics.INSPECTIONS, "due": ist_local(future(24, ws.now)), "zone": logistics.warehouse_zone(r["warehouse"]),
                "registeredAt": r.get("registeredAt") or ws.tickets.get(r["ticketId"]).get("created"), "reference": (matched or {}).get("reference") or r.get("tracking") or "", "managers": _people(ws, managers),
                "managerId": next((u["id"] for u in managers if "cm" in u["roles"]), managers[0]["id"] if managers else "")}
    return read(session, build)


def _lines_received(r):
    return [{k: i.get(k) for k in ("lineId", "name", "sku", "expected", "received")} for i in r["items"]]


@router.post("/returns/{return_id}/receipts")
def receive(return_id: str, body: Receipt, request: Request, session=Session):
    def run(ctx):
        ctx.about("return", return_id, body.proof)
        entry = logistics.save_receipt(ctx.ws, waivers.find_return(ctx.ws, return_id), ctx.user, baseline=body.baseline, scope=body.scope, review=body.review, reference=body.reference, owner_id=body.ownerId, quantities=body.quantities,
                                       condition=body.condition, proof=body.proof, received_at=body.receivedAt, due_at=body.due)
        return {"matching": bool(entry)}
    return write(request, session, "return.receipt", {"return": return_id, **body.model_dump(mode="json")}, run)


@router.get("/returns/{return_id}/forms/date-check")
def date_check_form(return_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        require_read(ws, user)
        r = waivers.find_return(ws, return_id)
        entry = pending_receipt_check(r)
        if not entry:
            raise Refused("Open the current receipt exception.")
        if not _may_review(ws, r, user, entry):
            raise Denied("A different in-scope supervisor must decide this receipt exception.")
        return {"token": logistics.check_token(entry), "rma": r["rma"], **_check(ws, r, entry)}
    return read(session, build)


@router.post("/returns/{return_id}/date-checks/decision")
def decide_date(return_id: str, body: DateDecision, request: Request, session=Session):
    def run(ctx):
        ctx.about("return", return_id, body.note)
        return {"status": logistics.decide_receipt_check(ctx.ws, waivers.find_return(ctx.ws, return_id), ctx.user, token=body.token, result=body.result, note=body.note, order_date=body.orderDate)["status"]}
    return write(request, session, "return.date-check", {"return": return_id, **body.model_dump(mode="json")}, run)


@router.get("/returns/{return_id}/forms/follow-up")
def follow_form(return_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        r = waivers.find_return(ws, return_id)
        t = ws.tickets.get(r["ticketId"])
        require_action(ws, user, "logistics" if eligible_user(ws, user, "logistics", t) else "work", t)
        if pending_receipt_check(r):
            return {"matching": True}
        return {"matching": False, "revision": ws.returns.revision(r), "tracking": r.get("tracking") or "", "results": logistics.follow_up_results(r), "owners": _people(ws, eligible_users(ws, "logistics", t)), "ownerId": r.get("ownerId"),
                "due": ist_local(future(24, ws.now))}
    return read(session, build)


@router.post("/returns/{return_id}/follow-ups")
def follow(return_id: str, body: FollowUp, request: Request, session=Session):
    def run(ctx):
        ctx.about("return", return_id, body.note)
        r = logistics.follow_return(ctx.ws, waivers.find_return(ctx.ws, return_id), ctx.user, revision=body.revision, tracking=body.tracking, result=body.result, owner_id=body.ownerId, due_at=body.due, note=body.note)
        return {"id": r["id"], "stage": r["stage"]}
    return write(request, session, "return.follow-up", {"return": return_id, **body.model_dump(mode="json")}, run)


# ---- replacements and cancellations --------------------------------------------------------

def _replacement_row(ws, r, user):
    sent = r.get("shipment")
    progress = (sent["reference"] + (" · delivery confirmed" if scope_confirmed(r) else " · delivery confirmation pending") if sent
                else "Return exception approved · shipment pending" if waiver_approved(r) else "Shipment not recorded")
    return {**{k: r.get(k) for k in ("id", "ticketId", "revision", "status")}, "path": path_of(r), "items": requests.label_lines(r.get("replacementLines")), "progress": progress, "shipped": bool(sent),
            "mayDispatch": r["status"] == "Approved" and eligible_user(ws, user, "logistics", ws.tickets.get(r["ticketId"]))}


@router.get("/replacements")
def replacement_list(q: str = "", page: int = 1, session=Session):
    def build(ctx):
        ws = ctx.ws
        require_read(ws, ctx.user)
        wanted = _matching(ctx, q)
        rows, shown = _paged([r for r in reversed(ws.requests.all()) if r["kind"] == "Replacement" and not r.get("supersededBy") and wanted(r)], page)
        return {**shown, "rows": [_replacement_row(ws, r, ctx.user) for r in rows]}
    return read(session, build)


@router.get("/requests/{request_id}/forms/dispatch")
def dispatch_form(request_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        r = requests.find_request(ws, request_id)
        _for_logistics(ws, user, ws.tickets.get(r["ticketId"]))
        sent, out = r.get("shipment"), {"request": request_view(ws, user, r)}
        if sent:
            return {**out, "shipment": {**{k: sent.get(k) for k in ("reference", "actor", "at", "proof")}, "confirmed": scope_confirmed(r)}}
        return {**out, "shipment": None, "issue": dispatch.dispatch_issue(ws, r), "due": ist_local(future(48, ws.now))}
    return read(session, build)


@router.post("/requests/{request_id}/dispatch")
def ship(request_id: str, body: Shipment, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", request_id, body.reference)
        sent, already = dispatch.record_shipment(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user, reference=body.reference, proof=body.proof, destination=body.destination, due_at=body.due)
        return {"reference": sent["reference"], "already": already}
    return write(request, session, "replacement.dispatch", {"request": request_id, **body.model_dump(mode="json")}, run)


@router.get("/requests/{request_id}/forms/cancellation")
def cancellation_form(request_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        r = requests.find_request(ws, request_id)
        _for_logistics(ws, user, ws.tickets.get(r["ticketId"]))
        if r["kind"] != "Cancellation" or r["status"] != "Approved" or not r.get("final") or r.get("supersededBy"):
            raise Refused("A current approved cancellation is required.")
        return {"token": cancellations.cancellation_token(r), "revision": r["revision"], "stops": cancellations.STOPS, "cancels": cancellations.CANCELS, "treatments": cancellations.TREATMENTS, "stop": r.get("stop") or cancellations.STOPS[0],
                "cancel": r.get("cancel") or cancellations.CANCELS[0], "refundTreatment": r.get("refundTreatment") or "", "proof": r.get("proof") or "", "alternativeRequestId": (r.get("execution") or {}).get("alternativeRequestId") or "",
                "alternatives": [{k: q[k] for k in ("id", "revision", "status")} for q in current_requests(ws, r["ticketId"]) if q["kind"] == "Return"], "due": ist_local(future(24, ws.now))}
    return read(session, build)


@router.post("/requests/{request_id}/cancellation-checks")
def cancel(request_id: str, body: Cancellation, request: Request, session=Session):
    def run(ctx):
        ctx.about("request", request_id, body.proof)
        return {"done": cancellations.record_cancellation(ctx.ws, requests.find_request(ctx.ws, request_id), ctx.user, token=body.token, stop=body.stop, cancel=body.cancel, treatment=body.refundTreatment,
                                                          alternative_id=body.alternativeRequestId, proof=body.proof, due_at=body.due)}
    return write(request, session, "cancellation.record", {"request": request_id, **body.model_dump(mode="json")}, run)


# ---- unmatched parcels ---------------------------------------------------------------------

def _handles_parcels(ws, user):
    require_read(ws, user)
    if not can(ws, user, "logistics"):
        raise Denied("Unmatched parcels need Logistics access.")


@router.get("/parcels")
def parcel_list(session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        _handles_parcels(ws, user)
        rows = [{**{k: p.get(k) for k in ("id", "reference", "warehouse", "status", "due", "rma")}, "owner": staff_label(ws, p.get("ownerId"), p.get("owner") or ""),
                 "mayMatch": p["status"] == "Unmatched" and eligible_user(ws, user, "logistics", {"country": p["warehouse"]})} for p in ws.unmatched]
        return {"rows": rows, "waiting": sum(p["status"] == "Unmatched" for p in rows), "warehouses": logistics.active_warehouses(ws, user), "receivedAt": ist_local(ws.now), "due": ist_local(future(24, ws.now))}
    return read(session, build)


@router.get("/parcels/{parcel_id}/forms/match")
def match_form(parcel_id: str, session=Session):
    def build(ctx):
        ws, user = ctx.ws, ctx.user
        _handles_parcels(ws, user)
        p = logistics.find_parcel(ws, parcel_id)
        if not eligible_user(ws, user, "logistics", {"country": p["warehouse"]}):
            raise Denied(NO_LOGISTICS)
        if p["status"] != "Unmatched":
            raise Refused("This parcel is already linked to " + (p.get("rma") or "an RMA") + ".")
        return {"token": logistics.parcel_token(p), **{k: p.get(k) for k in ("reference", "proof", "receivedAt", "warehouse")},
                "returns": [{"id": r["id"], "label": f"{r['rma']} · {r['ticketId']}"} for r in logistics.matching_returns(ws, user, p)]}
    return read(session, build)


@router.post("/parcels")
def add_parcel(body: Parcel, request: Request, session=Session):
    def run(ctx):
        p = logistics.record_parcel(ctx.ws, ctx.user, reference=body.reference, received_at=body.receivedAt, warehouse=body.warehouse, due_at=body.due, proof=body.proof)
        ctx.about("parcel", p["id"], body.reference)
        return {"id": p["id"], "owner": p["owner"], "due": p["due"]}
    return write(request, session, "parcel.record", body, run)


@router.post("/parcels/{parcel_id}/match")
def link_parcel(parcel_id: str, body: Match, request: Request, session=Session):
    def run(ctx):
        ctx.about("parcel", parcel_id, body.evidence)
        r = logistics.match_parcel(ctx.ws, logistics.find_parcel(ctx.ws, parcel_id), ctx.user, token=body.token, return_id=body.returnId, evidence=body.evidence)
        ctx.about("return", r["id"])
        return {"returnId": r["id"], "rma": r["rma"]}
    return write(request, session, "parcel.match", {"parcel": parcel_id, **body.model_dump(mode="json")}, run)
