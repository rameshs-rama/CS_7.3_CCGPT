"""Review invitations, opt-outs and provider checks side by side with the approved module."""
import random

import pytest

import portal
from phoenix.domain import connections, invitations, orders
from phoenix.domain.tasks import TaskBook
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m06_tickets_parity import both, find, poke
from test_m15_connections_parity import link

DAY, MINUTE = 86400000, 60000
STEPS = {
    "queue": lambda ws, u, i, v: invitations.queue(ws, i, u, version=v["baseVersion"], store_id=v["storeId"], kind=v["type"], language=v.get("language") or ""),
    "result": lambda ws, u, i, v: invitations.record_result(ws, i, u, v["result"], occurred_at=v.get("occurredAt")),
    "cancel": lambda ws, u, i, v: invitations.cancel(ws, i, u),
    "skip": lambda ws, u, i, v: invitations.skip(ws, i, u),
    "prefer": lambda ws, u, i, v: invitations.record_preference(ws, i, u, version=v["baseVersion"], customer_version=v["customerVersion"], opt_out=v["reviewOptOut"], reason=v["reason"], store_id=v["storeId"]),
    "stop": lambda ws, u, i, v: invitations.record_stop_check(ws, i, u, task_id=v["taskId"], owner_id=v["ownerId"], outcome=v["outcome"], evidence=v["evidence"], confirmed=v["confirmed"]),
    "store": lambda ws, u, i, v: connections.refresh_store(ws, u, i, v["outcome"]),
    "invalidate": lambda ws, u, i, v: orders.invalidate_link(ws, ws.tickets.get(i), u, v["reason"]),
    "nothing": lambda ws, u, i, v: None,
    "task": lambda ws, u, i, v: TaskBook(ws, u).revise(ws.tasks.get(i), owner_id=v["ownerId"], due_at=v["dueAt"], reason=v["reason"]),
}


def step(pair, call, on=None, **values):
    def ours(ws, u, i):
        STEPS[call](ws, u, on, i["values"])
        invitations.check_waiting(ws)
    return both(pair, portal.REVIEWS, ours, {"call": call, "id": on, "values": values})


def asked(pair, ticket_id, kind="store", state=False):
    """The eligibility answer, field by field."""
    return pair.step("reviewEligibility(db,input.id,user,input.type,now)", lambda ws, u, i: invitations.eligibility(ws, ws.tickets.get(i["id"]), u, i["type"]), input={"id": ticket_id, "type": kind}, state=state)


def reviews(pair):
    return pair.state["v7"]["reviews"]


def queue(pair, ticket_id, kind="store", **changes):
    ticket = find(pair, "tickets", ticket_id)
    store = {"United Kingdom": "uk", "United States": "us", "France": "fr"}[ticket["country"]]
    return step(pair, "queue", ticket_id, **{"baseVersion": ticket["version"], "storeId": store, "type": kind, **changes})


def prefer(pair, ticket_id, out, store="all", reason="Customer asks not to be contacted", **changes):
    customer = find(pair, "customers", find(pair, "tickets", ticket_id)["customerId"])
    return step(pair, "prefer", ticket_id, **{"baseVersion": customer.get("reviewPreferenceVersion") or 0, "customerVersion": customer.get("version") or 0, "reviewOptOut": out, "storeId": store, "reason": reason, **changes})


def stop(pair, review, outcome=invitations.STOPPED, evidence="Provider queue checked", confirmed=True, **changes):
    task = find(pair, "tasks", (review.get("stopCheck") or {}).get("taskId") or pair.state["tasks"][0]["id"])
    return step(pair, "stop", review["id"], **{"taskId": task["id"], "ownerId": task["ownerId"], "outcome": outcome, "evidence": evidence, "confirmed": confirmed, **changes})


def minute(pair, n):
    return pair.at(from_ms(ms(ANCHOR) + n * MINUTE))


def bought(pair, ticket_id="DEMO-801", order_id="shopify-demo-uk-1002", line=0):
    """A closed enquiry whose purchase is verified."""
    order = next(o for o in pair.state["v7"]["orders"] if o["id"] == order_id)
    poke(pair, "tickets", ticket_id, order=order["name"])
    assert link(pair, ticket_id, order_id, line) is None
    return ticket_id


@pytest.mark.parametrize("who", ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_every_ticket_gets_the_same_answer(pair, who):  # M10.01
    pair.acting(who)
    for ticket in [t["id"] for t in pair.state["tickets"]]:
        for kind in ("store", "product"):
            asked(pair, ticket, kind)
    for ticket_id, language in (("DEMO-801", ""), ("DEMO-802", "French"), ("DEMO-801", "English")):
        for kind in ("store", "product"):
            pair.step("reviewInvitation(db,input.id,input.type,input.language)", lambda ws, u, i: invitations.wording(ws.tickets.get(i["id"]), i["type"], i["language"]), input={"id": ticket_id, "type": kind, "language": language}, state=False)


def test_unknown_then_opt_out_then_checks(pair):  # C09, C29, C30
    for late in (4, 5):
        pair.__init__(pair.ref)
        minute(pair, 1)
        assert queue(pair, "DEMO-801") is None
        assert step(minute(pair, 2), "result", "REVIEW-V7-1", result="unknown") is None
        minute(pair, 3)
        assert prefer(pair, "DEMO-801", True) is None
        review = reviews(pair)[0]
        assert (review["status"], review["stopCheck"]["status"], review["vendorCheckRequired"]) == (invitations.UNKNOWN, "Open", True)
        assert len([t for t in pair.state["tasks"] if t["step"] == "stop-invitation"]) == 1
        minute(pair, 5)
        assert stop(pair, review) is None
        assert reviews(pair)[0]["stopCheck"]["status"] == "Confirmed"
        assert step(minute(pair, 6), "result", "REVIEW-V7-1", result="submitted", occurredAt=from_ms(ms(ANCHOR) + late * MINUTE)) is None
        review = reviews(pair)[0]
        assert (review["stopCheck"]["status"], len(review.get("previousStopChecks") or [])) == (("Confirmed", 0) if late == 4 else ("Open", 1))
        assert find(pair, "customers", "CUS-208")["reviewOptOut"] is True


def test_renewed_consent_never_revives_an_old_invitation(pair):  # C31, C36
    assert queue(minute(pair, 1), "DEMO-801") is None
    assert prefer(minute(pair, 2), "DEMO-801", True) is None and prefer(minute(pair, 3), "DEMO-801", False, reason="Agreed again by phone") is None
    assert reviews(pair)[0]["status"] == invitations.OPTED_OUT
    assert step(minute(pair, 4), "result", "REVIEW-V7-1", result="submitted") == "This invitation cannot be submitted or reconciled from its current state."
    assert step(pair, "cancel", "REVIEW-V7-1") is None and queue(pair, "DEMO-801") is None
    assert step(minute(pair, 5), "result", "REVIEW-V7-2", result="submitted") is None
    assert prefer(minute(pair, 6), "DEMO-801", True, store="uk") is None and prefer(minute(pair, 7), "DEMO-801", False, store="uk", reason="Agreed again") is None
    assert asked(pair, "DEMO-807")["reason"] == "Complete the provider opt-out follow-up before preparing another invitation."


def test_a_product_invitation_follows_its_purchase(pair):  # M10.01, M10.05
    ticket = bought(pair)
    assert asked(pair, ticket, "product")["eligible"] is True
    assert queue(pair, ticket, "product") is None
    assert step(pair.acting("U1"), "store", "uk", outcome="unavailable") is None
    assert reviews(pair)[0]["reviewHold"].startswith("Restore Shopify source access")
    assert step(pair, "result", "REVIEW-V7-1", result="submitted") == reviews(pair)[0]["reviewHold"]
    assert step(pair, "store", "uk", outcome="ready") is None and not reviews(pair)[0]["reviewHold"]
    assert step(pair, "skip", "REVIEW-V7-1") == "Only a local request with a current verification hold can be skipped."
    minute(pair, 24 * 60)
    assert step(pair, "nothing") is None
    assert reviews(pair)[0]["status"] == "Skipped"
    assert step(pair, "store", "us", outcome="history-all") is None
    old = bought(pair, "DEMO-808", "shopify-demo-us-0800")
    assert asked(pair, old, "product")["eligible"] is True
    assert step(pair, "store", "us", outcome="history-limited") is None
    assert asked(pair, old, "product")["reason"].startswith("Historical purchase only.")


@pytest.mark.parametrize("seed", range(14))
def test_random_invitations_match_the_approved_module(pair, seed):  # MD-07, C09, C29-C31, C36
    pick, now, refused, saved, seen = random.Random(1000 + seed), ms(ANCHOR), 0, 0, set()
    sold = [bought(pair, "DEMO-801"), bought(pair, "DEMO-041", "shopify-demo-uk-1001", 1), bought(pair, "DEMO-802", "shopify-demo-us-1001"), bought(pair, "DEMO-025", "shopify-demo-uk-0900")]
    ids = [*sold, "DEMO-807", "DEMO-086", "DEMO-808", "DEMO-804", "DEMO-805", "V7-RESOLVED"]
    ids = [i for i in ids if any(t["id"] == i for t in pair.state["tickets"])]
    for _ in range(130):
        now += pick.choice([0, 1, 1, 7, 60, 300]) * MINUTE if pick.random() < .97 else DAY
        pair.at(from_ms(now)).acting(pick.choice(["U1", "U1", "U2", "U3", "U4", "U5", "U2", "U3", "U6", "U-DEVELOPER"]))
        move, ticket_id, wrong = pick.random(), pick.choice(ids), pick.random() < .06
        ticket, rows = find(pair, "tickets", ticket_id), reviews(pair)
        review = pick.choice(rows) if rows else None
        if move < .3 or not review:
            kind = pick.choice(["store", "product"]) if ticket_id in sold else "store"
            asked(pair, ticket_id, kind)
            changes = pick.choice([{"baseVersion": 1}, {"storeId": "us"}, {"type": "shop"}, {"language": "German"}]) if wrong else {"language": pick.choice(["", "English", "French"])}
            out = queue(pair, ticket_id, **{"kind": kind, **changes} if "type" not in changes else changes)
        elif move < .52:
            live = [r for r in rows if r["status"] in (invitations.QUEUED, invitations.UNKNOWN)]
            review = pick.choice(live) if live and pick.random() < .8 else review
            when = pick.choice([None, None, from_ms(now), from_ms(now - 5 * MINUTE), from_ms(now - 60 * MINUTE), from_ms(now + MINUTE)])
            out = step(pair, "result", review["id"], result="delivered" if wrong else pick.choice(["submitted", "submitted", "unknown", "unknown", "failed"]), occurredAt=when)
        elif move < .66:
            changes = pick.choice([{"baseVersion": 9}, {"customerVersion": 99}, {"reason": "  "}, {"storeId": "us"}, {"reviewOptOut": None}]) if wrong else {}
            store = {"United Kingdom": "uk", "United States": "us"}[ticket["country"]]
            out = prefer(pair, ticket_id, pick.random() < .4, **{"store": pick.choice(["all", store]), **{k: v for k, v in changes.items() if k != "storeId"}, **({"store": changes["storeId"]} if "storeId" in changes else {})})
        elif move < .8:
            waiting = [r for r in rows if invitations.stop_pending(r)]
            review = pick.choice(waiting) if waiting else review
            pair.acting(pick.choice(["U1", "U1", "U5", pair.user_id]))
            changes = pick.choice([{"evidence": ""}, {"outcome": "Done"}, {"confirmed": False}, {"ownerId": "U7"}, {"taskId": "TASK-1"}]) if wrong else {}
            out = stop(pair, review, **{"outcome": pick.choice([*invitations.STOP_RESULTS, invitations.STOPPED]), **changes})
        elif move < .84:
            out = step(pair, pick.choice(["cancel", "skip"]), review["id"])
        elif move < .9:
            pair.acting("U1")
            out = step(pair, "store", pick.choice(["uk", "us"]), outcome=pick.choice(["ready", "ready", "ready", "history-limited", "history-all", "unavailable", "redacted"]))
        elif move < .92:
            pair.acting("U1")
            out = step(pair, "invalidate", ticket_id, reason="Order corrected") if ticket.get("shopifyLink") else None
        elif move < .95:
            task = next((t for t in pair.state["tasks"] if t["step"] == "stop-invitation" and t["status"] == "open"), None)
            out = task and step(pair, "task", task["id"], ownerId=pick.choice(["U1", "U2", "U5"]), dueAt=pick.choice([task["dueAt"], from_ms(now + 30 * MINUTE), from_ms(now + 9 * 60 * MINUTE)]), reason="Covering today")
        elif move < .975:
            open_ = ticket["status"] not in ("Resolved", "Closed")
            pair.acting("U1")
            poke(pair, "tickets", ticket_id, status="Resolved" if open_ else "In progress")
            out = step(pair, "nothing")
        else:
            customer = ticket["customerId"]
            poke(pair, "customers", customer, **pick.choice([{"unsubscribed": pick.random() < .3}, {"unsubscribed": False, "reviewBlocked": False}, {"email": "new.address@example.com"}, {"reviewBlocked": pick.random() < .3}]))
            out = step(pair, "nothing")
        refused, saved = refused + bool(out), saved + (not out)
        seen |= {(r["status"], (r.get("stopCheck") or {}).get("status")) for r in reviews(pair)}
    assert saved > 30 and refused > 5 and len(reviews(pair)) > 1 and len(seen) > 3
