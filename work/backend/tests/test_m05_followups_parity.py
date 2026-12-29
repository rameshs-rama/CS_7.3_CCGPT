"""Follow-up, concern, payment-referral and archived-market rules run side by side with the approved modules."""
import random

import pytest

from phoenix.domain import concerns, markets, triage
from phoenix.domain.tasks import TaskBook
from phoenix.js import from_ms, ms
from reference import ANCHOR

DECISIONS = ["Escalation action completed", "Reviewed and cleared"]
PEOPLE = ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"]
TEXTS = ["Thank you for your help", "Merci beaucoup.", "My child is bleeding after using the tap", "Mon enfant saigne", "I want a refund for this", "My approved return is on its way",
         "I raised a chargeback with my bank", "Where is my order?", "I became sick and opened a bank dispute", "The dispenser indicator burnt out", "contestation du paiement"]


def later(minutes):
    return from_ms(ms(ANCHOR) + round(minutes * 60000))


def open_tasks(pair, **eq):
    return [t for t in pair.state["tasks"] if t["status"] == "open" and all(t.get(k) == v for k, v in eq.items())]


def ticket(pair, ticket_id):
    return next(t for t in pair.state["tickets"] if t["id"] == ticket_id)


def finish(pair, task_id, reason="Done", status="completed", at=None):
    return pair.step("(()=>{flow.finish(flow.get(input.id),input.reason,input.status,...(input.at?[input.at]:[]));return null})()",
                     lambda ws, user, i: TaskBook(ws, user).finish(ws.tasks.get(i["id"]), i["reason"], i["status"], i["at"]) and None, input={"id": task_id, "reason": reason, "status": status, "at": at}, compare=False)


def revise(pair, task_id, owner, due, reason="Customer agreed a new time"):
    return pair.step("(()=>{flow.revise(flow.get(input.id),{ownerId:input.owner,dueAt:input.due,reason:input.reason});return null})()",
                     lambda ws, user, i: TaskBook(ws, user).revise(ws.tasks.get(i["id"]), owner_id=i["owner"], due_at=i["due"], reason=i["reason"]), input={"id": task_id, "owner": owner, "due": due, "reason": reason}, compare=False)


def snooze(pair, task_id, minutes):
    return pair.step("(()=>{flow.snooze(flow.get(input.id),input.minutes);return null})()", lambda ws, user, i: TaskBook(ws, user).snooze(ws.tasks.get(i["id"]), i["minutes"]), input={"id": task_id, "minutes": minutes}, compare=False)


def sweep(pair):
    """The approved screens refresh everything before showing it; the port does this on a schedule."""
    return pair.step("(()=>{checkPaymentReviews(db,now);checkRoutes(db,now);flow.check();flow.sync();return null})()",
                     lambda ws, user, i: (triage.check_payment_reviews(ws), markets.check_routes(ws), TaskBook(ws, user).sweep()) and None, compare=False, state=False)  # the next step compares everything


def moment(pair, minutes, person):
    """Move the clock. The scheduled check runs before anyone acts, as opening any approved screen does."""
    pair.at(later(minutes)).acting("system")
    sweep(pair)
    return pair.acting(person)


def add_update(pair, ticket_id, text, forced=False):
    pair.step("(()=>{const t=db.tickets.find(t=>t.id===input.id);addContact(db,t,user,input.text,now,now,input.forced);flow.sync();return null})()",
              lambda ws, user, i: (concerns.add_contact(ws, ws.tickets.get(i["id"]), user, i["text"], ws.now, i["forced"]), TaskBook(ws, user).sync(i["id"])) and None, input={"id": ticket_id, "text": text, "forced": forced}, compare=False)
    return ticket(pair, ticket_id)["pendingContacts"][-1]


def on_message(pair, js, py, ticket_id, message, **values):
    version = ticket(pair, ticket_id)["version"]
    return pair.step("(()=>{%s(db,input.id,user,input.v,now);flow.sync();return null})()" % js, lambda ws, user, i: (py(ws, i["id"], user, i["v"]), TaskBook(ws, user).sync(i["id"])) and None,
                     input={"id": ticket_id, "v": {"messageId": message, "manual": True, "baseVersion": version, **values}}, compare=False)


def claim(pair, ticket_id, person):
    return pair.step("(()=>{const t=db.tickets.find(t=>t.id===input.id);t.workerId=input.p;t.worker=db.users.find(u=>u.id===input.p).name;return null})()",
                     lambda ws, user, i: ws.tickets.get(i["id"]).update(workerId=i["p"], worker=ws.users.get(i["p"])["name"]), input={"id": ticket_id, "p": person}, compare=False)


@pytest.mark.parametrize("seed", range(12))
def test_random_followup_changes_match_the_reference(pair, seed):  # MD-03, MD-04
    pick = random.Random(seed)
    clock = 0
    for _ in range(40):
        clock += pick.choice([0, 1, 7, 45, 200, 900])
        moment(pair, clock, pick.choice(PEOPLE))
        task = pick.choice(pair.state["tasks"] if pick.random() < 0.15 else open_tasks(pair) or pair.state["tasks"])
        action = pick.random()
        if action < 0.3:
            finish(pair, task["id"], pick.choice(["Answered", "Checked with the customer"]), pick.choice(["completed", "completed", "cancelled"]), pick.choice([None, None, later(clock - 30), later(clock + 5), later(-4000), "not a time", task["dueAt"]]))
        elif action < 0.7:
            revise(pair, task["id"], pick.choice(PEOPLE[:7]), pick.choice([task["dueAt"], later(clock + 60), later(clock + 5000), later(clock - 5), from_ms(ms(task["dueAt"]) - 3600000), "", "2027-01-05T10:30"]), pick.choice(["Shift handover", "Shift handover", " "]))
        else:
            snooze(pair, task["id"], pick.choice([15, 60, 240]))


@pytest.mark.parametrize("seed", range(12))
def test_random_customer_updates_match_the_reference(pair, seed):  # MD-06, MD-07
    """Any order of report, flag, decision, answer and acknowledgement, by any person, including people who may not."""
    pick = random.Random(100 + seed)
    clock, ids = 0, [t["id"] for t in pair.state["tickets"] if not t["test"]]
    mine = pick.sample(ids, 4)
    for _ in range(40):
        clock += pick.choice([0, 1, 12, 61, 300])
        ticket_id, person = pick.choice(mine), pick.choice(PEOPLE)
        moment(pair, clock, person)
        waiting = ticket(pair, ticket_id).get("pendingContacts") or []
        if not waiting or pick.random() < 0.25:
            add_update(pair, ticket_id, pick.choice(TEXTS), pick.random() < 0.1)
            continue
        message = pick.choice(waiting)["id"] if pick.random() < 0.9 else "Update-none"
        extra = {"baseVersion": 1} if pick.random() < 0.05 else {}
        action = pick.random()
        if action < 0.15:
            claim(pair, ticket_id, person)
        elif action < 0.3:
            on_message(pair, "flagEmailConcern", concerns.flag_concern, ticket_id, message, kind=pick.choice(["Safety", "Service", "Other"]), **extra)
        elif action < 0.65:
            on_message(pair, "reviewEmailConcern", concerns.review_concern, ticket_id, message, decision=pick.choice([*DECISIONS, "Ignore"]), reason=pick.choice(["Called the customer and advised care", "No"]), confirmed=pick.random() < 0.9, **extra)
        elif action < 0.8:
            on_message(pair, "recordContactOutcome", concerns.record_contact_outcome, ticket_id, message, channel=pick.choice(["Email", "Phone", "Post"]), contactAt=pick.choice([later(clock), later(clock - 5), later(clock + 60)]), reference=pick.choice(["MSG-1", ""]), confirmed=True, **extra)
        else:
            on_message(pair, "recordCourtesy", concerns.record_courtesy, ticket_id, message, reason="Customer thanked us without raising a new point", **extra)


@pytest.mark.parametrize("words", [("My child is bleeding", "I raised a chargeback with my bank"), ("I raised a chargeback with my bank", "My child is bleeding"), ("My child is bleeding and I raised a chargeback",)])
def test_injury_and_bank_dispute_in_either_order(pair, words):  # MD-06, MD-07: one manager check and one Finance check
    pair.acting("U2")
    for n, text in enumerate(words):
        moment(pair, n * 3, "U2")
        add_update(pair, "DEMO-104", text)
    safety, payment = open_tasks(pair, ticketId="DEMO-104", step="email-escalation"), open_tasks(pair, step="verify-payment")
    assert len([t for t in safety if t.get("safetyReview")]) == 1 and len(payment) == 1
    assert payment[0]["ownerId"] not in ("", safety[0]["ownerId"])
    pair.at(later(90))
    sweep(pair)
    assert open_tasks(pair, step="verify-payment")[0]["paymentReview"]["escalatedAt"]


def test_one_finance_check_covers_every_report_of_a_payment(pair):  # MD-07
    pair.acting("U2")
    first = ticket(pair, "DEMO-104")
    twin = pair.step("(()=>{const t=structuredClone(db.tickets.find(t=>t.id==='DEMO-104'));Object.assign(t,{id:'DEMO-TWIN',questions:[],pendingContacts:[]});delete t.unreviewedContact;db.tickets.push(t);flow.sync();return t.id})()",
                     lambda ws, user, i: ws.tickets.add({**__import__("copy").deepcopy(first), "id": "DEMO-TWIN", "questions": [], "pendingContacts": []}) and TaskBook(ws, user).sync("DEMO-TWIN") or "DEMO-TWIN", state=False)
    for ticket_id in ("DEMO-104", twin, "DEMO-104"):
        add_update(pair, ticket_id, "I raised a chargeback with my bank")
    checks = open_tasks(pair, step="verify-payment")
    assert len(checks) == 1 and checks[0]["paymentReview"]["ticketIds"] == ["DEMO-104", "DEMO-TWIN"]


@pytest.mark.parametrize("person", PEOPLE)
def test_archived_market_acknowledgement_matches(pair, person):  # BR-12
    pair.step("(()=>{const c=db.masters.Countries.find(c=>c.name==='France');Object.assign(c,{active:false,routing:{leadId:'U5',backupId:'U1',shift:'Continuous'}});const t=db.tickets.find(t=>t.id==='DEMO-104');t.country='France';routeContact(db,t,null,user,now);return null})()",
              lambda ws, user, i: archive(ws, user), compare=False)
    pair.at(later(3000))
    sweep(pair)
    pair.acting(person).step("(()=>{acknowledgeMarket(db,db.tickets.find(t=>t.id==='DEMO-104'),user,now);return null})()", lambda ws, user, i: markets.acknowledge_market(ws, ws.tickets.get("DEMO-104"), user), compare=False)


def archive(ws, user):
    country = next(c for c in ws.master("Countries") if c["name"] == "France")
    country.update(active=False, routing={"leadId": "U5", "backupId": "U1", "shift": "Continuous"})
    ticket = ws.tickets.get("DEMO-104")
    ticket["country"] = "France"
    markets.route_contact(ws, ticket, None, user)
