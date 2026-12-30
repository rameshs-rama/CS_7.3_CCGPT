"""Staff UAT for M12 Insights, M13 AI insights and M14 Exports, and a second count of every report figure.

The sample records are loaded so that "now" is 24 December 2026, 15:30 IST, as the cases ask. The figures a
report must show are worked out here from the stored records with plain Python, never with the desk's own code.
"""
import csv
import io
import json
import os
import random
import subprocess
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import combinations

import pytest
from conftest import BACKEND, OWNER, WORKER
from sqlalchemy import create_engine
from sqlalchemy import text as sql
from test_m03_calls import ring
from test_m06_tickets import page, send, start
from test_m11_knowledge import decide, enquiry, generate, in_reply, use
from test_m14_exports import CHANGED, dataset, fetch, make, without
from test_m14_exports import rows as lines

NOW = "2026-12-24T10:00:00.000Z"
MAYA, ZARA = "CUS-104", "CUS-309"
SIZES, MODELS, CARTRIDGE, POST, DELAY = "QCAT-1", "QCAT-2", "QCAT-3", "QCAT-4", "CAT-4"
PRODUCT, ORDER = "MAIN-7", "MAIN-8"  # the two main categories under Enquiry
INDIA = timezone(timedelta(hours=5, minutes=30))
EMPTY = "There are no matching rows to export."
BACKWARDS = "The To date must be on or after the From date."


@pytest.fixture(scope="module")
def template():
    """Sample records whose own "now" is the date the cases use."""
    subprocess.run([str(BACKEND.parent / "scripts" / "stack.sh"), "data"], check=True)
    name, admin = f"phoenix_tmpl_{WORKER}_dec24", create_engine(OWNER + "postgres", isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(sql(f"DROP DATABASE IF EXISTS {name}"))
        conn.execute(sql(f"CREATE DATABASE {name}"))
    env = {**os.environ, "PHOENIX_OWNER_URL": OWNER + name}
    for command in (["-m", "alembic", "upgrade", "head"], ["-m", "phoenix.seed", NOW]):
        subprocess.run([sys.executable, *command], cwd=BACKEND, env=env, check=True, capture_output=True)
    owner = create_engine(OWNER + name)
    with owner.begin() as conn:
        conn.execute(sql("INSERT INTO system_state(key,value) VALUES('clock',CAST(:v AS jsonb))"), {"v": json.dumps({"fixed": NOW})})
    owner.dispose()
    yield name, admin
    with admin.connect() as conn:
        conn.execute(sql(f"DROP DATABASE IF EXISTS {name}"))
    admin.dispose()


# ---- recording work -------------------------------------------------------------------------

def moment(value):
    return datetime.fromisoformat(value)


def day(value):
    """The calendar day in India."""
    return moment(value).astimezone(INDIA).date().isoformat()


def add(date, days):
    return (datetime.fromisoformat(date) + timedelta(days=days)).date().isoformat()


def india(day_and_time):
    """23 December 23:59:59 in India, written as the clock wants it."""
    return datetime.fromisoformat(day_and_time).replace(tzinfo=INDIA).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def clock(desk):
    return moment(desk.one("SELECT value->>'fixed' AS v FROM system_state WHERE key='clock'")["v"]).astimezone(INDIA)


def typed(when):
    return when.strftime("%Y-%m-%dT%H:%M")


def asked(desk, topic, answered=True, due=24, owner="U1", **more):
    node = desk.one("SELECT data FROM categories WHERE id=:i", i=topic)["data"]
    later = {} if answered else {"ownerId": owner, "dueAt": typed(clock(desk) + timedelta(hours=due))}
    return {"queryTypeId": node["queryTypeId"], "mainCategoryId": node["parentId"], "childCategoryId": topic, "status": "Answered" if answered else "Follow-up", **later, **more}


def call(desk, *topics, customer=MAYA, who="U1", answered=True, received=None, **more):
    """One phone call recorded with its questions. A topic is an ID, or a ready question."""
    questions = [asked(desk, t, answered) if isinstance(t, str) else t for t in topics or (SIZES,)]
    first = questions[0]
    body = {"customerId": customer, "channelId": "QUE-3", **{k: first[k] for k in ("queryTypeId", "mainCategoryId", "childCategoryId")}, "capacity": "Not applicable", "received": typed(received or clock(desk)), "questions": questions}
    return desk.person(who).post("/contacts", {**body, **more})["id"]


def linked_order(desk, ticket, topic, order="OTHER-501"):
    """A second ticket for another order in the same conversation."""
    person = desk.person("U1")
    start(person, ticket)
    return call(desk, topic, order=order, relatedId=ticket, relatedVersion=page(person, ticket)["version"])


def move(desk, node, parent):
    held = desk.one("SELECT data,row_version FROM categories WHERE id=:i", i=node)
    desk.person("U1").call("PUT", "/masters/categories/" + node, {"name": held["data"]["name"], "queryTypeId": held["data"]["queryTypeId"], "parentId": parent, "child": True, "revision": held["row_version"]}, expect=200)


# ---- reading reports and files --------------------------------------------------------------

def tickets(desk, who="U1", expect=200, **chosen):
    return desk.person(who).get("/insights/tickets", expect=expect, **chosen)


def questions(desk, who="U1", expect=200, **chosen):
    return desk.person(who).get("/insights/questions", expect=expect, **chosen)


def file_of(desk, what, who="U1", **chosen):
    """The downloaded bytes, read as a spreadsheet would read them."""
    made = make(desk, what, who, **chosen)
    found = lines(fetch(desk, made, who))
    assert len(found) == made["rows"]
    return found


def voc(desk, part="questions", **chosen):
    return file_of(desk, "insights/questions/" + part, **chosen)


def nothing(desk, **chosen):
    """A period without data shows zeros, not rates, and gives no question file."""
    m = questions(desk, **chosen)["metrics"]
    assert (m["questions"], m["tickets"], m["contacts"], m["immediateRate"], m["pendingRate"], m["perContact"]) == (0, 0, 0, None, None, None)
    assert make(desk, "insights/questions/questions", expect=422, **chosen) == EMPTY
    only, = voc(desk, "summary", **chosen)
    assert (only["questions"], only["tickets"], only["conversations"], only["immediate_pct"], only["pending_pct"]) == ("0", "0", "0", "", "")


def span(date, to=None):
    return {"from": date, "to": to or date}


# ---- the second count, from the stored records ----------------------------------------------

class Records:
    """What was stored, read straight from the tables."""

    def __init__(self, desk):
        read = lambda statement: [r["data"] for r in desk.rows(statement)]
        self.now = clock(desk)
        self.today = self.now.date().isoformat()
        self.tickets = {t["id"]: t for t in read("SELECT data FROM tickets") if not t.get("test")}
        self.nodes = {n["id"]: n for n in read("SELECT data FROM categories")}
        self.tasks = {t["id"]: t for t in read("SELECT data FROM tasks")}
        self.questions = [{**r["data"], "ticket": r["ticket_id"], "contact": self.tickets[r["ticket_id"]].get("contactId") or r["ticket_id"]} for r in desk.rows("SELECT ticket_id,data FROM questions") if r["ticket_id"] in self.tickets]

    def main(self, category):
        return "unclassified" if category == "CAT-15" or category not in self.nodes else self.nodes[category]["parentId"] or category

    def due(self, q):
        return (self.tasks.get(q.get("taskId")) or q)["dueAt"]

    def between(self, items, start, end, field, **where):
        """Whole days in India. Country, channel and product narrow both reports."""
        def fits(x):
            t = self.tickets[x["ticket"]] if "ticket" in x else x
            products = x.get("productIds") or [] if "ticket" in x else [t.get("productId")]
            tests = {"country": t["country"], "channel": t["channel"], "queryTypeId": x["queryTypeId"], "parentId": self.main(x["categoryId"]), "childId": x["categoryId"]}
            return all(v in products if k == "productId" else tests[k] == v for k, v in where.items())
        return [x for x in items if start <= day(x[field]) <= end and fits(x)]

    def raised(self, start, end, **where):
        return self.between(self.questions, start, end, "createdAt", **where)

    def created(self, start, end, **where):
        return self.between(self.tickets.values(), start, end, "created", **where)


def middle(values):
    values = sorted(values)
    half = len(values) // 2
    return None if not values else values[half] if len(values) % 2 else (values[half - 1] + values[half]) / 2


def share(part, whole):
    return None if not whole else 100 * part / whole


def hours(start, end):
    return (moment(end) - moment(start)).total_seconds() / 3600


def question_figures(r, found):
    waiting = [q for q in found if q["status"] == "Follow-up"]
    at_once = sum(q["status"] == "Answered" and q["immediate"] for q in found)
    answered, talks = sum(q["status"] == "Answered" for q in found), len({q["contact"] for q in found})
    return {"questions": len(found), "tickets": len({q["ticket"] for q in found}), "contacts": talks, "answered": answered, "immediate": at_once, "answeredLater": answered - at_once, "pending": len(waiting), "overdue": sum(moment(r.due(q)) < r.now for q in waiting),
            "immediateRate": share(at_once, len(found)), "pendingRate": share(len(waiting), len(found)), "perContact": len(found) / talks if talks else None}


def ticket_figures(r, found):
    solved = [t for t in found if t.get("resolvedAt") and hours(t["created"], t["resolvedAt"]) >= 0]
    timed = [t for t in solved if t.get("resolutionDue")]
    kept = sum(moment(t["resolvedAt"]) <= moment(t["resolutionDue"]) for t in timed)
    late_entry = [t for t in found if str(t.get("slaBasis") or "").startswith("Customer receipt") and hours(t["received"], t["created"]) >= 0]
    waited = [hours(t["received"], t["resolvedAt"]) for t in late_entry if t in solved]
    return {"tickets": len(found), "complaints": sum(t["queryTypeId"] == "QUE-1" for t in found), "enquiries": sum(t["queryTypeId"] == "QUE-2" for t in found), "late": len(timed) - kept, "onTimeRate": share(kept, len(timed)), "resolvedDenominator": len(timed),
            "medianHours": middle([hours(t["created"], t["resolvedAt"]) for t in solved]), "medianDenominator": len(solved), "openOverdue": sum(t["status"] not in ("Resolved", "Closed") and moment(t["resolutionDue"]) < r.now for t in found),
            "unclassified": sum(r.main(t["categoryId"]) == "unclassified" for t in found), "receiptWaitHours": middle(waited), "receiptCount": len(waited), "entryLagMinutes": middle([hours(t["received"], t["created"]) * 60 for t in late_entry]), "lagCount": len(late_entry),
            "timestampCoverage": share(sum(bool(t.get("received")) for t in found), len(found))}


def same(shown, counted, where=""):
    for name, value in counted.items():
        assert shown[name] == (value if value is None else pytest.approx(value)), (name, where)


def missed_in(r, start, end, source=None, country=None):
    """First missed deadlines in the period, whatever became of the follow-up since. One that has just passed counts before it is marked."""
    first = lambda t: t.get("firstMissedAt") or (t["dueAt"] if t["status"] == "open" and moment(t["dueAt"]) < r.now else None)
    return {t["id"] for t in r.tasks.values() if first(t) and t.get("coverage") == "complete" and start <= day(first(t)) <= end and (not source or t["sourceType"] == source) and (t["ticketId"] in r.tickets if t.get("ticketId") else True)
            and (not country or (r.tickets.get(t.get("ticketId")) or {}).get("country") == country)}


def busy_weeks(desk, seed=74):
    """Nine weeks of calls through the desk: several topics and products, linked orders, late entries, late answers, resolutions and some open work."""
    dice, plan, open_questions = random.Random(seed), [], {}
    first = datetime(2026, 10, 24, 0, 0, tzinfo=INDIA)
    for n in range(44):
        begun = first + timedelta(days=dice.randrange(62), seconds=dice.choice([0, 1, 9 * 3600, 15 * 3600 + 1799, 86399]))
        if begun <= clock(desk):
            plan.append((begun, n, "call"))
            if dice.random() < .7:
                plan.append((begun + timedelta(hours=dice.choice([1, 5, 30, 80])), n, "finish"))
    made = {}
    for when, n, what in sorted(plan):
        if when > moment(NOW):
            continue
        desk.at(when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
        if what == "call":
            topics = dice.sample([SIZES, MODELS, CARTRIDGE, POST, DELAY, "CAT-1", "CAT-13"], dice.randint(1, 3))
            row = [asked(desk, t, dice.random() < .5, due=dice.choice([2, 20, 60]), productIds=dice.sample(["SKU-1", "SKU-2", "SKU-3"], dice.randint(0, 2))) for t in topics]
            others = [i for i in made.values() if desk.one("SELECT data->>'customerId' AS c,status FROM tickets WHERE id=:i", i=i) == {"c": MAYA, "status": "Open"}]
            if others and dice.random() < .3:
                parent = dice.choice(others)
                if page(desk.person("U1"), parent)["worker"] != "Ramesh":
                    start(desk.person("U1"), parent)
                made[n] = call(desk, *row, relatedId=parent, relatedVersion=page(desk.person("U1"), parent)["version"])
            else:
                made[n] = call(desk, *row, customer=dice.choice([MAYA, MAYA, "CUS-208", ZARA, "CUS-EMAIL-4"]), received=when - timedelta(minutes=dice.choice([0, 7, 45, 3000])), channelId=dice.choice(["QUE-3", "QUE-3", "QUE-2"]) if all(q["status"] != "Answered" for q in row) else "QUE-3")
            open_questions[n] = [q for q in row if q["status"] != "Answered"]
        else:
            person, ticket = desk.person("U1"), made[n]
            if page(person, ticket)["worker"] != "Ramesh":
                start(person, ticket)
            waiting = [q["id"] for q in page(person, ticket)["questions"] if q["waiting"]]
            if waiting:
                send(person, "answers", {"questionIds": waiting, "answer": "Explained by phone", "confirmed": True, "proof": {"channel": "Phone", "at": typed(when), "reference": f"CALL-{n}"}}, ticket)
            if dice.random() < .8:
                send(person, "state", {"status": "Resolved", "note": "Customer confirmed"}, ticket)
    desk.at(NOW)
    return Records(desk)


def count_of(row):
    return {k: int(row[k]) for k in ("questions", "tickets", "conversations", "answered_immediately", "answered_later", "pending", "overdue")}


# ---- M12 Insights ---------------------------------------------------------------------------

def test_uat_r01_dates_and_filters_carry_from_a_ranking_to_questions(desk):
    """R01 · The exact dates of a seven-day ranking (17 to 23 December, IST) and its country, channel, type, product and category filters give the same scope in Questions and back; opening a report directly, or Reset, keeps that report's own default dates; partial days, rolling windows and the time basis are named.

    On screen: the switch between Tickets and Questions, and Reset, send exactly these addresses.
    """
    made = {}
    for when in ("2026-12-16T23:59:59", "2026-12-17T00:00:00", "2026-12-23T23:59:59", "2026-12-24T00:00:00"):  # either side of both midnights
        desk.at(india(when))
        made[when] = call(desk, asked(desk, SIZES, productIds=["SKU-1"]), productId="SKU-1", capacity="8 litres")
        call(desk, MODELS, customer=ZARA)
    desk.at(NOW)
    inside = [made["2026-12-17T00:00:00"], made["2026-12-23T23:59:59"]]
    week, records = tickets(desk)["windows"][0], Records(desk)
    assert (week["days"], week["from"], week["to"]) == (7, "2026-12-17", "2026-12-23")  # completed days: it ends yesterday
    top = week["parents"][0]
    opened = desk.person("U1").get("/tickets", start=week["from"], end=week["to"], queryTypeId=top["queryTypeId"], parentId=top["parentId"])
    assert opened["total"] == top["count"] == len(records.created("2026-12-17", "2026-12-23", queryTypeId="QUE-1", parentId=top["parentId"])) and "2026-12-17 to 2026-12-23 IST" in opened["report"]
    # The same dates, then the same dates with every filter, in both reports and back again.
    same_dates = span(week["from"], week["to"])
    every = {**same_dates, "country": "United Kingdom", "channel": "Call", "queryTypeId": "QUE-2", "productId": "SKU-1", "parentId": PRODUCT, "childId": SIZES}
    for chosen in (same_dates, every):
        for report in (tickets, questions, tickets):
            shown = report(desk, **chosen)
            assert {k: shown["period"][k] for k in ("from", "to", "days", "previousFrom", "previousTo", "partial")} == {**same_dates, "days": 7, "previousFrom": "2026-12-10", "previousTo": "2026-12-16", "partial": False}
            assert shown["filters"] == chosen and not shown["notice"]
    assert questions(desk, **same_dates)["metrics"]["questions"] == 4 and tickets(desk, **every)["metrics"]["tickets"] == 2
    asked_files = {"insights/tickets": "Ticket created · IST", "insights/questions/questions": "Question recorded · IST"}
    for what, basis in asked_files.items():
        got = file_of(desk, what, **every)
        assert sorted(r["ticket_id"] for r in got) == sorted(inside)
        assert {r["time_basis"] for r in got} == {basis} and all("2026-12-17 to 2026-12-23 IST" in r["report_scope"] and "United Kingdom · Call · Enquiry · Product · Available sizes" in r["report_scope"] for r in got)
    # Reset and direct entry: each report returns to its own dates, whatever was open before.
    t, q = tickets(desk)["period"], questions(desk)["period"]
    assert (t["from"], t["to"], t["partial"]) == ("2026-11-24", "2026-12-23", False)
    assert (q["from"], q["to"], q["partial"], q["today"]) == ("2026-11-25", "2026-12-24", True, "2026-12-24")
    assert [(w["from"], w["to"]) for w in questions(desk, mode="windows")["groups"]["windows"]] == [("2026-12-18", "2026-12-24"), ("2026-11-25", "2026-12-24"), ("2026-10-26", "2026-12-24")]


def test_uat_r03_a_ticket_search_reaches_the_ranking_file(desk):
    """R03 · The search entered in Questions applies to the 7, 30 and 60 day rankings and to their file: three rows, all for that ticket.

    On screen: the typed search is applied by the change of view, and it cannot be downloaded while it is still only typed.
    """
    uk = call(desk, SIZES)
    call(desk, MODELS, customer=ZARA)
    shown = questions(desk, q=uk, mode="windows")
    assert (shown["search"], shown["exact"], shown["metrics"]["questions"]) == ("exact_ticket", uk, 1)
    assert [[(g["id"], g["count"]) for g in w["groups"]] for w in shown["groups"]["windows"]] == [[(SIZES, 1)]] * 3
    got = voc(desk, "rankings", q=uk, mode="windows")
    assert [(r["days"], r["rank"], r["group_id"], r["tickets"], r["questions"]) for r in got] == [(d, "1", SIZES, "1", "1") for d in ("7", "30", "60")]
    assert [(r["from_ist"], r["to_ist"]) for r in got] == [(w["from"], w["to"]) for w in shown["groups"]["windows"]] and all("Search " + uk in r["report_scope"] and r["report_scope"].startswith("Exact ticket only") for r in got)
    assert len(voc(desk, "rankings", mode="windows")) == 6  # without the search both topics are ranked
    assert questions(desk, q=uk, mode="windows", kind="complaints")["groups"]["windows"][2]["groups"] == [] and make(desk, "insights/questions/rankings", expect=422, q=uk, kind="complaints") == EMPTY


def test_uat_r04_an_inverted_period_is_refused_and_not_exported(desk):
    """R04 · From 24 December to 23 December is refused with a message, and no file is made until the dates are valid."""
    call(desk)
    files = lambda: desk.one("SELECT count(*) AS n FROM exports")["n"]
    before, wrong = files(), span("2026-12-24", "2026-12-23")
    assert questions(desk, expect=422, **wrong)["error"]["message"] == BACKWARDS
    for part in ("questions", "summary", "rankings", "selection"):
        assert make(desk, "insights/questions/" + part, expect=422, **wrong) == BACKWARDS
    for path in ("insights/tickets", "insights/missed"):
        assert make(desk, path, expect=422, **wrong) == BACKWARDS
    assert files() == before
    assert len(voc(desk, **span("2026-12-24"))) == questions(desk, **span("2026-12-24"))["metrics"]["questions"] == 1 and files() == before + 1
    nothing(desk, **span("2026-12-23"))


def test_uat_r05_two_linked_orders_are_one_conversation(desk):
    """R05 · Two tickets, two questions, one conversation and one topic pair, on screen and in the summary file."""
    first = call(desk, SIZES)
    second = linked_order(desk, first, MODELS)
    shown = questions(desk, mode="together")
    assert (shown["metrics"]["tickets"], shown["metrics"]["questions"], shown["metrics"]["contacts"]) == (2, 2, 1)
    pair, = shown["groups"]["together"]
    assert (json.loads(pair["id"]), pair["count"], pair["questions"]) == ([SIZES, MODELS], 1, 2)
    got = voc(desk, "summary")
    whole, together = got[0], [r for r in got if r["group"] == "Topics together"]
    assert (whole["tickets"], whole["questions"], whole["conversations"]) == ("2", "2", "1") and [(r["tickets"], r["conversations"]) for r in together] == [("2", "1")]
    records = Records(desk)
    assert {first, second} == {q["ticket"] for q in records.questions} and len({q["contact"] for q in records.questions}) == 1
    assert Counter(r["group"] for r in got) == {"All questions": 1, "Main category": 1, "Topic": 2, "Topics together": 1}
    nothing(desk, **span("2026-12-17", "2026-12-23"))


def test_uat_r07_one_question_about_two_products(desk):
    """R07 · One question counts under two products and as one comparison."""
    ticket = call(desk, asked(desk, MODELS, productIds=["SKU-1", "SKU-3"]))
    shown = questions(desk, mode="products")
    assert shown["metrics"]["questions"] == 1 and {(g["id"], g["count"], g["questions"]) for g in shown["groups"]["products"]} == {("SKU-1", 1, 1), ("SKU-3", 1, 1)}
    pair, = shown["groups"]["comparisons"]
    assert (json.loads(pair["id"]), pair["count"]) == (["SKU-1", "SKU-3"], 1)
    got = voc(desk, "summary")
    assert got[0]["questions"] == "1" and [(r["group_id"], r["tickets"]) for r in got if r["group"] == "Product enquiries"] == [(g["id"], "1") for g in shown["groups"]["products"]]
    assert [(r["tickets"], r["questions"]) for r in got if r["group"] == "Product comparison"] == [("1", "1")]
    for product in ("SKU-1", "SKU-3"):
        assert [r["ticket_id"] for r in voc(desk, productId=product)] == [ticket]
    nothing(desk, productId="SKU-2")
    nothing(desk, **span("2026-12-23"))


def test_uat_r08_a_confirmed_repeat_counts_twice_but_pairs_once(desk):
    """R08 · Two size questions on one ticket count two; with models there is one topic pair."""
    refused = desk.person("U1").call("POST", "/contacts", {"customerId": MAYA, "channelId": "QUE-3", "queryTypeId": "QUE-2", "mainCategoryId": PRODUCT, "childCategoryId": SIZES, "capacity": "Not applicable", "received": typed(clock(desk)), "questions": [asked(desk, SIZES), asked(desk, SIZES)]})
    assert refused.status_code == 422 and not Records(desk).questions  # the repeat must be confirmed
    call(desk, asked(desk, SIZES), asked(desk, SIZES, separate=True), asked(desk, MODELS))
    shown = {g["id"]: g for g in questions(desk)["groups"]["topics"]}
    assert (shown[SIZES]["questions"], shown[SIZES]["count"], shown[MODELS]["questions"]) == (2, 1, 1)
    got = voc(desk, "summary")
    sizes, = [r for r in got if r["group_id"] == SIZES]
    pair, = [r for r in got if r["group"] == "Topics together"]
    assert (sizes["questions"], sizes["tickets"], sizes["conversations"]) == ("2", "1", "1") and (pair["conversations"], pair["tickets"], pair["questions"]) == ("1", "1", "3")
    assert (got[0]["questions"], got[0]["tickets"]) == ("3", "1")
    nothing(desk, **span("2026-12-23"))


def test_uat_r09_two_pages_and_the_whole_file(desk):
    """R09 · Twelve questions show as ten and two; the file made while page two is open holds all twelve once."""
    made = [call(desk, (SIZES, MODELS, CARTRIDGE, POST)[n % 4]) for n in range(12)]
    first, second = (questions(desk, page=n)["selection"] for n in (1, 2))
    assert (len(first["rows"]), len(second["rows"]), first["pages"], first["metrics"]["questions"]) == (10, 2, 2, 12)
    on_screen = [r["id"] for r in first["rows"] + second["rows"]]
    got = voc(desk, page="2")
    stored = sorted(q["id"] for q in Records(desk).questions)
    assert sorted(on_screen) == sorted(r["question_id"] for r in got) == stored and len(set(stored)) == 12
    assert sorted(r["ticket_id"] for r in got) == sorted(made)
    nothing(desk, **span("2026-12-23"))


def test_uat_r10_midnight_in_india_separates_two_calls(desk):
    """R10 · A call at 23:59:59 on 23 December belongs to that day and one a second later to 24 December, in both reports and files; the default windows end yesterday for tickets and today for questions."""
    made = []
    for when, topic in (("2026-12-23T23:59:59", SIZES), ("2026-12-24T00:00:00", MODELS)):
        desk.at(india(when))
        made.append(call(desk, topic))
    late, early = made
    mine = lambda found: [r["ticket_id"] for r in found if r["ticket_id"] in made]
    assert mine(file_of(desk, "insights/tickets")) == [late]
    today = span("2026-12-24")
    assert mine(file_of(desk, "insights/tickets", **today)) == [early] and [r["ticket_id"] for r in voc(desk, **today)] == [early]
    assert [r["ticketId"] for r in questions(desk, **today)["selection"]["rows"]] == [early]
    assert [r["ticket_id"] for r in voc(desk, **span("2026-12-23"))] == [late]
    assert sorted(r["ticket_id"] for r in voc(desk)) == sorted(made)
    records = Records(desk)
    for period in (today, span("2026-12-23")):
        assert tickets(desk, **period)["metrics"]["tickets"] == len(records.created(period["from"], period["to"])) == len(file_of(desk, "insights/tickets", **period))
    assert tickets(desk)["period"]["to"] == "2026-12-23" and questions(desk)["period"]["to"] == "2026-12-24"
    nothing(desk, **span("2026-12-22"))


def test_uat_r11_two_thirds_at_once_and_one_third_pending(desk):
    """R11 · Two answered enquiries and one open complaint give 66.7% immediate and 33.3% pending."""
    call(desk, SIZES)
    call(desk, MODELS)
    call(desk, DELAY, answered=False)
    m = questions(desk)["metrics"]
    assert (m["questions"], m["immediate"], m["pending"], m["answeredLater"], m["overdue"]) == (3, 2, 1, 0, 0) and (m["immediateRate"], m["pendingRate"]) == (pytest.approx(200 / 3), pytest.approx(100 / 3))
    whole = voc(desk, "summary")[0]
    assert (whole["questions"], whole["immediate_pct"], whole["pending_pct"]) == ("3", "66.7", "33.3")
    waiting, = voc(desk, status="Follow-up")
    assert (waiting["type"], waiting["child_category_name"], waiting["status"]) == ("Complaint", "Refund delay", "Follow-up")
    nothing(desk, **span("2026-12-23"))


def test_uat_r13_a_moved_child_leaves_the_question_filter(desk):
    """R13 · After Available sizes moves to Order, a report filtered to Product and Available sizes drops the child, says so, keeps Product and still shows the models question; the old filter gives no file.

    On screen: the warning and the child list set to All.
    """
    call(desk, SIZES)
    models = call(desk, MODELS)
    chosen = {"parentId": PRODUCT, "childId": SIZES}
    assert questions(desk, **chosen)["metrics"]["questions"] == 1 and not questions(desk, **chosen)["notice"]
    move(desk, SIZES, ORDER)
    shown = questions(desk, **chosen)
    assert shown["notice"].startswith("The category list changed. We cleared the previous child category filter.")
    assert shown["filters"].get("parentId") == PRODUCT and "childId" not in shown["filters"] and SIZES not in {c["id"] for c in shown["choices"]["children"]}
    assert [r["ticketId"] for r in shown["selection"]["rows"]] == [models]
    assert make(desk, "insights/questions/questions", expect=422, **chosen).startswith("The category list changed.")
    assert [r["ticket_id"] for r in voc(desk, **shown["filters"])] == [models]
    assert [r["child_category_id"] for r in voc(desk, parentId=ORDER)] == [SIZES]  # the moved topic is found where it is now
    nothing(desk, parentId=PRODUCT, **span("2026-12-23"))


def test_uat_r14_another_main_category_clears_the_child(desk):
    """R14 · Choosing Order after Available sizes shows Order with all its children, no question and nothing to download; a child left behind by an old screen is cleared too.

    On screen: the child list returns to All.
    """
    call(desk, SIZES)
    assert questions(desk, childId=SIZES)["metrics"]["questions"] == 1
    for chosen in ({"parentId": ORDER}, {"parentId": ORDER, "childId": SIZES}):
        shown = questions(desk, **chosen)
        assert shown["filters"].get("parentId") == ORDER and "childId" not in shown["filters"] and bool(shown["notice"]) == ("childId" in chosen)
        children = {c["id"] for c in shown["choices"]["children"]}
        assert children and children == {i for i, n in Records(desk).nodes.items() if n.get("parentId") == ORDER}
        assert shown["metrics"]["questions"] == 0 and shown["selection"]["rows"] == []
    nothing(desk, parentId=ORDER)


def test_uat_r15_an_edited_start_date_is_the_one_exported(desk):
    """R15 · With From set to 18 December, the Products view and its summary file both start on 18 December and leave out earlier questions.

    On screen: changing the chart applies the typed date.
    """
    desk.at(india("2026-12-17T23:59:59"))
    call(desk, asked(desk, SIZES, productIds=["SKU-1"]))
    desk.at(india("2026-12-18T00:00:00"))
    call(desk, asked(desk, SIZES, productIds=["SKU-1"]))
    desk.at(NOW)
    chosen = {"from": "2026-12-18", "mode": "products"}
    shown = questions(desk, **chosen)
    assert (shown["period"]["from"], shown["period"]["to"], shown["metrics"]["questions"], shown["groups"]["products"][0]["count"]) == ("2026-12-18", "2026-12-24", 1, 1)
    got = voc(desk, "summary", **chosen)
    assert {(r["from_ist"], r["to_ist"]) for r in got} == {("2026-12-18", "2026-12-24")} and got[0]["questions"] == "1" and "2026-12-18 to 2026-12-24 IST" in got[0]["report_scope"]
    assert questions(desk, mode="products")["metrics"]["questions"] == 2
    nothing(desk, **span("2026-12-19", "2026-12-23"))


def test_uat_r16_three_topics_make_three_pairs(desk):
    """R16 · Three topics in one conversation give three pairs, each one conversation and two questions on screen and in its file."""
    ticket = call(desk, SIZES, MODELS, CARTRIDGE)
    pairs = questions(desk, mode="together")["groups"]["together"]
    assert {tuple(json.loads(g["id"])) for g in pairs} == set(combinations((SIZES, MODELS, CARTRIDGE), 2)) and len(pairs) == 3 and {(g["count"], g["questions"]) for g in pairs} == {(1, 2)}
    for g in pairs:
        chosen = {"mode": "together", "group": "together", "groupId": g["id"]}
        opened = questions(desk, **chosen)["selection"]
        assert (opened["name"], opened["metrics"]["questions"], opened["metrics"]["contacts"]) == (g["name"], 2, 1)
        got = voc(desk, "selection", **chosen)
        assert sorted(r["category_id"] for r in got) == sorted(json.loads(g["id"])) and {r["ticket_id"] for r in got} == {ticket} and {r["question_id"] for r in got} == {r["id"] for r in opened["rows"]}
        assert make(desk, "insights/questions/selection", expect=422, **chosen, **span("2026-12-23")) == EMPTY
    nothing(desk, **span("2026-12-23"))


def test_uat_r17_every_ranking_matches_its_queue_and_file(desk):
    """R17 · For every main and child category ranked, in the period and in the 7, 30 and 60 day windows, the count, the ticket list, the file and the stored records agree."""
    records, person, seen = Records(desk), desk.person("U1"), 0
    shown = tickets(desk)
    boards = [(shown["period"], shown), *((w, w) for w in shown["windows"])]
    for period, board in boards:
        for level in ("parents", "children"):
            for g in board[level]:
                where = {"queryTypeId": g["queryTypeId"], "parentId": g["parentId"], **({"childId": g["childId"]} if level == "children" else {})}
                counted = sorted(t["id"] for t in records.created(period["from"], period["to"], **where))
                chosen = {"start": period["from"], "end": period["to"], **where}
                queue = person.get("/tickets", **chosen)
                in_queue = [r["id"] for n in range(1, queue["pages"] + 1) for r in person.get("/tickets", page=n, **chosen)["rows"]]
                got = file_of(desk, "tickets", **chosen)
                assert g["count"] == queue["total"] == len(got), (level, g["name"], period["from"])
                assert sorted(in_queue) == sorted(r["ticket_id"] for r in got) == counted and f"{period['from']} to {period['to']} IST" in got[0]["report_scope"]
                seen += 1
    assert seen == sum(len(b[level]) for _, b in boards for level in ("parents", "children")) > 20
    # Exact ends of the seven days, and a group with nothing in the period.
    week = shown["windows"][0]
    assert week["total"] == len(records.created("2026-12-17", "2026-12-23", queryTypeId="QUE-1"))
    assert person.get("/tickets", start="2026-12-17", end="2026-12-23", parentId=ORDER)["total"] == 0 == len(records.created("2026-12-17", "2026-12-23", parentId=ORDER))
    assert make(desk, "tickets", expect=422, start="2026-12-17", end="2026-12-23", parentId=ORDER) == EMPTY


def test_uat_r19_a_moved_child_leaves_the_ticket_filter(desk):
    """R19 · After Available sizes moves to Order, the ticket report filtered to Enquiry, Product and Available sizes shows Product with all children, including the models call; clearing and choosing Product again gives the same total and file.

    On screen: the warning and the child list set to All.
    """
    sizes, models = call(desk, SIZES), call(desk, MODELS)
    chosen = {**span("2026-12-24"), "queryTypeId": "QUE-2", "parentId": PRODUCT}
    assert tickets(desk, childId=SIZES, **chosen)["metrics"]["tickets"] == 1
    move(desk, SIZES, ORDER)
    stale, fresh = tickets(desk, childId=SIZES, **chosen), tickets(desk, **chosen)
    expected = sorted(t["id"] for t in Records(desk).created("2026-12-24", "2026-12-24", queryTypeId="QUE-2", parentId=PRODUCT))
    assert stale["notice"] and not fresh["notice"] and stale["filters"] == fresh["filters"] == chosen
    assert stale["metrics"] == fresh["metrics"] and fresh["metrics"]["tickets"] == len(expected) and models in expected and sizes not in expected
    assert make(desk, "insights/tickets", expect=422, childId=SIZES, **chosen).startswith("The category list changed.")
    for filters in (stale["filters"], chosen):
        assert sorted(r["ticket_id"] for r in file_of(desk, "insights/tickets", **filters)) == expected
    empty = {**chosen, **span("2026-12-23")}
    assert tickets(desk, **empty)["metrics"]["tickets"] == len(Records(desk).created("2026-12-23", "2026-12-23", queryTypeId="QUE-2", parentId=PRODUCT)) == 0 and make(desk, "insights/tickets", expect=422, **empty) == EMPTY


def test_uat_r20_a_custom_day_is_apart_from_the_rolling_rankings(desk):
    """R20 · 23 December alone holds nothing, while the 7, 30 and 60 day rankings include the call of 24 December and each names its own dates."""
    ticket = call(desk, SIZES)
    yesterday = span("2026-12-23")
    nothing(desk, **yesterday)
    windows = questions(desk, mode="windows", **yesterday)["groups"]["windows"]
    periods = [("7", "2026-12-18"), ("30", "2026-11-25"), ("60", "2026-10-26")]
    assert [(str(w["days"]), w["from"], w["to"], [g["count"] for g in w["groups"]]) for w in windows] == [(d, f, "2026-12-24", [1]) for d, f in periods]
    got = voc(desk, "rankings", mode="windows", **yesterday)
    assert [(r["days"], r["from_ist"], r["to_ist"], r["group_id"]) for r in got] == [(d, f, "2026-12-24", SIZES) for d, f in periods]
    for days, first in periods:
        chosen = {"mode": "windows", "group": "enquiries:" + days, "groupId": SIZES, **yesterday}
        opened = questions(desk, **chosen)["selection"]
        assert (opened["from"], opened["to"], [r["ticketId"] for r in opened["rows"]]) == (first, "2026-12-24", [ticket])
        row, = voc(desk, "selection", **chosen)
        assert row["ticket_id"] == ticket and f"{first} to 2026-12-24 IST" in row["report_scope"] and "Enquiry > Product > Available sizes" in row["report_scope"]


def test_uat_r22_both_views_share_period_country_and_channel(desk):
    """R22 · 24 December, United Kingdom and Call give the same ticket in Questions and in Tickets, there and back, and both files name that scope."""
    uk, us = call(desk, SIZES), call(desk, SIZES, customer=ZARA)
    chosen = {**span("2026-12-24"), "country": "United Kingdom", "channel": "Call"}
    for report in (questions, tickets, questions):
        shown = report(desk, **chosen)
        assert shown["filters"] == chosen and (shown["period"]["from"], shown["period"]["to"], shown["period"]["partial"]) == ("2026-12-24", "2026-12-24", True)
    got = [file_of(desk, "insights/tickets", **chosen), voc(desk, **chosen)]
    assert [[r["ticket_id"] for r in g] for g in got] == [[uk], [uk]]
    assert all(g[0]["report_scope"].startswith("United Kingdom · Call") and "2026-12-24 to 2026-12-24 IST" in g[0]["report_scope"] for g in got)
    abroad = {**chosen, "country": "United States"}
    assert [r["ticket_id"] for r in voc(desk, **abroad)] == [r["ticket_id"] for r in file_of(desk, "insights/tickets", **abroad)] == [us]
    nothing(desk, **{**chosen, "country": "France"})
    assert tickets(desk, **{**chosen, "country": "France"})["metrics"]["tickets"] == 0 and make(desk, "insights/tickets", expect=422, **{**chosen, "country": "France"}) == EMPTY


# ---- M13 AI insights ------------------------------------------------------------------------

def ai(desk, who="U1", expect=200, **chosen):
    return desk.person(who).get("/ai-insights", expect=expect, **chosen)


def ai_file(desk, shown, who="U1", expect=200, **changes):
    """Download needs the mark of the report on screen."""
    made = make(desk, "ai-activity", who, expect, body={"start": shown["from"] or "", "end": shown["to"] or "", "store": shown["storeId"], "snapshot": shown["snapshot"], **changes})
    return made if expect != 200 else (made, lines(fetch(desk, made, who)))


def test_uat_c08_a_used_draft_is_not_a_sent_reply(desk):
    """C08 · A draft placed in the reply box and not queued counts as one use, with no outgoing mail in the report, the files or the records."""
    p, ticket = enquiry(desk)
    draft = in_reply(p, ticket)
    today = span("2026-12-24")
    for shown in (ai(desk), ai(desk, **today), ai(desk, store="uk", **today)):
        m = shown["metrics"]
        assert (m["generated"], m["approved"], m["rejected"], m["usedInReply"]) == (1, 1, 0, 1) and shown["outbound"] == {"queued": 0, "accepted": 0} and shown["total"] == 3
    _, got = ai_file(desk, ai(desk, **today))
    assert [(r["action"], r["draft"], r["ticket"], r["sent_by_id"]) for r in got] == [(a, draft, ticket, "") for a in ("Draft generated", "Draft approved", "Draft used in reply")]
    held = json.loads(fetch(desk, make(desk, "package")).content)["datasets"]
    assert [e["type"] for e in held["aiEvents"] if e["ticketId"] == ticket] == ["Draft generated", "Draft approved", "Draft used in reply"]
    assert [m["direction"] for m in held["communications"] if m["ticket_id"] == ticket] == ["inbound"]
    assert desk.one("SELECT count(*) AS n FROM outbound_messages")["n"] == 0


def test_uat_c24_ai_activity_belongs_to_the_day_it_happened(desk):
    """C24 · A draft made at 23:59 IST on 24 December and approved and used after midnight counts one generated on the 24th and one approved and one used on the 25th, on screen and in each day's file; neither day has a sent reply."""
    desk.at(india("2026-12-24T23:59:00"))
    p, ticket = enquiry(desk)
    draft = generate(p, ticket)["id"]
    desk.at(india("2026-12-25T00:00:00"))
    decide(p, draft)
    desk.at(india("2026-12-25T00:01:00"))
    use(p, draft)
    days = {"2026-12-24": (1, 0, 0), "2026-12-25": (0, 1, 1)}
    for date, expected in days.items():
        shown = ai(desk, **span(date))
        assert tuple(shown["metrics"][k] for k in ("generated", "approved", "usedInReply")) == expected and shown["outbound"] == {"queued": 0, "accepted": 0}
        made, got = ai_file(desk, shown)
        assert Counter(r["action"] for r in got) == {a: n for a, n in zip(("Draft generated", "Draft approved", "Draft used in reply"), expected, strict=True) if n}
        assert {day(r["time"]) for r in got} == {date} and made["criteria"] == f"All three stores · {date} · {date} · IST"
    assert ai(desk, **span(*days))["total"] == 3 and desk.one("SELECT count(*) AS n FROM outbound_messages")["n"] == 0


def test_uat_c33_the_file_is_the_market_and_dates_on_screen(desk):
    """C33 · Choosing France after a UK report gives French rows only; the mark of an older report, other dates, reversed dates or a market outside the person's own never gives a file; the applied market and dates are named.

    On screen: Download waits while the report refreshes, after a failed refresh and while dates are only typed, and a slow older answer is ignored.
    """
    p, uk = enquiry(desk)
    in_reply(p, uk)
    french, fr = enquiry(desk, n=2, mailbox="fr")
    generate(french, fr)
    before, after = ai(desk, store="uk"), ai(desk, store="fr")
    assert (before["scope"], after["scope"]) == ("Phoenix UK", "Phoenix France") and {r["ticketId"] for r in before["rows"]} == {uk} and {r["ticketId"] for r in after["rows"]} == {fr}
    moved = "Activity changed. Review the updated report before downloading."
    assert ai_file(desk, before, expect=409, store="fr") == moved  # France chosen, the UK report still shown
    made, got = ai_file(desk, after)
    assert [(r["ticket"], r["store"], r["action"]) for r in got] == [(fr, "fr", "Draft generated")] and uk not in fetch(desk, made).text and made["criteria"] == "Phoenix France · All dates · today · IST"
    assert ai_file(desk, after, expect=409, store="uk") == moved  # and back again: the French answer is now the old one
    assert {r["ticket"] for r in ai_file(desk, ai(desk, store="uk"))[1]} == {uk}
    dated = ai(desk, store="fr", **span("2026-12-24"))
    assert ai_file(desk, dated)[0]["criteria"] == "Phoenix France · 2026-12-24 · 2026-12-24 · IST"
    assert ai_file(desk, dated, expect=409, start="2026-12-23") == moved  # dates edited, not applied
    ai(desk, expect=422, store="fr", **span("2026-12-24", "2026-12-23"))
    ai_file(desk, dated, expect=422, start="2026-12-24", end="2026-12-23")
    desk.person("U1").call("POST", "/exports/ai-activity", {"start": "", "end": "", "store": "fr"}, expect=422)  # after a failed refresh there is no mark to send
    empty = ai(desk, store="us")
    assert empty["total"] == 0 and ai_file(desk, empty, expect=422) == EMPTY
    assert [s["id"] for s in ai(desk, "U4")["stores"]] == ["uk"] and ai(desk, "U4", expect=403, store="fr")
    ai_file(desk, after, "U4", expect=403)
    used = [r for r in ai_file(desk, ai(desk, store="uk"))[1] if r["action"] == "Draft used in reply"]
    assert len(used) == 1 and used[0]["sent_by_id"] == "" and ai(desk, store="uk")["outbound"] == {"queued": 0, "accepted": 0}


# ---- M14 Exports ----------------------------------------------------------------------------

def links_need_access(desk, *made):
    """Additional challenge: a file made while Divya could export stops opening once their role may not."""
    for m in made:
        assert fetch(desk, m, "U5")
    without(desk, "export", "head")
    assert desk.person("U5").call("GET", f"/exports/{made[0]['id']}/file").status_code == 401  # the open session ends
    desk.person("U5", fresh=True)
    for m in made:
        assert fetch(desk, m, "U5", expect=403) == CHANGED
    assert desk.person("U5").call("GET", "/exports").status_code == 403


def test_uat_r02_the_two_missed_task_files_agree(desk):
    """R02 · Missed ticket follow-ups downloaded from Insights and from View all missed tasks hold the same tasks, and both state the missed deadline window, the market and the source; a saved link stops with export access."""
    desk.at(india("2026-12-18T10:00:00"))
    call(desk, SIZES, answered=False)
    call(desk, MODELS, customer=ZARA, answered=False)
    ring(desk.person("U2"))  # a missed US call has its own follow-ups, of another source
    desk.at("2026-12-23T09:00:00.000Z")
    desk.person("U1").get("/tasks", view="Overdue")
    desk.at(NOW)
    records = Records(desk)
    for country in ("", "United Kingdom"):
        where = {"country": country} if country else {}
        expected = missed_in(records, "2026-11-24", "2026-12-23", "ticket", country)
        assert len(expected) >= 2 - bool(country)
        shown = tickets(desk, source="ticket", **where)
        from_report = file_of(desk, "insights/missed", source="ticket", **where)
        listed = {"view": "Missed in period", "start": shown["period"]["from"], "end": shown["period"]["to"], "missed_source": "ticket", **where}
        from_list = file_of(desk, "follow-ups", **listed)
        assert {r["task_id"] for r in from_report} == {r["task_id"] for r in from_list} == expected and len(from_report) == len(from_list) == len(expected) == shown["missed"]["total"] == desk.person("U1").get("/tasks", **listed)["total"]
        for scope in {r["report_scope"] for r in (*from_report, *from_list)}:
            assert "2026-11-24 to 2026-12-23 IST" in scope and (country or "All countries") in scope and "ticket" in scope.split(" · ")
        assert {r["source_type"] for r in from_list} == {"ticket"} and all("2026-11-24" <= day(r["first_missed_deadline"]) <= "2026-12-23" for r in from_list)
    assert len(missed_in(records, "2026-11-24", "2026-12-23")) > len(missed_in(records, "2026-11-24", "2026-12-23", "ticket"))  # so the source did narrow the files
    links_need_access(desk, make(desk, "insights/missed", "U5", source="ticket"), make(desk, "follow-ups", "U5", view="Missed in period", missed_source="ticket"))


def test_uat_r06_an_exact_ticket_number_means_that_ticket(desk):
    """R06 · A complete ticket number returns that ticket's question alone; Include linked tickets is a choice that adds the linked one, counts one conversation and names the scope in the preview and the file; other words still search widely; a linked ticket outside the person's markets is never disclosed."""
    first = call(desk, asked(desk, SIZES, text="Which size suits a caravan?"))
    second = linked_order(desk, first, MODELS)
    get = lambda **more: (made := dataset(desk, "Questions", **more), lines(fetch(desk, made)))
    made, got = get(q=first)
    assert [r["ticket_id"] for r in got] == [first] and {r["question_scope"] for r in got} == {"exact_ticket"} and "Exact ticket only" in made["criteria"] and "Exact ticket only" in made["preview"]
    made, got = get(q=first, linked=True)
    assert sorted(r["ticket_id"] for r in got) == sorted([first, second]) and len({r["contact_id"] for r in got}) == 1 and {r["question_scope"] for r in got} == {"ticket_with_linked"}
    assert "Including linked tickets" in made["criteria"] and "Including linked tickets" in made["preview"] and "2 tickets · 1 conversations" in made["note"]
    assert [r["ticket_id"] for r in get(q=first.lower())[1]] == [first]  # the wider choice is not remembered
    assert sorted(r["ticket_id"] for r in get(q="maya.demo@example.com")[1]) == sorted([first, second]) and [r["ticket_id"] for r in get(q="caravan")[1]] == [first]
    # The linked order moves to another market: a UK manager gets their own ticket and no trace of the other.
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE tickets SET data=data||'{\"country\":\"United States\"}'::jsonb WHERE id=:i"), {"i": second})
    seen = fetch(desk, dataset(desk, "Questions", "U4", q=first, linked=True), "U4")
    assert [r["ticket_id"] for r in lines(seen)] == [first] and second not in seen.text and "OTHER-501" not in seen.text
    dataset(desk, "Questions", "U4", expect=422, q=second)
    links_need_access(desk, dataset(desk, "Questions", "U5", q=first))


def test_uat_r12_an_additional_topic_finds_the_case_in_three_datasets(desk):
    """R12 · Post-treatment options, the second topic of one ticket, finds the same ticket in Tickets and Questions and its customer in Customers."""
    ticket = call(desk, SIZES, POST)
    found = {name: lines(fetch(desk, dataset(desk, name, q="Post-treatment options"))) for name in ("Tickets", "Questions", "Customers")}
    assert {name: len(r) for name, r in found.items()} == {"Tickets": 1, "Questions": 1, "Customers": 1}
    assert found["Tickets"][0]["ticket_id"] == found["Questions"][0]["ticket_id"] == ticket and found["Questions"][0]["category_id"] == POST
    assert found["Customers"][0]["id"] == found["Tickets"][0]["customer_id"] == found["Questions"][0]["customer_id"] == MAYA
    links_need_access(desk, *(dataset(desk, name, "U5", q="Post-treatment options") for name in found))


def test_uat_r18_formula_text_is_safe_in_csv_and_whole_in_json(desk):
    """R18 · =test, "réponse" stands in the CSV as marked text with its quotes and accent, and in the stored record and the complete JSON exactly as typed."""
    text = '=test, "réponse"'
    ticket = call(desk, SIZES, description=text)
    made = dataset(desk, "Tickets", q=ticket)
    raw = fetch(desk, made).content.decode("utf-8-sig")
    assert '"\'=test, ""réponse"""' in raw
    row, = csv.DictReader(io.StringIO(raw, newline=""))
    assert row["customer_message"] == "'" + text
    held = json.loads(fetch(desk, make(desk, "package")).content)["datasets"]["tickets"]
    assert next(t for t in held if t["ticket_id"] == ticket)["customer_message"] == text == Records(desk).tickets[ticket]["description"]
    links_need_access(desk, dataset(desk, "Tickets", "U5", q=ticket))


def test_uat_r21_a_new_ticket_owner_does_not_take_over_the_answer(desk):
    """R21 · Assigning the ticket to Brinda changes the ticket owner only; the question and its follow-up stay with Ramesh in all three files."""
    ticket = call(desk, SIZES, answered=False)
    send(desk.person("U1"), "assignment", {"ownerId": "U3"}, ticket)
    t, q, f = (next(iter(lines(fetch(desk, dataset(desk, name, q=ticket))))) for name in ("Tickets", "Questions", "Follow-ups"))
    assert (t["owner_id"], q["owner_id"], f["owner_id"]) == ("U3", "U1", "U1") and t["ticket_id"] == q["ticket_id"] == f["ticket_id"] == ticket and f["question_id"] == q["question_id"]
    links_need_access(desk, *(dataset(desk, name, "U5", q=ticket) for name in ("Tickets", "Questions", "Follow-ups")))


# ---- every figure counted again -------------------------------------------------------------

SCOPES = ({}, {"country": "United Kingdom"}, {"country": "France"}, {"channel": "Call"}, {"productId": "SKU-1"}, {"queryTypeId": "QUE-2", "parentId": PRODUCT}, {"country": "United States", "childId": DELAY})
PERIODS = (("2026-12-24", "2026-12-24"), ("2026-12-17", "2026-12-23"), ("2026-11-25", "2026-12-24"), ("2026-10-26", "2026-12-24"), ("2026-11-30", "2026-12-01"), ("2020-01-01", "2020-01-31"))


def test_question_reports_agree_with_a_second_count(desk):
    """Totals, previous period, rates, delays past due, coverage, groups, pairs and the 7, 30 and 60 day rankings, recounted from the stored questions for seven scopes and six periods, one of them empty."""
    r = busy_weeks(desk)
    assert len(r.questions) > 50 and {q["status"] for q in r.questions} == {"Answered", "Follow-up"} and any(q["status"] == "Answered" and not q["immediate"] for q in r.questions)
    whole = question_figures(r, r.raised("2026-10-26", "2026-12-24"))
    assert all(whole[k] > 5 for k in ("immediate", "answeredLater", "pending", "overdue")) and whole["contacts"] < whole["tickets"] < whole["questions"]  # nothing below is compared with nothing
    kinds = {"enquiries": "QUE-2", "complaints": "QUE-1"}
    for where in SCOPES:
        for start, end in PERIODS:
            chosen, label = {**where, **span(start, end)}, (where, start, end)
            shown, found = questions(desk, **chosen), r.raised(start, end, **where)
            same(shown["metrics"], question_figures(r, found), label)
            length = (moment(end) - moment(start)).days + 1
            same(shown["previous"], question_figures(r, r.raised(add(start, -length), add(start, -1), **where)), label)
            made = {t["id"] for t in r.created(start, end, **{k: v for k, v in where.items() if k == "country"})}
            mine = sum(q["ticket"] in made for q in found)
            assert shown["cohort"] == {"questions": mine, "tickets": len(made), "perTicket": pytest.approx(mine / len(made)) if made else None}, label
            assert shown["coverage"]["covered"] == len(made & {q["ticket"] for q in r.questions}) and shown["coverage"]["covered"] + shown["coverage"]["withoutQuestions"] == len(made)
            summary = voc(desk, "summary", **chosen)
            figures = question_figures(r, found)
            pct = lambda v: "" if v is None else f"{v:.1f}"
            assert count_of(summary[0]) == {"questions": figures["questions"], "tickets": figures["tickets"], "conversations": figures["contacts"], "answered_immediately": figures["immediate"], "answered_later": figures["answeredLater"], "pending": figures["pending"], "overdue": figures["overdue"]}
            assert (summary[0]["immediate_pct"], summary[0]["pending_pct"]) == (pct(figures["immediateRate"]), pct(figures["pendingRate"]))
            topics, products, compared, talks = {}, {}, {}, {}
            for q in found:
                topics.setdefault(q["categoryId"], []).append(q)
                talks.setdefault(q["contact"], set()).add(q["categoryId"])
                if q["queryTypeId"] == "QUE-2":
                    for p in q["productIds"]:
                        products.setdefault(p, []).append(q)
                    for pair in combinations(sorted(q["productIds"]), 2):
                        compared.setdefault(pair, []).append(q)
            pairs = Counter(p for held in talks.values() for p in combinations(sorted(held), 2))
            group = lambda name, key=str: {key(x["group_id"]): (int(x["tickets"]), int(x["questions"])) for x in summary if x["group"] == name}
            counted = lambda rows: {k: (len({q["ticket"] for q in v}), len(v)) for k, v in rows.items()}
            assert group("Topic") == counted(topics) and group("Product enquiries") == counted(products), label
            assert group("Product comparison", lambda i: tuple(sorted(json.loads(i)))) == counted(compared), label
            assert {tuple(sorted(json.loads(x["group_id"]))): int(x["conversations"]) for x in summary if x["group"] == "Topics together"} == dict(pairs), label
            if found:
                assert sorted(x["question_id"] for x in voc(desk, **chosen)) == sorted(q["id"] for q in found), label
        for kind, type_id in kinds.items():
            windows = questions(desk, mode="windows", kind=kind, **where)["groups"]["windows"]
            in_file = []
            for w, days in zip(windows, (7, 30, 60), strict=True):
                assert (w["from"], w["to"]) == (add(r.today, 1 - days), r.today)  # these windows end today
                topics = {}
                for q in r.raised(w["from"], w["to"], **where):
                    if q["queryTypeId"] == type_id:
                        topics.setdefault(q["categoryId"], []).append(q)
                scores = {k: (len({q["ticket"] for q in v}), len(v)) for k, v in topics.items()}
                assert {g["id"]: (g["count"], g["questions"]) for g in w["groups"]} == scores
                assert [(g["count"], g["questions"]) for g in w["groups"]] == sorted(scores.values(), reverse=True)
                in_file += [(str(days), str(n + 1), g["id"], str(g["count"]), str(g["questions"]), w["from"], w["to"]) for n, g in enumerate(w["groups"])]
            if in_file:
                assert [(x["days"], x["rank"], x["group_id"], x["tickets"], x["questions"], x["from_ist"], x["to_ist"]) for x in voc(desk, "rankings", kind=kind, mode="windows", **where)] == in_file
            else:
                assert make(desk, "insights/questions/rankings", expect=422, kind=kind, mode="windows", **where) == EMPTY


def test_ticket_reports_agree_with_a_second_count(desk):
    """Totals, on-time rate, lateness, medians, customer waiting time, entry delay, missed follow-ups and the 7, 30 and 60 day complaint rankings, recounted from the stored tickets and tasks for seven scopes and six periods, one of them empty."""
    r = busy_weeks(desk)
    whole = ticket_figures(r, r.created("2026-10-26", "2026-12-24"))
    assert all(whole[k] > 5 for k in ("complaints", "enquiries", "late", "openOverdue", "receiptCount", "lagCount")) and 0 < whole["onTimeRate"] < 100  # nothing below is compared with nothing
    for where in SCOPES:
        for start, end in PERIODS:
            chosen, label = {**where, **span(start, end)}, (where, start, end)
            shown, found = tickets(desk, **chosen), r.created(start, end, **where)
            same(shown["metrics"], ticket_figures(r, found), label)
            length = (moment(end) - moment(start)).days + 1
            same(shown["previous"], ticket_figures(r, r.created(add(start, -length), add(start, -1), **where)), label)
            if found:
                got = {x["ticket_id"]: x for x in file_of(desk, "insights/tickets", **chosen)}
                assert set(got) == {t["id"] for t in found}, label
                for t in found:
                    if t.get("received") and str(t.get("slaBasis") or "").startswith("Customer receipt"):
                        assert int(got[t["id"]]["entry_lag_minutes"]) == int(hours(t["received"], t["created"]) * 60)
                        assert got[t["id"]]["customer_resolution_minutes"] == (str(int(hours(t["received"], t["resolvedAt"]) * 60 + 1e-6)) if t.get("resolvedAt") else "")
            else:
                assert make(desk, "insights/tickets", expect=422, **chosen) == EMPTY
            if set(where) <= {"country"}:
                expected = missed_in(r, start, end, country=where.get("country"))
                assert shown["missed"]["total"] == len(expected) and shown["missed"]["previous"] == len(missed_in(r, add(start, -length), add(start, -1), country=where.get("country"))), label
                assert shown["missed"]["completed"] == sum(r.tasks[i]["status"] == "completed" for i in expected)
                if expected:
                    assert {x["task_id"] for x in file_of(desk, "insights/missed", **chosen)} == expected
        for w, days in zip(tickets(desk, **where)["windows"], (7, 30, 60), strict=True):
            assert (w["days"], w["from"], w["to"]) == (days, add(r.today, -days), add(r.today, -1))  # these windows end yesterday
            complaints = [t for t in r.created(w["from"], w["to"], **where) if t["queryTypeId"] == "QUE-1"]
            assert w["total"] == len(complaints)
            for level, key in (("parents", lambda t: r.main(t["categoryId"])), ("children", lambda t: t["categoryId"])):
                scores = Counter(map(key, complaints))
                assert {g["parentId"] if level == "parents" else g["childId"]: g["count"] for g in w[level]} == (scores if len(scores) <= 10 else {k: v for k, v in scores.items() if k in {g["childId"] for g in w[level]}})
                assert [g["count"] for g in w[level]] == sorted(scores.values(), reverse=True)[:10]
