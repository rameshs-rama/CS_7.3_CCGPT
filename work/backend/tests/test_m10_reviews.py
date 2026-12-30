"""M10 Review requests through the API: roles and markets, retries, races, the clock and what follows a customer."""
import json
import pytest
from sqlalchemy import text as sql

from phoenix.background import deadlines
from phoenix.domain import invitations
from phoenix.js import from_ms, ms
from reference import ANCHOR
from test_m02_email import arrive, together
from test_m06_tickets import send
from test_m15_connections import check, linkable, value

UK, US, HOUSE, OTHER = "DEMO-801", "DEMO-802", "DEMO-804", "DEMO-805"
GO = {"status": invitations.QUEUED, "result": "submitted"}


def after(minutes):
    return from_ms(ms(ANCHOR) + minutes * 60000)


def form(p, ticket=UK, kind="store", language="", expect=200):
    return p.get(f"/tickets/{ticket}/review-request", type=kind, language=language, expect=expect)


def queue(p, ticket=UK, kind="store", expect=200, key=None, **changes):
    f = form(p, ticket, kind)
    return p.post(f"/tickets/{ticket}/review-request", {"version": f["version"], "storeId": f["storeId"], "type": kind, "language": f["wording"]["language"], **changes}, expect=expect, key=key)


def result(p, review, value="submitted", status=invitations.QUEUED, at="", expect=200, key=None):
    return p.post(f"/reviews/{review}/result", {"status": status, "result": value, "occurredAt": at}, expect=expect, key=key)


def prefer(p, ticket=UK, out=True, store="all", reason="Asked by phone", expect=200):
    f = p.get(f"/tickets/{ticket}/review-preference")
    return p.post(f"/tickets/{ticket}/review-preference", {"version": f["version"], "customerVersion": f["customerVersion"], "storeId": store, "optOut": out, "reason": reason}, expect=expect)


def stop(p, review, outcome=invitations.STOPPED, expect=200, **changes):
    f = p.get(f"/reviews/{review}/stop-check")
    return p.post(f"/reviews/{review}/stop-check", {"taskId": f["taskId"], "ownerId": f["ownerId"], "outcome": outcome, "evidence": "Provider queue checked", "confirmed": True, **changes}, expect=expect)


def said(reply):
    return reply["error"]["message"]


def purchase(desk, ticket=UK, order="shopify-demo-uk-1002"):
    admin = desk.person("U1")
    with desk.engine.begin() as conn:
        name = conn.execute(sql("SELECT data->>'name' FROM store_orders WHERE id=:o"), {"o": order}).scalar()
        conn.execute(sql("UPDATE tickets SET data=data||jsonb_build_object('order',CAST(:n AS text)) WHERE id=:t"), {"n": name, "t": ticket})
    admin.post(f"/tickets/{ticket}/shopify-link", linkable(admin, ticket, order))
    return ticket


@pytest.mark.parametrize("who,uk,us", [("U1", 200, 200), ("U2", 200, 200), ("U3", 200, 200), ("U4", 200, 403), ("U5", 200, 200), ("U6", 403, 403), ("U7", 403, 403), ("U-DEVELOPER", 403, 403)])
def test_who_may_ask_and_where(desk, who, uk, us):  # M10.01, C09
    p, reads = desk.person(who), who != "U-DEVELOPER"
    made = queue(desk.person("U1"))["id"]
    for path in ("/reviews", f"/tickets/{UK}/review-request", "/reviews/" + made):
        assert p.call("GET", path).status_code == (200 if reads else 403), path
    for ticket, allowed in ((UK, uk), (US, us)):
        assert p.call("GET", f"/tickets/{ticket}/review-preference").status_code == allowed
        body = {"version": 1, "customerVersion": 1, "storeId": "all", "optOut": True, "reason": "x"}
        assert p.call("POST", f"/tickets/{ticket}/review-preference", body).status_code in ((200, 409) if allowed == 200 else (403,))
        body = {"version": -1, "storeId": "uk", "type": "store", "language": "English"}
        assert p.call("POST", f"/tickets/{ticket}/review-request", body).status_code == (409 if allowed == 200 else 403)
    if reads:
        assert any(p.get("/reviews/" + made)["may"].values()) == (uk == 200) and form(p)["mayEdit"] == (uk == 200)
    for path, body in (("result", {"status": "x", "result": "submitted"}), ("cancel", {"status": "x"}), ("skip", {"status": "x"})):
        assert p.call("POST", f"/reviews/{made}/{path}", body).status_code in (403, 409)
    if uk == 403:
        assert result(p, made, expect=403) and value(desk, "SELECT data->>'status' FROM reviews WHERE id=:i", i=made) == invitations.QUEUED


def test_an_invitation_is_a_local_record_and_never_a_send(desk):  # M10.02, C26
    p = desk.person("U2")
    before, f = value(desk, "SELECT count(*) FROM outbound_messages"), form(p, language="French")
    assert f["eligible"] and f["wording"]["subject"].startswith("Votre avis") and form(p, US)["wording"]["language"] == "English"
    made = queue(p, language="French", key="once")
    assert queue(p, language="French", key="once", expect=409)["error"]  # the ticket moved on, so this is another request with a used key
    seen = p.get("/reviews/" + made["id"])
    assert (seen["status"], seen["language"], seen["linkSetup"]) == (invitations.QUEUED, "French", True) and seen["may"]["result"] and seen["may"]["cancel"] and not seen["may"]["skip"]
    assert "already exists" in form(p)["reason"] and form(p)["existingId"] == made["id"] and "already exists" in said(queue(p, expect=422))
    assert value(desk, "SELECT count(*) FROM outbound_messages") == before
    assert any("Queued locally" in e["text"] for e in p.get(f"/tickets/{UK}")["events"])


def test_a_repeated_click_makes_one_invitation(desk):
    p = desk.person("U2")
    f = form(p)
    body = {"version": f["version"], "storeId": "uk", "type": "store", "language": "English"}
    replies = together([lambda: p.call("POST", f"/tickets/{UK}/review-request", body, key="same") for _ in range(3)])
    assert {r.status_code for r in replies} == {200} and len({r.json()["id"] for r in replies}) == 1 and value(desk, "SELECT count(*) FROM reviews") == 1


def test_two_people_preparing_at_once_leave_one(desk):
    people = [desk.person(u) for u in ("U1", "U2", "U3", "U5")]
    f = form(people[0])
    body = {"version": f["version"], "storeId": "uk", "type": "store", "language": "English"}
    codes = [r.status_code for r in together([lambda p=p: p.call("POST", f"/tickets/{UK}/review-request", body) for p in people])]
    assert codes.count(200) == 1 and set(codes) <= {200, 409, 422}
    # A second ticket of the same customer asks the same person for the same store.
    assert "already exists" in form(people[1], "DEMO-807")["reason"]


def test_a_stale_screen_cannot_overwrite_a_result(desk):
    a, b = desk.person("U2"), desk.person("U3")
    made = queue(a)["id"]
    result(a, made, "unknown")
    assert "Review its current state" in said(result(b, made, "failed", expect=409))
    assert "Review its current state" in said(b.post(f"/reviews/{made}/cancel", {"status": invitations.QUEUED}, expect=409))
    assert "submitted or unknown" in said(b.post(f"/reviews/{made}/cancel", {"status": invitations.UNKNOWN}, expect=422))
    for wrong in ("delivered", ""):
        result(b, made, wrong, status=invitations.UNKNOWN, expect=422)
    assert result(b, made, status=invitations.UNKNOWN)["status"] == "Invitation recorded (demo)"


@pytest.mark.parametrize("attempt", range(4))
def test_an_opt_out_racing_a_submission_always_stops_it(desk, attempt):  # C29, C30
    a, b = desk.person("U2"), desk.person("U5")
    made, f = queue(a)["id"], b.get(f"/tickets/{UK}/review-preference")
    out = {"version": f["version"], "customerVersion": f["customerVersion"], "storeId": "all", "optOut": True, "reason": "Asked to stop"}
    sent, stopped = together([lambda: a.call("POST", f"/reviews/{made}/result", GO), lambda: b.call("POST", f"/tickets/{UK}/review-preference", out)])
    assert stopped.status_code == 200
    seen = a.get("/reviews/" + made)
    assert (sent.status_code, seen["status"]) in ((200, "Invitation recorded (demo)"), (409, invitations.OPTED_OUT), (422, invitations.OPTED_OUT))
    assert bool(seen["check"]) == (sent.status_code == 200) and "opted out" in form(a)["reason"]


def test_reopening_racing_a_submission_never_goes_unnoticed(desk):  # MD-07
    a, b = desk.person("U2"), desk.person("U1")
    made = queue(a)["id"]
    now = b.get(f"/tickets/{UK}")["version"]
    sent, reopened = together([lambda: a.call("POST", f"/reviews/{made}/result", GO), lambda: b.call("POST", f"/tickets/{UK}/state", {"version": now, "status": "In progress", "note": "Customer called back", "confirmed": True})])
    if reopened.status_code == 409:  # the submission came first, so the ticket changed
        send(b, "state", {"status": "In progress", "note": "Customer called back", "confirmed": True}, UK)
    seen = a.get("/reviews/" + made)
    assert (seen["status"], seen["vendorCheck"]) in (("Paused after reopen", False), ("Invitation recorded (demo)", True)), (sent.text, reopened.text)
    assert "Resolve the enquiry" in form(a)["reason"]


def test_a_customer_reply_stops_a_waiting_invitation_in_the_same_moment(desk):  # C31
    p = desk.person("U2")
    ticket = arrive(p, 1)["ticketId"]
    with desk.engine.begin() as conn:  # closed and read, as after ordinary work
        conn.execute(sql("UPDATE tickets SET data=data||'{\"status\":\"Resolved\"}'::jsonb WHERE id=:t"), {"t": ticket})
        conn.execute(sql("INSERT INTO reviews(id,data) SELECT 'REVIEW-V7-90',jsonb_build_object('id','REVIEW-V7-90','ticketId',CAST(:t AS text),'customerId',data->>'customerId','storeId','uk','type','store','status','Queued locally','targetKey','k','createdAt',CAST(:n AS text),'history','[]'::jsonb) FROM tickets WHERE id=:t"), {"t": ticket, "n": ANCHOR})
    arrive(p, 2, "One more thing")
    assert value(desk, "SELECT data->>'status' FROM reviews WHERE id='REVIEW-V7-90'") in ("Paused for customer reply", "Paused after reopen")


def test_the_clock_holds_frees_and_expires_a_product_request(desk):  # M10.05
    p, admin = desk.person("U2"), desk.person("U1")
    made = queue(p, purchase(desk), "product")["id"]
    check(admin, "uk", "unavailable")
    seen = p.get("/reviews/" + made)  # shown at once, before any clock has run
    assert seen["hold"].startswith("Restore Shopify") and seen["may"]["skip"] and not seen["may"]["result"]
    assert p.get("/reviews")["summary"]["holds"] == 1
    assert said(result(p, made, expect=422)) == seen["hold"] and p.get("/reviews/" + made)["history"][-1]["text"].startswith("Invitation on hold")
    check(admin, "uk", "ready")
    deadlines.hold_waiting_invitations()
    assert not value(desk, "SELECT data->>'reviewHold' FROM reviews WHERE id=:i", i=made)
    desk.at(after(24 * 60))
    deadlines.hold_waiting_invitations()
    deadlines.hold_waiting_invitations()
    seen, listed = p.get("/reviews/" + made), p.get("/reviews")
    assert seen["status"] == "Skipped" and sum("cutoff" in h["text"] for h in seen["history"]) == 1
    assert listed["summary"]["reasons"] == [{"reason": "The local request expired without dispatch.", "count": 1}] and listed["rows"][0]["hold"] == "The local request expired without dispatch."


def test_a_late_press_after_the_cutoff_is_refused_and_recorded(desk):
    p = desk.person("U2")
    made = queue(p, purchase(desk), "product")["id"]
    desk.at(after(24 * 60 + 1))
    assert "cutoff passed" in said(result(p, made, expect=422))
    assert value(desk, "SELECT data->>'status' FROM reviews WHERE id=:i", i=made) == "Skipped"


def test_checking_an_opt_out_with_the_provider(desk):  # C29, C30, C36
    p, colleague, lead, other = (desk.person(u) for u in ("U2", "U3", "U5", "U4"))
    made = queue(p)["id"]
    result(p, made, "unknown")
    prefer(p)
    seen = p.get("/reviews/" + made)
    task = seen["check"]["taskId"]
    assert seen["check"]["status"] == "Open" and seen["may"]["stop"] and not colleague.get("/reviews/" + made)["may"]["stop"] and lead.get("/reviews/" + made)["may"]["stop"]
    assert p.get("/tasks/" + task)["opens"] == "review" and not p.get("/tasks/" + task)["mayComplete"]
    colleague.get(f"/reviews/{made}/stop-check", expect=403)
    assert colleague.refused(f"/reviews/{made}/stop-check", {"taskId": task, "ownerId": "U2", "outcome": invitations.STOPPED, "evidence": "x", "confirmed": True}, status=403)
    assert "future invitations" in said(stop(p, made, confirmed=False, expect=422)) and "evidence" in said(stop(p, made, evidence="  ", expect=422))
    old = p.get(f"/reviews/{made}/stop-check")
    assert stop(p, made, invitations.ESCALATE)["status"] == "Escalated"
    owner = p.get("/reviews/" + made)["check"]["owner"]
    assert owner != "Rithika" and p.post(f"/reviews/{made}/stop-check", {"taskId": task, "ownerId": old["ownerId"], "outcome": invitations.STOPPED, "evidence": "x", "confirmed": True}, expect=409)
    replies = together([lambda q=q: q.call("POST", f"/reviews/{made}/stop-check", {"taskId": task, "ownerId": value(desk, "SELECT data->>'ownerId' FROM tasks WHERE id=:t", t=task), "outcome": invitations.STOPPED, "evidence": "Queue empty", "confirmed": True}) for q in (lead, other)])
    assert sorted(r.status_code for r in replies) == [200, 409]
    assert p.get("/tasks/" + task)["status"] == "completed"
    # Accepted after all, and nobody knows when: checked again, the earlier evidence kept.
    result(p, made, status=invitations.UNKNOWN)
    seen = p.get("/reviews/" + made)
    assert seen["check"]["status"] == "Open" and seen["check"]["again"] and seen["check"]["taskId"] != task
    assert len(p.get("/reviews")["rows"][0]["check"]["owner"]) > 0


def test_provider_time_is_read_as_india_time(desk):
    p = desk.person("U2")
    made = queue(p)["id"]
    desk.at(after(60))
    assert "Check the provider event time" in said(result(p, made, at="2026-12-29T15:31", expect=422))  # 15:30 IST is now
    assert "valid activity time" in said(result(p, made, at="soon", expect=422))
    result(p, made, at="2026-12-29T15:00")
    assert p.get("/reviews/" + made)["providerResultAt"] == "2026-12-29T09:30:00.000Z"


def test_a_preference_asks_for_the_instruction_and_the_latest_record(desk):
    p, q = desk.person("U2"), desk.person("U3")
    assert "consent evidence" in said(prefer(p, reason=" \u200b", expect=422))
    f = q.get(f"/tickets/{UK}/review-preference")
    prefer(p, store="uk")
    assert "Reopen the current details" in said(q.post(f"/tickets/{UK}/review-preference", {"version": f["version"], "customerVersion": f["customerVersion"], "storeId": "all", "optOut": False, "reason": "x"}, expect=409))
    f = q.get(f"/tickets/{UK}/review-preference")
    assert f["optedOut"] and f["storeOnly"] and f["history"][0]["scope"] != "All Phoenix stores"
    prefer(q, store="us", expect=422)
    prefer(q)
    assert "Phoenix-wide" in said(prefer(q, out=False, store="uk", expect=422))
    prefer(q, out=False)
    assert "opted out" in form(p)["reason"]  # the instruction for this store still stands
    prefer(q, out=False, store="uk")
    assert form(p)["eligible"]


def merge(desk, survivor="CUS-520", other="CUS-521"):
    boss = desk.person("U1")
    with desk.engine.begin() as conn:
        conn.execute(sql("INSERT INTO role_grants(role_id,grant_key,position) SELECT 'head',g,900+row_number() OVER () FROM unnest(ARRAY['merge','correction']) g ON CONFLICT DO NOTHING"))
    second = desk.person("U5")
    made = boss.post("/corrections", {"field": "merge", "customerId": survivor, "otherId": other, "reason": "Same household member", "source": "Verified purchase and identity", "survivorConfirmed": True,
                                      "baseVersion": boss.get(f"/customers/{survivor}")["version"]})
    second.post(f"/corrections/{made['id']}/decision", {"result": "Approve", "note": "Checked", "stage": "Pending review", "reviewedById": "U5"})


def test_a_merge_keeps_what_the_customer_asked_for(desk):
    p = desk.person("U2")
    waiting = queue(p, HOUSE)["id"]
    prefer(p, OTHER)
    assert form(p, HOUSE)["reason"].startswith("A review invitation for this customer")
    merge(desk)
    assert "opted out" in form(p, HOUSE)["reason"] and form(p, HOUSE)["optedOut"]
    assert p.get("/reviews/" + waiting)["status"] == invitations.OPTED_OUT and result(p, waiting, expect=409)
    f = p.get(f"/tickets/{HOUSE}/review-preference")
    assert f["optedOut"] and [h["reason"] for h in f["history"]] == ["Asked by phone"]
    prefer(p, HOUSE, out=False, reason="Agreed again in writing")
    assert not form(p, HOUSE)["optedOut"] and "already exists" in form(p, HOUSE)["reason"]


def unmerge(desk, survivor="CUS-520", other="CUS-521"):
    boss, second = desk.person("U1", fresh=True), desk.person("U5", fresh=True)
    made = boss.post("/corrections", {"field": "undoMerge", "customerId": survivor, "otherId": other, "reason": "They are two people", "source": "Verified purchase and identity", "survivorConfirmed": True, "baseVersion": boss.get(f"/customers/{survivor}")["version"]})
    second.post(f"/corrections/{made['id']}/decision", {"result": "Approve", "note": "Checked", "stage": "Pending review", "reviewedById": "U5"})


def test_after_a_merge_either_ticket_gives_the_same_answer(desk):
    p = desk.person("U2")
    merge(desk)
    for asked, told in ((HOUSE, OTHER), (OTHER, HOUSE)):
        prefer(p, asked)
        for t in (asked, told):
            f = form(p, t)
            assert f["optedOut"] and "opted out" in f["reason"]
        prefer(p, told, out=False, reason="Agreed again")
        assert form(p, asked)["eligible"] and form(p, told)["eligible"]
    prefer(p, OTHER)
    prefer(p, HOUSE, store=form(p, HOUSE)["storeId"], reason="Not this store either")
    assert form(p, OTHER)["optedOut"] and form(p, HOUSE)["optedOut"]


def test_after_a_merge_one_person_is_asked_once(desk):
    p = desk.person("U2")
    made = queue(p, HOUSE)["id"]
    merge(desk)
    f = form(p, OTHER)
    assert not f["eligible"] and f["existingId"] == made
    result(p, made)
    prefer(p, OTHER, reason="Said no on the other ticket")
    assert p.get("/reviews/" + made)["check"]["status"] == "Open"
    prefer(p, OTHER, out=False)
    assert "provider opt-out follow-up" in form(p, OTHER)["reason"] and form(p, OTHER)["checks"] == [made]


def test_a_waiting_invitation_stops_from_either_ticket_and_stays_stopped(desk):
    p = desk.person("U2")
    made = queue(p, HOUSE)["id"]
    merge(desk)
    prefer(p, OTHER)
    assert p.get("/reviews/" + made)["status"] == invitations.OPTED_OUT
    prefer(p, OTHER, out=False)
    assert p.call("POST", f"/reviews/{made}/result", GO).status_code == 409 and p.get("/reviews/" + made)["status"] == invitations.OPTED_OUT


def test_the_merge_itself_stops_what_waits_when_the_other_record_opted_out(desk):
    p = desk.person("U2")
    made = queue(p, HOUSE)["id"]
    prefer(p, OTHER)
    merge(desk)
    assert p.get("/reviews/" + made)["status"] == invitations.OPTED_OUT


def test_undoing_a_merge_gives_back_what_each_had_asked(desk):
    p = desk.person("U2")
    prefer(p, OTHER, reason="Asked by phone")
    merge(desk)
    prefer(p, HOUSE, out=False, reason="Agreed again in writing")
    assert form(p, OTHER)["eligible"]
    made = queue(p, OTHER)["id"]
    unmerge(desk)
    assert form(p, OTHER)["optedOut"] and not form(p, HOUSE)["optedOut"]
    assert p.get("/reviews/" + made)["status"] == invitations.OPTED_OUT


def test_permission_needs_every_market_whose_wish_it_lifts(desk):
    p = desk.person("U2")
    prefer(p, OTHER)
    merge(desk)
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE customers SET data=jsonb_set(data,'{country}','\"United States\"') WHERE id='CUS-521'"))
    uk = desk.person("U4")
    f = uk.get(f"/tickets/{HOUSE}/review-preference")
    body = {"version": f["version"], "customerVersion": f["customerVersion"], "storeId": "all", "reason": "Agreed again"}
    assert uk.call("POST", f"/tickets/{HOUSE}/review-preference", {**body, "optOut": False}).status_code == 403
    assert uk.call("POST", f"/tickets/{HOUSE}/review-preference", {**body, "optOut": True}).status_code == 200


def test_a_provider_block_follows_a_merge(desk):
    p = desk.person("U2")
    with desk.engine.begin() as conn:
        conn.execute(sql("INSERT INTO review_suppressions(data) VALUES (CAST(:d AS jsonb))"), {"d": json.dumps({"id": "SUP-1", "storeId": form(p, OTHER)["storeId"], "customerId": "CUS-521", "reason": "Blocked at the provider"})})
    assert form(p, HOUSE)["eligible"] and form(p, OTHER)["reason"] == "Blocked at the provider"
    merge(desk)
    assert form(p, HOUSE)["reason"] == "Blocked at the provider"


def test_an_acceptance_in_the_minute_of_the_stop_is_checked_again(desk):
    p, base = desk.person("U2"), "2026-12-29T09:"
    desk.at(base + "01:10.000Z"); made = queue(p)["id"]  # noqa: E702
    desk.at(base + "02:10.000Z"); result(p, made, "unknown")  # noqa: E702
    desk.at(base + "03:10.000Z"); prefer(p)  # noqa: E702
    desk.at(base + "05:20.000Z"); stop(p, made)  # noqa: E702
    desk.at(base + "06:00.000Z")
    p.post(f"/reviews/{made}/result", {"status": invitations.UNKNOWN, "result": "submitted", "occurredAt": "2026-12-29T14:35"})
    seen = p.get("/reviews/" + made)
    assert seen["check"]["status"] == "Open" and seen["check"]["again"] and seen["vendorCheck"]


def test_a_time_in_the_minute_it_was_prepared_is_accepted(desk):
    p, base = desk.person("U2"), "2026-12-29T09:"
    desk.at(base + "01:10.000Z"); made = queue(p)["id"]  # noqa: E702
    desk.at(base + "01:50.000Z")
    send = lambda at: p.call("POST", f"/reviews/{made}/result", {"status": invitations.QUEUED, "result": "submitted", "occurredAt": at}).status_code  # noqa: E731
    assert [send("2026-12-29T14:30"), send("2026-12-29T14:32"), send("2026-12-29T14:31")] == [422, 422, 200]


def test_a_request_past_its_cutoff_is_held_before_the_clock_runs(desk):
    p = desk.person("U2")
    purchase(desk)
    made = queue(p, UK, "product")["id"]
    desk.at(p.get("/reviews/" + made)["sendBy"])
    seen = p.get("/reviews/" + made)
    assert seen["hold"] == invitations.EXPIRED and seen["may"]["skip"] and not seen["may"]["result"] and p.get("/reviews")["rows"][0]["hold"] == invitations.EXPIRED
    assert p.post(f"/reviews/{made}/skip", {"status": invitations.QUEUED})["status"] == "Skipped"


def test_a_permission_removed_while_the_form_is_open(desk):
    p = desk.person("U2")
    f, made = form(p), queue(p)["id"]
    with desk.engine.begin() as conn:
        conn.execute(sql("UPDATE role_grants SET valid_to=now() WHERE grant_key='reviewSend'"))
    assert f["mayEdit"] and result(p, made, expect=403) and not any(p.get("/reviews/" + made)["may"].values())
    assert p.call("POST", f"/tickets/{UK}/review-request", {"version": f["version"], "storeId": "uk", "type": "store", "language": "English"}).status_code == 403


def test_the_list_searches_closed_tickets_only(desk):
    p = desk.person("U2")
    shown = p.get("/reviews")
    assert len(shown["tickets"]) == 25 and {t["status"] for t in shown["tickets"]} <= {"Resolved", "Closed"} and shown["sample"] == "V7-RESOLVED"
    assert [t["id"] for t in p.get("/reviews", q=UK)["tickets"]] == [UK] and p.get("/reviews", q="nothing like this")["tickets"] == []
    for path in ("/reviews/REVIEW-V7-999", "/tickets/NOPE/review-request", "/tickets/NOPE/review-preference"):
        p.get(path, expect=404)
    p.get(f"/tickets/{UK}/review-request", type="shop", expect=422)
