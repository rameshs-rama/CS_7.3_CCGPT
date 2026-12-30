"""The follow-up list and the reminders run side by side with the approved code, on ordinary and busy desks."""
import random

import pytest

import portal
from phoenix.domain import evidence, followups, insights, reminders
from phoenix.domain.tasks import TaskBook
from phoenix.js import from_ms, ist_date, ms
from test_m06_tickets_parity import PEOPLE, WORKERS, add_followup, ask, change_task, complete, find, ist, later, poke, question, set_status, start

ALL = "All"


def sweep(pair):
    """Bring passed deadlines up to date in the same person's name, so only the lists are compared."""
    pair.step("(flow.check(),flow.sync(),null)", lambda ws, u, _: TaskBook(ws, u).sweep())


def same_list(pair, view="Open", q="", owner=ALL, source=ALL, by=ALL, kind=ALL, days=(30, 1)):
    start_day, end_day = (ist_date(from_ms(ms(pair.now) - n * 86400000)) for n in days)
    chosen = lambda v: "" if v == ALL else v  # noqa: E731
    return pair.step(portal.TASK_LIST, lambda ws, u, i: [t["id"] for t in reminders.matching_tasks(ws, u, view=view, q=q, owner=chosen(owner), source=chosen(source), missed=(i["from"], i["to"], insights.in_scope(ws, {}, chosen(by), chosen(kind))))],
                     input={"view": view, "q": q, "owner": owner, "source": source, "by": by, "kind": kind, "from": start_day, "to": end_day}, state=False)


def same_reminders(pair):
    def ours(ws, user, _):
        TaskBook(ws).open()
        own, backup = reminders.my_reminders(ws, user)
        return {"rows": [t["id"] for t in [*own, *backup]], "team": [t["id"] for t in reminders.team_overdue(ws, user)]}
    return pair.step(portal.REMINDERS, ours, state=False)


def words(pair, pick):
    """Something a person would type: an ID, part of a name, a contact, an order or a phone number."""
    task = pick.choice(pair.state["tasks"])
    ticket = find(pair, "tickets", task.get("ticketId")) or {}
    customer = find(pair, "customers", ticket.get("customerId")) or {}
    asked = pick.choice(ticket.get("questions") or [{"id": "DEMO-800-Q2", "text": "size"}])
    options = [task["id"], task["id"].lower(), task["id"][:-1], f" {task['id']} ", ticket.get("id"), asked["id"], asked["id"].lower(), asked["id"][:-1], asked.get("text"), task["title"][:9], customer.get("email"), customer.get("phone"),
               str(customer.get("phone") or "")[-7:], customer.get("name"), ticket.get("orderName"), task["sourceId"], "Rithika", "needs reassignment", "Phone", "missed", "+", "+44", "0044 7", "zzz", "TASK-", "return", "RMA"]
    return pick.choice(options) or ""


@pytest.mark.parametrize("seed", range(10))
def test_lists_and_reminders_match_on_a_busy_desk(pair, seed):  # D14, D15, M08.01, MD-03
    pick, clock, listed, found = random.Random(seed), 0, 0, 0
    mostly = lambda options: ALL if pick.random() < .75 else pick.choice(options)  # noqa: E731
    tickets = ["DEMO-800", "DEMO-803", "DEMO-104", "DEMO-410", "EMAIL-3"]
    for _ in range(45):
        clock += pick.choice([0, 1, 30, 400, 3000])
        pair.at(later(clock)).acting(pick.choice(WORKERS))
        ticket_id = pick.choice(tickets)
        worker = find(pair, "tickets", ticket_id).get("workerId")
        if worker and pick.random() < .8:
            pair.acting(worker)
        tasks = [t for t in pair.state["tasks"] if t["ticketId"] == ticket_id and t["status"] == "open"]
        task, what = pick.choice(tasks) if tasks else None, pick.choice(["start", "ask", "ask", "follow", "change", "change", "complete", "snooze", "status"])
        if what == "start":
            start(pair, ticket_id)
        elif what == "ask" and ticket_id != "EMAIL-3":  # that email is classified first, through its own form
            ask(pair, ticket_id, [question(pair, "Follow-up", clock + pick.choice([60, 900]), pick.choice(WORKERS), pick.choice(["", "Which size?"]), pick=pick) for _ in range(2)], {"channel": "Email", "at": ist(clock), "reference": "MAIL-7"})
        elif what == "follow":
            add_followup(pair, ticket_id, pick.choice(WORKERS), clock + pick.choice([600, 60]), pick.choice(followups.TITLES))
        elif what == "change" and task:
            shown = from_ms(ms(task.get("recoveryDueAt") or task["dueAt"]) + 19800000)[:16]
            change_task(pair, task["id"], pick.choice(PEOPLE), pick.choice([shown, ist(clock + 300), ist(clock + 5000)]), "Agreed a new time")
        elif what == "complete" and task:
            complete(pair, task["id"], pick.choice(list(evidence.ANSWERS) if task.get("questionId") else followups.OUTCOMES), "Explained the sizes", **({"contactAt": ist(clock), "reference": "CALL-1"} if task.get("questionId") else {}))
        elif what == "snooze" and task:
            poke(pair, "tasks", task["id"], remindAt=later(clock + pick.choice([-5, 15, 600])), backupId=pick.choice([*PEOPLE, None]))
        elif what == "status":
            set_status(pair, ticket_id, pick.choice(["In progress", "Resolved", "Waiting for customer"]), confirmed=True, take=True)
        pair.acting(pick.choice([p for p in PEOPLE if p != "U-DEVELOPER"]))
        sweep(pair)
        same_reminders(pair)
        for _ in range(4):
            rows = same_list(pair, pick.choice(reminders.VIEWS), pick.choice(["", words(pair, pick), words(pair, pick)]), mostly(PEOPLE), mostly(reminders.SOURCES), mostly(PEOPLE), mostly(reminders.SOURCES), pick.choice([(30, 1), (30, 0), (2, 1), (0, 0)]))
            listed, found = listed + 1, found + bool(rows)
    assert found > listed / 5, (found, listed)


def test_every_view_and_every_person(pair):
    pair.at(later(3000))
    sweep(pair)
    for person in PEOPLE[:-1]:
        pair.acting(person)
        same_reminders(pair)
        for view in reminders.VIEWS:
            for source in (ALL, *reminders.SOURCES):
                same_list(pair, view, source=source)
