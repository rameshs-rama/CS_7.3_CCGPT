"""Decision tests MD-01 to MD-06 (acceptance/Decision-tests.csv), one test for each case, on the real server."""
import json

from sqlalchemy import text as sql

from phoenix.background import deadlines
from phoenix.domain.reservations import OTHER_UNIT
from phoenix.js import from_ms, ist_local, ms
from reference import ANCHOR
from test_m02_email import arrive, outcome, read_mail, reply, talk
from test_m03_calls import UNKNOWN, USA, WRONG, dial, do, look, ring, talked, tasks as call_tasks
from test_m03_calls import link as link_call
from test_m05_new_query import MODELS, SIZES, body as contact
from test_m06_tickets import ask as question, page, send, start, stored, update, version
from test_m07_requests import change, decide, decision, exception, record, together
from test_m14_exports import dataset, fetch, rows
from test_m15_connections import linkable

MONDAY = "2026-12-21T04:30:00.000Z"  # Monday 10:00 IST
THURSDAY, SATURDAY, HOUR_144 = "2026-12-24T04:30:00.000Z", "2026-12-26T04:30:00.000Z", "2026-12-27T04:30:00.000Z"
OPEN_FOR = "SELECT data FROM tasks WHERE data->>'sourceId'=:i AND data->>'status'='open'"


def after(hours, start=ANCHOR):
    return from_ms(ms(start) + round(hours * 3600000))


def form_time(hours, start=ANCHOR):
    """The IST value a person types on a form."""
    return ist_local(after(hours, start))


def purchase(desk, order, person="U3", customer="CUS-104", channel="QUE-3", store="shopify-demo-uk-1001", product="SKU-1"):
    """A new enquiry about one order, claimed, with its Shopify purchase checked."""
    who = desk.person(person)
    ticket = who.post("/contacts", contact(desk, customer=customer, channelId=channel, order=order, productId=product, description="The tap leaks"))["id"]
    start(who, ticket)
    who.post(f"/tickets/{ticket}/shopify-link", linkable(who, ticket, store, identityEvidence="Order email checked", reason="Order checked"))
    return ticket


def ship(desk, request, reference, person="U6", expect=200, key=None):
    return desk.person(person).post(f"/requests/{request}/dispatch", {"reference": reference, "proof": "Dispatch slip", "due": form_time(48), "destination": True}, expect=expect, key=key)


def shipments(desk):
    return [r["data"]["shipment"]["reference"] for r in desk.rows("SELECT data FROM service_requests WHERE data->'shipment'->>'reference' IS NOT NULL ORDER BY seq")]


def refusals(desk, action, actor):
    return desk.one("SELECT count(*) n FROM audit_log WHERE action=:a AND outcome='refused' AND actor_id=:u", a=action, u=actor)["n"]


def set_user(desk, user_id, **values):
    """A change made in User Management by the Super Admin."""
    boss = desk.person("U1")
    now = next(u for u in boss.get("/admin/users")["users"] if u["id"] == user_id)
    boss.call("PUT", "/admin/users/" + user_id, {**{k: now[k] for k in ("revision", "name", "email", "roles", "scope", "status")}, **values}, expect=200)


def task_of(desk, task_id):
    return desk.one("SELECT data FROM tasks WHERE id=:i", i=task_id)["data"]


def safety_tasks(desk, ticket):
    return [r["data"] for r in desk.rows("SELECT data FROM tasks WHERE ticket_id=:t ORDER BY seq", t=ticket) if r["data"].get("safetyReview")]


# ---- MD-01: a no-return replacement needs a different person's decision ------------------------

TAP = {"out": [{"productId": "SKU-4", "expected": 1}], "reason": "Damaged tap"}


def test_md_01_t01_no_self_decision(desk):
    """MD-01-T01 · Refuse the requester's own decision: the request stays pending, nothing ships and the refusal is recorded."""
    naveen = desk.person("U4")
    start(naveen)
    r = exception(desk, naveen, owner="U5", **TAP)["id"]
    assert "different eligible manager" in naveen.refused(f"/requests/{r}/decision", decision(desk.person("U5"), r), status=403)
    saved = record(desk, r)
    assert saved["status"] == "Pending decision" and not saved.get("final") and not saved.get("waiver") and not saved.get("shipment")
    kept = saved["history"][-1]
    assert (kept["action"], kept["actorId"], kept["at"]) == ("Self-review refused", "U4", ANCHOR)
    assert refusals(desk, "request.decide", "U4") == 1
    ship(desk, r, "TAP-1", expect=422)
    assert shipments(desk) == []


def test_md_01_t02_role_change_is_not_another_person(desk):
    """MD-01-T02 · Another role, a new session or a second account of the same person is still refused."""
    naveen = desk.person("U4")
    start(naveen)
    r = exception(desk, naveen, owner="U5", **TAP)["id"]
    body = decision(desk.person("U5"), r)
    set_user(desk, "U4", roles=["head", "cs"], scope="All markets")
    again = desk.person("U4", fresh=True)
    assert again.get(f"/requests/{r}")["state"] == "own"
    assert "different eligible manager" in again.refused(f"/requests/{r}/decision", body, status=403)
    set_user(desk, "U4", roles=["super"], scope="All markets")
    assert "different eligible manager" in desk.person("U4", fresh=True).refused(f"/requests/{r}/decision", body, status=403)
    for account in ("U4", "U5"):  # two accounts of one person
        change(desk, "users", account, personId="PERSON-4")
    assert "different eligible manager" in desk.person("U5", fresh=True).refused(f"/requests/{r}/decision", body, status=403)
    saved = record(desk, r)
    assert saved["status"] == "Pending decision" and not saved.get("shipment") and [h["action"] for h in saved["history"]].count("Self-review refused") == 3


def test_md_01_t03_one_independent_approval(desk):
    """MD-01-T03 · One decision by a different UK manager releases exactly the requested scope to Logistics, with no second approval and no made-up RMA."""
    brinda = desk.person("U3")
    start(brinda)
    r = exception(desk, brinda, owner="U4", **TAP)["id"]
    second = decision(desk.person("U5"), r)
    decide(desk.person("U4"), r)
    saved = record(desk, r)
    assert (saved["status"], saved["final"], saved["waiver"]["actorId"]) == ("Approved", True, "U4")
    assert [(i["productId"], i["expected"]) for i in saved["replacementLines"]] == [("SKU-4", 1)] and "SKU-4" in str(saved["approvedScope"])
    work = [t["data"] for t in desk.rows(OPEN_FOR, i=r)]
    assert len(work) == 1 and work[0]["ownerId"] == "U6" and work[0]["step"] != "decision"
    desk.person("U5").refused(f"/requests/{r}/decision", second, status=409)
    assert not desk.rows("SELECT 1 FROM returns WHERE request_id=:i", i=r)
    ship(desk, r, "TAP-1")
    assert shipments(desk) == ["TAP-1"] and [h["action"] for h in record(desk, r)["history"]].count("Approved replacement") == 1


def test_md_01_t04_escalates_without_an_independent_manager(desk):
    """MD-01-T04 · With no independent approver the request is escalated, keeps its queue place and deadline and cannot ship. A qualified independent reviewer releases one dispatch."""
    naveen = desk.person("U4")
    start(naveen)
    for user in ("U1", "U5"):
        change(desk, "users", user, status="Inactive")
    made = exception(desk, naveen, owner="", **TAP)
    r = made["id"]
    waiting = record(desk, r)
    assert made["escalated"] and waiting["escalatedAt"] and waiting["status"] == "Pending decision" and waiting["ownerId"] == ""
    desk.at(after(5))
    deadlines.route_escalated_requests()
    held = desk.one(OPEN_FOR, i=r)["data"]
    assert record(desk, r)["due"] == waiting["due"] == held["dueAt"] and record(desk, r)["status"] == "Pending decision"
    ship(desk, r, "TAP-1", expect=422)
    change(desk, "users", "U5", status="Active")
    deadlines.route_escalated_requests()
    routed = record(desk, r)
    assert routed["ownerId"] == "U5" and routed["due"] == waiting["due"]
    ship(desk, r, "TAP-1", expect=422)
    decide(desk.person("U5"), r)
    ship(desk, r, "TAP-1")
    assert "already been dispatched" in ship(desk, r, "TAP-2", expect=422)["error"]["message"]
    assert shipments(desk) == ["TAP-1"]


def test_md_01_t05_two_reviewers_at_once(desk):
    """MD-01-T05 · Of two different decisions on one revision, one counts. The other person gets a conflict, sees the current state, and no work is doubled."""
    brinda = desk.person("U3")
    start(brinda)
    r = exception(desk, brinda, owner="U4", **TAP)["id"]
    managers = {"U4": decision(desk.person("U4"), r), "U5": decision(desk.person("U5"), r, "Reject")}
    calls = [lambda u=u, b=b: (u, desk.person(u).call("POST", f"/requests/{r}/decision", b)) for u, b in managers.items()]
    replies = dict(together(*calls))
    winner = next(u for u, x in replies.items() if x.status_code == 200)
    loser = next(u for u in managers if u != winner)
    assert replies[loser].status_code == 409 and replies[loser].json()["error"]["message"]
    saved = record(desk, r)
    assert saved["status"] == {"U4": "Approved", "U5": "Rejected"}[winner] and saved["decisionVersion"] == 1
    assert desk.person(loser).get(f"/requests/{r}")["status"] == saved["status"]
    desk.person(loser).refused(f"/requests/{r}/decision", managers[loser], status=409)
    assert len(desk.rows(OPEN_FOR, i=r)) == 1 and saved["approverId"] == winner
    assert desk.rows("SELECT actor_id FROM audit_log WHERE action='request.decide' AND entity_id=:i AND outcome='committed'", i=r) == [{"actor_id": winner}]


# ---- MD-02: one replacement for one purchased unit -------------------------------------------

def test_md_02_t01_two_contacts_one_shipment(desk):
    """MD-02-T01 · The second contact is shown the existing request and can be linked to it. Only one parcel leaves, even if the second ticket holds an approval of its own."""
    first, second = purchase(desk, "#1001"), purchase(desk, "#1001", "U2", channel="QUE-1")
    brinda, rithika = desk.person("U3"), desk.person("U2")
    r = exception(desk, brinda, first)["id"]
    form = rithika.get(f"/tickets/{second}/service-form")
    assert [p["id"] for p in form["prior"]] == [r]
    assert "Existing replacement found" in exception(desk, rithika, second, expect=409)["error"]["message"]
    rithika.post(f"/tickets/{second}/linked-requests", {"version": version(desk, second), "requestId": r})
    assert [x["ticketId"] for x in record(desk, r)["linkedContacts"]] == [second] and [x["id"] for x in page(rithika, second)["linkedServices"]] == [r]
    decide(desk.person("U4"), r)
    # Both tickets approved separately: the second was asked for and approved while the first was out of sight.
    held = record(desk, r)
    change(desk, "service_requests", r, status="Rejected", final=True)
    copy = exception(desk, rithika, second)["id"]
    decide(desk.person("U5"), copy)
    change(desk, "service_requests", r, status=held["status"], final=held["final"])
    assert [record(desk, i)["status"] for i in (r, copy)] == ["Approved", "Approved"]
    slip = {"proof": "Dispatch slip", "due": form_time(48), "destination": True}
    replies = together(lambda: desk.person("U6").call("POST", f"/requests/{r}/dispatch", {"reference": "ONE", **slip}), lambda: desk.person("U1").call("POST", f"/requests/{copy}/dispatch", {"reference": "TWO", **slip}))
    assert len(shipments(desk)) == 1
    other = copy if record(desk, r).get("shipment") else r
    assert "Existing replacement found" in desk.person("U6").refused(f"/requests/{other}/dispatch", {"reference": "THREE", **slip})
    assert len(shipments(desk)) == 1


def test_md_02_t02_a_defective_replacement(desk):
    """MD-02-T02 · A second replacement needs proof and a fresh approval that acknowledges the first shipment. The two dispatches are linked and the first stays as it was."""
    ticket, brinda, naveen = purchase(desk, "#1001"), desk.person("U3"), desk.person("U4")
    first = exception(desk, brinda, ticket)["id"]
    decide(naveen, first)
    ship(desk, first, "SHIP-1")
    before = record(desk, first)
    repeat = {"repeatReason": "Defective replacement", "priorRequestId": first}
    assert "evidence" in exception(desk, brinda, ticket, expect=422, **repeat)["error"]["message"]
    second = exception(desk, brinda, ticket, repeatEvidence="Photo of the broken replacement", **repeat)["id"]
    ship(desk, second, "SHIP-2", expect=422)
    assert "Acknowledge" in naveen.refused(f"/requests/{second}/decision", decision(naveen, second))
    decide(naveen, second, repeatConfirmed=True)
    ship(desk, second, "SHIP-2")
    after_, now = record(desk, first), record(desk, second)
    assert now["shipment"]["priorShipment"] == "SHIP-1" and now["repeatApproval"]["priorShipment"] == "SHIP-1" and "Photo of the broken replacement" in json.dumps(now)
    assert after_["shipment"] == before["shipment"] and after_["history"][:len(before["history"])] == before["history"]
    assert shipments(desk) == ["SHIP-1", "SHIP-2"]


def test_md_02_t03_two_of_four_units(desk):
    """MD-02-T03 · Two faulty units out of four bought may each be replaced under the ordinary checks, and the record says which unit each served."""
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE store_orders SET data=jsonb_set(data,'{lines,0,quantity}','4') WHERE id='shopify-demo-uk-1002'"))
    a, b = (purchase(desk, "#1002", who, "CUS-208", store="shopify-demo-uk-1002", product="SKU-2") for who in ("U3", "U2"))
    cartridge = {"out": [{"productId": "SKU-2", "expected": 1}]}
    one = exception(desk, desk.person("U3"), a, **cartridge)["id"]
    exception(desk, desk.person("U2"), b, expect=409, **cartridge)
    two = exception(desk, desk.person("U2"), b, repeatReason=OTHER_UNIT, repeatEvidence="Second cartridge cracked, photo 2", **cartridge)["id"]
    decide(desk.person("U4"), one)
    decide(desk.person("U4"), two, repeatConfirmed=True)
    ship(desk, one, "UNIT-1")
    ship(desk, two, "UNIT-2")
    served = [record(desk, r) for r in (one, two)]
    assert [x["allocation"][0]["units"] for x in served] == [[1], [2]] and {x["allocation"][0]["purchased"] for x in served} == {4}
    assert "Second cartridge cracked, photo 2" in json.dumps(served[1]) and shipments(desk) == ["UNIT-1", "UNIT-2"]


def test_md_02_t04_two_dispatches_for_the_last_unit(desk):
    """MD-02-T04 · Two dispatches at the same time leave one reservation and one shipment. The loser sees a conflict and a retry of the winner gets the same reference back."""
    ticket = purchase(desk, "#1001")
    r = exception(desk, desk.person("U3"), ticket)["id"]
    decide(desk.person("U4"), r)
    slip = {"proof": "Dispatch slip", "due": form_time(48), "destination": True}
    sent = {"U6": "LAST-A", "U1": "LAST-B"}
    replies = dict(together(*[lambda u=u, ref=ref: (u, desk.person(u).call("POST", f"/requests/{r}/dispatch", {"reference": ref, **slip})) for u, ref in sent.items()]))
    winner = next(u for u, x in replies.items() if x.status_code == 200)
    loser = next(u for u in sent if u != winner)
    assert replies[loser].status_code in (409, 422) and "already been dispatched" in replies[loser].json()["error"]["message"]
    assert shipments(desk) == [sent[winner]]
    saved = record(desk, r)
    again = ship(desk, r, sent[winner], winner)
    assert again["already"] is True and record(desk, r)["shipment"] == saved["shipment"] and record(desk, r)["shipment"]["reference"] == sent[winner]
    assert [h["action"] for h in record(desk, r)["history"]].count("Dispatched") == 1 and saved["allocation"][0]["units"] == [1]


def test_md_02_t05_order_1001_in_two_stores(desk):
    """MD-02-T05 · Order 1001 in the USA is not held up by order 1001 in the UK. #1001 and 1001 in the UK are the same purchased line."""
    uk = purchase(desk, "#1001")
    usa = purchase(desk, "1001", "U2", "CUS-309", store="shopify-demo-us-1001", product="SKU-3")
    first = exception(desk, desk.person("U3"), uk)["id"]
    assert desk.person("U2").get(f"/tickets/{usa}/service-form")["prior"] == []
    other = exception(desk, desk.person("U2"), usa, owner="U5", out=[{"productId": "SKU-3", "expected": 1}])["id"]
    decide(desk.person("U4"), first)
    decide(desk.person("U5"), other)
    ship(desk, other, "USA-1")
    assert not record(desk, first).get("shipment")
    written = purchase(desk, "1001", "U5")
    assert stored(desk, written)["shopifyLink"]["lineId"] == stored(desk, uk)["shopifyLink"]["lineId"] == "line-uk-1001-1"
    assert [p["id"] for p in desk.person("U5").get(f"/tickets/{written}/service-form")["prior"]] == [first]
    assert "Existing replacement found" in exception(desk, desk.person("U5"), written, expect=409)["error"]["message"]


# ---- MD-03: late entry and missed deadlines --------------------------------------------------

def late_case(desk):
    """The customer called Monday 10:00. The case is entered Saturday 10:00 with an answer promised for Sunday 10:00."""
    desk.at(SATURDAY)
    who = desk.person("U2")
    made = who.post("/contacts", contact(desk, [(SIZES, "Follow-up", {"dueAt": ist_local(HOUR_144)})], received=ist_local(MONDAY)))
    return who, made["id"], made["tasks"][0]


def move(person, task, expect=200, **values):
    now = person.get("/tasks/" + task)
    return person.post(f"/tasks/{task}/changes", {"version": now["version"], "ownerId": now["ownerId"], "dueAt": ist_local(now["dueAt"]), "reason": "Agreed with the customer", **values}, expect=expect)


def test_md_03_t01_late_entry_is_overdue_at_once(desk):
    """MD-03-T01 · Entered on Saturday, the case is already 48 hours overdue, its owner is alerted at once and Thursday 10:00 stays as the missed deadline.
    On screen: how the overdue mark is shown."""
    who, ticket, task = late_case(desk)
    case, line = stored(desk, ticket), page(who, ticket)["tasks"][0]
    assert (ms(case["received"]), case["resolutionDue"]) == (ms(MONDAY), THURSDAY)
    assert line["id"] == task and line["overdue"] and line["minutesLate"] == 48 * 60 and line["owner"].startswith("Rithika")
    assert line["firstMissedAt"] == line["dueAt"] == THURSDAY and "Rithika" in line["missedBy"]
    assert ms(line["recoveryDueAt"]) == ms(HOUR_144)
    alerts = who.get("/reminders")
    assert task in [r["id"] for r in alerts["rows"]] and who.post("/reminders/alerts")["alerts"] >= 1
    assert ms(task_of(desk, task)["remindAt"]) <= ms(SATURDAY)


def test_md_03_t02_the_earlier_promise_counts(desk):
    """MD-03-T02 · A question promised in 12 hours is due in 12 hours, not at the 72-hour case deadline, and cannot be stretched to it."""
    desk.at(MONDAY)
    who = desk.person("U2")
    made = who.post("/contacts", contact(desk, [(SIZES, "Follow-up", {"dueAt": form_time(12, MONDAY)})], received=ist_local(MONDAY)))
    task = made["tasks"][0]
    assert ms(stored(desk, made["id"])["resolutionDue"]) == ms(after(72, MONDAY))
    assert ms(who.get("/tasks/" + task)["dueAt"]) == ms(after(12, MONDAY)) and not who.get("/tasks/" + task)["firstMissedAt"]
    move(who, task, expect=422, dueAt=form_time(72, MONDAY))
    desk.at(after(13, MONDAY))
    deadlines.mark_missed_deadlines()
    late = who.get("/tasks/" + task)
    assert ms(late["firstMissedAt"]) == ms(after(12, MONDAY)) and late["overdue"] and late["minutesLate"] == 60


def test_md_03_t03_recovery_time_beside_the_missed_deadline(desk):
    """MD-03-T03 · A recovery time tomorrow is kept beside the missed deadline. A recovery promise in the past is refused and the typed intake is not lost."""
    who, ticket, task = late_case(desk)
    tomorrow = form_time(26, SATURDAY)
    move(who, task, dueAt=tomorrow)
    now = who.get("/tasks/" + task)
    assert now["dueAt"] == now["firstMissedAt"] == THURSDAY and ms(now["recoveryDueAt"]) == ms(after(26, SATURDAY))
    before = task_of(desk, task)
    assert "future" in move(who, task, expect=422, dueAt=form_time(-1, SATURDAY))["error"]["message"]
    assert task_of(desk, task) == before and stored(desk, ticket)["id"] == ticket
    entry = contact(desk, [(SIZES, "Follow-up", {"dueAt": form_time(-1, SATURDAY)})], received=ist_local(MONDAY), description="Typed notes")
    who.call("PUT", "/drafts/contact/new", {"body": entry}, expect=200)
    count = desk.one("SELECT count(*) n FROM tickets")["n"]
    who.refused("/contacts", entry, status=422)
    assert who.get("/drafts/contact/new")["body"]["description"] == "Typed notes" and desk.one("SELECT count(*) n FROM tickets")["n"] == count


def test_md_03_t04_first_miss_survives_a_new_owner(desk):
    """MD-03-T04 · The work and its reminder move to the new owner. The first miss, who held it then, the original deadline and the history stay."""
    who, ticket, task = late_case(desk)
    before = who.get("/tasks/" + task)
    move(who, task, ownerId="U3", reason="Shift handover")
    now, saved = who.get("/tasks/" + task), task_of(desk, task)
    assert saved["ownerId"] == "U3" and saved["ownerAtFirstMiss"] == "U2" and now["owner"].startswith("Brinda") and "Rithika" in now["missedBy"]
    assert (now["firstMissedAt"], now["originalDueAt"]) == (before["firstMissedAt"], before["originalDueAt"])
    assert task in [r["id"] for r in desk.person("U3").get("/reminders")["rows"]] and task not in [r["id"] for r in who.get("/reminders")["rows"]]
    told = [h["action"] for h in saved["history"]]
    assert told.count("Deadline missed") == 1 and len(told) > len(before["history"]) and next(h for h in saved["history"] if h["action"] == "Deadline missed")["ownerId"] == "U2"
    assert desk.one("SELECT data FROM questions WHERE ticket_id=:t", t=ticket)["data"]["ownerId"] == "U3"
    assert ms(stored(desk, ticket)["received"]) == ms(MONDAY) and page(who, ticket)["events"]


def test_md_03_t05_one_miss_in_every_report(desk):
    """MD-03-T05 · My work, Follow-ups, Insights and the missed CSV hold one miss in its own period before and after completion. The overdue count falls on completion, and entry delay, wait, lateness and compliance keep their own clocks."""
    who, ticket, task = late_case(desk)
    boss, day = desk.person("U1"), "2026-12-24"

    def shown(first=day, last=day):
        listed = who.get("/tasks", view="Missed in period", start=first, end=last, q=ticket)["rows"]
        report = boss.get("/insights/tickets", **{"from": first, "to": last})["missed"]
        made = boss.call("POST", "/exports/insights/missed", {}, **{"from": first, "to": last})
        lines = [r for r in rows(fetch(desk, made.json())) if r["ticket_id"] == ticket] if made.status_code == 200 else []
        return [r["id"] for r in listed], report, lines

    def overdue():
        return who.get("/work")["counts"]["Overdue"], who.get("/tasks", view="Overdue", owner="U2", q=ticket)["total"], boss.get("/insights/tickets", **{"from": day, "to": day})["missed"]["overdue"]

    listed, report, lines = shown()
    assert listed == [task] and [r["task_id"] for r in lines] == [task] and shown("2026-12-26", "2026-12-26")[0] == []
    before, total, done = overdue(), report["total"], report["completed"]
    assert before[1] == 1
    desk.at(after(2, SATURDAY))
    start(who, ticket)
    now = who.get("/tasks/" + task)
    who.post(f"/tasks/{task}/completion", {"version": now["version"], "outcome": now["outcomes"][0], "note": "Gave the measurements on the phone", "confirmed": True})
    send(who, "state", {"status": "Resolved", "note": "Customer has the sizes"}, ticket)
    listed, report, lines = shown()
    assert listed == [task] and (report["total"], report["completed"]) == (total, done + 1) and len(lines) == 1
    assert shown("2026-12-26", "2026-12-26")[0] == [] and overdue() == (before[0] - 1, 0, before[2] - 1)
    row = lines[0]
    assert (row["ticket_entry_minutes"], row["customer_wait_minutes"], row["resolution_delay_minutes"]) == ("7200", "7320", "3000")
    assert row["followup_compliance"] == "Missed" and row["first_missed_deadline"].startswith("2026-12-24T04:30") and row["case_due"].startswith("2026-12-24T04:30")


# ---- MD-04: when something happened and when it was written down -----------------------------

def new_case(desk, **more):
    who = desk.person("U2")
    ticket = who.post("/contacts", contact(desk, [(SIZES, "Follow-up")], **more))["id"]
    start(who, ticket)
    return who, ticket


def replies_of(person, ticket, kind="Customer reply received"):
    return [e for e in page(person, ticket)["events"] if e["type"] == kind]


def test_md_04_t01_a_1999_reply_is_questioned(desk):
    """MD-04-T01 · A reply dated 1 January 1999 is refused with a warning. Nothing is stored unless the date is corrected or it is entered on purpose as earlier contact.
    On screen: where the warning appears."""
    who, ticket = new_case(desk)
    before = stored(desk, ticket)
    body = {**update("Customer reply received", "Thanks for the call"), "at": "1999-01-01T00:00"}
    told = send(who, "activity", body, ticket, expect=422)["error"]["message"]
    assert "predates the ticket" in told and "Record earlier contact" in told
    send(who, "activity", {**body, "earlier": True}, ticket, expect=422)
    assert "reference" in send(who, "activity", {**body, "earlier": True, "historicalReason": "Earlier email"}, ticket, expect=422)["error"]["message"]
    assert stored(desk, ticket) == before and replies_of(who, ticket) == []
    proof = {"channel": "Email", "at": "1999-01-01T00:00", "reference": "MAIL-1"}
    count = desk.one("SELECT count(*) n FROM tickets")["n"]
    who.refused("/contacts", contact(desk, [(SIZES, "Answered")], channelId="QUE-1", proof=proof), status=422)
    assert desk.one("SELECT count(*) n FROM tickets")["n"] == count


def test_md_04_t02_a_corrected_date_is_saved_once(desk):
    """MD-04-T02 · The corrected reply is one activity with the real time it was logged. An ordinary entry needs no extra reason."""
    who, ticket = new_case(desk)
    desk.at(after(1))
    send(who, "activity", {**update("Customer reply received", "Wrong year"), "at": "1999-01-01T00:00"}, ticket, expect=422)
    body = {"version": page(who, ticket)["version"], **update("Customer reply received", "Thanks for the call"), "at": form_time(.5), "correctedFrom": "1999-01-01T00:00"}
    for _ in range(2):
        who.post(f"/tickets/{ticket}/activity", body, key="one-reply")
    saved = replies_of(who, ticket)
    assert len(saved) == 1 and ms(saved[0]["at"]) == ms(after(.5)) and saved[0]["recordedAt"] == after(1) and saved[0]["correctedFrom"].startswith("1999-01-01") and not saved[0].get("historicalReason")
    send(who, "activity", {**update("Internal note", "Ordinary note"), "at": form_time(1)}, ticket)
    note = replies_of(who, ticket, "Internal note")[-1]
    assert ms(note["at"]) == ms(after(1)) and not note.get("historicalReason") and not note.get("historicalReference")


def test_md_04_t03_a_genuine_earlier_email(desk):
    """MD-04-T03 · Monday's email on a ticket entered on Tuesday keeps both dates, the reason, the reference and who entered it. The case deadlines do not move."""
    who, ticket = new_case(desk)  # the desk clock stands on Tuesday 29 December 2026
    before, due = stored(desk, ticket), page(who, ticket)["tasks"][0]["dueAt"]
    monday = "2026-12-28T10:00"
    earlier = {**update("Customer reply received", "Customer confirmed the model"), "at": monday, "earlier": True, "historicalReason": "Earlier email", "historicalReference": "MAIL-3421"}
    send(who, "activity", earlier, ticket)
    saved = replies_of(who, ticket)
    assert len(saved) == 1 and ms(saved[0]["at"]) == ms("2026-12-28T04:30:00Z") and saved[0]["recordedAt"] == ANCHOR
    assert (saved[0]["historicalReason"], saved[0]["historicalReference"]) == ("Earlier email", "MAIL-3421") and saved[0]["actor"].startswith("Rithika")
    now = stored(desk, ticket)
    assert (now["resolutionDue"], now["received"], now["created"]) == (before["resolutionDue"], before["received"], before["created"]) and page(who, ticket)["tasks"][0]["dueAt"] == due
    assert "already recorded" in send(who, "activity", earlier, ticket, expect=422)["error"]["message"]


def test_md_04_t04_future_and_old_evidence(desk):
    """MD-04-T04 · A reply in the future is refused, and old proof cannot answer a later concern. The later question stays open and the ticket does not close."""
    who, ticket = new_case(desk, channelId="QUE-1")
    assert "up to now" in send(who, "activity", {**update("Customer reply received", "Reply"), "at": form_time(1)}, ticket, expect=422)["error"]["message"]
    desk.at(after(2))
    send(who, "questions", {"questions": [question(desk, child=MODELS, dueAt=form_time(30))]}, ticket)
    later = next(q for q in page(who, ticket)["questions"] if ms(desk.one("SELECT data FROM questions WHERE id=:i", i=q["id"])["data"]["createdAt"]) == ms(after(2)))
    now = who.get("/tasks/" + later["taskId"])
    old = {"version": now["version"], "outcome": "Answered by email", "note": "Answered earlier", "confirmed": True, "contactAt": form_time(0), "reference": "MAIL-OLD"}
    assert "predates" in who.refused(f"/tasks/{later['taskId']}/completion", old, status=422)
    send(who, "follow-ups", {"title": "Contact customer", "ownerId": "U2", "dueAt": form_time(30)}, ticket)
    call_back = next(t["id"] for t in page(who, ticket)["tasks"] if t["step"] == "followup")
    linked = {**update("Customer update sent", "Old proof"), "at": "2026-12-28T10:00", "earlier": True, "historicalReason": "Delayed evidence", "historicalReference": "MAIL-OLD", "taskId": call_back, "confirmed": True}
    assert "cannot complete" in send(who, "activity", linked, ticket, expect=422)["error"]["message"]
    assert task_of(desk, call_back)["status"] == "open"
    assert task_of(desk, later["taskId"])["status"] == "open" and page(who, ticket)["tasks"]
    send(who, "state", {"status": "Resolved", "note": "Done"}, ticket, expect=422)
    assert stored(desk, ticket)["status"] not in ("Resolved", "Closed")


def test_md_04_t05_replayed_messages_and_impossible_times(desk):
    """MD-04-T05 · A replayed message keeps its own identity and is stored once, with when it arrived and when it was entered. Impossible intervals are left blank in the report."""
    who, came = desk.person("U2"), after(-5)
    first, again = arrive(who, 401, "What sizes?", receivedAt=came), None
    desk.at(after(2))
    again = arrive(who, 401, "What sizes?", receivedAt=came)
    ticket = first["ticketId"]
    assert again["duplicate"] and again["ticketId"] == ticket and not again["created"]
    held = desk.one("SELECT data FROM email_messages WHERE message_id='size-401'")["data"]
    assert (held["id"], held["receivedAt"], held["recordedAt"]) == ("size-401", came, ANCHOR)
    lines = [e for e in stored_events(desk, ticket) if e.get("emailMessageId") == "size-401"]
    assert len(lines) == 1 and lines[0]["at"] == came and lines[0]["recordedAt"] == ANCHOR and len(talk(who, ticket)["messages"]) == 1
    report = lambda: next(r for r in rows(fetch(desk, dataset(desk, "Tickets", q=ticket))) if r["ticket_id"] == ticket)  # noqa: E731
    assert report()["entry_lag_minutes"] == "300"
    change(desk, "tickets", ticket, received=after(3), resolvedAt=came, status="Resolved", slaBasis="Customer receipt · 72 hours")  # received after it was entered, resolved before
    assert (report()["entry_lag_minutes"], report()["customer_resolution_minutes"]) == ("", "")


def stored_events(desk, ticket):
    return [r["data"] for r in desk.rows("SELECT data FROM ticket_events WHERE ticket_id=:t ORDER BY seq", t=ticket)]


# ---- MD-05: wrong numbers and callbacks ------------------------------------------------------

def callbacks(desk, call, status="open"):
    return call_tasks(desk, call, step="callback", status=status)


def test_md_05_t01_wrong_number_needs_a_reason(desk):
    """MD-05-T01 · Without a reason the callback stays open. The reasons to choose from are offered, and leaving the form changes nothing.
    On screen: the dialog itself and its Cancel button."""
    who = desk.person("U2")
    call = ring(who)["id"]
    before = look(who, call)
    assert "Confirmed wrong number" in before["reasons"] and "Wrong number" in before["dispositions"]
    assert "reason" in do(who, call, "disposition", {"disposition": "Wrong number", "confirmWrongNumber": True}, expect=422)["error"]["message"]
    do(who, call, "disposition", {**WRONG, "wrongNumberReason": "No answer"}, expect=422)
    do(who, call, "disposition", {**WRONG, "confirmWrongNumber": False}, expect=422)
    assert look(who, call) == before and len(callbacks(desk, call)) == 1


def test_md_05_t02_a_confirmed_wrong_number(desk):
    """MD-05-T02 · A supported reason closes only this call's callback and wrap-up. The reason, the person and the time are in the call history."""
    who = desk.person("U2")
    call, other = ring(who, 1)["id"], ring(who, 2, UNKNOWN)["id"]
    others = call_tasks(desk, other)
    everything = desk.one("SELECT count(*) n FROM tasks WHERE status='open'")["n"]
    do(who, call, "disposition", WRONG)
    assert call_tasks(desk, call, status="open") == [] and len(call_tasks(desk, call)) == 2 and len(callbacks(desk, call, "cancelled")) == 1
    assert call_tasks(desk, other) == others and desk.one("SELECT count(*) n FROM tasks WHERE status='open'")["n"] == everything - 2
    view = look(who, call)
    assert view["disposition"] == "Wrong number" and view["wrongNumber"] == {"reason": "Confirmed wrong number", "actor": "Rithika", "at": ANCHOR} and not view["outstanding"]
    assert [h["wrongNumberReason"] for h in view["history"] if h.get("wrongNumberReason")] == ["Confirmed wrong number"]


def test_md_05_t03_no_answer_keeps_the_callback(desk):
    """MD-05-T03 · No answer leaves the follow-up open and is never counted as a wrong number."""
    who = desk.person("U2")
    first = ring(who)["id"]
    start(who, USA)
    link_call(who, first)
    due = callbacks(desk, first)[0]["dueAt"]
    back = dial(who)["id"]
    do(who, back, "events", {"outcome": "Agent answered"})
    do(who, back, "events", {"outcome": "No answer"})
    do(who, back, "disposition", {"disposition": "No answer"})
    view = look(who, back)
    assert view["disposition"] == "No answer" and view["wrongNumber"] is None and view["outstanding"]
    assert callbacks(desk, first)[0]["dueAt"] == due and look(who, first)["outstanding"] and look(who, first)["wrongNumber"] is None
    dial(who)  # the number was not stopped


def test_md_05_t04_reversing_twice_restores_one_callback(desk):
    """MD-05-T04 · Reversing the wrong number twice leaves exactly one callback, with its original due time and the correction in the history."""
    who = desk.person("U2")
    call = ring(who)["id"]
    was = callbacks(desk, call)[0]
    do(who, call, "disposition", WRONG)
    body = {"version": look(who, call)["version"], "correctionReason": "Verified the customer number"}
    desk.at(after(25))
    desk.person("U3").refused(f"/calls/{call}/correction", body, status=403)
    for _ in range(2):
        who.post(f"/calls/{call}/correction", body)
    now = callbacks(desk, call)
    assert [t["id"] for t in now] == [was["id"]] and now[0]["originalDueAt"] == was["dueAt"] and now[0]["dueAt"] == was["dueAt"]
    assert [h["action"] for h in now[0]["history"]].count("Callback restored") == 1
    view = look(who, call)
    assert view["outstanding"] and view["wrongNumber"]["reason"] == "Confirmed wrong number"
    fixed = [h for h in view["history"] if "Verified the customer number" in (h.get("note") or "")]
    assert len(fixed) == 1 and fixed[0]["actor"] == "Rithika" and fixed[0]["at"] == after(25)


def test_md_05_t05_no_contact_outlasts_the_correction(desk):
    """MD-05-T05 · After the customer asked for no more contact, correcting an old wrong number brings back neither dialling nor a callback. The request itself stays on its own call."""
    who = desk.person("U2")
    wrong, stop = ring(who, 1)["id"], ring(who, 2)["id"]
    do(who, wrong, "disposition", WRONG)
    do(who, stop, "disposition", {"disposition": "No further contact requested", "note": "Email STOP-23"})
    asked = look(who, stop)
    do(who, wrong, "correction", {"correctionReason": "The number is right"})
    assert callbacks(desk, wrong) == [] and callbacks(desk, stop) == []
    start(who, USA)
    assert "no-further-contact" in dial(who, expect=422)["error"]["message"]
    kept = look(who, stop)
    assert kept == asked and (kept["disposition"], kept["note"]) == ("No further contact requested", "Email STOP-23")
    assert "wrong number" in look(who, wrong)["history"][-1]["action"].lower()


# ---- MD-06: possible injuries ----------------------------------------------------------------

def mail(person, n, text, mailbox="uk", thread=None, sender=None, **more):
    return arrive(person, n, text, mailbox, threadId=thread or f"thread-{n}", subject="My tap", **{"from": sender or f"trial{n}@example.com"}, **more)


def classified(desk, person, ticket):
    start(person, ticket)
    send(person, "questions", {"questions": [question(desk)]}, ticket)
    read_mail(person, ticket)


def manager_decides(desk, ticket, message, person="U5", route="message-decisions", expect=200, **more):
    return send(desk.person(person), route, {"action": "escalation", "messageId": message, "decision": "Escalation action completed", "reason": "Called the family", "confirmed": True, **more}, ticket, expect=expect)


def finish_questions(person, ticket, how="Answered by email"):
    for q in page(person, ticket)["questions"]:
        if q["waiting"]:
            now = person.get("/tasks/" + q["taskId"])
            person.post(f"/tasks/{q['taskId']}/completion", {"version": now["version"], "outcome": how, "note": "Sent", "confirmed": True})


def test_md_06_t01_injury_reports_go_to_a_person(desk):
    """MD-06-T01 · Each of the three reports is with a manager and a backup at once. No advice is sent, the ticket cannot be finished in the ordinary way and the words stay as written."""
    who = desk.person("U2")
    for n, (text, language, signal) in enumerate([("My child is bleeding after using the tap", "English", "Bleeding"), ("My son burnt his hand", "English", "Burn"), ("Mon enfant saigne", "French", "Bleeding")], 1):
        ticket = mail(who, n, text)["ticketId"]
        [task] = safety_tasks(desk, ticket)
        assert ms(task["dueAt"]) == ms(ANCHOR) and task["status"] == "open" and task["ownerId"] and task["backupId"] and task["ownerId"] != task["backupId"]
        assert (task["safetyReview"]["language"], task["safetyReview"]["signal"]) == (language, signal) and stored(desk, ticket)["priority"] == "High"
        message = talk(who, ticket)["messages"][0]
        assert message["text"] == text and message["risk"]["kind"] == "Safety" and not message["risk"]["reviewedBy"]
        classified(desk, who, ticket)
        draft = who.post(f"/tickets/{ticket}/ai-drafts", {"version": who.get(f"/tickets/{ticket}/ai-drafts")["version"], "language": "English"})
        view = who.get("/ai-drafts/" + draft["id"])
        who.refused(f"/ai-drafts/{draft['id']}/review", {"version": view["ticketVersion"], "draftVersion": view["version"], "action": "approve", "text": "Routine reply", "reason": ""}, status=422)
        assert "manager" in reply(who, ticket, expect=422)["error"]["message"].lower()
        send(who, "state", {"status": "Resolved", "note": "Done"}, ticket, expect=422)
        now = who.get("/tasks/" + task["id"])
        who.refused(f"/tasks/{task['id']}/completion", {"version": now["version"], "outcome": "Issue reviewed", "note": "Close", "confirmed": True})
        assert talk(who, ticket)["messages"][0]["text"] == text and safety_tasks(desk, ticket)[0]["status"] == "open"
    assert not desk.rows("SELECT 1 FROM outbound_messages")


def test_md_06_t02_a_burnt_out_indicator_is_not_an_injury(desk):
    """MD-06-T02 · A burnt-out indicator is not taken for an injury, and a person can still raise it as one."""
    who = desk.person("U2")
    ticket = mail(who, 1, "The dispenser indicator burnt out")["ticketId"]
    assert safety_tasks(desk, ticket) == [] and not talk(who, ticket)["messages"][0].get("risk") and page(who, ticket)["triage"] == []
    typed = who.post("/contacts", contact(desk, description="The dispenser indicator burnt out"))
    assert not typed["held"] and safety_tasks(desk, typed["id"]) == []
    start(who, ticket)
    send(who, "message-decisions", {"action": "flag", "messageId": "size-1", "kind": "Safety", "reason": "The customer sounded hurt"}, ticket)
    [task] = safety_tasks(desk, ticket)
    assert task["ownerId"] and task["backupId"] and page(who, ticket)["triage"][0]["kind"] == "Safety"


def test_md_06_t03_french_report_in_a_paused_market(desk):
    """MD-06-T03 · In a paused market the French report goes at once to the chosen lead and backup. The same provider event again adds nothing."""
    boss, who = desk.person("U1"), desk.person("U2")
    now = next(c for c in boss.get("/masters/countries")["rows"] if c["name"] == "France")
    boss.call("PUT", "/masters/countries/COUNTRY-V7-2/route", {"leadId": "U5", "backupId": "U1", "shift": "Weekdays 09:00 to 18:00 IST", "revision": now["revision"]}, expect=200)
    assert desk.one("SELECT data->>'active' a FROM masters WHERE id='COUNTRY-V7-2'")["a"] == "false"
    first = mail(who, 1, "Mon enfant saigne", "fr")
    ticket = first["ticketId"]
    [task] = safety_tasks(desk, ticket)
    assert (task["ownerId"], task["backupId"], task["dueAt"]) == ("U5", "U1", ANCHOR) and task["safetyReview"]["language"] == "French"
    count = lambda: desk.one("SELECT (SELECT count(*) FROM tasks) k,(SELECT count(*) FROM tickets) t,(SELECT count(*) FROM email_messages) m,(SELECT count(*) FROM ticket_events) e")  # noqa: E731
    before = count()
    again = mail(who, 1, "Mon enfant saigne", "fr")
    assert again["duplicate"] and again["ticketId"] == ticket and count() == before and len(safety_tasks(desk, ticket)) == 1
    assert manager_decides(desk, ticket, "size-1", "U4", expect=None)["error"]


def test_md_06_t04_a_later_injury_reopens_the_case(desk):
    """MD-06-T04 · An injury in a later reply or a call note opens the case again and stops closure. The answer already given keeps its evidence."""
    who = desk.person("U2")
    ticket = mail(who, 1, "What sizes do you have?")["ticketId"]
    classified(desk, who, ticket)
    outcome(who, reply(who, ticket, "24 cm wide")["replyId"])
    finish_questions(who, ticket)
    send(who, "state", {"status": "Resolved", "note": "Answered"}, ticket)
    answered = desk.one("SELECT data FROM questions WHERE ticket_id=:t", t=ticket)["data"]
    told = next(m for m in talk(who, ticket)["messages"] if m["id"] == "size-1")["outcome"]
    desk.at(after(1))
    assert mail(who, 2, "He scalded his hand", thread="thread-1", sender="trial1@example.com")["ticketId"] == ticket
    assert stored(desk, ticket)["status"] == "Open" and stored(desk, ticket)["previousResolutions"] and len(safety_tasks(desk, ticket)) == 1
    start(who, ticket)
    assert send(who, "state", {"status": "Resolved", "note": "Done"}, ticket, expect=422)["error"]["message"]
    assert desk.one("SELECT data FROM questions WHERE ticket_id=:t", t=ticket)["data"] == answered and answered["status"] == "Answered"
    assert next(m for m in talk(who, ticket)["messages"] if m["id"] == "size-1")["outcome"] == told
    start(who, USA)
    call = dial(who)["id"]
    talked(who, call)
    do(who, call, "disposition", {"disposition": "Question answered", "note": "My son burnt his hand"})
    [task] = safety_tasks(desk, USA)
    assert look(who, call)["safetyReviewTaskId"] == task["id"] and task["safetyReview"]["signal"] == "Burn"
    send(who, "state", {"status": "Resolved", "note": "Done"}, USA, expect=422)


def test_md_06_t05_closure_needs_what_the_customer_was_told(desk):
    """MD-06-T05 · A manager's decision alone does not allow closure. With a dated customer outcome the case closes, and the safety summary counts the incident once."""
    who, head = desk.person("U2"), desk.person("U5")
    ticket = mail(who, 1, "My son burnt his hand")["ticketId"]
    mail(who, 1, "My son burnt his hand")
    classified(desk, who, ticket)
    summary = lambda: head.get("/insights/tickets", **{"from": "2026-12-29", "to": "2026-12-29"})["safety"]  # noqa: E731
    count = lambda key: sum(r[key] for r in summary())  # noqa: E731
    assert (count("cases"), count("open")) == (1, 1)
    desk.at(after(.5))
    manager_decides(desk, ticket, "size-1")
    assert "outcome" in page(who, ticket)["triage"][0]["status"].lower()
    send(who, "state", {"status": "Resolved", "note": "Done"}, ticket, expect=422)
    assert (count("cases"), count("awaitingOutcome")) == (1, 1)
    desk.at(after(1))
    send(who, "message-decisions", {"action": "outside", "messageId": "size-1", "channel": "Phone", "contactAt": form_time(1), "reference": "CALL-123", "confirmed": True}, ticket)
    send(who, "state", {"status": "Resolved", "note": "Done"}, ticket, expect=422)  # the question is still open
    finish_questions(who, ticket, "Answered by phone")
    send(who, "state", {"status": "Resolved", "note": "Family told"}, ticket)
    send(head, "state", {"status": "Closed", "note": "Checked", "confirmed": True, "takeClosure": True}, ticket)
    assert stored(desk, ticket)["status"] == "Closed"
    assert (count("cases"), count("completed"), count("open"), count("awaitingOutcome")) == (1, 1, 0, 0)
    review = safety_tasks(desk, ticket)[0]["safetyReview"]
    assert review["reviewedBy"] == "U5" and review["customerOutcome"]["actorId"] == "U2" and review["customerOutcome"]["reference"] == "CALL-123"

