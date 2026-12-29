"""The ticket page rules run side by side with the approved code, from ordinary and awkward states."""
import copy
import json
import random

import pytest

import portal
from phoenix.domain import classification, evidence, finance, followups, handover, orders, returns, status, updates
from phoenix.domain.tasks import TaskBook
from phoenix.errors import Refused
from phoenix.js import from_ms, ms
from phoenix.workspace import MemoryStore, Workspace
from reference import ANCHOR, differences, tidy

PEOPLE = ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"]
WORKERS = ["U1", "U2", "U3", "U4", "U5"]


def later(minutes):
    return from_ms(ms(ANCHOR) + round(minutes * 60000))


def ist(minutes):
    return from_ms(ms(ANCHOR) + 19800000 + round(minutes * 60000))[:16]


def find(pair, collection, record_id):
    return next((r for r in pair.state[collection] if r["id"] == record_id), None)


def poke(pair, collection, record_id, **values):
    """Put the same starting state on both sides. None removes a field."""
    pair.ref.ask(run="(()=>{const r=input.path.split('.').reduce((o,k)=>o[k],db).find(r=>r.id===input.id);for(const [k,v] of Object.entries(input.values))if(v===null)delete r[k];else r[k]=v;return null})()", input={"path": collection, "id": record_id, "values": values})
    rows = pair.state
    for part in collection.split("."):
        rows = rows[part]
    record = next(r for r in rows if r["id"] == record_id)
    for key, value in values.items():
        if value is None:
            record.pop(key, None)
        else:
            record[key] = copy.deepcopy(value)


def push(pair, collection, record):
    pair.ref.ask(run="(()=>{input.path.split('.').reduce((o,k)=>o[k],db).push(input.record);return null})()", input={"path": collection, "record": record})
    rows = pair.state
    for part in collection.split("."):
        rows = rows[part]
    rows.append(copy.deepcopy(record))


def both(pair, js, py, input):
    """Run the approved form and the port. A form that would not open only has to be refused here too."""
    theirs = pair.ref.ask(at=pair.now, **{"as": pair.user_id}, run=js, input=input)
    ws = Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)
    user = ws.actor = ws.users.get(pair.user_id)
    try:
        py(ws, user, copy.deepcopy(input))
        TaskBook(ws, user).sweep()
        ws.flush()
        ours, pair.state = None, ws.store.state
    except Refused as error:
        ours = error.message
    error = theirs.get("error")
    assert (error is None) == (ours is None), f"reference: {error} · port: {ours}"
    if error and not error.startswith(("OPEN: ", "HANDOVER")):
        assert ours == error
    pair.same_state()
    return ours


def held(ws, i):
    return ws.tickets.get(i["id"])


def start(pair, ticket_id):
    return both(pair, portal.CLAIM, lambda ws, u, i: handover.claim(ws, held(ws, i), u, version=held(ws, i)["version"], start=held(ws, i).get("workerId") != u["id"]), {"id": ticket_id})


def move(pair, ticket_id, action, reason=None, successor=None):
    return both(pair, portal.HANDOVER, lambda ws, u, i: handover.transfer_worker(ws, held(ws, i), u, action=i["action"], version=held(ws, i)["version"], successor_id=i["successorId"], reason=i["reason"]),
                {"id": ticket_id, "action": action, "reason": reason, "successorId": successor})


def set_status(pair, ticket_id, value, note="Checked with the customer", confirmed=False, take=False):
    values = {"status": value, "note": note, **({"confirmed": "on"} if confirmed else {}), **({"takeClosure": "on"} if take else {})}
    return both(pair, portal.STATUS, lambda ws, u, i: status.change_status(ws, held(ws, i), u, version=held(ws, i)["version"], status=value, note=note, confirmed=confirmed, take_closure=take), {"id": ticket_id, "values": values})


def note(pair, ticket_id, kind=updates.NOTE, text="Called about the delivery", minutes=0, **more):
    values = {"kind": kind, "text": text, "at": ist(minutes), **more}
    return both(pair, portal.NOTE, lambda ws, u, i: updates.record_update(ws, held(ws, i), u, {**i["values"], "version": held(ws, i)["version"]}), {"id": ticket_id, "values": values})


def assign(pair, ticket_id, owner):
    return both(pair, portal.ASSIGN, lambda ws, u, i: status.assign_ticket(ws, held(ws, i), u, version=held(ws, i)["version"], owner_id=owner), {"id": ticket_id, "values": {"ownerId": owner}})


def classify(pair, ticket_id, reason="Customer clarified the issue", **v):
    return both(pair, portal.CLASSIFY, lambda ws, u, i: classification.classify(ws, held(ws, i), u, version=held(ws, i)["version"], reason=reason, query_type_id=v.get("queryTypeId"), main_category_id=v.get("mainCategoryId"),
                                                                                child_category_id=v.get("childCategoryId"), product_id=v.get("productId")), {"id": ticket_id, "values": {**v, "reason": reason}})


def add_followup(pair, ticket_id, owner="U2", minutes=600, title="Contact customer"):
    return both(pair, portal.ADD_FOLLOWUP, lambda ws, u, i: followups.add_followup(ws, held(ws, i), u, version=held(ws, i)["version"], title=title, owner_id=owner, due_at=ist(minutes)),
                {"id": ticket_id, "values": {"title": title, "ownerId": owner, "dueAt": ist(minutes)}})


def change_task(pair, task_id, owner, due, reason="Customer asked for a new time"):
    def py(ws, u, i):
        task = ws.tasks.get(task_id)
        followups.change_task(ws, task, u, version=followups.task_version(task), owner_id=owner, due_at=due, reason=reason)
    return both(pair, portal.CHANGE_TASK, py, {"task": task_id, "values": {"ownerId": owner, "dueAt": due, "reason": reason}})


def complete(pair, task_id, outcome="Customer contacted", text="Spoke to the customer", **proof):
    def py(ws, u, i):
        task = ws.tasks.get(task_id)
        followups.complete_task(ws, task, u, version=followups.task_version(task), outcome=outcome, note=text, confirmed=True, contact_at=proof.get("contactAt"), reference=proof.get("reference"))
    return both(pair, portal.COMPLETE_TASK, py, {"task": task_id, "values": {"outcome": outcome, "note": text, "actual": "on", **proof}})


def question(pair, status_="Follow-up", minutes=120, owner="U2", text="", separate=False, pick=None):
    nodes = [n for n in pair.state["categoryNodes"] if n.get("parentId") and n["active"] and not n.get("deleted")]
    n = (pick or random).choice(nodes)
    return {"queryTypeId": n["queryTypeId"], "mainCategoryId": n["parentId"], "childCategoryId": n["id"], "productIds": [], "text": text, "status": status_, "ownerId": owner, "dueAt": ist(minutes), "separate": True if pick else separate}


def ask(pair, ticket_id, rows, proof=None):
    form = {"answerChannel": proof["channel"], "answerTime": proof["at"], "answerRef": proof["reference"]} if proof else {}
    return both(pair, portal.ADD_QUESTIONS, lambda ws, u, i: followups.add_questions(ws, held(ws, i), u, version=held(ws, i)["version"], rows=i["rows"], proof=proof), {"id": ticket_id, "rows": rows, "proof": form})


def answer_all(pair, ticket_id, ids, text="Sent one reply", proof=None):
    form = {"answerChannel": proof["channel"], "answerTime": proof["at"], "answerRef": proof["reference"]} if proof else {}
    return both(pair, portal.ANSWER_SEVERAL, lambda ws, u, i: followups.answer_several(ws, held(ws, i), u, version=held(ws, i)["version"], question_ids=ids, note=text, confirmed=True, proof=proof),
                {"id": ticket_id, "values": {"answer": text, "confirmed": "on"}, "questions": ids, "proof": form})


def same_reading(pair, ticket_id):
    """Every read-only rule gives the approved answer for the current state."""
    js = """(()=>{const t=db.tickets.find(t=>t.id===input),c=verifiedShopifyContext(db,t),o=refundOrderContext(db,t);
     return {issue:resolutionIssue(db,t.id,db.tasks.filter(x=>x.ticketId===t.id&&x.status==='open')),mail:emailResolutionIssue(db,t.id),call:cloudTalkResolutionIssue(db,t.id),dispute:disputeResolutionIssue(db,t.id),refund:refundResolutionIssue(db,t.id),waiver:returnWaiverIssue(db,t.id),
      context:[c.valid,c.reason],order:[o.order,o.currency,o.verified,o.issue],
      requests:db.requests.filter(r=>r.ticketId===t.id).map(r=>[r.id,remedyIssue(db,r),refundRequirementIssue(db,r),r.kind==='Cancellation'?cancellationResolutionIssue(db,r):'']),
      refunds:db.refunds.filter(r=>r.ticketId===t.id).map(r=>[refundScopeIssue(db,r),refundScope(r),refundBalance(r),refundOrderBalance(db,r)]),
      returns:db.returns.filter(r=>r.ticketId===t.id).map(r=>[returnOutstanding(r),inspectionSatisfied(r),returnBalance(r).map(i=>[i.waived,i.remaining])])}})()"""

    def py(ws, user, ticket_id):
        from phoenix.domain.cancellations import cancellation_resolution_issue
        from phoenix.domain.disputes import dispute_resolution_issue
        from phoenix.domain.replacements import remedy_issue
        t = ws.tickets.get(ticket_id)
        c, o = orders.verified_context(ws, t), finance.refund_order_context(ws, t)
        balance = lambda b: {k: b[k] for k in b}  # noqa: E731
        return {"issue": status.resolution_issue(ws, t), "mail": evidence.mail_resolution_issue(ws, t["id"]), "call": evidence.call_resolution_issue(ws, t["id"]), "dispute": dispute_resolution_issue(ws, t["id"]),
                "refund": finance.refund_resolution_issue(ws, t["id"]), "waiver": returns.return_waiver_issue(ws, t["id"]), "context": [c["valid"], c["reason"]], "order": [o["order"], o["currency"], o["verified"], o["issue"]],
                "requests": [[r["id"], remedy_issue(ws, r), finance.refund_requirement_issue(ws, r), cancellation_resolution_issue(ws, r) if r["kind"] == "Cancellation" else ""] for r in ws.requests.where(ticketId=t["id"])],
                "refunds": [[finance.refund_scope_issue(ws, r), finance.refund_scope(r), balance(finance.refund_balance(r)), balance(finance.refund_order_balance(ws, r))] for r in ws.refunds.where(ticketId=t["id"])],
                "returns": [[returns.return_outstanding(r), returns.inspection_satisfied(r), [[i["waived"], i["remaining"]] for i in returns.return_balance(r)]] for r in ws.returns.where(ticketId=t["id"])]}
    theirs = pair.ref.ask(at=pair.now, **{"as": pair.user_id}, run=js, input=ticket_id)
    ws = Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)
    ours = py(ws, None, ticket_id)
    found = list(differences(tidy(theirs["value"]), tidy(json.loads(json.dumps(ours)))))
    assert not found, "\n".join(found)
    return ours


def test_every_sample_ticket_reads_the_same(pair):
    for t in list(pair.state["tickets"]):
        same_reading(pair, t["id"])


@pytest.mark.parametrize("seed", range(16))
def test_random_ticket_work_matches_the_approved_page(pair, seed):  # MD-03, MD-04, H01-H05
    pick, clock, done, refused = random.Random(seed), 0, 0, 0
    ids = ["DEMO-800", "DEMO-803", "DEMO-086", "DEMO-041", "DEMO-104", "DEMO-702", "DEMO-410", "V7-RESOLVED", "V7-CLOSED", "EMAIL-3"]
    for _ in range(90):
        clock += pick.choice([0, 1, 5, 90, 700])
        pair.at(later(clock)).acting(pick.choice(PEOPLE if pick.random() < .3 else WORKERS))
        ticket_id = pick.choice(ids[:4] if pick.random() < .7 else ids)
        t = find(pair, "tickets", ticket_id)
        if pick.random() < .75 and t.get("workerId"):
            pair.acting(t["workerId"])
        tasks = [x for x in pair.state["tasks"] if x["ticketId"] == ticket_id and x["status"] == "open"]
        nodes = [n for n in pair.state["categoryNodes"] if n.get("parentId")]
        node = pick.choice(nodes)
        what = pick.choice(["claim", "claim", "move", "status", "status", "note", "note", "note", "assign", "classify", "follow", "change", "complete", "complete", "ask", "ask", "several"])
        if what == "claim":
            result = start(pair, ticket_id)
        elif what == "move":
            result = move(pair, ticket_id, pick.choice(["Request", "Withdraw", "Decline", "Accept", "Supervisor transfer"]), pick.choice(["Shift handover", " "]), pick.choice(PEOPLE))
        elif what == "status":
            result = set_status(pair, ticket_id, pick.choice([*status.CHOICES, "Resolved", "Closed", "Pending review"]), pick.choice(["Agreed with the customer", "Agreed with the customer", " "]), pick.random() < .7, pick.random() < .7)
        elif what == "note":
            kind, earlier = pick.choice(updates.KINDS), pick.random() < .3
            requests = [r["id"] for r in pair.state["requests"] if r["ticketId"] == ticket_id and r["kind"] != "Cancellation"]
            task = pick.choice(tasks) if tasks and pick.random() < .6 else None
            more = {"taskId": task["id"]} if task and kind == updates.SENT else {}
            if kind == updates.REMEDY and requests:
                more = {"requestId": pick.choice(requests), "refundTreatment": pick.choice(["", "No refund due", "Refund required"])}
            if earlier:
                more = {**more, "earlier": pick.random() < .8, "historicalReason": pick.choice(["Migration", "Earlier email", "Guess"]), "historicalReference": pick.choice(["REF-10", "x", "Mail 22"])}
            minutes = pick.choice([clock, clock, clock - 1, clock - 30, clock + 5]) if not earlier else pick.choice([-90000, -200000, clock])
            result = note(pair, ticket_id, kind, pick.choice(["Shared the tracking link", "The tap leaked and my child is bleeding", "I opened a chargeback with my bank", " "]), minutes, confirmed=pick.random() < .9, **more)
        elif what == "assign":
            result = assign(pair, ticket_id, pick.choice(PEOPLE))
        elif what == "classify":
            result = classify(pair, ticket_id, pick.choice(["Clarified on the phone", ""]) or "Clarified", queryTypeId=pick.choice([node["queryTypeId"], node["queryTypeId"], "QT-0"]), mainCategoryId=node["parentId"], childCategoryId=node["id"], productId=pick.choice(["", t.get("productId") or "", "SKU-1", "SKU-4"]))
        elif what == "follow":
            result = add_followup(pair, ticket_id, pick.choice(PEOPLE), clock + pick.choice([600, 60, -5]), pick.choice(followups.TITLES))
        elif what == "change" and tasks:
            task = pick.choice(tasks)
            shown = from_ms(ms(task.get("recoveryDueAt") or task["dueAt"]) + 19800000)[:16]
            result = change_task(pair, task["id"], pick.choice(PEOPLE), pick.choice([shown, ist(clock + 300), ist(clock + 5000), ist(clock - 10)]), pick.choice(["Agreed a new time", "Agreed a new time", " "]))
        elif what == "complete" and tasks:
            task = pick.choice(tasks)
            proof = {"contactAt": ist(clock - pick.choice([0, 1, 5000])), "reference": pick.choice(["CALL-1", ""])} if task.get("questionId") else {}
            result = complete(pair, task["id"], pick.choice(list(evidence.ANSWERS) if task.get("questionId") else followups.OUTCOMES), pick.choice(["Explained the sizes", " "]), **proof)
        elif what == "ask":
            rows = [question(pair, pick.choice(["Follow-up", "Answered"]), clock + pick.choice([60, 5000, -5]), pick.choice(WORKERS), pick.choice(["", "Which size?", "I became sick"]), pick=pick) for _ in range(pick.choice([1, 2, 3]))]
            result = ask(pair, ticket_id, rows, {"channel": "Email", "at": ist(clock), "reference": pick.choice(["MAIL-7", ""])})
        elif what == "several" and t.get("questions"):
            result = answer_all(pair, ticket_id, [q["id"] for q in t.get("questions") or [] if pick.random() < .7], pick.choice(["One reply covered these", ""]) or "One reply", {"channel": "Email", "at": ist(clock), "reference": "MAIL-9"})
        else:
            continue
        done, refused = done + (result is None), refused + (result is not None)
        same_reading(pair, ticket_id)
    assert done > 8 and refused > 8, (done, refused)


def link_to(pair, store="uk", line=0, **changes):
    o = next(o for o in pair.state["v7"]["orders"] if o["storeId"] == store)
    x = o["lines"][line]
    return {"storeId": store, "sourceDomain": o["sourceDomain"], "orderId": o["id"], "orderName": o["name"], "lineId": x["id"], "productId": x["productId"], "portalProductId": x["portalProductId"], "handle": x["handle"],
            "sourceCustomerId": o["customer"]["id"], "portalCustomerId": "CUS-104", "currency": o["currency"], "sourceVersion": o["version"], "verifiedAt": ANCHOR, "identityEvidence": "", "caseProductId": x["portalProductId"], **changes}


def scopes(pair, record, kind):
    """The saved scope text, taken from the approved code."""
    js = {"request": "scopeKey(db.requests.find(r=>r.id===input))", "return": "returnScope(db.returns.find(r=>r.id===input))", "refund": "refundScope(db.refunds.find(r=>r.id===input))",
          "cancel": "(r=>JSON.stringify({id:r.id,revision:r.revision,items:r.itemLines}))(db.requests.find(r=>r.id===input))", "receipt": "JSON.stringify(db.returns.find(r=>r.id===input).items.map(i=>({lineId:i.lineId,received:i.received})))"}[kind]
    return pair.ref.ask(run=js, input=record)["value"]


class Tidy(random.Random):
    """Mostly picks the finished state, listed first, so closing is reached as well as refused."""

    def choice(self, options):
        return options[0] if self.random() < .95 else super().choice(options)


def unsettle(pair, pick):
    """Move the service records of one ticket into a random mixture of finished and unfinished states."""
    calm = isinstance(pick, Tidy)
    maybe = lambda value, chance=.7: value if pick.random() < ((.97 if chance >= .5 else .02) if calm else chance) else None  # noqa: E731
    t = "DEMO-104"
    changes = pick.choice([{}, {}, {"orderName": "#1001"}, {"sourceVersion": 9}, {"invalidatedAt": ANCHOR}, {"handle": "other"}, {"caseProductId": "SKU-4"}, {"sourceCustomerId": "x"}, {"verifiedAt": "never"}])
    poke(pair, "tickets", t, email=None, order=pick.choice(["#1001", "1001", "", "UK-501"]), productId=pick.choice(["SKU-1", "SKU-1", "", "SKU-4"]), shopifyLink=maybe(link_to(pair, line=pick.choice([0, 0, 1]), **changes)), country=pick.choice(["United Kingdom"] * 5 + ["France"]),
         pendingCallId=maybe("CALL-9", .05), handover=None, worker="", workerId="", unreviewedContact=None, pendingContacts=None, status="In progress")
    kind = random.Random(pick.random()).choice(["Return", "Return", "Replacement", "Cancellation"])
    path = random.Random(pick.random()).choice(["Return first, then replace", "Replace now, return later", "Replace without a return", "Warehouse receipt required"]) if kind == "Replacement" else "Warehouse receipt required"
    poke(pair, "requests", "AR-104", kind=kind, condition=path, status=pick.choice(["Approved"] * 6 + ["Rejected", "Pending decision"]), final=pick.random() < .92, supersededBy=maybe("AR-999", .08), refundTreatment=pick.choice(["No refund due", "No refund due", "Refund required", None]),
         confirmation=maybe({"requestId": "AR-104", "revision": pick.choice([1, 1, 1, 2])}, .8), stop=maybe(pick.choice(["Stopped before dispatch", "Already dispatched"])), cancel=maybe("Confirmed cancelled"), waiver=None, shipment=None, approvedScope=None, execution=None)
    scope = scopes(pair, "AR-104", "request")
    poke(pair, "requests", "AR-104", approvedScope=maybe(scope, .9), shipment=maybe({"requestId": "AR-104", "revision": 1, "scope": scope, "reference": "DHL-1"}, .85), waiver=maybe({"requestId": "AR-104", "revision": 1, "scope": scope, "actorId": pick.choice(["U4", "U4", "U3"]), "at": ANCHOR, "reason": "Hygiene"}, .85),
         execution=maybe({"outcome": "Not possible after dispatch", "scope": scopes(pair, "AR-104", "cancel"), "proof": pick.choice(["Carrier scan", " "]), "alternativeRequestId": pick.choice(["AR-104-B", "AR-104-B", "AR-611"])}))
    if not find(pair, "requests", "AR-104-B"):
        base = copy.deepcopy(find(pair, "requests", "AR-611"))
        push(pair, "requests", {**base, "id": "AR-104-B", "ticketId": t})
    poke(pair, "requests", "AR-104-B", status=pick.choice(["Approved", "Approved", "Approved", "Rejected"]), final=pick.random() < .9, refundTreatment=pick.choice(["No refund due", "Refund required", None]), confirmation=maybe({"requestId": "AR-104-B", "revision": 1}, .85),
         itemLines=[{"lineId": "L0", "productId": "SKU-1", "name": "Gravity unit / 8 litres", "sku": "SKU-1", "expected": pick.choice([1, 2])}, *([{"lineId": "L1", "productId": "SKU-4", "name": "Replacement tap", "sku": "SKU-4", "expected": 1}] if pick.random() < .8 else [])])
    if kind == "Cancellation" and calm:
        poke(pair, "requests", "AR-104", **({"stop": "Stopped before dispatch"} if pick.random() < .5 else {"stop": "Already dispatched"}))
    for ret, request, ticket in (("RET-104", "AR-104", t), ("RET-611", pick.choice(["AR-104-B", "AR-104-B", "AR-611"]), t)):
        items = [{**i, "received": pick.choice([i["expected"], i["expected"], 0])} for i in find(pair, "returns", ret)["items"]]
        poke(pair, "returns", ret, requestId=request, ticketId=ticket, items=items, hold=maybe("Revision 2 awaits approval", .06), condition=pick.choice(["Inspected — acceptable"] * 5 + ["Damaged", "Not recorded"]),
             dateChecks=maybe([{"status": pick.choice(["Pending", "Approved"])}], .15), inspectionScope=None, waivers=[])
        missing = [{"lineId": i["lineId"], "quantity": i["expected"] - i["received"], "name": i["name"]} for i in items if i["received"] < i["expected"]]
        poke(pair, "returns", ret, inspectionScope=maybe(pick.choice([scopes(pair, ret, "receipt")] * 5 + ["[]"]), .5),
             waivers=[{"id": f"WAV-{ret}", "status": pick.choice(["Approved"] * 7 + ["Rejected", "Need information"]), "scope": pick.choice([scopes(pair, ret, "return")] * 8 + ["{}"]), "lines": missing, "actorId": "U4", "decidedAt": ANCHOR, "customerNotice": maybe({"actorId": "U3"}, .85), "history": []}] if missing and pick.random() < .9 else [])
    linked = pick.random() < .8
    total = pick.choice([(120, 12), (99.99, 0), (0.07, 0.01)])
    paid = pick.choice([sum(total), sum(total), 10])
    source = {"storeId": "uk", "orderId": "shopify-demo-uk-1001", "orderName": "#1001", "currency": "GBP", "country": "United Kingdom", "sourceVersion": 1}
    ticket = find(pair, "tickets", t)
    poke(pair, "refunds", "RF-410", ticketId=t, customerId=pick.choice(["CUS-104"] * 6 + ["CUS-410"]), order=pick.choice([ticket["order"], "#1001"]), currency=pick.choice(["GBP", "GBP", "GBP", "USD"]), goods=total[0], shipping=total[1], sourceOrder=maybe(source, .5), requestId=(pick.choice(["AR-104", "AR-104-B"]) if linked else ""),
         requestRevision=(pick.choice([1, 1, 1, 2]) if linked else None), status=pick.choice(["Approved"] * 7 + ["Rejected", "Pending decision"]), final=pick.random() < .9,
         attempts=[{"id": "A1", "amount": round(paid, 2), "result": pick.choice(["Succeeded"] * 5 + ["Pending", "Failed"])}], attempt=None)
    poke(pair, "refunds", "RF-410", authorization={"scope": pick.choice([scopes(pair, "RF-410", "refund")] * 8 + ["{}"])})
    ledger = pair.state["refundLedgers"][0]["id"]
    poke(pair, "refundLedgers", ledger, cap=pick.choice([round(sum(total), 2)] * 5 + [5, 500]), sourceOrder=maybe(pick.choice([source, {**source, "orderId": "other"}]), .2))
    poke(pair, "disputes", "DIS-702", ticketId=pick.choice([t, "DEMO-702", "DEMO-702"]), status=pick.choice(["Provider confirmed closed", "Provider confirmed closed", "Evidence needed"]), customerNotice=maybe({"at": ANCHOR}, .8))
    for task in [x for x in pair.state["tasks"] if x["ticketId"] == t and x["status"] == "open"]:
        poke(pair, "tasks", task["id"], status=pick.choice(["completed", "completed", "completed", "open"]))
    for part, record in (("v7.outbox", {"id": "OUT-1", "ticketId": t, "status": "Failed", "history": []}), ("v7.cloudtalk.calls", {"id": "CALL-1", "ticketId": t, "status": "Completed", "disposition": "Question answered"})):
        if not any(r["id"] == record["id"] for r in (pair.state["v7"]["outbox"] if "outbox" in part else pair.state["v7"]["cloudtalk"]["calls"])):
            push(pair, part, record)
    poke(pair, "v7.outbox", "OUT-1", status=pick.choice(["Accepted"] * 6 + ["Failed", "Outcome unknown"]), history=pick.choice([[], [{"action": "Alternative contact confirmed", "actorId": "U2", "channel": "Phone", "evidence": "Call"}]]))
    poke(pair, "v7.cloudtalk.calls", "CALL-1", status=pick.choice(["Completed"] * 7 + ["In progress"]), disposition=maybe("Question answered", .92), followupRequired=pick.random() < .1)


@pytest.mark.parametrize("seed", range(8))
def test_random_service_states_close_only_when_the_approved_rules_agree(pair, seed):  # MD-01, MD-02, MD-06, MD-08
    issues, closed = set(), 0
    poke(pair, "v7.messages", "demo-v7-reply-104", unread=False, outcome={"kind": "Courtesy only", "at": ANCHOR, "channel": "Email"})
    for n in range(70):
        pick = (Tidy if n % 2 else random.Random)(seed * 1000 + n)
        unsettle(pair, pick)
        read = same_reading(pair, "DEMO-104")
        issues.add(read["issue"])
        pair.acting("U3")
        remedies = [r["id"] for r in pair.state["requests"] if r["ticketId"] == "DEMO-104" and r["kind"] != "Cancellation"]  # what the approved form offers
        if pick.random() < .5:
            note(pair, "DEMO-104", updates.REMEDY, "Checked the actual outcome", 0, requestId=pick.choice(remedies), refundTreatment=pick.choice(["", "No refund due", "Refund required"]), confirmed=True)
        if set_status(pair, "DEMO-104", "Resolved") is None:
            closed += 1
            set_status(pair, "DEMO-104", "Closed", confirmed=True)
    assert len(issues) > 12 and closed, (closed, issues)


def test_closing_can_succeed_and_reopening_starts_fresh_work(pair):
    pair.acting("U2")
    task = next(t for t in pair.state["tasks"] if t["ticketId"] == "DEMO-803" and t["status"] == "open")
    for t in [t for t in pair.state["tasks"] if t["ticketId"] == "DEMO-803" and t["status"] == "open"]:
        assert set_status(pair, "DEMO-803", "Resolved").startswith("Complete the outstanding")
        if not find(pair, "tickets", "DEMO-803")["workerId"]:
            assert complete(pair, t["id"]) == "Open the ticket and Start working before completing a CS action."
            assert start(pair, "DEMO-803") is None
        assert complete(pair, t["id"]) is None
    assert complete(pair, task["id"])  # already completed
    assert set_status(pair, "DEMO-803", "Resolved") is None
    done = find(pair, "tickets", "DEMO-803")
    assert (done["worker"], done["resolvedById"]) == ("", "U2") and "Work ended for Rithika" in done["events"][-2]["text"]
    assert note(pair, "DEMO-803").startswith("Reopen this ticket")
    pair.acting("U4")
    pair.acting("U5")
    assert set_status(pair, "DEMO-803", "Closed", confirmed=True) == "Review the prior resolution and claim closure before closing."
    assert set_status(pair, "DEMO-803", "Closed", take=True) == "Resolve the ticket first and record customer confirmation or reviewed closure."
    assert set_status(pair, "DEMO-803", "Closed", confirmed=True, take=True) is None
    push(pair, "v7.reviews", {"id": "REV-1", "ticketId": "DEMO-803", "status": "Queued locally", "type": "store", "history": []})
    push(pair, "v7.reviews", {"id": "REV-2", "ticketId": "DEMO-803", "status": "Submitted to Judge.me (demo)", "type": "store", "history": []})
    assert set_status(pair, "DEMO-803", "Resolved") == "Reopen the ticket before recording a new resolution."
    grants = next(r for r in pair.state["roles"] if r["id"] == "cs")["grants"]
    poke(pair, "roles", "cs", grants=[g for g in grants if g != "assign"])
    pair.acting("U2")
    assert set_status(pair, "DEMO-803", "Open").startswith("Assign and reopen")
    pair.acting("U5")
    assert set_status(pair, "DEMO-803", "Open", "New concern from the customer") is None
    again, reviews = find(pair, "tickets", "DEMO-803"), pair.state["v7"]["reviews"]
    assert again["resolvedAt"] is None and again["previousResolutions"] and "closedById" not in again and again["nextAction"] == "Review reopened customer issue"
    assert reviews[0]["status"] == "Paused after reopen" and reviews[1]["vendorCheckRequired"]


def test_telling_the_customer_settles_the_right_promise(pair):  # MD-01, MD-06
    book = """(()=>{flow.create({...input,ticketId:'DEMO-104'});flow.sync();return null})()"""
    make = lambda ws, user, i: TaskBook(ws, user).create(ticket_id="DEMO-104", source_type=i["sourceType"], source_id=i["sourceId"], step=i["step"], title=i["title"], owner_id=i["ownerId"], due_at=i["dueAt"]) and None  # noqa: E731
    pair.acting("U3")
    poke(pair, "disputes", "DIS-702", ticketId="DEMO-104", status="Provider confirmed closed", providerClosedAt=later(-9.5), settlement="No bank credit")
    poke(pair, "tasks", "TASK-7", status="completed", ticketId="DEMO-104")
    pair.step("(()=>{flow.sync();return null})()", lambda ws, user, i: TaskBook(ws, user).sync("DEMO-702"), compare=False, state=False)
    poke(pair, "returns", "RET-104", waivers=[{"id": "WAV-1", "rma": "RMA-1", "requestId": "AR-104", "status": "Approved", "lines": [{"lineId": "AR-104-L1", "quantity": 1, "name": "Replacement tap"}], "history": []}])
    for source, record, title in (("dispute", "DIS-702", "Inform customer of the dispute outcome"), ("waiver", "WAV-1", "Tell the customer about the waiver")):
        pair.at(later(-30)).step(book, make, input={"sourceType": source, "sourceId": record, "step": "customer-update", "title": title, "ownerId": "U3", "dueAt": later(600)}, compare=False, state=False)
    tasks = {t["sourceId"]: t["id"] for t in pair.state["tasks"] if t["status"] == "open" and t["step"] == "customer-update"}
    pair.at(ANCHOR)
    assert note(pair, "DEMO-104", updates.SENT, "Told the customer", -20, taskId=tasks["DIS-702"], confirmed=True) == "The customer update cannot predate the provider outcome."
    assert note(pair, "DEMO-104", updates.SENT, "Told the customer", -10, taskId=tasks["DIS-702"], confirmed=False) == "Confirm the actual sent message or verified remedy."
    assert note(pair, "DEMO-104", updates.SENT, "Told the customer", -10, taskId=tasks["DIS-702"], confirmed=True) is None  # the same minute as the closure
    assert find(pair, "disputes", "DIS-702")["customerNotice"]["at"] == later(-9.5)
    assert note(pair, "DEMO-104", updates.SENT, "Told the customer about the tap", -1, taskId=tasks["WAV-1"], confirmed=True) is None
    waiver = find(pair, "returns", "RET-104")["waivers"][0]
    assert waiver["customerNotice"]["evidence"] == "Told the customer about the tap" and waiver["history"][-1]["action"] == "Customer notified"
    assert "WAV-1 · RMA-1 · AR-104 · Rev 1 · 1 × Replacement tap" in find(pair, "tickets", "DEMO-104")["events"][-1]["text"]
    assert note(pair, "DEMO-104", updates.SENT, "Again", 0, taskId=tasks["WAV-1"], confirmed=True) == "Select an open customer follow-up on this ticket."
