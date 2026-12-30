"""AI activity counted side by side with the approved module."""
import random

import pytest

from phoenix.domain import ai_insights
from phoenix.js import from_ms, ms
from test_m06_tickets_parity import poke
from test_m11_knowledge_parity import decide, drafted, enquiry, step, use

COUNTED = ("metrics", "events")
EVENT = ("id", "at", "type", "ticketId", "draftId", "storeId", "status", "edited", "handoff", "actorId")


def ours(ws, user, i):
    r = ai_insights.report(ws, user, i["from"], i["to"], i["storeId"])
    return {"metrics": r["metrics"], "events": [{k: e[k] for k in EVENT if k in e} for e in r["events"]]}


def compare(pair, start="", end="", store="all"):
    return pair.step("const r=aiInsights(db,user,input);return {metrics:r.metrics,events:r.events.map(e=>Object.fromEntries(" + repr(list(EVENT)) + ".filter(k=>k in e).map(k=>[k,e[k]])))}", ours,
                     input={"from": start, "to": end, "storeId": store}, state=False)


@pytest.fixture
def worked(pair):
    """Two days of drafts in three stores, one handed to a person, one rejected, one edited, two placed in a reply."""
    pick = random.Random(7)
    for n, store in enumerate(("uk", "us", "fr", "uk", "us", "fr")):
        pair.at(from_ms(ms(pair.now) + pick.randint(60, 120) * 60000))
        t = enquiry(pair, n=str(n), store=store, text="What are the dimensions of the 8 litre filter?" if n != 3 else "The filter leaks and water is on the floor. What size is the 8 litre filter?")
        d = drafted(pair, t)
        if isinstance(d, dict):
            pair.at(from_ms(ms(pair.now) + 100 * 60000))
            decide(pair, d, **({"action": "reject", "reason": "No"} if n == 1 else {"text": d["text"] + " Edited."} if n == 2 else {}))
            if n in (0, 2):
                use(pair, d)
    pair.acting("U1")
    s = pair.state["v7"]["ai"]["settings"]
    step(pair, "settings", baseVersion=s["version"], provider="Anthropic", mode="Drafts for review", globalPaused=False, knowledgeRequired=True, autoSend=False, autoClose=False, autoReviews=False)
    assert len({e["type"] for e in pair.state["v7"]["ai"]["events"]}) == 5
    return pair


@pytest.mark.parametrize("who", ["U1", "U2", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_the_same_actions_are_counted_for_everybody(worked, who):  # M13.01, M13.02, MD-08
    worked.acting(who)
    days = ["", *sorted({from_ms(ms(e["at"]) + 19800000)[:10] for e in worked.state["v7"]["ai"]["events"]}), "2024-02-29"]
    for store in ("all", "uk", "us", "fr", "ca"):
        for start in days:
            for end in days:
                compare(worked, start, end, store)


def test_a_day_starts_and_ends_at_midnight_in_india(worked):  # M13.02
    worked.acting("U1")
    events = worked.state["v7"]["ai"]["events"]
    for at, day in (("2027-01-10T18:29:59.999Z", "2027-01-10"), ("2027-01-10T18:30:00.000Z", "2027-01-11")):
        poke(worked, "v7.ai.events", events[0]["id"], at=at)
        events = worked.state["v7"]["ai"]["events"]
        for wanted in ("2027-01-10", "2027-01-11"):
            assert (len(compare(worked, wanted, wanted)["events"]) == 1) is (wanted == day)


def test_test_tickets_and_missing_tickets_are_left_out(worked):  # M13.01
    worked.acting("U1")
    first = worked.state["v7"]["ai"]["events"][0]
    before = compare(worked)["metrics"]["generated"]
    poke(worked, "tickets", first["ticketId"], test=True)
    assert compare(worked)["metrics"]["generated"] < before


@pytest.mark.parametrize("dates", [("2026-02-30", ""), ("", "2026-13-01"), ("2026-12-31", "2026-12-01"), ("soon", ""), ("2025-02-29", "")])
def test_impossible_periods_are_refused(worked, dates):  # MD-08-T03
    worked.acting("U1")
    from phoenix.errors import Refused
    from test_m02_inbox_parity import workspace
    with pytest.raises(Refused):
        ws = workspace(worked)
        ai_insights.report(ws, ws.users.get("U1"), *dates)


def test_the_mark_of_a_report_changes_with_its_rows(worked):  # MD-08
    worked.acting("U1")
    from test_m02_inbox_parity import workspace
    ws = workspace(worked)
    marks = {(store, day): ai_insights.snapshot(ai_insights.report(ws, ws.users.get("U1"), day, "", store)) for store in ("all", "uk") for day in ("", "2026-12-29")}
    assert len(set(marks.values())) == 4 and marks["all", ""] == ai_insights.snapshot(ai_insights.report(ws, ws.users.get("U1"), "", "", "all"))
