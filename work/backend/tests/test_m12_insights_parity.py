"""Both reports, the missed follow-ups and the safety summary beside the approved code, on ordinary and unusual records."""
import copy
import random

import pytest

import portal
from phoenix.domain import insights
from phoenix.errors import Refused
from phoenix.js import from_ms, ms
from reference import ANCHOR, differences, tidy

DAY, HOUR = 86400000, 3600000
NOW = ms(ANCHOR)
SIMPLE = {"brand": "All brands", "country": "All countries"}
MISSED = portal.handler("const insights=input.f,reportOwner=input.by||'All',reportSource=input.kind||'All',ticket=id=>db.tickets.find(t=>t.id===id),isOverdue=t=>t.status==='open'&&new Date(t.dueAt)<new Date(now());"
                        "function dateShift(date,n){let d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}" + portal.cut("function reportScope(", "\nfunction followupInsights"),
                        "const r=reportTasks(),days=Math.round((new Date(insights.to)-new Date(insights.from))/86400000)+1,open=flow.open().filter(t=>isOverdue(t)&&reportScope(t));"
                        "return {rows:r.map(t=>t.id),previous:flow.missed(dateShift(insights.from,-days),dateShift(insights.from,-1)).filter(reportScope).length,completed:r.filter(t=>t.status==='completed').length,overdue:open.length,"
                        "tickets:new Set(r.map(t=>t.ticketId).filter(Boolean)).size,unknown:db.tasks.filter(t=>t.coverage!=='complete'&&reportScope(t)).length,timing:missedSummary(r,db.tickets),safety:safetySummary(db,user(),insights.from,insights.to,reportScope)};")


def same(pair, js, py, input):
    return pair.step(js, lambda ws, u, i: py(ws, u, i), input=input, state=False)


def slim(report):
    """Groups carry their rows; the numbers of each group are compared through its question IDs."""
    ids = lambda gs: [{"id": g["id"], "name": g["name"], "count": g["count"], "rows": [r["question_id"] for r in g["rows"]]} for g in gs]  # noqa: E731
    return {**report, "previous": [r["question_id"] for r in report["previous"]], "windows": [{**w, "enquiries": ids(w["enquiries"]), "complaints": ids(w["complaints"])} for w in report["windows"]], **{k: ids(report[k]) for k in ("topics", "parents", "products", "comparisons", "together")}}


SLIM = ("(()=>{const r=questionAnalytics(db,input,now),ids=gs=>gs.map(g=>({id:g.id,name:g.name,count:g.count,rows:g.rows.map(x=>x.question_id)}));return {...r,previous:r.previous.map(x=>x.question_id),windows:r.windows.map(w=>({...w,enquiries:ids(w.enquiries),complaints:ids(w.complaints)})),"
        "topics:ids(r.topics),parents:ids(r.parents),products:ids(r.products),comparisons:ids(r.comparisons),together:ids(r.together)};})()")


def tickets(pair, **f):
    return same(pair, "categoryAnalytics(db,input,now)", lambda ws, u, i: insights.ticket_report(ws, i), {**SIMPLE, **f})


def questions(pair, **f):
    return same(pair, SLIM, lambda ws, u, i: slim(insights.question_report(ws, i)), f)


def missed(pair, by="", kind="", **f):
    def ours(ws, u, i):
        r = insights.missed_report(ws, i["f"], i["by"], i["kind"])
        return {**r, "rows": [t["id"] for t in r["rows"]], "timing": {k: v for k, v in r["timing"].items()}, "safety": insights.safety_summary(ws, u, i["f"]["from"], i["f"]["to"], insights.in_scope(ws, i["f"], i["by"], i["kind"]))}
    return same(pair, MISSED, ours, {"f": {**SIMPLE, **f}, "by": by, "kind": kind})


def replace(pair, **parts):
    """The same records on both sides."""
    pair.ref.ask(run="(()=>{Object.assign(db,input);return null})()", input=parts)
    pair.state.update(copy.deepcopy(parts))


def _some(rng, *choices):
    return rng.choice(choices)


def _moment(rng, days=70):
    """Mostly inside the reporting windows, sometimes exactly on a day boundary in IST."""
    at = NOW - rng.randrange(0, days * DAY, 60000)
    if rng.random() < .3:
        at = (at + 19800000) // DAY * DAY - 19800000 + rng.choice((0, -1, 1, 0))
    return from_ms(at)


def busy(pair, seed, count=60):
    """Tickets, questions and tasks of every kind the desk can hold, including older incomplete records."""
    rng, base = random.Random(seed), pair.state["tickets"]
    nodes, products, people = pair.state["categoryNodes"], pair.state["masters"]["Products"], [u["id"] for u in pair.state["users"]]
    channels = pair.state["masters"]["Query Channels"]
    made, tasks = [], []
    for n in range(count):
        node, created = rng.choice(nodes), _moment(rng)
        t = {**copy.deepcopy(rng.choice(base)), "id": f"FZ-{n:04d}", "created": created, "test": rng.random() < .05, "status": _some(rng, "Open", "In progress", "Resolved", "Closed"), "country": _some(rng, "United Kingdom", "United States", "France"), "questions": [], "relatedTicketIds": [f"FZ-{rng.randrange(count):04d}" for _ in range(rng.randrange(3))]}
        for k in ("contactId", "categorySnapshot", "resolvedAt", "resolutionDue", "slaBasis", "received", "channelId", "shopifyLink"):
            t.pop(k, None)
        if rng.random() < .9:
            t.update(categoryId=node["id"], queryTypeId=node["queryTypeId"])
        else:
            t.update(categoryId=_some(rng, "CAT-15", "GONE", ""), queryTypeId=_some(rng, "", node["queryTypeId"]), category=_some(rng, "", "Needs classification", "Complaint > Old name > Older child"), type=_some(rng, "Complaint", "Enquiry", ""))
        if rng.random() < .5:
            t["contactId"] = f"FZ-{rng.randrange(count):04d}" if rng.random() < .8 else "GONE-1"
        t["channel"] = _some(rng, *[c["name"] for c in channels], "Old channel", "Letter")
        if rng.random() < .3:
            t["channelId"] = rng.choice(channels)["id"]
        t["productId"], t["sku"] = _some(rng, "", *[p["id"] for p in products]), _some(rng, "", *[p["sku"] for p in products])
        if rng.random() < .8:
            t["received"] = from_ms(ms(created) - rng.choice((0, 60000, 90000, 5 * HOUR, 50 * HOUR, -60000)))
        if rng.random() < .8:
            t["resolutionDue"] = from_ms(ms(created) + rng.randrange(0, 96 * HOUR, 60000))
        t["slaBasis"] = _some(rng, "Customer receipt · 72 hours", "Receipt unavailable · entry time", "Ticket created")
        if t["status"] in ("Resolved", "Closed") and rng.random() < .9:
            t["resolvedAt"] = _some(rng, t.get("resolutionDue") or created, from_ms(ms(created) + rng.randrange(-HOUR, 120 * HOUR, 1000)))
        for i in range(rng.choice((0, 0, 1, 2, 3, 5))):
            leaf, asked = rng.choice(nodes), rng.sample([p["id"] for p in products], rng.randrange(0, min(4, len(products)))) + (["PROD-GONE"] if rng.random() < .1 else [])
            if rng.random() < .1:
                asked = [*asked, *asked[:1]]
            answered = rng.random() < .6
            q = {"id": f"{t['id']}-Q{i + 1}", "text": _some(rng, "", "How long does the filter last?", "Où trouver la pièce ?", "Order 1002 GB"), "categoryId": leaf["id"], "queryTypeId": leaf["queryTypeId"], "type": _some(rng, "Complaint", "Enquiry"), "category": leaf["name"], "productIds": asked, "productNames": [f"Old {p}" for p in asked][:rng.randrange(5)],
                 "status": "Answered" if answered else "Follow-up", "immediate": answered and rng.random() < .6, "createdAt": _some(rng, created, _moment(rng)), "createdById": rng.choice(people), "primary": i == 0, "origin": _some(rng, "", "Manual"), "history": [{"at": created, "actorId": "U2", "action": "Recorded", "secret": "x", "before": {"ownerId": "U2", "productIds": ["A", 3]}, "after": {"dueAt": created, "note": "hidden"}}] if rng.random() < .4 else []}
            if rng.random() < .06:
                q["categoryId"] = _some(rng, "CAT-15", "GONE")
            if rng.random() < .04:
                q["createdAt"] = ""
            if rng.random() < .05:
                q["test"] = True
            if rng.random() < .3:
                q[_some(rng, "sourceCallId", "sourceMessageId")] = "SRC-1"
            if rng.random() < .3:
                q["categorySnapshot"] = {"categoryId": leaf["id"], "parentId": "MAIN-1", "parentName": "Then", "childName": "Child then", "path": "Complaint > Then", "capturedAt": created, "extra": {"no": 1}}
            if answered:
                q.update(answeredAt=_moment(rng), answeredById=rng.choice([*people, "GONE"]))
            else:
                q.update(ownerId=rng.choice(people), dueAt=from_ms(NOW + rng.choice((-1, 1, 0)) * rng.randrange(0, 5 * DAY, 60000)))
                if rng.random() < .7:
                    q["taskId"] = f"TF-{len(tasks)}"
                    tasks.append((t, q["id"] if rng.random() < .9 else "other", q["dueAt"]))
            t["questions"].append(q)
        if rng.random() < .3:
            tasks.append((t, "", _moment(rng)))
        made.append(t)
    shape, rows = pair.state["tasks"][0], []
    for n, (t, question_id, due) in enumerate(tasks):
        x = {**copy.deepcopy(shape), "id": f"TF-{n}", "ticketId": t["id"] if rng.random() < .95 else "", "sourceId": t["id"], "sourceType": _some(rng, "ticket", "request", "call"), "step": "question" if question_id else "decision", "questionId": question_id, "ownerId": rng.choice(people), "dueAt": due, "originalDueAt": due,
             "status": _some(rng, "open", "open", "completed", "cancelled"), "coverage": _some(rng, "complete", "complete", "complete", "sample"), "test": rng.random() < .04}
        for k in ("firstMissedAt", "ownerAtFirstMiss", "completedAt", "safetyReview", "backupId"):
            x.pop(k, None)
        if ms(due) < NOW and (x["status"] == "open" or rng.random() < .5):
            x.update(firstMissedAt=due)
            if rng.random() < .8:
                x["ownerAtFirstMiss"] = rng.choice(people)
        if x["status"] == "completed":
            x["completedAt"] = _moment(rng)
        if rng.random() < .3:
            at = _moment(rng, 20)
            x["safetyReview"] = {"at": at, **({"reviewedAt": from_ms(ms(at) + rng.randrange(-HOUR, 90 * HOUR, 7000)), "reviewedBy": "U4", "decision": _some(rng, "Escalation action completed", "Reviewed and cleared")} if rng.random() < .7 else {}), **({"customerOutcome": {"at": at}} if rng.random() < .4 else {})}
        rows.append(x)
    replace(pair, tickets=[*made, *base], tasks=[*rows, *pair.state["tasks"]])
    return rng


def choices(pair, rng):
    """Some filters, usually ones that can match."""
    node, period = rng.choice(pair.state["categoryNodes"]), {}
    if rng.random() < .8:
        end = rng.randrange(0, 45)
        day = insights.day_of(ANCHOR)
        period = {"to": insights.shift(day, -end), "from": insights.shift(day, -end - rng.choice((0, 1, 6, 29, 40)))}
    pick = {"queryTypeId": node["queryTypeId"], "parentId": rng.choice((node["parentId"] or node["id"], "unclassified")), "childId": node["id"], "categoryId": node["id"], "productId": rng.choice(pair.state["masters"]["Products"])["id"],
            "channel": rng.choice([c["name"] for c in pair.state["masters"]["Query Channels"]] + ["Old channel", "Letter", "QUE-3", "Nothing"]), "country": rng.choice(("United Kingdom", "France", "All countries")), "brand": rng.choice(("All brands", "Phoenix Gravity Water Filters", "Other"))}
    return {**period, **{k: v for k, v in pick.items() if rng.random() < .2}}


def test_the_ordinary_desk(pair):
    week = {"from": "2026-12-22", "to": "2026-12-28"}
    for f in ({"from": "2026-11-29", "to": "2026-12-28"}, week, {"from": "2026-12-29", "to": "2026-12-29"}, {"from": "2020-01-01", "to": "2020-01-31"}):
        tickets(pair, **f)
        questions(pair, **f)
        for person in ("U1", "U4", "U5", "U2"):
            pair.acting(person)
            missed(pair, **f)
    questions(pair)


@pytest.mark.parametrize("f", [{"from": "", "to": ""}, {"from": "2026-02-30", "to": "2026-12-28"}, {"from": "2026-12-28", "to": "2026-12-27"}, {"from": "28/12/2026", "to": "2026-12-28"}, {"from": "2026-12-28T00:00", "to": "2026-12-28"}])
def test_impossible_dates_are_refused(pair, f):
    tickets(pair, **f)
    if f["from"]:
        questions(pair, **f)


def test_a_month_that_does_not_exist_is_refused(pair):
    with pytest.raises(Refused):
        insights.date_range("2026-13-01", "2026-12-28")


@pytest.mark.parametrize("seed", range(12))
def test_busy_desks_count_the_same(pair, seed):
    rng = busy(pair, seed)
    channel = pair.state["masters"]["Query Channels"][1]
    if seed % 3 == 0:  # an old name, first clear and then ambiguous
        channel = {**channel, "aliases": ["Old channel"]}
        rows = [channel if c["id"] == channel["id"] else {**c, **({"aliases": ["Old channel"]} if seed % 2 and c is pair.state["masters"]["Query Channels"][0] else {})} for c in pair.state["masters"]["Query Channels"]]
        replace(pair, masters={**pair.state["masters"], "Query Channels": rows})
    if seed % 4 == 1:  # a renamed query type is still followed by its ID
        replace(pair, masters={**pair.state["masters"], "Query Types": [{**q, "name": "Problem"} if q["name"] == "Complaint" else q for q in pair.state["masters"]["Query Types"]]})
    for _ in range(14):
        f = choices(pair, rng)
        whole = {"from": "2026-11-29", "to": "2026-12-28", **f}
        tickets(pair, **whole)
        extra = {"status": rng.choice(("", "", "Answered", "Immediate", "Later", "Follow-up")), "q": rng.choice(("", "", "FZ-0003", "fz-0010", "Q1", "FZ-0004-Q2", "1002gb", "où trouver", "filter last", "DEMO-1", "+44 7700", "77009", "true", "gone")), "includeLinked": rng.random() < .5}
        questions(pair, **{**f, **extra})
        pair.acting(rng.choice(("U1", "U4", "U5", "U3")))
        missed(pair, by=rng.choice(("", "", "U2", "U4")), kind=rng.choice(("", "", "ticket", "call")), **whole)
    same(pair, "questionSummaryRows(questionAnalytics(db,input,now),now)", lambda ws, u, i: insights.summary_rows(insights.question_report(ws, i), ws.now), {})
    for kind in insights.KINDS:
        same(pair, "questionRankingRows(questionAnalytics(db,{},now),now,input.kind)", lambda ws, u, i: insights.ranking_rows(insights.question_report(ws, {}), ws.now, i["kind"]), {"kind": kind})


@pytest.mark.parametrize("seed", range(4))
def test_a_moved_category_leaves_the_filter_with_a_notice(pair, seed):
    rng = random.Random(seed)
    nodes = [dict(n) for n in pair.state["categoryNodes"]]
    roots = [n["id"] for n in nodes if not n["parentId"]]
    for n in nodes:
        if n["parentId"] and rng.random() < .4:
            n["parentId"] = rng.choice([*roots, "GONE"])
        if rng.random() < .2:
            n["queryTypeId"] = rng.choice(pair.state["masters"]["Query Types"])["id"]
    replace(pair, categoryNodes=nodes)
    replace(pair, **{k: pair.state[k] for k in ()})
    for _ in range(40):
        f = {"queryTypeId": rng.choice(("", rng.choice(nodes)["queryTypeId"])), "parentId": rng.choice(("", "unclassified", "GONE", rng.choice(nodes)["id"])), "childId": rng.choice(("", "GONE", rng.choice(nodes)["id"])), "categoryId": ""}

        def ours(ws, u, i):
            kept, notice = insights.refresh_scope(ws, i)
            return {"f": {k: kept[k] for k in f}, "notice": notice}
        same(pair, "(()=>{const f={...input},n=refreshCategoryScope(db,f).replace(/<[^>]+>/g,'');return {f:{queryTypeId:f.queryTypeId,parentId:f.parentId,childId:f.childId,categoryId:f.categoryId},notice:n};})()", ours, f)


def test_names_sort_as_on_the_approved_screens(pair):
    from phoenix.domain.collate import alphabetical
    names = ["Water taste", "water Taste", "Water > filter", "Water-filter", "Water (no child)", "Élan", "Elan", "elan", "Zebra", "8 L filter", "12 L filter", "A + B", "A, B", "A/B", "Order's", "Orders", "Œuvre", "Direct:MAIN-1", "direct:MAIN-10", "direct:MAIN-2", "É", "Ez", "e", "", " A", "A&B", "Refund – cash", "Refund - cash"]
    theirs = pair.ref.ask(run="input.slice().sort((a,b)=>a.localeCompare(b))", input=names)["value"]
    found = sorted(names, key=alphabetical)
    assert not list(differences(tidy(theirs), tidy(found))), (theirs, found)
