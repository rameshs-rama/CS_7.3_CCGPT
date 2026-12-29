"""My work runs side by side with the approved code while people take over, promise, finish and resolve."""
import random

import pytest

import portal
from phoenix.domain import followups
from phoenix.domain.my_work import today
from test_m06_tickets_parity import PEOPLE, WORKERS, add_followup, assign, change_task, complete, find, ist, later, move, poke, set_status, start
from test_m08_followups_parity import sweep


def same_page(pair):
    def ours(ws, user, _):
        found = today(ws, user)
        ids = lambda rows: [r["id"] for r in rows]  # noqa: E731
        return {**{k: ids(found[k]) for k in ("open", "own", "notices")}, "tasks": {k: ids(v) for k, v in found["tasks"].items()}}
    return pair.step(portal.MY_WORK, ours, state=False)


@pytest.mark.parametrize("seed", range(8))
def test_counts_previews_and_notices_match(pair, seed):  # D13, H01, H02, M01.02
    pick, clock, noticed, late = random.Random(seed), 0, 0, 0
    tickets = ["DEMO-800", "DEMO-803", "DEMO-104", "DEMO-208", "DEMO-309"]
    for ticket_id in tickets:
        start(pair.acting("U2"), ticket_id)  # hand-overs need work in progress
    for ticket_id in tickets[:2]:
        move(pair.acting("U3"), ticket_id, "Request")
    for _ in range(50):
        clock += pick.choice([0, 1, 30, 400])
        pair.at(later(clock)).acting(pick.choice(WORKERS))
        ticket_id = pick.choice(tickets)
        worker = find(pair, "tickets", ticket_id).get("workerId")
        what = pick.choice(["start", "request", "request", "answer", "answer", "supervise", "assign", "follow", "change", "complete", "status", "test", "step"])
        if what in ("answer", "follow", "change", "complete", "status") and worker:
            pair.acting(worker)
        if what == "request" and worker:
            pair.acting(pick.choice([p for p in WORKERS if p != worker]))
        tasks = [t for t in pair.state["tasks"] if t["ticketId"] == ticket_id and t["status"] == "open"]
        task = pick.choice(tasks) if tasks else None
        if what == "start":
            start(pair, ticket_id)
        elif what == "request":
            move(pair, ticket_id, pick.choice(["Request", "Request", "Withdraw"]))
        elif what == "answer":
            move(pair, ticket_id, pick.choice(["Accept", "Decline"]))
        elif what == "supervise":
            pair.acting("U5")
            move(pair, ticket_id, "Supervisor transfer", "Shift handover", pick.choice(WORKERS))
        elif what == "assign":
            assign(pair, ticket_id, pick.choice(WORKERS))
        elif what == "follow":
            add_followup(pair, ticket_id, pick.choice(WORKERS), clock + pick.choice([600, 60]), pick.choice(followups.TITLES))
        elif what == "change" and task:
            change_task(pair, task["id"], pick.choice(PEOPLE), ist(clock + 300))
        elif what == "complete" and task:
            complete(pair, task["id"])
        elif what == "status":
            set_status(pair, ticket_id, pick.choice(["In progress", "Resolved", "Waiting for customer"]), confirmed=True, take=True)
        elif what == "test":
            poke(pair, "tickets", ticket_id, test=pick.random() < .4)
        elif what == "step" and task:
            poke(pair, "tasks", task["id"], step=pick.choice(["decision", "rejection", "followup"]))
        told = (find(pair, "tickets", ticket_id).get("workNotice") or {}).get("recipients", [])
        for person in [*pick.sample(PEOPLE[:-1], 2), *told[:1]]:
            pair.acting(person)
            sweep(pair)
            found = same_page(pair)
            noticed, late = noticed + bool(found["notices"]), late + bool(found["tasks"]["Overdue"])
    assert noticed > 5 and late > 5, (noticed, late)
