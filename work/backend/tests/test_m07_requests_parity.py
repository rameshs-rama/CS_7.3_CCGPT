"""Service requests, decisions and return waivers run side by side with the approved code."""
import copy
import random

import pytest

import portal
from phoenix.domain import handover, replacements, requests, waivers
from phoenix.domain.config import STORE_BY_COUNTRY
from phoenix.domain.replacements import PATHS
from phoenix.domain.reservations import NOT_COUNTED, ONE_ONLY, OTHER_UNIT, USED_BEFORE, REPEAT_REASONS, REPEAT_TOO_MANY, TOO_MANY
from phoenix.domain.tasks import TaskBook
from phoenix.domain.waivers import SECOND_PERSON
from phoenix.errors import Refused
from phoenix.workspace import MemoryStore, Workspace
from reference import ANCHOR
from test_m06_tickets_parity import find, ist, poke, push

STAFF = ["U1", "U2", "U3", "U4", "U5", "U6", "U7"]


# The owner tightened three rules on 30 December 2026. Only these refusals may differ from the approved code; test_owner_rules.py covers them.
OWNER_RULES = (SECOND_PERSON, NOT_COUNTED, ONE_ONLY, USED_BEFORE, TOO_MANY, REPEAT_TOO_MANY, "Refund on hold. RF-")


def both(pair, js, py, input):
    """As on the ticket page, and what a refusal records on the request is compared too."""
    theirs = pair.ref.ask(at=pair.now, **{"as": pair.user_id}, run="globalThis.KEEP=structuredClone(db);" + js, input=input)
    ws = Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)
    user = ws.actor = ws.users.get(pair.user_id)
    try:
        py(ws, user, copy.deepcopy(input))
        TaskBook(ws, user).sweep()
        ws.flush()
        ours, pair.state = None, ws.store.state
    except Refused as error:
        ours = error.message
        if ours.startswith(OWNER_RULES) and ours != theirs.get("error"):
            pair.owner_rules = [*getattr(pair, "owner_rules", []), ours]
            # Nothing happened here, so the approved code starts its next step from the same records.
            pair.ref.ask(run="for(const k of Object.keys(db))delete db[k];Object.assign(db,globalThis.KEEP);return null;", input={})
            pair.same_state()
            return ours
        if error.record:
            fresh = Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now, user)
            error.record(fresh)
            fresh.flush()
            pair.state = fresh.store.state
    error = theirs.get("error")
    assert (error is None) == (ours is None), f"reference: {error} · port: {ours}"
    if error and not error.startswith(("OPEN: ", "HANDOVER")):
        assert ours == error
    pair.same_state()
    return ours


def begin(pair, ticket_id):
    """Start work, when this person may, so the request itself is what is tested."""
    from test_m06_tickets_parity import start
    if (find(pair, "tickets", ticket_id) or {}).get("workerId") != pair.user_id:
        start(pair, ticket_id)


def line(product="SKU-1", expected=1, line_id="LINE-A"):
    return {"lineId": line_id, "productId": product, "expected": expected}


def submit(pair, ticket_id, kind="Return", condition=None, owner="U4", items=None, out=None, reason="Customer confirmed the fault", due=600, exception="", repeat="", proof="", prior="", previous=None, verified=True):
    condition = condition or requests.CONDITIONS[kind][0]
    draft = {"kind": kind, "items": items if items is not None else [line()], "out": out if out is not None else [line(line_id="LINE-B")]}
    values = {"kind": kind, "condition": condition, "owner": owner, "due": ist(due), "reason": reason, "exceptionReason": exception, **({"orderVerified": "on"} if verified else {})}
    if repeat:
        values.update(repeatReason=repeat, repeatEvidence=proof, **({"priorRequestId": prior} if prior else {}))

    def py(ws, u, i):
        t = ws.tickets.get(ticket_id)
        requests.submit_request(ws, t, u, version=t["version"], kind=kind, condition=condition, owner_id=owner, due_at=ist(due), reason=reason, verified=verified, items=draft["items"], out=draft["out"], exception=exception,
                                repeat_reason=repeat, repeat_evidence=proof, prior_request_id=prior, previous=ws.requests.get(previous))
    return both(pair, portal.SUBMIT, py, {"id": ticket_id, "previousId": previous, "draft": draft, "values": values})


def last(pair):
    return pair.state["requests"][-1]


def decide(pair, request_id, result="Approve", owner="U6", reason="Evidence checked", due=900, waiver=True, repeat=True):
    values = {"result": result, "owner": owner, "due": ist(due), "reason": reason, **({"waiverConfirmed": "on"} if waiver else {}), **({"repeatConfirmed": "on"} if repeat else {})}

    def py(ws, u, i):
        r = ws.requests.get(request_id)
        requests.decide(ws, r, u, token=replacements.decision_token(r), result=result, reason=reason, owner_id=owner, due_at=ist(due), waiver_confirmed=waiver, repeat_confirmed=repeat)
    return both(pair, portal.DECIDE, py, {"id": request_id, "values": values})


def answer(pair, request_id, owner="U4", text="Photo attached", due=900):
    def py(ws, u, i):
        r = ws.requests.get(request_id)
        requests.answer_request(ws, r, u, version=ws.tickets.get(r["ticketId"])["version"], answer=text, owner_id=owner, due_at=ist(due))
    return both(pair, portal.ANSWER_REQUEST, py, {"id": request_id, "values": {"answer": text, "ownerId": owner, "dueAt": ist(due)}})


def release(pair):
    return both(pair, portal.ESCALATED, lambda ws, u, i: requests.release_escalated(ws, u), {})  # the desk does this by itself, signed by the system


def link(pair, ticket_id, request_id):
    return both(pair, portal.LINK_DUPLICATE, lambda ws, u, i: requests.join_existing(ws, ws.tickets.get(ticket_id), u, request_id, version=ws.tickets.get(ticket_id)["version"]), {"id": ticket_id, "requestId": request_id})


def ask_waiver(pair, return_id, amounts, owner="U4", reason="Lost by carrier", evidence="Claim C-1", due=900):
    r = find(pair, "returns", return_id)
    values = {**{f"waive{n}": str(a) for n, a in enumerate(amounts)}, "reason": reason, "evidence": evidence, "ownerId": owner, "dueAt": ist(due)}
    return both(pair, portal.ASK_WAIVER, lambda ws, u, i: waivers.request_waiver(ws, ws.returns.get(return_id), u, version=ws.tickets.get(r["ticketId"])["version"], lines=[{"lineId": x["lineId"], "quantity": a} for x, a in zip(r["items"], amounts)],
                                                                                 reason=reason, evidence=evidence, owner_id=owner, due_at=ist(due)), {"id": return_id, "values": values})


def all_waivers(pair):
    return [w for r in pair.state["returns"] for w in r.get("waivers") or []]


def waiver_step(pair, js, change, waiver_id, **values):
    def py(ws, u, i):
        w, _, _ = waivers.waiver_context(ws, waiver_id)
        change(ws, waiver_id, u, token=waivers.waiver_token(w))
    return both(pair, js, py, {"id": waiver_id, "values": values})


def decide_waiver(pair, waiver_id, result="Approve", owner="U3", note="Checked with carrier", due=900, confirmed=True):
    return waiver_step(pair, portal.DECIDE_WAIVER, lambda ws, i, u, token: waivers.decide_waiver(ws, i, u, token=token, result=result, note=note, confirmed=confirmed, owner_id=owner, due_at=ist(due)), waiver_id,
                       result=result, note=note, ownerId=owner, dueAt=ist(due), **({"confirmed": "on"} if confirmed else {}))


def answer_waiver(pair, waiver_id, owner="U4", note="Carrier letter attached", due=900):
    return waiver_step(pair, portal.ANSWER_WAIVER, lambda ws, i, u, token: waivers.answer_waiver(ws, i, u, token=token, note=note, owner_id=owner, due_at=ist(due)), waiver_id, note=note, ownerId=owner, dueAt=ist(due))


def withdraw(pair, waiver_id, note="Parcel found"):
    return waiver_step(pair, portal.WITHDRAW_WAIVER, lambda ws, i, u, token: waivers.withdraw_waiver(ws, i, u, token=token, note=note), waiver_id, note=note)


# ---- named cases ----

def test_a_return_is_requested_and_approved(pair):
    pair.acting("U3")
    begin(pair, "DEMO-104")
    assert submit(pair, "DEMO-104") is None
    r = last(pair)
    assert r["status"] == "Pending decision" and r["revision"] == 1
    assert decide(pair.acting("U4"), r["id"]) is None
    assert last(pair)["final"] is True


def test_every_decision_and_the_answer(pair):
    begin(pair.acting("U3"), "DEMO-104")
    submit(pair, "DEMO-104", "Cancellation")
    first = last(pair)["id"]
    assert decide(pair.acting("U4"), first, "Need information", "U3") is None
    assert answer(pair.acting("U2"), first)
    assert answer(pair.acting("U3"), first, text="  ") == "Provide the requested information."
    assert answer(pair, first) is None
    assert decide(pair.acting("U5"), first, "Reject", "U3") is None
    assert decide(pair, first, "Reject", "U3")


def test_a_manager_never_decides_their_own_exception(pair):
    quiet(pair)
    assert exempt(pair, owner="U4") == "Choose a different eligible decision owner for the exception."
    assert exempt(pair, owner="U5") is None
    assert decide(pair, last(pair)["id"]).startswith("No-return exceptions require")
    poke(pair, "users", "U4", roles=["super"])
    assert decide(pair, last(pair)["id"]).startswith("No-return exceptions require")


def exempt(pair, by="U4", owner="U5", ticket="DEMO-104"):
    begin(pair.acting(by), ticket)
    return submit(pair, ticket, "Replacement", PATHS[2], owner=owner, exception="Unsafe to return", out=[line()])


def quiet(pair):
    """DEMO-104 without its earlier request, and free to work on."""
    poke(pair, "tickets", "DEMO-104", workerId=None, worker="", workerTakenAt=None)


def test_escalation_and_release(pair):
    quiet(pair)
    for u in ("U1", "U5"):
        poke(pair, "users", u, status="Inactive")
    assert exempt(pair, owner="") is None
    r = last(pair)
    assert r["escalatedAt"] and r["ownerId"] == ""
    assert decide(pair, r["id"], owner="U6").startswith("No-return exceptions require")
    assert find(pair, "requests", r["id"])["history"][-1]["action"] == "Self-review refused"
    release(pair)
    assert find(pair, "requests", r["id"])["escalatedAt"]
    poke(pair, "users", "U5", status="Active")
    release(pair)
    assert find(pair, "requests", r["id"])["escalatedAt"] is None
    assert decide(pair.acting("U5"), r["id"], waiver=False).startswith("Explicitly approve")
    assert decide(pair, r["id"]) is None
    assert find(pair, "requests", r["id"])["waiver"]["actorId"] == "U5"


def test_second_replacement_needs_a_different_unit_or_a_verified_repeat(pair):
    quiet(pair)
    assert exempt(pair, "U3", "U4") is None
    first = last(pair)["id"]
    assert exempt(pair, "U3", "U4").startswith("Existing replacement found")
    assert link(pair, "DEMO-104", first) is None
    assert link(pair, "DEMO-104", first) is None
    assert decide(pair.acting("U4"), first) is None
    poke(pair, "requests", first, shipment={"reference": "TRK-1", "scope": find(pair, "requests", first)["approvedScope"], "revision": 1})
    pair.acting("U3")
    for reason, proof, prior in ((REPEAT_REASONS[0], "", first), (REPEAT_REASONS[0], "Photo 2", ""), ("Because", "Photo 2", first), (OTHER_UNIT, "Unit 2", ""), (REPEAT_REASONS[0], "Photo 2", first)):
        result = submit(pair, "DEMO-104", "Replacement", PATHS[2], exception="Unsafe", out=[line()], repeat=reason, proof=proof, prior=prior)
    assert result is None
    assert decide(pair.acting("U4"), last(pair)["id"], repeat=False).startswith("Acknowledge")
    assert decide(pair, last(pair)["id"]) is None


def test_revisions_hold_and_release_the_return(pair):
    begin(pair.acting("U3"), "DEMO-104")
    old = find(pair, "requests", "AR-104")
    kept = [{k: i[k] for k in ("lineId", "productId", "expected")} for i in old["itemLines"]]
    assert submit(pair, "DEMO-104", items=[*kept, line("SKU-2", 2, "LINE-N")], previous="AR-104") is None
    r = last(pair)
    assert find(pair, "returns", "RET-104")["hold"]
    assert submit(pair, "DEMO-104", items=kept, previous="AR-104")
    assert decide(pair.acting("U4"), r["id"], "Reject", "U3") is None
    assert find(pair, "returns", "RET-104")["hold"] == "" and last(pair)["restoredRequestId"] == "AR-104"
    assert submit(pair.acting("U3"), "DEMO-104", items=[*kept, line("SKU-2", 2, "LINE-N")], previous="AR-104") is None
    assert last(pair)["revision"] == 3
    assert decide(pair.acting("U4"), last(pair)["id"]) is None
    assert find(pair, "returns", "RET-104")["requestId"] == last(pair)["id"]


def test_waiver_from_request_to_customer_update(pair):
    pair.acting("U6")
    items = find(pair, "returns", "RET-611")["items"]
    left = [i["expected"] - i["received"] for i in items]
    assert ask_waiver(pair, "RET-611", [0 for _ in left]) == "Select at least one outstanding item to waive."
    assert ask_waiver(pair, "RET-611", [n + 1 for n in left]).startswith("Waive only")
    assert ask_waiver(pair, "RET-611", left) is None
    w = all_waivers(pair)[-1]["id"]
    assert ask_waiver(pair, "RET-611", left)  # one undecided waiver at a time
    assert decide_waiver(pair.acting("U4"), w, "Need information", "U6") is None
    assert answer_waiver(pair.acting("U6"), w) is None
    assert decide_waiver(pair.acting("U4"), w) is None
    assert find(pair, "tickets", "DEMO-611")["status"] == "In progress"


# ---- random walks ----

def snapshot_people(pair, rng):
    if rng.random() < 0.12:
        user = rng.choice(["U1", "U2", "U3", "U4", "U5", "U6"])
        poke(pair, "users", user, status=rng.choice(["Active", "Active", "Inactive"]))
    if rng.random() < 0.05:
        poke(pair, "users", rng.choice(["U4", "U5"]), personId=rng.choice([None, "P1"]))


def world(pair, rng):
    """Records that later modules will write: receipts, shipments, changed or missing store links."""
    roll = rng.random()
    if roll < 0.12:
        r = rng.choice(pair.state["returns"])
        items = copy.deepcopy(r["items"])
        for i in items:
            i["received"] = rng.randint(0, i["expected"])
        poke(pair, "returns", r["id"], items=items, condition=rng.choice(["", "Inspected — acceptable", "Inspected — acceptable", "Damaged"]), receiptVersion=(r.get("receiptVersion") or 0) + 1)
    elif roll < 0.2:
        q = rng.choice([x for x in pair.state["requests"] if x["kind"] == "Replacement"])
        if q["status"] == "Approved" and not q.get("shipment"):
            poke(pair, "requests", q["id"], shipment={"reference": "TRK-" + q["id"], "scope": q.get("approvedScope"), "revision": q["revision"]})
    elif roll < 0.27:
        t = find(pair, "tickets", rng.choice(TICKETS))
        poke(pair, "tickets", t["id"], order=rng.choice(["1001", "#1001", "#1002", " uk-501", "UK-501", "", "ＵＫ1", "É-7", "é-7"]))
    elif roll < 0.42:
        connect(pair, rng.choice(TICKETS), rng)
    elif roll < 0.47:
        r = rng.choice(pair.state["returns"])
        poke(pair, "returns", r["id"], requestId=rng.choice([q["id"] for q in pair.state["requests"] if q["ticketId"] == r["ticketId"]] or [r["requestId"]]))
    elif roll < 0.5:
        order = rng.choice([o for o in pair.state["v7"]["orders"]])
        lines = copy.deepcopy(order["lines"])
        lines[0]["quantity"] = rng.choice([1, 2, 4])
        poke(pair, "v7.orders", order["id"], lines=lines)


TICKETS = ["DEMO-104", "DEMO-208", "DEMO-611", "DEMO-410", "DEMO-520", "DEMO-702"]


def connect(pair, ticket_id, rng, order=None, chosen=None):
    """A checked store link with everything the store module writes. Sometimes one detail no longer fits."""
    t = find(pair, "tickets", ticket_id)
    store = STORE_BY_COUNTRY[t["country"]]
    order = order or rng.choice([o for o in pair.state["v7"]["orders"] if o["storeId"] == store["id"]])
    chosen = chosen or rng.choice(order["lines"])
    buyer = order.get("customer") or {}
    customer = buyer.get("portalCustomerId") or t["customerId"]
    product = rng.choice([chosen.get("portalProductId"), chosen.get("portalProductId"), ""])
    link_ = {"storeId": store["id"], "sourceDomain": store["domain"], "orderId": order["id"], "orderName": order["name"], "lineId": chosen["id"], "productId": chosen.get("productId"), "portalProductId": chosen.get("portalProductId"), "handle": chosen.get("handle"),
             "sourceCustomerId": buyer.get("id"), "portalCustomerId": customer, "sourceVersion": order.get("version"), "verifiedAt": ANCHOR, "identityEvidence": "Checked by phone", "caseProductId": product, "snapshot": {"line": copy.deepcopy(chosen)}}
    if rng.random() < 0.1:
        link_.update(rng.choice([{"invalidatedAt": ANCHOR}, {"sourceVersion": 99}, {"lineId": "gone"}]))
    item = next((p for p in pair.state["masters"]["Products"] if p["id"] == product), {})
    poke(pair, "tickets", ticket_id, shopifyLink=link_, order=rng.choice([order["name"], order["name"], order["name"].strip("#"), ""]), customerId=customer, productId=product, product=item.get("name", ""), sku=item.get("sku", ""))


def random_lines(pair, rng, previous, key, n):
    if previous and rng.random() < 0.6:
        out = [{k: i[k] for k in ("lineId", "productId", "expected")} for i in previous.get(key) or []]
        if out and rng.random() < 0.3:
            out[0]["expected"] = rng.choice([1, 2, 3])
        if rng.random() < 0.7:
            return out
    else:
        out = []
    products = ["SKU-1", "SKU-2", "SKU-3", "SKU-4", "NOPE"]
    for x in range(rng.choice([0, 1, 1, 1, 1, 2])):
        out.append(line(rng.choice(products[:4] if rng.random() < 0.95 else products), rng.choice([1, 1, 1, 1, 2, 3, 0, 1.5, 1000]) if rng.random() < 0.4 else 1, f"LINE-{key}-{n}-{x}"))
    return out


def random_step(pair, rng, n):
    pair.acting(rng.choice(["U1", "U2", "U3", "U3", "U4", "U4", "U5", "U5", "U6", "U7"]))
    rows, roll = pair.state["requests"], rng.random()
    pick = lambda *states: rng.choice([r for r in rows if r["status"] in states and not r.get("supersededBy")] or rows)  # noqa: E731
    if roll < 0.4:
        previous = rng.choice([r for r in rows if not r.get("restoredRequestId")]) if rng.random() < 0.4 else None
        ticket = previous["ticketId"] if previous else rng.choice(TICKETS)
        t = find(pair, "tickets", ticket)
        if t.get("workerId") and rng.random() < 0.9:
            pair.acting(t["workerId"])
        else:
            begin(pair, ticket)
        kind = previous["kind"] if previous and rng.random() < 0.95 else rng.choice(requests.KINDS + ("Replacement", "Replacement"))
        condition = rng.choice(requests.CONDITIONS[kind]) if rng.random() < 0.95 else "Something else"
        prior = rng.choice([r["id"] for r in rows if r.get("shipment")] or [""])
        repeat = rng.choice(["", "", OTHER_UNIT, *REPEAT_REASONS, "Odd"])
        return "submit", submit(pair, ticket, kind, condition, rng.choice(["U1", "U4", "U5", "U5", "U3", ""]) if rng.random() < 0.6 else "U4", random_lines(pair, rng, previous, "itemLines", n), random_lines(pair, rng, previous, "replacementLines", n),
                                rng.choice(["Fault confirmed", "Fault confirmed", "\u200b \u200d", ""]) if rng.random() < 0.2 else "Fault confirmed", rng.choice([600, -5]) if rng.random() < 0.05 else 600,
                                rng.choice(["Unsafe", "Unsafe", "Unsafe", " "]), repeat, rng.choice(["Photo 2", ""]) if rng.random() < 0.2 else "Photo 2", prior, previous and previous["id"], rng.random() < 0.97)
    if roll < 0.68:
        r = pick("Pending decision")
        if rng.random() < 0.7:
            pair.acting(rng.choice(["U4", "U5", "U1"]))
        result = rng.choice(["Approve", "Approve", "Approve", "Reject", "Need information"])
        return "decide", decide(pair, r["id"], result, ("U6" if result == "Approve" else "U3") if rng.random() < 0.93 else rng.choice(STAFF), waiver=rng.random() < 0.9, repeat=rng.random() < 0.9)
    if roll < 0.74:
        r = pick("Need information")
        t = find(pair, "tickets", r["ticketId"])
        if t.get("workerId"):
            pair.acting(t["workerId"])
        return "answer", answer(pair, r["id"], rng.choice(["U4", "U5", "U1", "U2"]))
    if roll < 0.77:
        return "release", release(pair)
    if roll < 0.82:
        t = rng.choice(TICKETS)
        begin(pair, t)
        return "link", link(pair, t, rng.choice([r["id"] for r in rows if r["kind"] == "Replacement"]))
    if roll < 0.9:
        r = rng.choice(pair.state["returns"])
        pair.acting(rng.choice(["U6", "U1", pair.user_id]))
        left = [i["expected"] - i["received"] for i in r["items"]]
        return "ask waiver", ask_waiver(pair, r["id"], [rng.choice([n, n, 0, 1, n + 1]) for n in left], rng.choice(["U4", "U5", "U5", "U2"]), rng.choice(["Lost", "Lost", " "]))
    found = all_waivers(pair)
    if not found:
        return "none", None
    w = rng.choice([x for x in found if x["status"] in ("Pending decision", "Need information")] or found)
    if roll < 0.95:
        pair.acting(rng.choice(["U4", "U5", "U1", pair.user_id]))
        return "decide waiver", decide_waiver(pair, w["id"], rng.choice(["Approve", "Approve", "Reject", "Need information"]), rng.choice(["U3", "U2", "U6"]), confirmed=rng.random() < 0.95)
    if roll < 0.98:
        return "answer waiver", answer_waiver(pair, w["id"], rng.choice(["U4", "U5", "U2"]), rng.choice(["Letter", "Letter", ""]))
    return "withdraw", withdraw(pair, w["id"])


def one_order(pair, rng):
    """Several tickets of one customer about one checked purchase of several units, with sensible requests."""
    order = rng.choice([o for o in pair.state["v7"]["orders"] if o["storeId"] == "uk" and any(x.get("eligible") and x.get("portalProductId") for x in o["lines"])])
    lines = copy.deepcopy(order["lines"])
    for x in lines:
        x["quantity"] = rng.choice([1, 2, 3, 4])
    poke(pair, "v7.orders", order["id"], lines=lines)
    return find_order(pair, order["id"]), ["DEMO-104", "DEMO-611", "DEMO-800"]


def find_order(pair, order_id):
    return next(o for o in pair.state["v7"]["orders"] if o["id"] == order_id)


def asks(pair, rng, ticket, product, n):
    """Mostly valid requests, so units, repeats and quantities are what decides."""
    rows = [r for r in pair.state["requests"] if r["ticketId"] == ticket and not r.get("restoredRequestId") and not r.get("supersededBy")]
    previous = rng.choice(rows) if rows and rng.random() < 0.25 else None
    kind = previous["kind"] if previous else rng.choice(["Return", "Replacement", "Replacement", "Replacement"])
    condition = rng.choice(requests.CONDITIONS[kind])
    pool = pair.state["requests"]
    shipped = [r["id"] for r in pool if r.get("shipment")]
    t = find(pair, "tickets", ticket)
    if t.get("workerId"):
        pair.acting(t["workerId"])
    else:
        begin(pair.acting(rng.choice(["U2", "U3", "U4"])), ticket)
    one = [line(product, rng.choice([1, 1, 2]), f"LINE-{n}")]
    kept = lambda key: [{k: i[k] for k in ("lineId", "productId", "expected")} for i in (previous or {}).get(key) or []] or one  # noqa: E731
    return "submit", submit(pair, ticket, kind, condition, rng.choice(["U5", "U1"]), kept("itemLines"), kept("replacementLines"), exception="Unsafe", repeat=rng.choice(["", OTHER_UNIT, OTHER_UNIT, *REPEAT_REASONS[:2]]), proof="Photo",
                            prior=rng.choice(shipped or [""]), previous=previous and previous["id"])


def settle(pair, rng):
    """Approve, or ship what is approved, as the next modules will."""
    waiting = [r for r in pair.state["requests"] if r["status"] == "Pending decision" and not r.get("supersededBy")]
    ready = [r for r in pair.state["requests"] if r["status"] == "Approved" and r["kind"] == "Replacement" and not r.get("shipment") and not r.get("supersededBy")]
    if ready and rng.random() < 0.4:
        q = rng.choice(ready)
        poke(pair, "requests", q["id"], shipment={"reference": "TRK-" + q["id"], "scope": q["approvedScope"], "revision": q["revision"]})
    if waiting:
        r = rng.choice(waiting)
        result = rng.choice(["Approve", "Approve", "Approve", "Reject"])
        return "decide", decide(pair.acting(rng.choice(["U1", "U5"])), r["id"], result, "U6" if result == "Approve" else "U3")
    return "none", None


@pytest.mark.parametrize("seed", range(24))
def test_units_of_one_verified_order(pair, seed):
    rng, done = random.Random(1000 + seed), {}
    order, tickets = one_order(pair, rng)
    chosen = rng.choice([x for x in order["lines"] if x.get("eligible") and x.get("portalProductId")])
    for t in tickets:
        connect(pair, t, rng, order, chosen)
    for n in range(40):
        pair.at(ANCHOR[:14] + f"{n:02d}" + ANCHOR[16:])
        roll = rng.random()
        try:
            if roll < 0.06:
                connect(pair, rng.choice(tickets), rng, order, chosen)
            if roll < 0.1:
                order_ = find_order(pair, order["id"])
                poke(pair, "v7.orders", order["id"], lines=[{**x, "quantity": rng.choice([1, 2, 4])} for x in order_["lines"]])
            name, result = asks(pair, rng, rng.choice(tickets), chosen["portalProductId"], n) if roll < 0.6 else settle(pair, rng)
        except AssertionError as error:
            raise AssertionError(f"seed {seed} step {n} as {pair.user_id}: {error}") from error
        done[name, result is None] = done.get((name, result is None), 0) + 1
    print(sorted(done.items()), getattr(pair, "owner_rules", []))


RETURN_STATES = [(received, condition) for received in (0, 1, 2) for condition in ("", "Inspected — acceptable", "Damaged")]


@pytest.mark.parametrize("kind", ["Return", *PATHS[:2]])
@pytest.mark.parametrize("received,condition", RETURN_STATES)
@pytest.mark.parametrize("shipped", [False, True])
def test_a_waiver_from_every_return_state(pair, kind, received, condition, shipped):
    """What is still owed, inspected and dispatched decides the next follow-up after a waiver."""
    r = find(pair, "returns", "RET-611")
    items = [{**i, "received": min(i["expected"], received if n == 0 else received - 1 if received else 0)} for n, i in enumerate(r["items"])]
    poke(pair, "returns", "RET-611", items=items, condition=condition)
    q = {"kind": "Return"} if kind == "Return" else {"kind": "Replacement", "condition": kind, "replacementLines": [line()], **({"shipment": {"reference": "T"}} if shipped else {})}
    poke(pair, "requests", "AR-611", **q)
    left = [i["expected"] - i["received"] for i in items]
    if ask_waiver(pair.acting("U6"), "RET-611", left) is None:
        assert decide_waiver(pair.acting("U4"), all_waivers(pair)[-1]["id"]) is None


@pytest.mark.parametrize("seed", range(24))
def test_random_order_of_everything(pair, seed):
    rng, done = random.Random(seed), {}
    for n in range(45):
        snapshot_people(pair, rng)
        world(pair, rng)
        pair.at(ANCHOR[:14] + f"{n:02d}" + ANCHOR[16:])
        try:
            name, result = random_step(pair, rng, n)
        except AssertionError as error:
            raise AssertionError(f"seed {seed} step {n} as {pair.user_id}: {error}") from error
        done[name, result is None] = done.get((name, result is None), 0) + 1
    print(sorted(done.items()), getattr(pair, "owner_rules", []))
