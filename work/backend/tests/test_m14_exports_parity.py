"""Every file beside the approved one: the same rows, cells, criteria, totals and history, for every person."""
import copy
import csv
import io
import json
import random

import pytest

import portal
from phoenix.domain import downloads, exports, insights, review_package
from phoenix.errors import Refused
from phoenix.workspace import MemoryStore, Workspace
from reference import differences, tidy
from test_m11_knowledge_parity import decide, drafted, enquiry, queue, use
from test_m12_insights_parity import busy, choices

EVERYONE = ("U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER")
SEARCHES = ("", "EMAIL-1", "uk", "1001", "maya", "Household.demo@example.com", "+44 7700", "leak", "nothing like this", "PHX-1048", " phx-1048 ", "=1", "DEMO-104")


def read(text):
    """The file as a spreadsheet reads it. A cell holding JSON is compared by its meaning, not by the order of its keys."""
    rows = list(csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline="")))
    assert text.startswith("\ufeff") and all(len(r) == len(rows[0]) for r in rows) and len(set(rows[0])) == len(rows[0])

    def value(cell):
        if cell[:1] in "[{":
            try:
                return tidy(json.loads(cell), by_desk=True)
            except ValueError:
                return cell
        return cell
    return [{k: v for k, v in zip(rows[0], map(value, r), strict=True) if v != ""} for r in rows[1:]]


def compare(theirs, ours, searched=False):
    assert theirs["said"].startswith("Export ready") == (ours["file"] is not None), f"reference: {theirs['said']} · port: {ours['said']}"
    if theirs["said"].startswith("Denied"):
        assert ours["log"]["action"] == "Denied" and (not theirs["log"] or theirs["log"]["text"] == ours["log"]["text"])
        return None
    if ours["said"].startswith("This dataset is outside") and theirs["log"]["action"] == "Empty":
        return None  # documented difference: someone without the dataset is told so, never whether it holds a match
    if searched and ours["said"].startswith("No matching rows in your download scope") and theirs["said"] == "There are no matching rows to export.":
        return None  # documented difference: a search is answered the same whether or not another market holds a match
    if not ours["file"]:
        assert ours["said"] == theirs["said"]
    a, b = theirs["file"], ours["file"]
    if a:
        assert {k: a[k] for k in ("name", "rows", "criteria", "scopeLabel")} == {k: b[k] for k in ("name", "rows", "criteria", "scopeLabel")}
        found = list(differences(read(a["text"]), read(b["text"])))
        assert not found, "\n".join(found[:12])
    words = [x["log"]["text"].split(" · ")[:-1] if a else x["log"]["text"] for x in (theirs, ours)]  # the last part lists the columns
    assert words[0] == words[1]
    return b


def ours(pair, build):
    ws = Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)
    user = ws.actor = ws.users.get(pair.user_id)
    before = len(ws.admin_log.all())
    try:
        file, said = build(ws, user), "Export ready"
        downloads.audit(ws, user, file.name, "Created", file.criteria, file.count, file.columns)
    except Refused as problem:
        file, said = None, problem.message
        problem.record(ws)
    assert len(ws.admin_log.all()) == before + 1
    log = ws.admin_log.all()[0]
    return {"said": said, "log": log, "file": file and {"name": file.name, "rows": file.count, "criteria": file.criteria, "scopeLabel": file.scope.label, "text": file.text}}


def ask(pair, js, input, build):
    theirs = pair.ref.ask(at=pair.now, **{"as": pair.user_id}, run=js, input=input)
    if "error" in theirs:  # the page stops before it makes a file
        assert theirs["error"].endswith("permission is required."), theirs
        theirs = {"value": {"said": "Denied " + theirs["error"], "file": None, "log": None}}
    return compare(theirs["value"], ours(pair, build), bool(input.get("q")))


def dataset(pair, name, q="", linked=False):
    return ask(pair, portal.EXPORT, {"dataset": name, "q": q, "linked": linked}, lambda ws, u: exports.dataset(ws, u, name, q, linked))


@pytest.fixture
def worked(pair):
    """Mail, drafts, replies and answers in all three stores on top of the ordinary records."""
    for n, store in enumerate(("uk", "us", "fr")):
        d = drafted(pair, enquiry(pair, n=str(n), store=store))
        decide(pair, d, text=d["text"] + " Edited.")
        use(pair, d)
        queue(pair, d["ticketId"], language="English")
    return pair


@pytest.mark.parametrize("who", EVERYONE)
def test_every_dataset_for_every_person(worked, who):  # M14.01, MD-11
    worked.acting(who)
    for name in exports.SETS:
        for q in SEARCHES:
            dataset(worked, name, q)


def shuffled(value):
    """As the database hands a record back: shorter field names first."""
    if isinstance(value, dict):
        return {k: shuffled(value[k]) for k in sorted(value, key=lambda k: (len(k), k))}
    return [shuffled(v) for v in value] if isinstance(value, list) else value


def test_columns_stand_in_the_approved_order(worked):  # M14.02
    worked.acting("U1")
    files = 0
    for name in exports.SETS:
        theirs = worked.ref.ask(at=worked.now, **{"as": "U1"}, run=portal.EXPORT, input={"dataset": name, "q": "", "linked": False})["value"]["file"]
        if not theirs:
            continue
        ws = Workspace(MemoryStore(shuffled(copy.deepcopy(worked.state))), worked.now)
        user = ws.actor = ws.users.get("U1")
        header = lambda text: next(csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline="")))  # noqa: E731
        assert header(exports.dataset(ws, user, name).text) == header(theirs["text"]), name
        files += 1
    assert files >= 9


@pytest.mark.parametrize("who", ["U1", "U4", "U5"])
def test_questions_for_one_ticket_or_its_links(worked, who):  # MD-10
    worked.acting(who)
    for t in worked.state["tickets"]:
        for linked in (False, True):
            dataset(worked, "Questions", t["id"], linked)
    dataset(worked, "Questions", worked.state["tickets"][0]["id"].lower() + " ")


@pytest.mark.parametrize("seed", range(4))
def test_unusual_records(pair, seed):  # M14.02
    rng = busy(pair, seed)
    for who in ("U1", "U4", "U5", "U6", "U7"):
        pair.acting(who)
        for name in ("Tickets", "Questions", "Activities", "Follow-ups", "Customers"):
            for q in ("", rng.choice(pair.state["tickets"])["id"], "1002 gb", "filter", "fz-000"):
                dataset(pair, name, q, rng.random() < .5)


@pytest.mark.parametrize("seed", range(3))
def test_question_report_files(pair, seed):  # MD-09, MD-10, MD-11
    rng = busy(pair, seed + 20)
    names = {"questions": "voc-questions", "summary": "voc-summary", "rankings": "voc-top"}
    made = 0
    for who in ("U1", "U4", "U5", "U7"):
        pair.acting(who)
        for _ in range(8):
            f = {k: v for k, v in choices(pair, rng).items() if k != "brand"}
            part, kind = rng.choice(list(names)), rng.choice(insights.KINDS)
            today = insights.day_of(pair.now)
            f = {"from": insights.shift(today, -29), "to": today, **f}
            js = ("const S=exportView(db,user),R=questionAnalytics(S,input.f,now),rows=input.part==='questions'?R.rows:input.part==='summary'?questionSummaryRows(R,now):questionRankingRows(R,now,input.kind);" + portal.SAVE_ROWS.replace("input.rows", "rows", 1))
            name = f"voc-top-{kind}-through-{today}" if part == "rankings" else f"{names[part]}-{f['from']}-{f['to']}"
            dates = f"7/30/60 days through {today} IST" if part == "rankings" else f"{f['from']} to {f['to']} IST"
            input = {"f": f, "part": part, "kind": kind, "name": name, "criteria": f"Words · Question recorded · IST · {dates}", "inFile": True, "meta": {"question_scope": "search", "time_basis": "Question recorded · IST"}}
            made += ask(pair, js, input, lambda ws, u, f=f, part=part, kind=kind: exports.questions(ws, u, part, f, "Words", mode="search", kind=kind)) is not None
    assert made > 5


def test_the_complete_review_file(worked):  # M14.03, 33 datasets and 21 relations
    worked.acting("U1")
    ws = Workspace(MemoryStore(copy.deepcopy(worked.state)), worked.now)
    made = json.loads(review_package.Package(ws, ws.users.get("U1")).text)
    theirs = worked.ref.ask(at=worked.now, **{"as": "U1"}, run="demoDataExport(db,user,now)")["value"]
    assert len(made["manifest"]) == 33 and len(made["relations"]) == 21
    found = list(differences(tidy(theirs, by_desk=True), tidy(made, by_desk=True)))
    assert not found, "\n".join(found[:20])


@pytest.mark.parametrize("who", EVERYONE[1:])
def test_nobody_else_gets_the_complete_file(pair, who):  # MD-11
    pair.acting(who)
    result = ours(pair, review_package.Package)
    assert not result["file"] and result["log"]["action"] == "Denied"
    assert "error" in pair.ref.ask(at=pair.now, **{"as": who}, run="demoDataExport(db,user,now)")


def test_wider_markets_and_several_roles(worked):  # MD-11
    rng = random.Random(3)
    for roles, scope, extra in ((["cm"], "United Kingdom", ["France"]), (["cm", "finance"], "France", []), (["finance", "logistics"], "All warehouses", []), (["steward"], "All markets", []), (["super"], "United Kingdom", []), (["head"], "United Kingdom", ["United States"]), (["logistics"], "United States", []), (["finance"], "Nowhere", [])):
        for grants in ({}, {"logistics": ["export"], "steward": ["export", "read"]}):
            worked.ref.ask(run="(()=>{const u=db.users.find(u=>u.id==='U4');Object.assign(u,input.u);for(const [k,g] of Object.entries(input.g)){const r=db.roles.find(r=>r.id===k);r.grants=[...new Set([...r.grants,...g])];}return null})()", input={"u": {"roles": roles, "scope": scope, "extraDownloadMarkets": extra}, "g": grants})
            next(u for u in worked.state["users"] if u["id"] == "U4").update(roles=roles, scope=scope, extraDownloadMarkets=extra)
            for role, more in grants.items():
                held = next(r for r in worked.state["roles"] if r["id"] == role)
                held["grants"] = list(dict.fromkeys([*held["grants"], *more]))
            worked.acting("U4")
            for name in exports.SETS:
                dataset(worked, name, rng.choice(("", "", "1001", "a")))
