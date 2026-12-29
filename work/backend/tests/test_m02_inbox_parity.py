"""Email inbox side by side with the approved modules: long random days of mail, answers, holds and paused markets."""
import copy
import random

import pytest

import portal
from phoenix.domain import concerns, email, followups, markets
from phoenix.js import from_ms, ms
from phoenix.workspace import MemoryStore, Workspace
from reference import ANCHOR
from test_m06_tickets_parity import both, find, held, poke, question, set_status, start

TEXTS = ["Which filter fits a family of four?", "What are the dimensions of the 8 litre filter?", "Thank you very much!", "Merci beaucoup.", "merci", "My child is bleeding after using the tap.", "Mon enfant saigne.",
         "The dispenser indicator burnt out.", "I opened a chargeback with my bank.", "Please send a replacement for the broken tap.", "Is my existing return on its way?", "Thank you, and what about the height?",
         "J'ai contesté le paiement auprès de la banque.", "The approved refund has not arrived and I feel sick.", "", "  \n "]
SUBJECTS = ["Question", "Tap leakage", "Bank dispute", "Problème avec le robinet", "", "  "]
REPLIES = ["The 8 litre filter is 24 cm wide.", email.ACKNOWLEDGEMENTS["English"], "Hello,\n\nWe are reviewing your query and will keep you updated!\n\nRithika\nPhoenix", "Le filtre mesure 24 cm.", email.ACKNOWLEDGEMENTS["French"] + "\nRithika", "   "]
AGENTS = ["U1", "U2", "U3", "U4", "U5"]
CALLS = {
    "receive": lambda ws, u, i: email.receive_email(ws, u, i["values"]),
    "read": lambda ws, u, i: email.mark_reviewed(ws, i["id"], u, version=i["values"]["baseVersion"]),
    "queue": lambda ws, u, i: email.queue_reply(ws, i["id"], u, version=i["values"]["baseVersion"], text=i["values"]["text"], cc=i["values"]["cc"], final_confirmed=i["values"]["finalConfirmed"], escalation_review=i["values"]["escalationReview"],
                                                responds_to=i["values"].get("respondsTo"), language=i["values"].get("language"), acknowledgement=i["values"]["acknowledgement"]),
    "result": lambda ws, u, i: email.record_result(ws, i["item"], u, i["result"]),
    "other": lambda ws, u, i: email.record_alternative(ws, i["id"], u, version=i["values"]["baseVersion"], attempt_id=i["values"]["attemptId"], channel=i["values"]["channel"], evidence=i["values"]["evidence"], confirmed=i["values"]["confirmed"]),
    "topic": lambda ws, u, i: concerns.link_existing_topic(ws, i["id"], u, i["values"]),
    "courtesy": lambda ws, u, i: concerns.record_courtesy(ws, i["id"], u, i["values"]),
    "flag": lambda ws, u, i: concerns.flag_concern(ws, i["id"], u, i["values"]),
    "decide": lambda ws, u, i: concerns.review_concern(ws, i["id"], u, i["values"]),
    "outside": lambda ws, u, i: concerns.record_outside_reply(ws, i["id"], u, i["values"]),
    "ack": lambda ws, u, i: markets.acknowledge_market(ws, held(ws, i), u),
    "routes": lambda ws, u, i: markets.check_routes(ws),
}


def mail(pair, call, **input):
    # The approved code offers an old address stored as text; objects are matched on arrival only.
    return both(pair, portal.MAIL, CALLS[call], {"call": call, **input})


def workspace(pair):
    return Workspace(MemoryStore(copy.deepcopy(pair.state)), pair.now)


def envelope(n, mailbox="uk", **values):
    return {"mailboxId": mailbox, "id": f"m-{n}", "threadId": f"t-{n}", "from": f"person{n}@example.com", "fromName": "Person", "subject": "Question", "text": TEXTS[0], **values}


def capture(pair, ticket_id, rows, message_id=""):
    return both(pair, portal.ADD_QUESTIONS, lambda ws, u, i: followups.add_questions(ws, held(ws, i), u, version=held(ws, i)["version"], rows=i["rows"], message_id=message_id), {"id": ticket_id, "rows": rows, "messageId": message_id})


@pytest.mark.parametrize("values", [
    {}, {"mailboxId": "xx"}, {"mailboxId": ""}, {"id": " "}, {"threadId": ""}, {"from": "nobody"}, {"from": "a@b.c\r\nBcc: x@y.z"}, {"from": "  Alex.Gravity@Example.com "}, {"receivedAt": "soon"}, {"receivedAt": "2027-01-01T00:00:00Z"},
    {"receivedAt": "2026-12-01T10:00:00Z"}, {"spam": True}, {"autoSubmitted": "no"}, {"autoSubmitted": "auto-replied"}, {"domestic": True}, {"business": "RAMA domestic"}, {"text": "x" * 250001}, {"subject": "x" * 1001}, {"text": "x" * 250000},
    {"attachments": [{"name": "a.jpg", "type": "image/jpeg", "size": 12.5, "status": "Available"}, {"status": "Odd"}]}, {"attachments": [{"size": -1}]}, {"attachments": [{}] * 26}, {"attachments": ["x"]},
    {"from": "maya.demo@example.com"}, {"from": "household.demo@example.com"}, {"threadId": "demo-v7-existing-104"}, {"threadId": "demo-v7-existing-104", "from": "maya.demo@example.com"},
    {"threadId": "demo-v7-existing-041", "from": "maya.demo@example.com", "text": "I am ill"}, {"threadId": "demo-v7-existing-104", "mailboxId": "us"}, {"fromName": "", "subject": None, "text": None}])
def test_every_kind_of_arrival(pair, values):  # C13, C14, C32, M02.01
    for who in ("U2", "U6", "U-DEVELOPER"):
        mail(pair.acting(who), "receive", values={**envelope(1), **values})
    mail(pair.acting("U2"), "receive", values={**envelope(1), **values})


def test_a_mailbox_that_is_not_connected(pair):
    poke(pair, "v7.mailboxes", "uk", status="Paused")
    assert mail(pair, "receive", values=envelope(1)) == "This mailbox is not connected. Reconnect or resume it before continuing."
    mail(pair, "receive", values=envelope(2, spam=True))


@pytest.mark.parametrize("seed", range(10))
def test_random_days_of_mail(pair, seed):
    pick, now, count = random.Random(900 + seed), ms(ANCHOR), 0
    agents = [a for a in AGENTS for _ in range(3 if a in ("U2", "U3") else 1)]
    focus = pick.sample([t["id"] for t in workspace(pair).tickets if t.get("email")], 3)
    saved = {}
    if seed % 3 == 2:  # a market closed for new business, with its monitored route
        country = next(c for c in pair.state["masters"]["Countries"] if c["name"] == "United Kingdom")
        poke(pair, "masters.Countries", country["id"], active=False, routing={"leadId": "U4", "backupId": "U5", "shift": pick.choice(markets.SHIFTS), "monitoredAt": ANCHOR})
    for _ in range(160):
        now += pick.choice([1, 5, 30, 200]) * 60000
        ws = workspace(pair.at(from_ms(now)))
        with_mail = [t for t in ws.tickets if t.get("email")]
        ticket = pick.choice([t for t in with_mail if t["id"] in focus or t["created"] > ANCHOR])
        worker = ticket.get("workerId")
        pair.acting(worker if worker and pick.random() < .8 else pick.choice(agents))
        messages = concerns.incoming(ws, ticket["id"])
        message = pick.choice([m for m in messages if not m.get("outcome")] or messages)
        base = {"baseVersion": ticket["version"] if pick.random() < .95 else 1, "messageId": message["id"], "confirmed": pick.random() < .95}
        what = pick.choice(["new", "reply", "reply", "start", "start", "read", "read", "classify", "classify", "capture", "topic", "courtesy", "flag", "decide", "decide", "outside", "queue", "queue", "queue", "queue", "result", "result", "result", "other", "ack", "routes", "status"])
        open_reply = next((o for o in ws.outbox.where(ticketId=ticket["id"]) if o["status"] in ("Queued", "Outcome unknown")), None)
        if pick.random() < .6:  # usually the next sensible step, otherwise anything at all
            what = ("status" if ticket["status"] in ("Resolved", "Closed") else "start" if not worker else "decide" if concerns.pending_escalations(ws, ticket) else "read" if message.get("unread") else "result" if open_reply else "courtesy" if message.get("courtesyOnly") and not message.get("outcome")
                    else "classify" if ticket["email"].get("initialClassification") else pick.choice(["queue", "queue", "outside", "topic", "capture"]) if concerns.unanswered_mail(ws, ticket["id"]) else pick.choice(["reply", "topic", "new", "status"]))
        error = "skipped"
        if what == "new":
            count += 1
            error = mail(pair, "receive", values=envelope(count, pick.choice(["uk", "us", "fr"]), text=pick.choice(TEXTS), subject=pick.choice(SUBJECTS), **pick.choice([{}, {}, {"receivedAt": from_ms(now - 3600000 * pick.choice([1, 30, 80]))}, {"from": "household.demo@example.com"}])))
        elif what == "reply":
            count += 1
            sender = pick.choice([message["from"]] * 6 + ["other@example.com"])
            values = {**envelope(count, message["mailboxId"], threadId=message["threadId"], subject=message["subject"], text=pick.choice(TEXTS)), "from": sender}
            error = mail(pair, "receive", values=values)
            mail(pair, "receive", values=values)
        elif what == "start":
            error = start(pair, ticket["id"])
        elif what == "read":
            error = mail(pair, "read", id=ticket["id"], values=base)
        elif what in ("classify", "capture"):
            rows = [question(pair, pick.choice(["Answered", "Follow-up"]), pick.choice([60, 900, 4000]) + (now - ms(ANCHOR)) / 60000, pick.choice(AGENTS), pick.choice(["", "8 L", "6 L", "I am ill"]), pick=pick) for _ in range(pick.choice([1, 2]))]
            error = capture(pair, ticket["id"], rows, message["id"] if what == "capture" else "")
        elif what == "topic":
            error = mail(pair, "topic", id=ticket["id"], values={**base, "questionId": pick.choice([q["id"] for q in ticket.get("questions") or []] or ["none"])})
        elif what == "courtesy":
            error = mail(pair, "courtesy", id=ticket["id"], values={**base, "reason": pick.choice(["Customer thanked us", "ok"])})
        elif what == "flag":
            error = mail(pair, "flag", id=ticket["id"], values={**base, "kind": pick.choice(["Safety", "Service", "Other"])})
        elif what == "decide":
            error = mail(pair.acting(pick.choice(["U1", "U4", "U5", "U2"])), "decide", id=ticket["id"], values={**base, "decision": pick.choice(concerns.DECISIONS), "reason": pick.choice(["Called the customer", "no"])})
        elif what == "outside":
            at = from_ms(now + 19800000 - pick.choice([0, 0, 60, 6000]) * 60000)[:16]
            error = mail(pair, "outside", id=ticket["id"], values={**base, "channel": pick.choice(["Email", "Phone", "Chat", "In person", "Fax"]), "contactAt": at, "reference": pick.choice(["CALL-91", "x"])})
        elif what == "queue":
            waiting = concerns.unanswered_mail(ws, ticket["id"])
            values = {"baseVersion": base["baseVersion"], "text": pick.choice(REPLIES), "cc": pick.choice(["", "", "a@example.com, A@example.com", "bad address"]), "finalConfirmed": pick.random() < .95,
                      "escalationReview": email.reply_review(ws, ticket) if pick.random() < .9 else "", "acknowledgement": pick.random() < .15, **pick.choice([{}, {"language": "French"}, {"language": "Hindi"}])}
            if waiting and pick.random() < .6:
                values["respondsTo"] = [pick.choice(waiting)["id"]] if pick.random() < .9 else []
            error = mail(pair, "queue", id=ticket["id"], values=values)
        elif what == "result" and len(ws.outbox.all()):
            item = open_reply or pick.choice(ws.outbox.all()[-3:])
            pair.acting(item["actorId"] if pick.random() < .8 else pick.choice(AGENTS))
            error = mail(pair, "result", item=item["id"], result=pick.choice(["accepted", "accepted", "failed", "unknown", "delivered"]))
        elif what == "other":
            items = ws.outbox.where(ticketId=ticket["id"])
            error = mail(pair, "other", id=ticket["id"], values={**base, "attemptId": items[-1]["id"] if items else "none", "channel": pick.choice(["Phone", "Email"]), "evidence": pick.choice(["Told her on the phone", ""])})
        elif what == "ack":
            error = mail(pair.acting(pick.choice(["U4", "U5"])), "ack", id=ticket["id"])
        elif what == "routes":
            error = mail(pair, "routes")
        elif what == "status":
            error = set_status(pair, ticket["id"], pick.choice(["Resolved", "In Progress", "Closed"]), confirmed=True)
        if error is None:
            saved[what] = saved.get(what, 0) + 1
    assert {"reply", "start", "read", "queue"} <= set(saved) and len(saved) >= 10, saved
    assert find(pair, "tickets", "EMAIL-2")
