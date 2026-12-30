"""Refunds, disputes and payment checks run side by side with the approved code."""
import copy
import random

import pytest

import portal
from phoenix.domain import disputes, finance_desk, refunds, verification
from phoenix.domain.finance import refund_order_balance
from phoenix.domain.replacements import PATHS
from phoenix.js import from_ms, ms
from phoenix.workspace import MemoryStore, Workspace
from reference import ANCHOR
from test_m06_tickets_parity import find, ist, poke
from test_m07_requests_parity import begin, both, connect, decide, last, line, submit
from test_m09_logistics_parity import GOOD, ahead, approved, cancel, receive, register, ship

STAFF = ("U1", "U2", "U3", "U4", "U5", "U6", "U7")


def reading(pair):
    return Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)


def ledger_of(pair, ticket_id):
    """What the form was opened with: the ledger of this purchase, when it has one."""
    ws = reading(pair)
    found = refunds.find_order_refund(ws, ws.tickets.get(ticket_id))
    return {"ledger_id": found["ledgerId"], "ledger_version": refund_order_balance(ws, found)["version"]} if found else {}


def money(goods, shipping, reason, evidence, approver, request_id, route):
    form = {"requestId": request_id, "goods": str(goods), "shipping": str(shipping), "reason": reason, "evidence": evidence, "approverId": approver, "checkedOrder": "on", **route}
    return form, {"request_id": request_id, "goods": str(goods), "shipping": str(shipping), "reason": reason, "evidence": evidence, "approver_id": approver, "checked_order": True, **{k: int(v) if k == "quantity" else v for k, v in route.items()}}


def ask(pair, ticket_id, goods=100, shipping=0, *, request_id="", currency="GBP", approver="U5", reason="Return accepted", evidence="Receipt R-1", **route):
    form, ours = money(goods, shipping, reason, evidence, approver, request_id, route)
    shared, ws = ledger_of(pair, ticket_id), reading(pair)
    known = find(pair, "refundLedgers", shared["ledger_id"])["currency"] if shared else refunds.refund_order_context(ws, ws.tickets.get(ticket_id))["currency"]
    return both(pair, portal.REFUND_REQUEST, lambda ws, u, i: finance_desk.submit_request(ws, u, ticket_id, ticket_version=ws.tickets.get(ticket_id)["version"], currency=known or currency, **shared, **ours),
                {"id": ticket_id, "values": {**form, "currency": currency}})


def revise(pair, refund_id, goods, shipping=0, *, request_id="", approver="U5", reason="Amount corrected", evidence="Receipt R-2", **route):
    form, ours = money(goods, shipping, reason, evidence, approver, request_id, route)

    def py(ws, u, i):
        r = ws.refunds.get(refund_id)
        finance_desk.submit_revision(ws, r, u, version=r.get("version"), ticket_version=ws.tickets.get(r["ticketId"])["version"], **ours)
    return both(pair, portal.REFUND_REVISE, py, {"id": refund_id, "values": form})


def rule(pair, refund_id, decision="Approve", note="Checked", checked=True, early=True):
    values = {"decision": decision, "note": note, **({"checkedBalance": "on"} if checked else {}), **({"earlyApproved": "on"} if early else {})}
    return both(pair, portal.REFUND_DECIDE, lambda ws, u, i: finance_desk.decide(ws, ws.refunds.get(refund_id), u, token=refunds.refund_token(ws.refunds.get(refund_id)), decision=decision, note=note, checked_balance=checked, early_approved=early),
                {"id": refund_id, "values": values})


def reply(pair, refund_id, note="Photo attached"):
    return both(pair, portal.REFUND_ANSWER, lambda ws, u, i: finance_desk.answer(ws, ws.refunds.get(refund_id), u, version=ws.refunds.get(refund_id)["version"], note=note), {"id": refund_id, "values": {"note": note}})


def source(pair, refund_id, goods, shipping=0, proof="Payment PAY-1"):
    return both(pair, portal.REFUND_SOURCE, lambda ws, u, i: finance_desk.record_source(ws, ws.refunds.get(refund_id), u, version=ws.refunds.get(refund_id)["version"], goods=str(goods), shipping=str(shipping), proof=proof),
                {"id": refund_id, "values": {"goods": str(goods), "shipping": str(shipping), "proof": proof}})


def attempt(pair, refund_id, amount=None, result="Succeeded", reference="", attempt_id="", proof="Provider page", occurred="", owner="U7", due=900, checked=False):
    values = {"result": result, "reference": reference, "proof": proof, "occurredAt": occurred, "ownerId": owner, "due": ist(due), **({} if attempt_id else {"amount": str(amount)}), **({"conflictChecked": "on"} if checked else {})}
    return both(pair, portal.REFUND_ATTEMPT, lambda ws, u, i: finance_desk.record_result(ws, ws.refunds.get(refund_id), u, version=ws.refunds.get(refund_id)["version"], attempt_id=attempt_id, amount=None if attempt_id else str(amount), result=result, reference=reference,
                                                                                         proof=proof, occurred_at=occurred, owner_id=owner, due_at=ist(due), conflict_checked=checked), {"id": refund_id, "attempt": attempt_id, "values": values})


def credit(pair, refund_id, dispute_id, amount, proof="Bank letter"):
    return both(pair, portal.REFUND_CREDIT, lambda ws, u, i: finance_desk.use_bank_credit(ws, ws.refunds.get(refund_id), u, version=ws.refunds.get(refund_id)["version"], dispute_id=dispute_id, amount=str(amount), proof=proof),
                {"id": refund_id, "values": {"disputeId": dispute_id, "amount": str(amount), "proof": proof}})


def case(pair, ticket_id, reference="CB-1", kind="Chargeback", provider="PayPal", deadline=4000, check=900, owner="U7", notes="Customer says duplicate", proof="Notice N-1"):
    values = {"ticketId": ticket_id, "provider": provider, "kind": kind, "externalReference": reference, "providerDeadline": ist(deadline), "ownerId": owner, "nextCheck": ist(check), "proof": proof, "notes": notes}
    return both(pair, portal.NEW_DISPUTE, lambda ws, u, i: disputes.register_dispute(ws, u, ticket_id, external_reference=reference, provider=provider, kind=kind, provider_deadline=ist(deadline), owner_id=owner, next_check=ist(check), notes=notes, proof=proof),
                {"id": ticket_id, "values": values})


def news(pair, dispute_id, result, *, proof="Provider mail", notes="Checked", check=900, occurred="", event="", again=False, settlement="", amount="", currency="", captured="", reference=""):
    form = {"eventId": event, "settlement": settlement, "bankCredit": amount, "currency": currency, "capturedAmount": captured, "externalReference": reference, **({"allowRevision": "on"} if again else {})}
    values = {"result": result, "proof": proof, "notes": notes, "nextCheck": ist(check), "occurredAt": occurred, **{k: v for k, v in form.items() if v != ""}}
    return both(pair, portal.UPDATE_DISPUTE, lambda ws, u, i: disputes.save_dispute_update(ws, dispute_id, u, version=ws.disputes.get(dispute_id).get("version") or 1, result=result, proof=proof, notes=notes, next_check=ist(check), occurred_at=occurred,
                                                                                           event_id=event, allow_revision=again, settlement=settlement, bank_credit=amount, currency=currency, captured_amount=captured, external_reference=reference), {"id": dispute_id, "values": values})


def verify(pair, task_id, result, *, proof="Provider page P-1", confirmed=True, amount="100", currency="GBP", payment="PAY-1", dispute="", provider="PayPal", reference="CB-9", deadline=4000, check=900):
    values = {"result": result, "proof": proof, "amount": amount, "currency": currency, "paymentReference": payment, "disputeId": dispute, "provider": provider, "externalReference": reference, "providerDeadline": ist(deadline), "nextCheck": ist(check),
              **({"confirmed": "on"} if confirmed else {})}

    def py(ws, u, i):
        task = ws.tasks.get(task_id)
        verification.verify_payment(ws, task_id, u, version=task["paymentReview"]["version"], ticket_version=ws.tickets.get(task["ticketId"])["version"], result=result, proof=proof, confirmed=confirmed, amount=amount, currency=currency, payment_reference=payment,
                                    dispute_id=dispute, provider=provider, external_reference=reference, provider_deadline=ist(deadline), next_check=ist(check))
    return both(pair, portal.VERIFY_PAYMENT, py, {"id": task_id, "values": values}, )


def newest(pair):
    return pair.state["refunds"][-1]


def hold(pair):
    ws = reading(pair)
    return refunds.payment_hold(ws, ws.refunds.get(newest(pair)["id"]))


def paid_return(pair, ticket="DEMO-800"):
    """An approved return of DEMO-800 whose item arrived in good condition, with a refund authorised against a manual receipt."""
    q = approved(pair, "Return", ticket=ticket)
    assert register(pair, q) is None
    assert receive(pair, pair.state["returns"][-1]["id"], [1], GOOD) is None
    assert ask(pair.acting("U3"), ticket, 125, request_id=q) is None
    r = newest(pair)["id"]
    assert rule(pair.acting("U5"), r).startswith("Finance must verify")
    assert source(pair.acting("U7"), r, 162) is None
    return q, r


def test_a_return_is_refunded_once(pair):
    q, r = paid_return(pair)
    assert rule(pair.acting("U7"), r)
    assert rule(pair.acting("U5"), r, checked=False).startswith("A different manager must confirm")
    assert rule(pair, r) is None
    pair.at("2026-12-29T09:20:00.000Z")
    assert attempt(pair.acting("U5"), r, 125, reference="PP-1")
    assert attempt(pair.acting("U7"), r, 126, reference="PP-1").startswith("This attempt exceeds")
    assert attempt(pair, r, 60, "Outcome unknown", "PP-1") is None
    assert attempt(pair, r, 65, reference="PP-2").startswith("Resolve the pending")
    a = newest(pair)["attempts"][0]["id"]
    assert attempt(pair, r, result="Failed", attempt_id=a) is None
    assert attempt(pair, r, result="Succeeded", attempt_id=a).startswith("This attempt has a final")
    assert attempt(pair, r, 125, reference="pp-1").startswith("This external attempt")
    assert attempt(pair, r, 125, reference="PP-2") is None
    assert newest(pair)["paid"] == 125
    assert ask(pair.acting("U3"), "DEMO-800", 125, request_id=q)


def test_more_than_the_payment_is_refused(pair):
    """An order typed as #1001 and 1001 is one payment. £399 cannot be promised against £162."""
    q, r = paid_return(pair)
    assert revise(pair.acting("U3"), r, 399, request_id=q).startswith("Finish the current decision")
    assert rule(pair.acting("U5"), r) is None
    assert revise(pair.acting("U3"), r, 399, request_id=q) is None
    assert rule(pair.acting("U5"), r).startswith("The allocations exceed")
    assert rule(pair, r, "Reject") is None
    assert newest(pair)["goods"] == 125 and newest(pair)["status"] == "Approved"
    assert revise(pair.acting("U3"), r, 125, request_id=q).startswith("Change the amount")
    assert revise(pair, r, 130, request_id=q) is None
    assert newest(pair)["revision"] == 3


def test_questions_about_a_refund(pair):
    _, r = paid_return(pair)
    assert rule(pair.acting("U5"), r, "Need information") is None
    assert reply(pair.acting("U3"), r, " ") == "Provide the requested information."
    assert reply(pair, r) is None
    assert rule(pair.acting("U5"), r, "Reject") is None


@pytest.mark.parametrize("route", ["Inspected items only", "Earlier entitlement", "Discretionary early refund"])
def test_each_payment_route(pair, route):
    q = approved(pair)
    register(pair, q)
    extra = {"Inspected items only": {"lineId": "LINE-A", "quantity": "1"}, "Earlier entitlement": {"basis": "Verified receipt", "dueBy": ist(300), "routeProof": "Carrier scan"}}.get(route, {"routeProof": "Carrier scan"})
    if route == "Inspected items only":
        assert ask(pair.acting("U3"), "DEMO-800", 50, request_id=q, route=route, **extra).startswith("Select a physically")
        receive(pair.acting("U6"), pair.state["returns"][-1]["id"], [1])
    assert ask(pair.acting("U3"), "DEMO-800", 50, request_id=q, route=route, **extra) is None
    r = newest(pair)["id"]
    source(pair.acting("U7"), r, 162)
    if route != "Inspected items only":
        assert rule(pair.acting("U5"), r, early=False).startswith("Review the items")
    assert rule(pair.acting("U5"), r) is None
    pair.at("2026-12-29T09:20:00.000Z")
    assert attempt(pair.acting("U7"), r, 50, reference="PP-1") is None


def test_the_imported_unknown_attempt_is_settled(pair):
    pair.acting("U7")
    assert attempt(pair, "RF-410", 60, reference="NEW-1").startswith("Resolve the pending")
    assert attempt(pair, "RF-410", result="Failed", attempt_id="ATT-021") is None
    assert attempt(pair, "RF-410", 72, reference="NEW-1")
    assert revise(pair, "RF-410", 120, 12, approver="U5") is None
    assert source(pair, "RF-410", 120, 12) is None
    assert rule(pair.acting("U5"), "RF-410") is None


def test_a_dispute_from_notice_to_customer(pair):
    pair.acting("U7")
    assert case(pair, "DEMO-800", reference=" ").startswith("Record the provider reference")
    assert case(pair, "DEMO-800", check=5000).startswith("The evidence check")
    assert case(pair, "DEMO-800", owner="U3").startswith("Choose an active owner")
    assert case(pair, "DEMO-800") is None
    assert case(pair, "DEMO-806", reference="cb-1").startswith("This provider dispute")
    d = pair.state["disputes"][-1]["id"]
    pair.at("2026-12-29T09:20:00.000Z")
    assert news(pair, d, disputes.DRAFT) is None
    assert news(pair, d, disputes.SUBMITTED, event="E-1") is None
    assert news(pair, d, disputes.SUBMITTED, event="E-1") is None
    assert news(pair, d, disputes.SUBMITTED, event="E-2").startswith("The original submission")
    assert news(pair, d, disputes.SUBMITTED, event="E-2", again=True) is None
    assert news(pair, d, disputes.DRAFT).startswith("Submitted evidence")
    assert news(pair, d, disputes.CLOSED).startswith("Confirm the bank outcome")
    assert news(pair, d, disputes.CLOSED, settlement="Customer credited").startswith("Record the actual amount")
    assert news(pair, d, disputes.CLOSED, settlement="Customer credited", amount="80", currency="GBP", captured="50").startswith("The bank credit")
    assert news(pair, d, disputes.CLOSED, settlement="Customer credited", amount="80", currency="GBP", captured="162") is None
    assert news(pair, d, disputes.CLOSED, settlement="No bank credit").startswith("The provider outcome")


def test_a_bank_credit_settles_the_promise(pair):
    _, r = paid_return(pair)
    assert rule(pair.acting("U5"), r) is None
    assert case(pair.acting("U7"), "DEMO-800") is None
    pair.at("2026-12-29T09:20:00.000Z")
    assert attempt(pair, r, 125, reference="PP-1").startswith("Refund on hold")
    d = pair.state["disputes"][-1]["id"]
    assert news(pair, d, disputes.CLOSED, settlement="Customer credited", amount="100", currency="EUR").startswith("Currency differs")
    assert news(pair, d, disputes.CLOSED, settlement="Customer credited", amount="100", currency="GBP") is None
    assert attempt(pair, r, 125, reference="PP-1").startswith("A bank credit is available")
    assert credit(pair, r, d, 110).startswith("Reconcile pending")
    assert credit(pair, r, d, 100) is None
    assert credit(pair, r, d, 25)
    assert attempt(pair, r, 25, reference="PP-1") is None


def reported(pair, ticket="DEMO-800"):
    """A payment report as M06 and M08 create it, waiting for Finance."""
    from test_m06_tickets_parity import push  # noqa: F401
    pair.acting("U3")
    begin(pair, ticket)
    return both(pair, portal.page(portal._FINANCE, "const m={id:'NOTE-1',key:'NOTE-1'};(ticket(input.id).pendingContacts??=[]).push(m);referPayment(db,ticket(input.id),m,user(),now());"),
                lambda ws, u, i: _refer(ws, u, ticket), {"id": ticket})


def _refer(ws, user, ticket_id):
    from phoenix.domain.triage import refer_payment
    ticket, message = ws.tickets.get(ticket_id), {"id": "NOTE-1", "key": "NOTE-1"}
    ticket.setdefault("pendingContacts", []).append(message)
    refer_payment(ws, ticket, ticket["pendingContacts"][-1], user)


@pytest.mark.parametrize("result", ["Register confirmed dispute", "Link existing dispute"])
def test_finance_confirms_a_report(pair, result):
    if result == "Link existing dispute":
        assert case(pair.acting("U7"), "DEMO-800") is None
    assert reported(pair) is None
    task = next(t["id"] for t in pair.state["tasks"] if t["step"] == "verify-payment")
    assert verify(pair.acting("U3"), task, result)
    pair.acting("U7")
    assert verify(pair, task, result, proof="x").startswith("Confirm the provider check")
    assert verify(pair, task, result, currency="USD").startswith("Check the payment reference")
    assert verify(pair, task, result, dispute="DIS-M-1") is None
    assert find(pair, "tasks", task)["status"] == "completed"


# ---- any order of anything ----

ROUTE_SETS = [{}, {}, {}, {"route": "Inspected items only", "lineId": "LINE-A", "quantity": "1"}, {"route": "Earlier entitlement", "basis": "Verified receipt", "routeProof": "Scan"}, {"route": "Discretionary early refund", "routeProof": "Lost"}]


def finance_step(pair, rng, n):
    roll, state = rng.random(), pair.state
    tickets = ["DEMO-800", "DEMO-806", "DEMO-104"]
    rows = state["refunds"]
    waiting = [r for r in rows if r["status"] == "Pending decision"]
    ready = [r for r in rows if r["status"] == "Approved"]
    services = [q for q in state["requests"] if q["status"] == "Approved" and q.get("final") and not q.get("supersededBy")]
    if roll < 0.08:
        ticket = rng.choice(tickets)
        kind = rng.choice(["Return", "Return", "Cancellation", "Replacement"])
        holder = find(pair, "tickets", ticket).get("workerId")
        begin(pair.acting(holder or "U3"), ticket)
        if submit(pair, ticket, kind, rng.choice(PATHS) if kind == "Replacement" else None, "U5", exception="Unsafe", out=[line(line_id=f"O{n}")], repeat="Different purchased unit", proof="Photo") is None:
            return "service", decide(pair.acting("U5"), last(pair)["id"])
        return "service", "refused"
    if roll < 0.16 and services:
        q = rng.choice(services)
        pair.acting("U6")
        r = next((x for x in state["returns"] if x["requestId"] == q["id"]), None)
        if q["kind"] == "Cancellation":
            return "cancel", cancel(pair, q["id"], rng.choice(["Stopped before dispatch", "Stopped before dispatch", "Already dispatched"]), "Unconfirmed" if rng.random() < 0.3 else "Confirmed cancelled", "Refund required", due=ahead(pair))
        if not r:
            return "register", register(pair, q["id"], f"RMA-{n}", due=ahead(pair))
        if q["kind"] == "Replacement" and rng.random() < 0.4:
            return "ship", ship(pair, q["id"], f"TRK-{n}", due=ahead(pair))
        return "receive", receive(pair, r["id"], [i["expected"] for i in r["items"]], GOOD, due=ahead(pair))
    if roll < 0.34:
        ticket = rng.choice(tickets)
        mine = [q["id"] for q in services if q["ticketId"] == ticket]
        holder = find(pair, "tickets", ticket).get("workerId")
        pair.acting(rng.choice([holder or "U3", "U7", "U7", "U4"]))
        route = dict(rng.choice(ROUTE_SETS))
        if route.get("basis"):
            route["dueBy"] = ist(ahead(pair) - rng.choice([1435, 1200, 0]))
        amount = rng.choice([25, 40, 60.5, 125, 399, 0, "x"] if rng.random() < 0.3 else [25, 40, 60.5])
        request_id = rng.choice(mine or [""]) if rng.random() < 0.85 else ""
        shown = shown_choices(pair, ticket)
        if request_id and request_id not in shown or rows and not shown and any(r["ticketId"] == ticket and r["status"] != "Rejected" for r in rows):
            return "none", None  # the form does not offer it
        return "ask", ask(pair, ticket, amount, rng.choice([0, 0, 5]), request_id=request_id, approver=rng.choice(["U5", "U5", "U1", "U4", "U7"]), **route)
    if roll < 0.46 and waiting:
        r = rng.choice(waiting)
        ws = reading(pair)
        if (refunds.refund_source(ws, ws.refunds.get(r["id"])) or {}).get("source") == refunds.SHOPIFY and rng.random() < 0.8:
            return "none", None
        return "source", source(pair.acting(rng.choice(["U7", "U7", "U1", "U3"])), r["id"], rng.choice([162, 162, 90]), rng.choice([0, 12]))
    if roll < 0.62 and waiting:
        r = rng.choice(waiting)
        return "rule", rule(pair.acting(rng.choice(["U5", "U1", "U4"])), r["id"], rng.choice(["Approve", "Approve", "Approve", "Reject", "Need information"]), checked=rng.random() < 0.95, early=rng.random() < 0.95)
    asked = [r for r in rows if r["status"] == "Need information"]
    if roll < 0.66 and asked:
        return "reply", reply(pair.acting(rng.choice(["U7", "U3"])), rng.choice(asked)["id"])
    if roll < 0.72 and ready:
        r = rng.choice(ready)
        mine = [q["id"] for q in services if q["ticketId"] == r["ticketId"]]
        route = {k: v for k, v in rng.choice(ROUTE_SETS[:4]).items()}
        return "revise", revise(pair.acting("U7"), r["id"], rng.choice([30, 45, 70]), 0, request_id=r.get("requestId") or rng.choice([*mine, ""]), approver=rng.choice(["U5", "U1"]), **route)
    if roll < 0.86 and ready:
        r = rng.choice(ready)
        pair.acting(rng.choice(["U7", "U7", "U7", "U1", "U3"]))
        if pair.user_id == "U3":
            return "none", None
        open_ones = [a for a in r["attempts"] if a["result"] not in refunds.FINAL]
        result = rng.choice(["Succeeded", "Succeeded", "Failed", "Pending", "Outcome unknown"])
        if open_ones:
            return "result", attempt(pair, r["id"], result=result, attempt_id=open_ones[0]["id"], due=ahead(pair), checked=rng.random() < 0.5, owner=rng.choice(["U7", "U1"]))
        return "attempt", attempt(pair, r["id"], rng.choice([10, 25, 40, 60.5, 125]), result, rng.choice([f"PP-{n}", f"PP-{n}", "PP-1"]), due=ahead(pair))
    pair.acting("U7")
    cases = [d for d in state["disputes"] if d["status"] != disputes.CLOSED]
    if roll < 0.9:
        return "case", case(pair, rng.choice(tickets), f"CB-{rng.choice([n, 1])}", rng.choice(disputes.KINDS), deadline=ahead(pair) + 100, check=ahead(pair))
    if roll < 0.97 and cases:
        d = rng.choice(cases)
        result = rng.choice([*disputes.UPDATES, disputes.CLOSED])
        settlement = rng.choice(["No bank credit", "Customer credited", "Customer credited"]) if result == disputes.CLOSED else ""
        return "news", news(pair, d["id"], result, check=ahead(pair), event=rng.choice(["", f"E-{n}", "E-1"]) if result == disputes.SUBMITTED else "", settlement=settlement, amount=rng.choice(["20", "162", "40.55"]) if settlement == "Customer credited" else "",
                            currency=rng.choice(["GBP", "GBP", "USD"]) if settlement == "Customer credited" else "", captured=rng.choice(["162", "174"]) if settlement == "Customer credited" else "", again=rng.random() < 0.5, reference=f"CB-R{n}" if not d.get("externalReference") else "")
    for r in ready:
        ws = reading(pair)
        found = refunds.open_bank_credits(ws, ws.refunds.get(r["id"]))
        if found:
            return "credit", credit(pair, r["id"], found[0]["id"], rng.choice([found[0]["available"], 10, 500]))
    return "none", None


def shown_choices(pair, ticket_id):
    """The approved requests the form offers: current, and without a refund of their own."""
    used = {r.get("requestId") for r in pair.state["refunds"] if r["status"] != "Rejected"}
    return [q["id"] for q in pair.state["requests"] if q["ticketId"] == ticket_id and q["status"] == "Approved" and q.get("final") and not q.get("supersededBy") and q["id"] not in used]


@pytest.mark.parametrize("linked", [False, True])
@pytest.mark.parametrize("seed", range(20))
def test_random_order_of_finance_work(pair, seed, linked):
    rng, done = random.Random(5000 + seed), {}
    if linked:
        for t in ("DEMO-800", "DEMO-806"):
            connect(pair, t, rng)
    else:
        poke(pair, "tickets", "DEMO-806", order="#" + find(pair, "tickets", "DEMO-800")["order"])
    for n in range(60):
        pair.at(from_ms(ms(ANCHOR) + n * 7 * 60000))
        try:
            name, result = finance_step(pair, rng, n)
        except AssertionError as error:
            raise AssertionError(f"seed {seed} step {n} as {pair.user_id}: {error}") from error
        done[name, result is None] = done.get((name, result is None), 0) + 1
    print(sorted(done.items()))


def payment_step(pair, rng, n, r):
    """Payments, provider news and bank credits on one authorised refund."""
    roll, state, a = rng.random(), pair.state, None
    r = find(pair, "refunds", r)
    pair.acting("U7")
    cases = [d for d in state["disputes"] if d["status"] != disputes.CLOSED and d["ticketId"] == "DEMO-800"]
    found = refunds.open_bank_credits(reading(pair), r)
    if found and roll < 0.6:
        left = found[0]["available"]
        return "credit", credit(pair, r["id"], found[0]["id"], rng.choice([left, min(left, 10), 500]))
    a = next((x for x in r["attempts"] if x["result"] not in refunds.FINAL), None)
    if a and roll < 0.7:
        return "result", attempt(pair, r["id"], result=rng.choice(["Succeeded", "Failed", "Failed", "Pending"]), attempt_id=a["id"], due=ahead(pair))
    if roll < 0.55 and not cases:
        return "attempt", attempt(pair, r["id"], rng.choice([5, 10, 25, 60.5, 125]), rng.choice(refunds.OUTCOMES), rng.choice([f"PP-{n}"] * 5 + ["pp-1"]), due=ahead(pair))
    if cases and roll < 0.95:
        credited = rng.random() < 0.7
        return "news", news(pair, cases[0]["id"], rng.choice([disputes.CLOSED, disputes.CLOSED, disputes.SUBMITTED]), check=ahead(pair), event=f"E-{n}", settlement="Customer credited" if credited else "No bank credit", amount=rng.choice(["20", "15.5", "200"]) if credited else "", currency="GBP" if credited else "")
    if roll < 0.75:
        return "case", case(pair, "DEMO-800", f"CB-{n}", deadline=ahead(pair) + 100, check=ahead(pair))
    if roll < 0.9:
        if revise(pair, r["id"], rng.choice([125, 130, 140, 162, 170]), request_id=r["requestId"]) is None:
            return "revise", rule(pair.acting("U5"), r["id"], rng.choice(["Approve", "Approve", "Reject"]))
    return "none", None


@pytest.mark.parametrize("seed", range(20))
def test_random_order_of_payments(pair, seed):
    rng, done = random.Random(7000 + seed), {}
    _, r = paid_return(pair)
    assert rule(pair.acting("U5"), r) is None
    for n in range(1, 60):
        pair.at(from_ms(ms(ANCHOR) + n * 7 * 60000))
        try:
            name, result = payment_step(pair, rng, n, r)
        except AssertionError as error:
            raise AssertionError(f"seed {seed} step {n} as {pair.user_id}: {error}") from error
        if find(pair, "refunds", r)["status"] == "Pending decision":
            rule(pair.acting("U5"), r, "Reject")  # the next step needs an authorised refund again
        done[name, result is None] = done.get((name, result is None), 0) + 1
    print(sorted(done.items()))
