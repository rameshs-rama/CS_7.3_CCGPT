"""Decision tests MD-07 to MD-12 (acceptance/Decision-tests.csv), one test for each case, on the real server."""
import json

from sqlalchemy import text as sql

from phoenix.domain import disputes
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_accept_decisions_a import classified, finish_questions, form_time, mail, manager_decides, purchase, set_user, task_of
from test_m02_email import arrive, outcome, reply
from test_m04_customers import HOUSE, NOAH, UK, approve, form as correction
from test_m05_new_query import MODELS, SIZES, body as contact
from test_m06_tickets import page, send, start, stored, update as note
from test_m07_requests import change, decide as decide_request, exception, record, together
from test_m09_logistics import ask as ask_refund, pay, refund, rule, source, update as dispute_update, verified
from test_m11_knowledge import decide as decide_draft, enquiry, generate, use
from test_m13_ai_insights import look as ai_look
from test_m14_exports import CHANGED, DATASETS, DENIED, dataset, fetch, history, make, rows

DUAL = "I opened a chargeback. Is the leaking unit safe to use?"
WEEK = {"from": "2026-12-17", "to": "2026-12-23"}
FRENCH = "CUS-EMAIL-4"


def after(hours, start=ANCHOR):
    return from_ms(ms(start) + round(hours * 3600000))


def tasks(desk, ticket, status="open"):
    return {r["data"]["step"]: r["data"] for r in desk.rows("SELECT data FROM tasks WHERE ticket_id=:t AND status=:s ORDER BY seq", t=ticket, s=status)}


def money(desk):
    return desk.one("SELECT (SELECT count(*) FROM refunds) refunds,(SELECT count(*) FROM payment_attempts) paid,(SELECT count(*) FROM disputes) disputes")


# ---- MD-07: a message about both safety and a payment dispute ---------------------------------

def dual(desk, n=1, **more):
    ticket = mail(desk.person("U2"), n, DUAL, **more)["ticketId"]
    return ticket, tasks(desk, ticket)["verify-payment"]["id"]


def told_customer(desk, ticket, message, hours=0):
    return send(desk.person("U2"), "message-decisions", {"action": "outside", "messageId": message, "channel": "Phone", "contactAt": form_time(hours), "reference": "CALL-123", "confirmed": True}, ticket)


def resolve(desk, ticket, expect=200):
    return send(desk.person("U2"), "state", {"status": "Resolved", "note": "All outcomes confirmed", "confirmed": True}, ticket, expect=expect)


def close(desk, ticket):
    resolve(desk, ticket)
    send(desk.person("U2"), "state", {"status": "Closed", "note": "All notices sent", "confirmed": True}, ticket)
    assert stored(desk, ticket)["status"] == "Closed" and not tasks(desk, ticket)


def test_md_07_t01_two_teams_one_ticket(desk):
    """MD-07-T01 · One ticket carries a Safety task and a Finance task with different owners and their own deadlines. The provider deadline is still to be checked and nothing is refunded."""
    before, count = money(desk), desk.one("SELECT count(*) n FROM tickets")["n"]
    ticket, _ = dual(desk)
    assert desk.one("SELECT count(*) n FROM tickets")["n"] == count + 1
    held = tasks(desk, ticket)
    safety, finance = held["email-escalation"], held["verify-payment"]
    assert safety["id"] != finance["id"] and safety["ownerId"] == "U4" and finance["ownerId"] == "U7"
    assert ms(safety["dueAt"]) == ms(ANCHOR) and ms(finance["dueAt"]) == ms(after(1)) == ms(finance["paymentReview"]["nextCheck"])
    assert finance["paymentReview"]["providerDeadline"] is None and finance["paymentReview"]["status"] == "Verify payment"
    assert {x["kind"] for x in page(desk.person("U2"), ticket)["triage"]} == {"Safety", "Finance"}
    assert money(desk) == before


def test_md_07_t02_either_team_may_finish_first(desk):
    """MD-07-T02 · Safety first or Finance first: the other task stays open and blocks closure, and both can be finished independently."""
    who = desk.person("U2")
    for n, safety_first in enumerate((True, False), 1):
        ticket, check = dual(desk, n)
        classified(desk, who, ticket)

        def safety(ticket=ticket, n=n):
            manager_decides(desk, ticket, f"size-{n}")
            told_customer(desk, ticket, f"size-{n}")
            finish_questions(who, ticket, "Answered by phone")

        def finance(check=check):
            verified(desk, check, "No dispute found")
        first, second = (safety, finance) if safety_first else (finance, safety)
        first()
        left = tasks(desk, ticket)
        assert ("verify-payment" in left) is safety_first and ("email-escalation" in left) is not safety_first
        reason = resolve(desk, ticket, expect=422)["error"]["message"]
        assert "Finance" in reason if safety_first else "manager" in reason or "question" in reason, reason
        second()
        close(desk, ticket)


def test_md_07_t03_no_dispute_at_the_provider(desk):
    """MD-07-T03 · Finance records its evidence and clears only this ticket's payment hold. No dispute is made up and no refund is paid by it."""
    before = money(desk)
    ticket, check = dual(desk, 1)
    other, other_check = dual(desk, 2, mailbox="us")
    assert other_check != check
    for poor in ({"proof": " "}, {"confirmed": False}):
        verified(desk, check, "No dispute found", expect=422, **poor)
    verified(desk, check, "No dispute found", person="U2", expect=403)
    assert verified(desk, check, "No dispute found", proof="Provider statement 76")["disputeId"] is None
    done = task_of(desk, check)
    assert done["status"] == "completed" and done["paymentReview"]["proof"] == "Provider statement 76" and done["paymentReview"]["verifiedBy"] == "U7"
    assert money(desk) == before
    assert task_of(desk, other_check)["status"] == "open" and "verify-payment" in tasks(desk, other) and "email-escalation" in tasks(desk, ticket)
    classified(desk, desk.person("U2"), ticket)
    left = resolve(desk, ticket, expect=422)["error"]["message"]
    assert "dispute" not in left.lower() and "finance" not in left.lower(), left


def test_md_07_t04_replays_change_nothing(desk):
    """MD-07-T04 · The same event, or the same payment on another ticket, never makes a second review. The confirmed submission date and the provider deadline stay as first recorded."""
    ticket, check = dual(desk, 1)
    change(desk, "tickets", ticket, order="#MD-ORDER")
    before = desk.one("SELECT (SELECT count(*) FROM tasks) k,(SELECT count(*) FROM email_messages) m,(SELECT count(*) FROM tickets) t")
    assert mail(desk.person("U2"), 1, DUAL)["duplicate"]
    assert desk.one("SELECT (SELECT count(*) FROM tasks) k,(SELECT count(*) FROM email_messages) m,(SELECT count(*) FROM tickets) t") == before
    second = mail(desk.person("U2"), 2, "An order question", sender="trial1@example.com")["ticketId"]
    change(desk, "tickets", second, order="md-order")
    mail(desk.person("U2"), 3, DUAL, thread="thread-2", sender="trial1@example.com")
    assert len(desk.rows("SELECT 1 FROM tasks WHERE step='verify-payment'")) == 1 and set(task_of(desk, check)["paymentReview"]["ticketIds"]) == {ticket, second}
    d = verified(desk, check, "Register confirmed dispute", amount=200, paymentReference="PAY-UK-88", externalReference="DISP-21")["disputeId"]
    held = lambda: desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"]  # noqa: E731
    deadline = held()["providerDeadline"]
    dispute_update(desk, d, disputes.SUBMITTED, eventId="REC-1")
    sent = held()
    desk.at(after(1))
    dispute_update(desk, d, disputes.SUBMITTED, eventId="REC-1", nextCheck=form_time(30))
    assert held()["submittedAt"] == sent["submittedAt"] == ANCHOR and held()["submissionIds"] == ["REC-1"] and held()["providerDeadline"] == deadline and ms(deadline) == ms(after(100))
    assert len(desk.rows("SELECT 1 FROM disputes WHERE data->>'externalReference'='DISP-21'")) == 1


def test_md_07_t05_a_bank_credit_is_not_paid_again(desk):
    """MD-07-T05 · The £200 the bank already gave back cannot be refunded again on a related ticket. The reconciled payment and the customer notice are on record, and the case closes only when every outcome is in."""
    who, vijay = desk.person("U2"), desk.person("U7")
    ticket, check = dual(desk, 1)
    change(desk, "tickets", ticket, order="TEST-UK-200")
    classified(desk, who, ticket)
    related = mail(who, 2, "Please check my order", sender="trial1@example.com")["ticketId"]
    change(desk, "tickets", related, order="#test-uk-200")
    classified(desk, who, related)
    r = ask_refund(desk, related, 200, person="U2")["id"]
    source(desk, r, 200)
    rule(desk, r)
    assert "Finance must verify" in pay(desk, r, 200, "PAY-2", expect=422)["error"]["message"]
    d = verified(desk, check, "Register confirmed dispute", amount=200, paymentReference="PAY-UK-88", externalReference="DISP-21")["disputeId"]
    assert "Finance must reconcile" in pay(desk, r, 200, "PAY-2", expect=422)["error"]["message"]
    manager_decides(desk, ticket, "size-1")
    told_customer(desk, ticket, "size-1")
    finish_questions(who, ticket, "Answered by phone")
    dispute_update(desk, d, disputes.CLOSED, settlement="Customer credited", bankCredit=200, currency="GBP", capturedAmount=200)
    assert "bank credit" in pay(desk, r, 200, "PAY-2", expect=422)["error"]["message"].lower() and not refund(desk, r).get("attempts")
    reason = resolve(desk, ticket, expect=422)["error"]["message"]
    assert "customer update" in reason.lower(), reason
    notice = page(who, ticket)["noticeTasks"]
    assert len(notice) == 1
    send(who, "activity", {**note("Customer update sent", "Told the customer about the £200"), "taskId": notice[0]["id"], "confirmed": True}, ticket)
    shown = vijay.get("/refunds/" + r + "/forms/credit")
    vijay.post(f"/refunds/{r}/bank-credits", {"version": shown["version"], "disputeId": d, "amount": 200, "proof": "Checked bank confirmation"})
    assert "exceeds" in pay(desk, r, 200, "PAY-2", expect=422)["error"]["message"]
    paid = desk.rows("SELECT data FROM payment_attempts WHERE refund_id=:r", r=r)
    assert refund(desk, r)["paid"] == 200 and len(paid) == 1 and paid[0]["data"]["creditDisputeId"] == d
    kept = desk.one("SELECT data FROM disputes WHERE id=:i", i=d)["data"]
    assert (kept["bankCredit"], kept["paymentReference"], kept["settlement"], kept["customerNotice"]["actorId"]) == (200, "PAY-UK-88", "Customer credited", "U2")
    assert any("200" in str(x.get("progress")) and "Customer informed" in str(x.get("progress")) for x in page(who, ticket)["triage"])
    close(desk, ticket)


# ---- MD-08: the file is the report on screen -------------------------------------------------

def activity(desk):
    """One UK draft copied to the reply box, nothing sent."""
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    decide_draft(p, draft)
    use(p, draft)
    return ticket


def ai_file(desk, seen, store, expect=200, who="U5", **dates):
    return make(desk, "ai-activity", who, body={"start": dates.get("start", ""), "end": dates.get("end", ""), "store": store, "snapshot": seen["snapshot"]}, expect=expect)


def test_md_08_t01_the_new_market_or_nothing(desk):
    """MD-08-T01 · With UK results reviewed, a download for France is refused. Once the report is read again its scope, figures and file are all France.
    On screen: the button stays off while the report refreshes."""
    activity(desk)
    p, french = enquiry(desk, n=2, mailbox="fr", threadId="thread-fr", **{"from": "claire@example.com"})
    generate(p, french)
    british = ai_look(desk, store="uk")
    assert british["scope"] == "Phoenix UK" and british["metrics"]["usedInReply"] == 1
    assert "Review the updated report" in ai_file(desk, british, "fr", expect=409)
    assert not history(desk, "Created")
    now = ai_look(desk, store="fr")
    made = ai_file(desk, now, "fr")
    lines = rows(fetch(desk, made, "U5"))
    assert now["scope"] == "Phoenix France" and now["metrics"]["generated"] == 1 and now["metrics"]["usedInReply"] == 0
    assert made["criteria"].startswith("Phoenix France") and len(lines) == made["rows"] == now["total"] and {r["store"] for r in lines} == {"fr"} and {r["ticket"] for r in lines} == {french}


def test_md_08_t02_a_slow_older_answer(desk):
    """MD-08-T02 · Every answer names the market it was worked out for, also when both are asked together, and the older France answer cannot be used to download the UK result.
    On screen: the page keeps the latest choice when an older answer arrives late."""
    ticket = activity(desk)
    asked = {"fr": desk.person("U5", fresh=True), "uk": desk.person("U5", fresh=True)}
    for _ in range(3):
        found = dict(together(*[lambda s=s, p=p: (s, p.get("/ai-insights", store=s)) for s, p in asked.items()]))
        assert {s: (r["storeId"], r["scope"], r["total"] > 0) for s, r in found.items()} == {"fr": ("fr", "Phoenix France", False), "uk": ("uk", "Phoenix UK", True)}
    ai_file(desk, found["fr"], "uk", expect=409)
    made = ai_file(desk, found["uk"], "uk")
    assert made["criteria"].startswith("Phoenix UK") and {(r["store"], r["ticket"]) for r in rows(fetch(desk, made, "U5"))} == {("uk", ticket)}


def test_md_08_t03_dates_not_applied_or_reversed(desk):
    """MD-08-T03 · Dates that were changed but not applied, or run backwards, give no file. A valid applied range does.
    On screen: Download is off until Apply is pressed."""
    activity(desk)
    seen = ai_look(desk)
    ai_file(desk, seen, "all", expect=409, start="2026-12-21")
    desk.person("U5").call("GET", "/ai-insights", expect=422, **{"from": "2026-12-21", "to": "2026-12-20"})
    ai_file(desk, seen, "all", expect=422, start="2026-12-21", end="2026-12-20")
    for path in ("insights/tickets", "insights/questions/questions"):
        make(desk, path, "U5", expect=422, **{"from": "2026-12-21", "to": "2026-12-20"})
    assert not history(desk, "Created")
    applied = {"start": "2026-12-21", "end": "2026-12-29"}
    made = ai_file(desk, ai_look(desk, **{"from": applied["start"], "to": applied["end"]}), "all", **applied)
    assert "2026-12-21" in made["criteria"] and "2026-12-29" in made["criteria"] and made["rows"] == seen["total"]


def test_md_08_t04_failed_or_empty_refresh(desk):
    """MD-08-T04 · A refresh that fails answers with an error and no figures, and an empty selection says so. Neither lets the earlier rows be downloaded as the new selection.
    On screen: the wording of the failure and of the empty report."""
    activity(desk)
    seen, boss = ai_look(desk, store="uk"), desk.person("U1")
    empty = ai_look(desk, store="fr")
    assert (empty["total"], empty["rows"], empty["scope"]) == (0, [], "Phoenix France")
    assert "no matching rows" in ai_file(desk, empty, "fr", expect=422).lower()
    ai_file(desk, seen, "fr", expect=409)
    role = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == "head")
    boss.call("PUT", "/admin/roles/head", {"name": role["name"], "grants": [g for g in role["grants"] if g != "aiInsights"], "revision": desk.version("roles", "head")}, expect=200)
    failed = desk.person("U5", fresh=True).call("GET", "/ai-insights", expect=403, store="uk").json()
    assert failed["error"]["message"] and "rows" not in failed
    ai_file(desk, seen, "uk", expect=403)
    assert not history(desk, "Created")


def test_md_08_t05_used_is_not_sent(desk):
    """MD-08-T05 · A draft copied to the reply box counts as one use and no sent reply. The file holds the same rows and scope as the report."""
    ticket = activity(desk)
    seen = ai_look(desk, store="uk")
    assert seen["metrics"]["usedInReply"] == 1 and (seen["outbound"]["queued"], seen["outbound"]["accepted"]) == (0, 0)
    assert not desk.rows("SELECT 1 FROM outbound_messages")
    made = ai_file(desk, seen, "uk")
    lines = rows(fetch(desk, made, "U5"))
    assert sorted((r["time"], r["action"]) for r in lines) == sorted((r["at"], r["type"]) for r in seen["rows"]) and len(lines) == seen["total"] and {r["ticket"] for r in lines} == {ticket}
    assert len([r for r in lines if r["action"] == "Draft used in reply"]) == 1 and made["criteria"].startswith(seen["scope"])
    full = rows(fetch(desk, make(desk, "ai-activity", "U1", body={"start": "", "end": "", "store": "uk", "snapshot": ai_look(desk, "U1", store="uk")["snapshot"]})))
    assert not any(r.get("sent_by_id") for r in full)


# ---- MD-09: dates and filters between reports ------------------------------------------------

def record_at(desk, when, questions=((SIZES, "Answered"),), customer=FRENCH, **more):
    """A contact entered at one moment. The seed holds no French ticket before 29 December."""
    desk.at(when)
    received = form_time(0, when)
    made = desk.person("U2").post("/contacts", contact(desk, list(questions), customer=customer, received=received, **more))
    return made["id"]


def report(desk, name="questions", who="U5", expect=200, **params):
    return desk.person(who).get("/insights/" + name, expect=expect, **params)


def test_md_09_t01_the_chosen_week_reaches_questions(desk):
    """MD-09-T01 · 17 to 23 December chosen on the ticket report is what the Questions report and its files use, not a default period.
    On screen: the link that carries the dates from the ranking."""
    inside = record_at(desk, "2026-12-20T06:00:00.000Z")
    outside = record_at(desk, "2026-11-28T06:00:00.000Z")
    desk.at("2026-12-24T10:00:00.000Z")
    ticket_view = report(desk, "tickets", **WEEK)
    assert (ticket_view["period"]["from"], ticket_view["period"]["to"], ticket_view["period"]["days"], ticket_view["period"]["partial"]) == ("2026-12-17", "2026-12-23", 7, False)
    carried = {k: ticket_view["period"][k] for k in ("from", "to")}
    view = report(desk, country="France", **carried)
    assert (view["period"]["from"], view["period"]["to"], view["period"]["days"]) == ("2026-12-17", "2026-12-23", 7) and view["metrics"]["questions"] == 1
    assert [r["ticketId"] for r in view["selection"]["rows"]] == [inside]
    assert {r["ticketId"] for r in report(desk, country="France")["selection"]["rows"]} == {inside, outside}  # its own default is wider
    made = make(desk, "insights/questions/questions", "U5", country="France", **carried)
    assert "2026-12-17 to 2026-12-23" in made["criteria"] and [r["ticket_id"] for r in rows(fetch(desk, made, "U5"))] == [inside]


def test_md_09_t02_filters_travel_and_orphans_are_named(desk):
    """MD-09-T02 · Country, product, channel and query type are applied alike in both reports. A child choice that no longer belongs to its parent is cleared and said to be cleared."""
    record_at(desk, "2026-12-20T06:00:00.000Z", productId="SKU-1")
    record_at(desk, "2026-12-20T07:00:00.000Z", productId="SKU-2")
    desk.at("2026-12-24T10:00:00.000Z")
    shared = {**WEEK, "country": "France", "productId": "SKU-1", "channel": "Call", "queryTypeId": "QUE-2"}
    for name in ("tickets", "questions", "tickets"):
        view = report(desk, name, **shared)
        assert {k: view["filters"].get(k) for k in shared} == shared and not view["notice"] and view["metrics"]["tickets"] == 1, name
    for name in ("tickets", "questions"):
        view = report(desk, name, **{**shared, "parentId": "MAIN-7", "childId": "CAT-1"})  # Tap leakage belongs to another parent
        assert "cleared" in view["notice"].lower() and not view["filters"].get("childId") and view["filters"]["country"] == "France"
        fits = report(desk, name, **{**shared, "parentId": "MAIN-7", "childId": SIZES})
        assert not fits["notice"] and fits["filters"]["childId"] == SIZES and fits["metrics"]["tickets"] == 1


def test_md_09_t03_each_report_has_its_own_default(desk):
    """MD-09-T03 · Opened directly or after Reset, tickets show the last 30 complete days and questions the 30 days up to today, with their dates, and today is marked as a partial day.
    On screen: the Reset button and the partial-day wording."""
    desk.at("2026-12-24T10:00:00.000Z")
    for _ in range(2):  # after a chosen week, no dates again means the defaults again
        tickets, asked = report(desk, "tickets")["period"], report(desk)["period"]
        assert (tickets["from"], tickets["to"], tickets["days"], tickets["partial"]) == ("2026-11-24", "2026-12-23", 30, False)
        assert (asked["from"], asked["to"], asked["days"], asked["partial"], asked["today"]) == ("2026-11-25", "2026-12-24", 30, True, "2026-12-24")
        report(desk, "tickets", **WEEK)
        report(desk, **WEEK)


def test_md_09_t04_questions_per_ticket_of_one_group(desk):
    """MD-09-T04 · 100 tickets of the period with 180 questions of the same period give 1.8, whatever 750 questions an older ticket received."""
    old = record_at(desk, "2026-10-10T10:00:00.000Z")
    for n in range(100):
        record_at(desk, after(n / 10, "2026-12-18T04:00:00.000Z"), ((SIZES, "Answered"), (MODELS, "Answered")) if n < 80 else ((SIZES, "Answered"),))
    held = desk.one("SELECT data FROM questions WHERE ticket_id=:t", t=old)["data"]
    with desk.engine.begin() as conn:
        conn.execute(sql("INSERT INTO questions(id,ticket_id,data) SELECT CAST(:t AS text)||'-X'||n,:t,CAST(:d AS jsonb)||jsonb_build_object('id',CAST(:t AS text)||'-X'||n,'createdAt','2026-12-20T06:00:00.000Z') FROM generate_series(1,750) n"), {"t": old, "d": json.dumps(held)})
    desk.at("2026-12-24T10:00:00.000Z")
    view = report(desk, country="France", **WEEK)
    assert view["cohort"] == {"tickets": 100, "questions": 180, "perTicket": 1.8} and view["metrics"]["questions"] == 930
    assert report(desk, "tickets", country="France", **WEEK)["metrics"]["tickets"] == 100


def test_md_09_t05_indian_midnight_and_the_week_before(desk):
    """MD-09-T05 · 17 to 23 December runs from midnight to the next midnight in India, is compared with 10 to 16 December, and the files use the same dates, unit and time basis."""
    edge = {"2026-12-16T18:29:59.000Z": "before", "2026-12-16T18:30:00.000Z": "in", "2026-12-23T18:29:59.000Z": "in", "2026-12-23T18:30:00.000Z": "after", "2026-12-09T18:30:00.000Z": "before", "2026-12-09T18:29:59.000Z": "older"}
    found = {}
    for when, where in edge.items():
        found.setdefault(where, set()).add(record_at(desk, when))
    desk.at("2026-12-24T10:00:00.000Z")
    for name, unit in (("tickets", "tickets"), ("questions", "questions")):
        view = report(desk, name, country="France", **WEEK)
        assert (view["period"]["previousFrom"], view["period"]["previousTo"], view["period"]["days"]) == ("2026-12-10", "2026-12-16", 7)
        assert view["metrics"][unit] == 2 and (view["previous"][unit] if isinstance(view["previous"], dict) else view["previous"]) == 2, name
    cohort = make(desk, "insights/tickets", "U1", country="France", **WEEK)
    lines = rows(fetch(desk, cohort))
    assert {r["ticket_id"] for r in lines} == found["in"] and cohort["rows"] == 2 and {r["time_basis"] for r in lines} == {"Ticket created · IST"} and "2026-12-17 to 2026-12-23 IST" in cohort["criteria"]
    asked = make(desk, "insights/questions/questions", "U1", country="France", **WEEK)
    lines = rows(fetch(desk, asked))
    assert {r["ticket_id"] for r in lines} == found["in"] and "2026-12-17 to 2026-12-23" in asked["criteria"] and "IST" in asked["criteria"]
    total = rows(fetch(desk, make(desk, "insights/questions/summary", "U1", country="France", **WEEK)))[0]
    assert (total["from_ist"], total["to_ist"], total["questions"]) == ("2026-12-17", "2026-12-23", "2")


# ---- MD-10: one ticket number means one ticket -----------------------------------------------

def linked_pair(desk):
    """DEMO-1001 and DEMO-1002 from one call, one question each."""
    who = desk.person("U2")
    first = who.post("/contacts", contact(desk, [(SIZES, "Answered")]))["id"]
    start(who, first)
    other = who.post("/contacts", contact(desk, [(MODELS, "Answered")], relatedId=first, relatedVersion=stored(desk, first)["version"]))["id"]
    assert (first, other) == ("DEMO-1001", "DEMO-1002") and stored(desk, other)["contactId"] == stored(desk, first)["contactId"] and other in stored(desk, first)["relatedTicketIds"]
    return first, other


def numbers(view):
    return tuple(view["metrics"][k] for k in ("questions", "tickets", "contacts"))


def test_md_10_t01_an_exact_number(desk):
    """MD-10-T01 · DEMO-1001 finds its one question. The file names the same ticket and the same scope."""
    linked_pair(desk)
    view = report(desk, q="DEMO-1001")
    assert numbers(view) == (1, 1, 1) and view["search"] == "exact_ticket" and [r["ticketId"] for r in view["selection"]["rows"]] == ["DEMO-1001"]
    for made in (make(desk, "insights/questions/questions", "U5", q="DEMO-1001"), dataset(desk, "Questions", "U5", q="DEMO-1001")):
        [line] = rows(fetch(desk, made, "U5"))
        assert line["ticket_id"] == "DEMO-1001" and line["question_scope"] == "exact_ticket" and "Exact ticket only" in made["criteria"] and "Exact ticket only" in line["report_scope"]


def test_md_10_t02_with_linked_tickets(desk):
    """MD-10-T02 · With linked tickets included there are two questions on two tickets from one contact, and both the report and the file say so."""
    linked_pair(desk)
    view = report(desk, q="DEMO-1001", linked=True)
    assert numbers(view) == (2, 2, 1) and view["search"] == "ticket_with_linked"
    for made in (make(desk, "insights/questions/questions", "U5", q="DEMO-1001", linked=True), dataset(desk, "Questions", "U5", q="DEMO-1001", linked=True)):
        lines = rows(fetch(desk, made, "U5"))
        assert {r["ticket_id"] for r in lines} == {"DEMO-1001", "DEMO-1002"} and len({r["contact_id"] for r in lines}) == 1 and {r["question_scope"] for r in lines} == {"ticket_with_linked"}
        assert "linked tickets" in made["criteria"].lower() and all("linked tickets" in r["report_scope"].lower() for r in lines) and "2 tickets · 1 conversations" in made["note"]


def test_md_10_t03_an_earlier_wide_search_changes_nothing(desk):
    """MD-10-T03 · After an expanded search an exact number without the option gives only that ticket, for either number, in the report and in the file.
    On screen: the option is switched off for a new search."""
    linked_pair(desk)
    assert report(desk, q="DEMO-1001", linked=True)["metrics"]["tickets"] == 2
    for ticket in ("DEMO-1001", "DEMO-1002"):
        view = report(desk, q=ticket)
        assert [r["ticketId"] for r in view["selection"]["rows"]] == [ticket] and view["search"] == "exact_ticket"
        assert [r["ticket_id"] for r in rows(fetch(desk, make(desk, "insights/questions/questions", "U5", q=ticket), "U5"))] == [ticket]
        assert [r["ticket_id"] for r in rows(fetch(desk, dataset(desk, "Questions", "U5", q=ticket), "U5"))] == [ticket]


def test_md_10_t04_wider_searches_stay_wide(desk):
    """MD-10-T04 · A customer or part of a number still finds every authorised match and is not treated as one ticket."""
    linked_pair(desk)
    for words in ("DEMO-10", "maya.demo@example.com", "Maya Rao"):
        view = report(desk, q=words)
        assert view["search"] == "search" and not view["exact"] and {"DEMO-1001", "DEMO-1002"} <= {r["ticketId"] for r in view["selection"]["rows"]}, words
        found = desk.person("U5").get("/tickets", q=words)
        assert found["total"] >= 2
    made = dataset(desk, "Questions", "U5", q="maya.demo@example.com")
    assert made["rows"] >= 2 and {r["question_scope"] for r in rows(fetch(desk, made, "U5"))} == {"search"}


def test_md_10_t05_a_linked_ticket_in_another_market(desk):
    """MD-10-T05 · When the linked ticket belongs to a market outside the download grant, preview and file hold only the permitted ticket and no trace of the other."""
    linked_pair(desk)
    change(desk, "tickets", "DEMO-1002", country="United States", customerId="CUS-309", order="US-SECRET-9")
    naveen = desk.person("U4")
    for made in (make(desk, "insights/questions/questions", "U4", q="DEMO-1001", linked=True), dataset(desk, "Questions", "U4", q="DEMO-1001", linked=True)):
        text = fetch(desk, made, "U4").content.decode()
        assert [r["ticket_id"] for r in rows(fetch(desk, made, "U4"))] == ["DEMO-1001"] and made["rows"] == 1 and "United Kingdom" in made["criteria"]
        for hidden in ("DEMO-1002", "CUS-309", "US-SECRET-9", "Zara", "zara.demo", "maya.demo@example.com"):
            assert hidden not in text and hidden not in json.dumps(made), hidden
    assert "No matching rows in your download scope" in dataset(desk, "Questions", "U4", q="DEMO-1002", expect=422)
    assert make(desk, "insights/questions/questions", "U4", q="DEMO-1002", expect=422) == "There are no matching rows to export."
    assert "DEMO-1002" not in json.dumps(naveen.get("/exports"))
    # The other way round: the first ticket of the contact is the restricted one, and its number must not appear as the contact.
    change(desk, "tickets", "DEMO-1002", country="United Kingdom", customerId="CUS-104")
    change(desk, "tickets", "DEMO-1001", country="United States", customerId="CUS-309")
    made = dataset(desk, "Questions", "U4", q="DEMO-1002", linked=True)
    assert made["rows"] == 1 and "DEMO-1001" not in fetch(desk, made, "U4").content.decode()


# ---- MD-11: who may take data away -----------------------------------------------------------

def test_md_11_t01_shared_view_is_not_a_download(desk):
    """MD-11-T01 · Naveen can open the US ticket DEMO-309 but cannot download it from All Tickets or from Exports. The UK file is allowed and labelled as such."""
    naveen = desk.person("U4")
    assert page(naveen, "DEMO-309")["customer"]["name"] == "Zara Ali" and [r["id"] for r in naveen.get("/tickets", q="DEMO-309")["rows"]] == ["DEMO-309"]
    for refused in (make(desk, "tickets", "U4", q="DEMO-309", expect=422), dataset(desk, "Tickets", "U4", q="DEMO-309", expect=422), make(desk, "tickets", "U4", country="United States", expect=422)):
        assert refused == "No matching rows in your download scope · United Kingdom."
    british = {r["id"] for r in desk.rows("SELECT id FROM tickets WHERE country='United Kingdom' AND NOT is_test")}
    for made in (make(desk, "tickets", "U4"), dataset(desk, "Tickets", "U4")):
        lines = rows(fetch(desk, made, "U4"))
        assert {r["ticket_id"] for r in lines} == british and {r["country"] for r in lines} == {"United Kingdom"} and "United Kingdom · Other markets excluded" in made["criteria"] and "DEMO-309" not in made["preview"]


def test_md_11_t02_no_files_for_cs_or_the_developer(desk):
    """MD-11-T02 · A CS executive and the Developer get no operational file by any route. The Developer page shows totals and no customer details."""
    dates = {"from": "2026-12-01", "to": "2026-12-28"}
    theirs = dataset(desk, "Tickets")
    for who in ("U2", "U-DEVELOPER"):
        for name in DATASETS:
            assert dataset(desk, name, who, expect=403) == DENIED
        for path in ("tickets", "package", "follow-ups", "calls", "insights/tickets", "insights/missed", "insights/questions/questions", "insights/questions/summary", "insights/questions/rankings"):
            make(desk, path, who, expect=403, **(dates if path.startswith("insights") else {}))
        make(desk, "ai-activity", who, body={"start": "", "end": "", "store": "all", "snapshot": "x"}, expect=403)
        desk.person(who).refused("/exports", method="GET", status=403)
        assert fetch(desk, theirs, who, expect=403) == CHANGED
    assert not [r for r in history(desk, "Created") if r["actorId"] != "U1"]
    seen = json.dumps(desk.person("U-DEVELOPER").get("/developer"), ensure_ascii=False)
    for c in desk.rows("SELECT data->>'name' n,data->>'email' e,data->>'phone' p,id FROM customers"):
        assert not any(v and v in seen for v in c.values())
    desk.person("U-DEVELOPER").refused("/tickets/DEMO-309", method="GET", status=403)


def test_md_11_t03_one_report_three_scopes(desk):
    """MD-11-T03 · The same mixed report gives Naveen the UK, Divya all markets with permitted fields, and the Super Admin everything. Only the Super Admin gets the complete JSON. Scope and row count are shown."""
    period = {"from": "2026-12-01", "to": "2026-12-28"}
    expected = {}
    for r in desk.rows("SELECT id,country FROM tickets WHERE NOT is_test AND created >= '2026-11-30T18:30' AND created < '2026-12-28T18:30'"):
        expected.setdefault(r["country"], set()).add(r["id"])
    assert {"United Kingdom", "United States"} <= set(expected)
    columns = {}
    for who, markets, label in (("U4", ["United Kingdom"], "United Kingdom"), ("U5", list(expected), "United States"), ("U1", list(expected), "")):
        made = make(desk, "insights/tickets", who, **period)
        lines = rows(fetch(desk, made, who))
        want = set().union(*(expected[m] for m in markets))
        assert {r["ticket_id"] for r in lines} == want and made["rows"] == len(want) == len(lines) and label in made["criteria"] and "2026-12-01 to 2026-12-28" in made["criteria"]
        columns[who] = set(lines[0])
    personal = {"email", "phone", "customer", "customer_message", "handover_history", "shopify_link_snapshot"}
    assert not personal & (columns["U4"] | columns["U5"]) and personal <= columns["U1"] and columns["U4"] == columns["U5"] < columns["U1"]
    scopes = {who: desk.person(who).get("/exports")["scope"] for who in ("U1", "U4", "U5")}
    assert scopes["U1"] == {"label": "All markets", "full": True} and scopes["U4"] == {"label": "United Kingdom", "full": False} and scopes["U5"]["full"] is False
    for who in ("U4", "U5", "U7"):
        make(desk, "package", who, expect=403)
    assert json.loads(fetch(desk, make(desk, "package")).content)["datasets"]


def test_md_11_t04_a_wider_grant_ends(desk):
    """MD-11-T04 · Only the maker, while the wider grant still stands, can open the file. After it is taken back, and even after it is given again, the old link is refused. Both outcomes are in the history."""
    boss, naveen, path = desk.person("U1"), desk.person("U4"), "/admin/users/U4/download-markets"
    revision = lambda: next(u for u in boss.get("/admin/users")["users"] if u["id"] == "U4")["revision"]  # noqa: E731
    grant = lambda *markets: boss.call("PUT", path, {"markets": list(markets), "revision": revision()}, expect=200)  # noqa: E731
    for other in ("U4", "U5"):
        desk.person(other).refused(path, {"markets": ["United States"], "revision": revision()}, status=403, method="PUT")
    grant("United States")
    made = dataset(desk, "Tickets", "U4", q="DEMO-309")
    assert [r["ticket_id"] for r in rows(fetch(desk, made, "U4"))] == ["DEMO-309"]
    for other in ("U5", "U1"):
        assert fetch(desk, made, other, expect=403) == CHANGED  # a forwarded link
    grant()
    assert fetch(desk, made, "U4", expect=403) == CHANGED and naveen.get("/exports")["files"] == []
    grant("United States")
    assert fetch(desk, made, "U4", expect=403) == CHANGED
    opened = [(r["action"], r["actorId"]) for r in history(desk) if r["action"].endswith("Download")]
    assert opened == [("Download", "U4"), ("Denied Download", "U5"), ("Denied Download", "U1"), ("Denied Download", "U4"), ("Denied Download", "U4")]
    changes = desk.rows("SELECT actor_id,outcome FROM audit_log WHERE action='user.download-markets' AND outcome='committed'")
    assert [c["actor_id"] for c in changes] == ["U1"] * 3


def test_md_11_t05_files_for_one_purpose(desk):
    """MD-11-T05 · Finance, Logistics and the Data Steward get only the fields of their own task, without nested or unrelated details, and nothing at all while the export right is missing."""
    boss = desk.person("U1")
    planted = "SENSITIVE-77"
    hidden = {"reason": {"internal": planted}, "secretNote": planted, "history": [{"note": planted}], "financialReference": planted}
    for table, key in (("refunds", "RF-410"), ("disputes", "DIS-702"), ("returns", "RET-104"), ("customers", UK)):
        change(desk, table, key, **{**hidden, **({"items": [{**i, "bankNote": planted} for i in desk.one("SELECT data FROM returns WHERE id='RET-104'")["data"]["items"]]} if table == "returns" else {})})
    set_user(desk, "U5", roles=["steward"])
    sets = {"U7": {"Tickets", "Refunds", "Disputes"}, "U6": {"Tickets", "Service requests", "Returns", "Return waivers"}, "U5": {"Customers"}}
    for who in ("U6", "U5"):  # the right to export is not theirs yet
        assert {dataset(desk, name, who, expect=403) for name in DATASETS} == {DENIED}
    for role_id in ("logistics", "steward"):
        role = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == role_id)
        boss.call("PUT", "/admin/roles/" + role_id, {"name": role["name"], "grants": [*role["grants"], "export"], "revision": desk.version("roles", role_id)}, expect=200)
    never = {"U7": {"email", "phone", "customer", "customer_message", "subject"}, "U6": {"email", "phone", "customer", "customer_message", "goods", "paid"}, "U5": {"financialReference", "history", "aliases"}}
    wanted = {"U7": ("Refunds", "RF-410", {"goods", "paid", "currency"}), "U6": ("Returns", "RET-104", {"rma", "warehouse", "tracking"}), "U5": ("Customers", UK, {"name", "email", "phone"})}
    for who, allowed in sets.items():
        person = desk.person(who, fresh=True)
        assert set(person.get("/exports")["datasets"]) == allowed
        for name in DATASETS:
            if name not in allowed:
                assert dataset(desk, name, who, expect=403) == DENIED
                continue
            reply_ = person.call("POST", "/exports/datasets", {"dataset": name})
            if reply_.status_code == 422:
                assert name == "Return waivers" and "no matching rows" in reply_.json()["error"]["message"].lower()
                continue
            made, text = reply_.json(), fetch(desk, reply_.json(), who).content.decode()
            lines = rows(fetch(desk, made, who))
            assert planted not in text and planted not in made["preview"] and not never[who] & set(lines[0]), (who, name)
            assert not any("{" in v for r in lines for v in r.values()) and all(k == "related_ticket_ids" for r in lines for k, v in r.items() if v.startswith("[")), (who, name)
        name, key, fields = wanted[who]
        line = next(r for r in rows(fetch(desk, dataset(desk, name, who), who)) if r["id"] == key)
        assert fields <= set(line)
        make(desk, "package", who, expect=403)


# ---- MD-12: protected corrections ------------------------------------------------------------

def customer(desk, key=UK):
    return desk.one("SELECT data FROM customers WHERE id=:i", i=key)["data"]


def propose(person, expect=200, **values):
    made = person.post("/corrections", correction(**values), expect=expect)
    return made["id"] if expect == 200 else made["error"]["message"]


def held(desk, cid):
    return desk.one("SELECT data FROM protected_changes WHERE id=:i", i=cid)["data"]


def test_md_12_t01_no_review_of_ones_own_request(desk):
    """MD-12-T01 · The Super Admin cannot approve the change they asked for, under any role or account. The old address stays in use, and refusal, referral, rejection and the new request are all recorded."""
    boss, old = desk.person("U1"), customer(desk)["email"]
    cid = propose(boss)
    assert boss.get(f"/corrections/{cid}")["own"] and not boss.get(f"/corrections/{cid}")["mayDecide"]
    own = approve(boss, cid)
    assert own.status_code == 403 and "different authorised reviewer" in own.json()["error"]["message"]
    change(desk, "users", "U1", roles=["super", "steward"])
    assert approve(desk.person("U1", fresh=True), cid).status_code == 403
    set_user(desk, "U5", roles=["steward"])
    change(desk, "users", "U1", personId="PERSON-1"), change(desk, "users", "U5", personId="PERSON-1")  # a second account of the same person
    assert approve(desk.person("U5", fresh=True), cid).status_code == 403
    assert held(desk, cid)["status"] == "Pending review" and customer(desk)["email"] == old
    change(desk, "users", "U5", personId="PERSON-3")
    assert approve(desk.person("U5"), cid, result="Reject", note="Evidence does not match").status_code == 200
    assert held(desk, cid)["status"] == "Rejected" and customer(desk)["email"] == old
    again = propose(boss)
    assert again != cid and held(desk, again)["ownerId"] == "U5" and customer(desk)["email"] == old
    told = [h["action"] for h in held(desk, cid)["history"]]
    assert told[0] == "Requested" and any("independent reviewer needed" in a for a in told) and told.count("Refused") == 3 and told[-1] == "Rejected"
    assert "Referred for independent review" in [h["action"] for h in held(desk, again)["history"]]
    refused = desk.rows("SELECT actor_id FROM audit_log WHERE action='correction.decide' AND outcome='refused'")
    assert [r["actor_id"] for r in refused] == ["U1", "U1", "U5"] and len(desk.rows("SELECT 1 FROM audit_log WHERE action='correction.request' AND outcome='committed'")) == 2


def test_md_12_t02_an_independent_email_and_phone_change(desk):
    """MD-12-T02 · A second reviewer applies each change once. The old values are kept, a value taken meanwhile by somebody else is refused, and nothing goes to the old address."""
    who, boss = desk.person("U2"), desk.person("U1")
    ticket = arrive(who, 1, "What sizes?", **{"from": "maya.demo@example.com"})["ticketId"]
    assert stored(desk, ticket)["customerId"] == UK
    classified(desk, who, ticket)
    waiting = reply(who, ticket)["replyId"]
    queued = len(desk.rows("SELECT 1 FROM outbound_messages"))
    cid = propose(who, ticketId="", baseVersion=customer(desk)["version"])
    codes = [r.status_code for r in together(lambda: approve(boss, cid), lambda: approve(boss, cid))]
    assert sorted(codes)[0] == 200 and sorted(codes)[1] != 200 and approve(boss, cid).status_code == 422
    now = customer(desk)
    assert now["email"] == "amended@example.com" and now["aliases"] == ["maya.demo@example.com"] and held(desk, cid)["before"] == "maya.demo@example.com" and held(desk, cid)["actorId"] == "U1"
    assert len(desk.rows("SELECT 1 FROM outbound_messages")) == queued
    assert "history only" in outcome(who, waiting, expect=422)["error"]["message"]
    outcome(who, waiting, "failed")
    assert "history only" in reply(who, ticket, expect=422)["error"]["message"] and len(desk.rows("SELECT 1 FROM outbound_messages")) == queued
    phone = propose(who, field="phone", after="+44 7700 909912", baseVersion=now["version"])
    assert customer(desk)["phone"] == "+44 7700 900001" and approve(boss, phone).status_code == 200 and approve(boss, phone).status_code == 422
    assert customer(desk)["phone"] == "+447700909912" and held(desk, phone)["before"] == "+44 7700 900001"
    for field, value, taken in (("email", "collision@example.com", {"email": "collision@example.com"}), ("phone", "+44 7700 909913", {"phone": "+44 7700 909913"})):
        late = propose(who, field=field, after=value, baseVersion=customer(desk)["version"])
        change(desk, "customers", "CUS-208", **taken)
        assert "already" in approve(boss, late).json()["error"]["message"]
        assert customer(desk)["email"] == "amended@example.com" and customer(desk)["phone"] == "+447700909912"
        approve(boss, late, result="Reject")
    assert not desk.rows("SELECT 1 FROM outbound_messages WHERE data->>'status'='Accepted'")


def order_change(desk, person, ticket, after_="#0900"):
    return dict(field="order", ticketId=ticket, after=after_, source="Verified order", baseVersion=stored(desk, ticket)["version"])


def refused_change(person, reviewer, **values):
    """Ask for a change on the current record and have it reviewed. Returns why it was refused, at either step."""
    asked = person.call("POST", "/corrections", correction(**values))
    if asked.status_code == 200:
        asked = approve(reviewer, asked.json()["id"])
    assert asked.status_code == 422, asked.text
    return asked.json()["error"]["message"]


def test_md_12_t03_stale_or_ineligible_writes(desk):
    """MD-12-T03 · A record changed since, or a reviewer who was deactivated, stops the change. An approved replacement or an open refund keeps its order. A valid independent order correction ends the earlier purchase check."""
    who, boss = desk.person("U3"), desk.person("U1")
    fine = lambda t: (stored(desk, t)["order"], bool(stored(desk, t)["shopifyLink"].get("invalidatedAt")))  # noqa: E731
    ticket = purchase(desk, "#1001")
    # The ticket changed after the review was opened.
    cid = propose(who, **order_change(desk, who, ticket))
    send(who, "activity", note(text="Customer called again"), ticket)
    assert "changed" in approve(boss, cid).json()["error"]["message"] and fine(ticket) == ("#1001", False)
    approve(boss, cid, result="Reject")
    # The reviewer was deactivated.
    set_user(desk, "U5", roles=["steward"])
    divya = desk.person("U5", fresh=True)
    cid = propose(who, **order_change(desk, who, ticket))
    assert divya.get(f"/corrections/{cid}")["mayDecide"]
    set_user(desk, "U5", roles=["steward"], status="Inactive")
    assert approve(divya, cid).status_code in (401, 403) and fine(ticket) == ("#1001", False) and held(desk, cid)["status"] == "Pending review"
    # The valid path.
    assert approve(boss, cid).status_code == 200 and fine(ticket) == ("#0900", True)
    who.refused(f"/tickets/{ticket}/refund-form", method="GET")
    # An approved replacement.
    served = purchase(desk, "1001")
    r = exception(desk, who, served)["id"]
    cid = propose(who, **order_change(desk, who, served))
    decide_request(desk.person("U4"), r)
    before = record(desk, r)
    assert approve(boss, cid).status_code != 200 and fine(served) == ("1001", False)
    approve(boss, cid, result="Reject")
    fresh = refused_change(who, boss, **order_change(desk, who, served))
    assert "approved remedy" in fresh and fine(served) == ("1001", False) and record(desk, r) == before
    # A refund that was not rejected.
    paid = purchase(desk, "#1002", customer="CUS-208", store="shopify-demo-uk-1002", product="SKU-2")
    cid = propose(who, customerId="CUS-208", **order_change(desk, who, paid, "#1777"))
    f = ask_refund(desk, paid, 20, approverId="U4")["id"]
    kept = refund(desk, f)
    assert approve(boss, cid).status_code != 200 and fine(paid) == ("#1002", False)
    approve(boss, cid, result="Reject")
    fresh = refused_change(who, boss, customerId="CUS-208", **order_change(desk, who, paid, "#1777"))
    assert "original refund" in fresh and fine(paid) == ("#1002", False) and refund(desk, f) == kept


def test_md_12_t04_households_and_refund_identity(desk):
    """MD-12-T04 · Shared contact details never justify a merge: it needs evidence, a named survivor and another reviewer. A refund identity change needs Finance as well and pays nothing."""
    who, boss, vijay = desk.person("U2"), desk.person("U1"), desk.person("U7")
    set_user(desk, "U5", roles=["steward"])
    steward = desk.person("U5", fresh=True)
    merge = {"field": "merge", "customerId": HOUSE, "otherId": NOAH, "after": "", "source": "Verified purchase and identity", "reason": "Both purchase records match", "survivorConfirmed": True}
    for poor in ({"source": "Customer confirmation"}, {"survivorConfirmed": False}, {"otherId": None}, {"reason": ""}):
        propose(boss, expect=422, **{**merge, **poor})
    cid = propose(boss, **merge)
    assert not customer(desk, NOAH).get("mergedInto") and approve(boss, cid).status_code == 403
    tickets = {t["id"] for t in boss.get("/customers/" + HOUSE)["tickets"]}
    assert approve(steward, cid).status_code == 200
    assert customer(desk, NOAH)["mergedInto"] == HOUSE and not customer(desk, HOUSE).get("mergedInto") and tickets < {t["id"] for t in boss.get("/customers/" + HOUSE)["tickets"]}
    before = (money(desk), desk.rows("SELECT id,data FROM refunds ORDER BY id"))
    cid = propose(who, field="financial", after="REF-DEMO-2", source="Finance reconciliation")
    assert approve(vijay, cid).status_code == 403
    assert approve(boss, cid).status_code == 200 and held(desk, cid)["status"] == "Finance verification" and not customer(desk).get("financialReference")
    assert approve(boss, cid, stage="Finance verification").status_code == 403 and approve(who, cid, stage="Finance verification").status_code == 403
    assert approve(vijay, cid, stage="Finance verification").status_code == 200
    done = held(desk, cid)
    assert customer(desk)["financialReference"] == "REF-DEMO-2" and (done["status"], done["reviewedById"], done["financeReviewerId"], done["requestedById"]) == ("Approved", "U1", "U7", "U2")
    steps = [(h["action"], h["actorId"]) for h in done["history"] if h["action"] in ("Requested", "Identity checks approved", "Approved")]
    assert steps == [("Requested", "U2"), ("Identity checks approved", "U1"), ("Approved", "U7")]
    assert len(desk.rows("SELECT 1 FROM audit_log WHERE action='correction.decide' AND entity_id=:i AND outcome='committed'", i=cid)) == 2
    assert (money(desk), desk.rows("SELECT id,data FROM refunds ORDER BY id")) == before


def test_md_12_t05_notes_are_free_protected_values_are_not(desk):
    """MD-12-T05 · An ordinary note is saved at once without approval. The same route, or any other, cannot change a protected value without an independent review."""
    who, boss, old = desk.person("U2"), desk.person("U1"), customer(desk)
    start(who)
    ticket = stored(desk)
    send(who, "activity", {**note(text="email: unverified@example.com, phone +44 7700 909999, order #0900"), "email": "unverified@example.com", "phone": "+447700909999", "order": "#0900", "customer": {"email": "unverified@example.com"}, "financialReference": "REF-DEMO-9"})
    assert [e for e in page(who)["events"] if e["type"] == "Internal note" and "unverified@example.com" in e["text"]]
    assert customer(desk) == old and stored(desk)["order"] == ticket["order"] and stored(desk).get("shopifyLink") == ticket.get("shopifyLink") and not desk.rows("SELECT 1 FROM protected_changes")
    for person in (who, boss):
        propose(person, expect=422, field="Internal note", after="unverified@example.com")
        for method in ("PUT", "PATCH", "POST"):
            assert person.call(method, "/customers/" + UK, {"email": "unverified@example.com", "version": old["version"]}).status_code in (404, 405)
    for person, field, value in ((who, "email", "unverified@example.com"), (boss, "phone", "+44 7700 909999")):  # even a Super Admin's change waits
        cid = propose(person, field=field, after=value)
        assert held(desk, cid)["status"] == "Pending review" and approve(person, cid).status_code == 403
    assert customer(desk) == old
