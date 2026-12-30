"""Connections, store lookup and purchase links side by side with the approved modules."""
import random

import pytest

import portal
from phoenix.domain import automation, connections, email, orders
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_inbox_parity import envelope, workspace
from test_m06_tickets_parity import both, find, poke

DAY = 86400000
QUERIES = ["maya.demo@example.com", " MAYA.Demo@example.com ", "mailto:zara.demo@example.com", "#1001", "1001", "#0900", "shopify-demo-uk-1001", "SHOPIFY-DEMO-US-0800", "+44 7700 900001", "0044 7700 900001", "+44 (0)7700 900001", "07700 900001",
           "7700900005", "+447700900005", "+1 202 555 0103", "2025550103", "household.demo@example.com", "guest.demo@example.com", "camille.demo@example.com", "1003", "1004", "1999", "nobody@example.com", "", "   ", None, "#", "Maya", "@", "+", "1002 ", "+44\u00a07700\u00a0900001", "+44\u202f7700\u2009900001", "\ufeff+44 7700 900001", "07700\u00a0900001", "\u0664\u0664", "+\u0664\u0664 7700"]
STEPS = {
    "link": lambda ws, u, i, v: orders.link_order(ws, i, u, version=v["baseVersion"], store_id=v["storeId"], order_id=v["orderId"], line_id=v["lineId"], source_version=v["sourceVersion"], customer_id=v["customerId"], confirmed=v["confirmed"],
                                                  identity_confirmed=v["identityConfirmed"], product_confirmed=v["productConfirmed"], evidence=v["identityEvidence"], reason=v["reason"]),
    "store": lambda ws, u, i, v: connections.refresh_store(ws, u, i, v["outcome"]),
    "mailbox": lambda ws, u, i, v: connections.mailbox_step(ws, u, i, v["action"], version=v["baseVersion"], email=v.get("email"), confirmed=v.get("confirmed", False), history_start=v.get("historyStart"), store_id=v.get("routingStoreId"), result=v.get("result"),
                                                            extra=set(v) - {"action", "baseVersion", "email", "confirmed", "historyStart", "routingStoreId", "result"}),
    "provider": lambda ws, u, i, v: automation.configure_provider(ws, u, version=v["baseVersion"], settings_version=v["settingsVersion"], provider=v["provider"], preset=v["modelPreset"], budget=v["monthlyBudgetUSD"], extra=set(v) & {"apiKey", "token"}),
    "check": lambda ws, u, i, v: automation.test_provider(ws, u, version=v["baseVersion"], result=v["result"], extra=set(v) & {"apiKey", "token"}),
    "settings": lambda ws, u, i, v: automation.save_settings(ws, u, v),
    "receive": lambda ws, u, i, v: email.receive_email(ws, u, v),
    "invalidate": lambda ws, u, i, v: orders.invalidate_link(ws, ws.tickets.get(i), u, v["reason"]),
}


def step(pair, call, on=None, **values):
    return both(pair, portal.CONNECT, lambda ws, u, i: STEPS[call](ws, u, on, i["values"]), {"call": call, "id": on, "values": values})


def link(pair, ticket_id, order_id, line=0, **changes):
    ws = workspace(pair)
    ticket, order = ws.tickets.get(ticket_id), ws.orders.get(order_id)
    return step(pair, "link", ticket_id, **{"baseVersion": ticket["version"], "storeId": order["storeId"], "orderId": order_id, "lineId": order["lines"][min(line, len(order["lines"]) - 1)]["id"], "sourceVersion": order["version"],
                                            "customerId": ticket["customerId"], "confirmed": True, "identityConfirmed": True, "productConfirmed": True, "identityEvidence": "", "reason": "", **changes})


def search(pair, value, store="all"):
    return pair.step("searchShopify(db,user,input.q,input.store)", lambda ws, u, i: orders.search_orders(ws, u, i["q"], i["store"]), input={"q": value, "store": store}, state=False)


@pytest.mark.parametrize("who", ["U1", "U2", "U4", "U6", "U-DEVELOPER"])
def test_searches_answer_the_same(pair, who):  # M15.02
    pair.acting(who)
    for restored in (False, True):
        for value in QUERIES:
            for store in ("all", "uk", "us", "fr", "ca"):
                search(pair, value, store)
        for outcome in ("ready", "redacted" if restored else "history-all"):
            step(pair.acting("U1"), "store", "fr" if outcome == "ready" else "us", outcome=outcome)
        pair.acting(who)


def test_an_order_number_means_a_different_purchase_in_every_store(pair):  # M15.03, C35
    assert [r["storeId"] for r in search(pair, "#1001")["rows"]] == ["uk", "us"]
    assert step(pair.acting("U1"), "store", "fr", outcome="ready") is None
    assert [r["storeId"] for r in search(pair, "#1001")["rows"]] == ["uk", "us", "fr"]
    assert [r["storeId"] for r in search(pair.acting("U4"), "#1001")["rows"]] == ["uk"]


@pytest.mark.parametrize("seed", range(12))
def test_random_links_and_store_checks(pair, seed):  # M15.02, M15.04, MD-12
    pick, now, saved = random.Random(1500 + seed), ms(ANCHOR), set()
    ids, buyers = [t["id"] for t in pair.state["tickets"]], {o["customer"]["portalCustomerId"] for o in pair.state["v7"]["orders"]}
    own = [t["id"] for t in pair.state["tickets"] if t["customerId"] in buyers]
    order_ids, products = [o["id"] for o in pair.state["v7"]["orders"]], [p["id"] for p in pair.state["masters"]["Products"][:5]]
    if seed % 2:
        step(pair.acting("U1"), "store", "fr", outcome="ready")
    for _ in range(260):
        now += pick.choice([0, 1, 60, 600]) * 60000 if pick.random() < .985 else pick.choice([2, 25]) * DAY
        pair.at(from_ms(now)).acting(pick.choice(["U1", "U2", "U3", "U4", "U5", "U1", "U2", "U3", "U5", "U6", "U-DEVELOPER"]))
        move = pick.random()
        if move < .72:
            ticket = find(pair, "tickets", pick.choice(own if pick.random() < .85 else ids))
            fits = [o["id"] for o in pair.state["v7"]["orders"] if (o["customer"] or {}).get("portalCustomerId") == ticket["customerId"]]
            changes = {}
            if pick.random() < .25:
                changes = pick.choice([{"baseVersion": 0}, {"sourceVersion": 9}, {"customerId": "CUS-1"}, {"confirmed": False}, {"identityConfirmed": False}, {"productConfirmed": False}, {"storeId": "fr"}, {"storeId": "zz"}, {"lineId": "x"}, {"orderId": "none"}])
            if pick.random() < .6:
                changes["identityEvidence"] = pick.choice(["Order confirmation checked", "  "])
            if pick.random() < .6:
                changes["reason"] = pick.choice(["Checked again with the customer", " "])
            done = link(pair, ticket["id"], pick.choice(fits) if fits and pick.random() < .75 else pick.choice(order_ids), pick.choice([0, 0, 1]), **changes)
            saved.add(done)
        elif move < .86:
            step(pair.acting(pick.choice(["U1", "U1", "U1", "U5"])), "store", pick.choice(["uk", "us", "fr"]), outcome=pick.choice(["ready"] * 6 + ["history-all"] * 6 + ["unavailable", "redacted", "disconnected", "history-limited", "off"]))
        elif move < .93:
            step(pair.acting("U5"), "invalidate", pick.choice(own), reason=pick.choice(["Order corrected", "Customer merged", " "]))
        elif move < .96:
            poke(pair, "tickets", pick.choice(ids), productId=pick.choice([*products, ""]))
        elif move < .98:
            order = pick.choice(pair.state["v7"]["orders"])
            poke(pair, "v7.orders", order["id"], version=order["version"] + 1)
        else:
            poke(pair, "requests", pick.choice([r["id"] for r in pair.state["requests"]]), status=pick.choice(["Approved", "Rejected", "Pending"]))
    assert None in saved and len(saved) > 6


@pytest.mark.parametrize("seed", range(8))
def test_random_mailbox_and_provider_setups(pair, seed):  # M15.01, M15.05, C27, C28, MD-12
    pick, now, saved, count = random.Random(1550 + seed), ms(ANCHOR), set(), 0
    for n in range(300):
        now += pick.choice([0, 1, 30, 1440]) * 60000
        pair.at(from_ms(now)).acting(pick.choice(["U1"] * 9 + ["U5", "U4"]))
        store, wrong = pick.choice(["uk", "us", "fr"]), pick.random() < .12
        setup = next(r for r in pair.state["v7"]["onboarding"]["gmail"] if r["id"] == store)
        version = setup["version"] - (1 if pick.random() < .05 else 0)
        move = pick.random()
        if move < .66:
            likely = {"Not started": "authorise", "Disconnected": "authorise", "Account confirmed": "configure", "Routing saved": "test", "Test failed": "test", "Test passed": "finish", "Paused": "authorise", "Demo ready": pick.choice(["pause", "disconnect", "authorise"])}
            action = likely[setup["status"]] if pick.random() < .8 else pick.choice(["authorise", "configure", "test", "finish", "pause", "disconnect", "delete"])
            values = {"authorise": {"email": "other@example.com" if wrong else setup["email"], "confirmed": pick.random() > .08},
                      "configure": {"historyStart": pick.choice(["2026-12-01", "2026-12-29", "2020-02-29", "2099-01-01" if wrong else "2026-06-30", "" if wrong else "2026-12-29"]), "routingStoreId": pick.choice(["uk", "us", "fr"]) if wrong else store},
                      "test": {"result": pick.choice(["pass", "pass", "rejected", "maybe" if wrong else "pass"])}, "finish": {"confirmed": pick.random() > .1}}.get(action, {})
            if pick.random() < .03:
                values[pick.choice(["apiKey", "token", "password", "secret"])] = "x"
            saved.add(step(pair, "mailbox", store, action=action, baseVersion=version, **values))
        elif move < .8:
            provider, settings = pair.state["v7"]["onboarding"]["ai"], pair.state["v7"]["ai"]["settings"]
            saved.add(step(pair, "provider", baseVersion=provider["version"], settingsVersion=settings["version"] - (pick.random() < .1), provider=pick.choice(["OpenAI", "Anthropic", "Other" if wrong else "OpenAI"]),
                           modelPreset=pick.choice([*automation.PRESETS, "Best" if wrong else automation.PRESETS[0]]), monthlyBudgetUSD=pick.choice([1, 25, 99.5, 10000, 0 if wrong else 40, 10001 if wrong else 40]), **({"apiKey": "x"} if pick.random() < .04 else {})))
        elif move < .9:
            saved.add(step(pair, "check", baseVersion=pair.state["v7"]["onboarding"]["ai"]["version"], result=pick.choice(["pass", "rejected", "budget", "other" if wrong else "pass"])))
        elif move < .95:
            values = {"provider": pick.choice(["OpenAI", "Anthropic"]), "mode": pick.choice(["Off", "Drafts for review", "Automatic" if wrong else "Off"]), "globalPaused": pick.choice([True, False]), "knowledgeRequired": not wrong, "autoSend": False, "autoClose": False}
            values.update(pick.choice([{}, {}, {"autoSend": True}, {"autoReviews": True}, {"sendNow": True}, {"globalPaused": "yes"}]))
            saved.add(step(pair, "settings", baseVersion=pair.state["v7"]["ai"]["settings"]["version"], **values))
        else:
            count += 1
            step(pair.acting("U2"), "receive", **envelope(f"{seed}-{count}", store, receivedAt=pair.now))
    assert None in saved and len(saved) > 8
