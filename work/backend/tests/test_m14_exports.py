"""M14 on the real server: every file is checked when it is made, listed and opened (MD-11)."""
import csv
import io
import json

import pytest
from sqlalchemy import text as sql
from test_m06_tickets import OPEN, ask as question, ist, send
from test_m09_logistics import report, verified
from test_m11_knowledge import enquiry, generate
from test_m22_m23_m24_admin import form

DATASETS = ["Tickets", "Questions", "Customers", "Activities", "Communications", "Service requests", "Returns", "Return waivers", "Refunds", "Disputes", "Follow-ups", "Calls"]
DENIED = "This dataset is outside your download permissions."
CHANGED = "Access has changed. Run a new authorised export."


def make(desk, what="datasets", who="U1", expect=200, key=None, body=None, **params):
    reply = desk.person(who).call("POST", "/exports/" + what, body or {}, key=key, expect=expect, **params).json()
    return reply if expect == 200 else reply["error"]["message"]


def dataset(desk, name, who="U1", expect=200, key=None, **more):
    return make(desk, who=who, expect=expect, key=key, body={"dataset": name, **more})


def fetch(desk, made, who="U1", expect=200, **params):
    reply = desk.person(who).call("GET", f"/exports/{made['id']}/file", expect=expect, **params)
    return reply if expect == 200 else reply.json()["error"]["message"]


def rows(reply):
    assert reply.content.startswith("\ufeff".encode())
    return list(csv.DictReader(io.StringIO(reply.content.decode("utf-8-sig"), newline="")))


def history(desk, action=None):
    found = [r["data"] for r in desk.rows("SELECT data FROM admin_log WHERE data->>'type'='Download' ORDER BY seq")]
    return [r for r in found if action in (None, r["action"])]


def test_every_dataset_downloads_with_its_criteria(desk):  # M14.01, M14.02
    boss = desk.person("U1")
    assert boss.get("/exports")["datasets"] == DATASETS and boss.get("/exports")["scope"] == {"label": "All markets", "full": True}
    for name in DATASETS:
        reply = desk.person("U1").call("POST", "/exports/datasets", {"dataset": name})
        if reply.status_code == 422:
            assert reply.json()["error"]["message"] == "There are no matching rows to export."
            continue
        made = reply.json()
        file = fetch(desk, made)
        assert len(rows(file)) == made["rows"] and made["criteria"] == name + " · All matching records"
        assert file.headers["content-disposition"] == f'attachment; filename="support-{name.lower().replace(" ", "-")}.csv"' and file.headers["cache-control"] == "no-store" and file.headers["content-type"] == "text/csv; charset=utf-8"
        assert made["preview"] == file.content.decode()
    assert len(boss.get("/exports")["files"]) == len(history(desk, "Created")) >= 8


@pytest.mark.parametrize("who", ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER"])
def test_each_role_gets_its_own_datasets(desk, who):  # MD-11
    page = desk.person(who).call("GET", "/exports")
    given = page.json()["datasets"] if page.status_code == 200 else []
    expected = {"U1": DATASETS, "U4": DATASETS, "U5": DATASETS, "U7": ["Tickets", "Refunds", "Disputes"]}.get(who, [])
    assert given == expected and page.status_code == (200 if expected else 403)
    for name in DATASETS:
        reply = desk.person(who).call("POST", "/exports/datasets", {"dataset": name})
        assert reply.status_code in ((200, 422) if name in expected else (403,)), (who, name, reply.text[:200])
        if reply.status_code == 200 and who == "U4":
            assert {r.get("country") for r in rows(fetch(desk, reply.json(), who))} <= {"United Kingdom", None}
    assert len(history(desk, "Denied")) == len(DATASETS) - len(expected)
    assert (desk.person(who).call("POST", "/exports/package", {}).status_code == 200) is (who == "U1")


def test_restricted_files_leave_personal_details_out(desk):  # MD-11
    made = dataset(desk, "Customers", "U4")
    assert "Permitted fields only · United Kingdom" in made["criteria"] and not {"email", "phone", "address"} & set(rows(fetch(desk, made, "U4"))[0])
    assert {"email", "phone"} <= set(rows(fetch(desk, dataset(desk, "Customers")))[0])
    finance = rows(fetch(desk, dataset(desk, "Tickets", "U7"), "U7"))
    assert set(finance[0]) <= {"ticket_id", "country", "order_number", "status", "created_at", "report_scope", "contact_id", "related_ticket_ids"}


def test_a_file_belongs_to_the_person_who_made_it(desk):  # MD-11
    made = dataset(desk, "Tickets")
    for other in ("U5", "U4", "U7", "U2"):
        assert fetch(desk, made, other, expect=403) == CHANGED
        page = desk.person(other).call("GET", "/exports").json()
        assert not page.get("files")
    assert fetch(desk, {"id": "FILE-000000000000"}, "U5", expect=403) == CHANGED  # the same answer as for someone else's file
    denied = history(desk, "Denied Download")
    assert len(denied) == 5 and {r["actorId"] for r in denied} == {"U5", "U4", "U7", "U2"} and all("Unknown file" in r["text"] for r in denied)


def test_a_waiting_link_stops_when_markets_change(desk):  # MD-11: manager download authority changed while a link exists
    boss, path = desk.person("U1"), "/admin/users/U4/download-markets"
    first = dataset(desk, "Tickets", "U4")
    assert {r["country"] for r in rows(fetch(desk, first, "U4"))} == {"United Kingdom"}
    boss.call("PUT", path, {"markets": ["France"], "revision": form(desk, "U4")["revision"]}, expect=200)
    assert fetch(desk, first, "U4", expect=403) == CHANGED and not desk.person("U4").get("/exports")["files"]
    second = dataset(desk, "Tickets", "U4")
    assert {r["country"] for r in rows(fetch(desk, second, "U4"))} == {"United Kingdom", "France"}
    boss.call("PUT", path, {"markets": [], "revision": form(desk, "U4")["revision"]}, expect=200)
    assert fetch(desk, second, "U4", expect=403) == CHANGED  # a wider file does not come back
    assert fetch(desk, first, "U4", expect=403) == CHANGED  # nor does the first, although the markets are the same again


def test_a_waiting_link_stops_when_a_role_loses_export(desk):  # MD-11
    made = dataset(desk, "Tickets", "U5")
    boss = desk.person("U1")
    role = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == "head")
    boss.call("PUT", "/admin/roles/head", {"name": role["name"], "grants": [g for g in role["grants"] if g != "export"], "revision": desk.version("roles", "head")}, expect=200)
    desk.person("U5", fresh=True)
    assert fetch(desk, made, "U5", expect=403) == CHANGED and desk.person("U5").call("GET", "/exports").status_code == 403


def test_a_file_expires_and_its_content_is_removed(desk):
    made = dataset(desk, "Tickets")
    assert desk.person("U1").get("/exports")["files"][0]["ready"] is True
    from phoenix import export_files
    from phoenix.settings import get_settings
    owner = __import__("sqlalchemy").create_engine(get_settings().owner_url)
    with owner.begin() as conn:
        conn.execute(sql("UPDATE export_files SET expires_at=now()-interval '1 second'"))
    owner.dispose()
    assert fetch(desk, made, expect=422) == "This download has expired. Run a new authorised export."
    listed = desk.person("U1").get("/exports")["files"][0]
    assert listed["ready"] is False and listed["rows"] == made["rows"]  # the history stays
    with desk.engine.begin() as conn:
        export_files.purge(conn)
    assert desk.one("SELECT count(*) AS n FROM export_files")["n"] == 0 and history(desk, "Expired Download")


def test_making_opening_and_copying_are_recorded(desk):
    made = dataset(desk, "Tickets", q="maya")
    fetch(desk, made)
    fetch(desk, made, copy="true")
    actions = [r["action"] for r in history(desk)]
    assert actions == ["Created", "Download", "Copy"] and all("support-tickets · Tickets · Search maya" in r["text"] for r in history(desk))
    assert dataset(desk, "Tickets", q="nothing like this", expect=422) == "There are no matching rows to export."
    assert [r["action"] for r in history(desk)][-1] == "Empty"


def test_a_retry_makes_one_file(desk):
    first = dataset(desk, "Tickets", key="same-request")
    again = dataset(desk, "Tickets", key="same-request")
    assert first["id"] == again["id"] and len(history(desk, "Created")) == 1
    assert dataset(desk, "Customers", key="same-request", expect=409)


def test_history_and_files_cannot_be_rewritten(desk):
    made = dataset(desk, "Tickets")
    for statement in ("UPDATE exports SET data=data", "DELETE FROM exports", "UPDATE export_files SET content='x'"):
        with pytest.raises(Exception, match="permission denied"), desk.engine.begin() as conn:
            conn.execute(sql(statement))
    assert fetch(desk, made)


def test_text_that_looks_like_a_formula_stays_text(desk):
    boss = desk.person("U1")
    for sign, subject in enumerate(("=HYPERLINK(1)", "+1", "-1", "@SUM(A1)", "＝1+1", "\t=1", 'He said "no",\nthen left')):
        boss.post("/events/gmail", {"mailboxId": "uk", "id": f"f-{sign}", "threadId": f"t-{sign}", "from": f"trial{sign}@example.com", "fromName": "Trial", "subject": subject, "text": subject})
    cells = [v for name in ("Tickets", "Communications") for r in rows(fetch(desk, dataset(desk, name))) for v in r.values() if v]
    assert not [c for c in cells if c.lstrip()[:1] in "=+@＝＋－＠" or c.startswith("-") and not c[1:].replace(".", "").isdigit()]
    assert any("HYPERLINK" in c for c in cells)


def test_lists_download_exactly_what_they_show(desk):  # MD-09, MD-10
    head = desk.person("U5")
    for params in ({}, {"q": "1001"}, {"status": "Open"}, {"country": "France"}, {"open_only": "true", "owner": "U2"}, {"start": "2026-12-20", "end": "2026-12-28", "q": "maya"}):
        shown = head.get("/tickets", **params)
        if shown["total"]:
            made = make(desk, "tickets", "U5", **params)
            assert made["rows"] == shown["total"] and {r["ticket_id"] for r in rows(fetch(desk, made, "U5"))} >= {r["id"] for r in shown["rows"]}
        else:
            make(desk, "tickets", "U5", expect=422, **params)
    assert "Search applied" in make(desk, "tickets", "U5", q="maya")["criteria"]  # a search word is not repeated in a restricted file
    for params in ({}, {"view": "Overdue"}, {"view": "Mine"}, {"owner": "U4"}, {"source": "ticket"}, {"view": "Missed in period", "start": "2026-12-20", "end": "2026-12-28"}):
        shown = head.get("/tasks", **params)
        if shown["total"]:
            made = make(desk, "follow-ups", "U5", **params)
            assert made["rows"] == shown["total"], params
        else:
            make(desk, "follow-ups", "U5", expect=422, **params)


def test_reports_download_the_applied_period(desk):  # MD-09, MD-11
    head = desk.person("U5")
    shown = head.get("/insights/tickets")
    made = make(desk, "insights/tickets", "U5")
    assert made["rows"] == shown["metrics"]["tickets"] and "2026-11-29 to 2026-12-28 IST" in made["criteria"] and "Ticket created · IST" in made["criteria"]
    assert {r["time_basis"] for r in rows(fetch(desk, made, "U5"))} == {"Ticket created · IST"}
    p, ticket = enquiry(desk)
    send(p, "questions", {"questions": [question(desk, text="Which parts do I need?", dueAt=ist(300))]}, ticket)
    shown = head.get("/insights/questions")
    questions = make(desk, "insights/questions/questions", "U5")
    assert questions["rows"] == shown["metrics"]["questions"] and questions["name"] == "voc-questions-2026-11-30-2026-12-29"
    exact = make(desk, "insights/questions/questions", "U5", q=ticket)
    assert exact["rows"] == head.get("/insights/questions", q=ticket)["metrics"]["questions"] and exact["criteria"].startswith("Exact ticket only · ")
    assert make(desk, "insights/questions/summary", "U5")["rows"] >= 1
    assert make(desk, "insights/questions/rankings", "U5")["name"] == "voc-top-enquiries-through-2026-12-29"
    group = shown["groups"]["topics"][0]
    chosen = make(desk, "insights/questions/selection", "U5", group="topics", groupId=group["id"])
    assert chosen["rows"] == group["questions"] and chosen["criteria"].split(" · Permitted")[0].endswith(group["name"])
    assert make(desk, "insights/questions/other", "U5", expect=422) == "Choose a report file from the list."
    make(desk, "insights/questions/questions", "U5", expect=422, **{"from": "2026-12-28", "to": "2026-12-27"})
    make(desk, "insights/tickets", "U6", expect=403)


def head_of(reply):
    return next(csv.reader(io.StringIO(reply.content.decode("utf-8-sig"), newline="")))


def test_columns_keep_the_approved_order(desk):  # M14.02
    starts = {"Customers": "id name email phone country aliases", "Activities": "ticket_id customer_id at actor type text", "Service requests": "id ticketId kind revision status reason", "Returns": "id ticketId requestId rma warehouse stage", "Refunds": "id ticketId currency goods shipping paid", "Disputes": "id ticketId status owner due proof"}
    for name, first in starts.items():
        assert head_of(fetch(desk, dataset(desk, name)))[:6] == first.split(), name
    small, wide = (head_of(fetch(desk, dataset(desk, "Tickets", "U5"), "U5")), head_of(fetch(desk, dataset(desk, "Communications", "U5"), "U5")))
    assert small[:6] == "ticket_id question_count customer_id country order_number type".split() and "closed_at" not in small and wide[:2] == ["record_type", "direction"] and not {"reply_attribution", "message_outcome"} & set(wide)
    for name in ("Returns", "Refunds"):  # what a person may take is announced, filled or not, and always in one order
        assert head_of(fetch(desk, dataset(desk, name, "U5", q="DEMO"), "U5")) == head_of(fetch(desk, dataset(desk, name, "U5"), "U5"))


def test_windows_that_moved_on_are_asked_about(desk):  # MD-09: 7, 30 and 60 days end today
    p, ticket = enquiry(desk)
    send(p, "questions", {"questions": [question(desk, text="Which parts do I need?", dueAt=ist(300))]}, ticket)
    head = desk.person("U5")
    shown = head.get("/insights/questions", mode="windows")
    day, topic = shown["period"]["today"], shown["groups"]["windows"][0]["groups"][0]
    window = {"group": "enquiries:7", "groupId": topic["id"], "mode": "windows"}
    assert make(desk, "insights/questions/rankings", "U5", today=day)["rows"] and make(desk, "insights/questions/selection", "U5", today=day, **window)["rows"] == topic["questions"]
    for part, more in (("rankings", {}), ("selection", window)):
        assert make(desk, "insights/questions/" + part, "U5", expect=409, today="2026-12-28", **more) == "A new day has started. Review the updated report before downloading."
    assert make(desk, "insights/questions/questions", "U5", today="2026-12-28")["rows"]  # its own dates are named, so nothing moved


def test_buttons_are_offered_only_where_the_file_is_allowed(desk):  # MD-11
    seen = {who: desk.person(who).get("/insights/tickets") for who in ("U1", "U4", "U5", "U7")}
    assert {who: (r["mayExport"], r["mayExportMissed"]) for who, r in seen.items()} == {"U1": (True, True), "U4": (True, True), "U5": (True, True), "U7": (True, False)}
    make(desk, "insights/missed", "U7", expect=403)


def without(desk, grant, *roles):
    boss = desk.person("U1")
    for name in roles:
        role = next(r for r in boss.get("/admin/roles")["roles"] if r["id"] == name)
        boss.call("PUT", "/admin/roles/" + name, {"name": role["name"], "grants": [g for g in role["grants"] if g != grant], "revision": desk.version("roles", name)}, expect=200)


def test_linked_tickets_are_offered_without_the_insights_page(desk):  # MD-10
    without(desk, "insights", "head", "cs")
    head = desk.person("U5", fresh=True)
    assert head.get("/insights/exact", q="demo-806")["id"] == "DEMO-806"
    head.call("GET", "/insights/tickets", expect=403)
    desk.person("U-DEVELOPER").call("GET", "/insights/exact", q="DEMO-806", expect=403)


def test_a_search_never_confirms_withheld_payment_evidence(desk):  # MD-10, MD-11
    found = None
    for t in desk.person("U3").get("/tickets", country="United States", open_only="true")["rows"]:
        try:
            found = verified(desk, report(desk, t["id"])["id"], "Register confirmed dispute", currency="USD")["disputeId"]
            break
        except AssertionError:
            continue
    held = desk.one("SELECT data FROM disputes WHERE id=:i", i=found)["data"]
    words = {held["paymentReference"], held["proof"]}
    seen = json.dumps(desk.person("U4").get("/disputes/" + found))
    assert not any(w in seen for w in words)
    said = {q: dataset(desk, "Disputes", "U4", q=q, expect=422) for w in words for q in (w, w[:-1], w[:-1] + "~")}
    assert set(said.values()) == {"No matching rows in your download scope · United Kingdom."}
    for w in words:  # those who work with the payment find it
        assert dataset(desk, "Disputes", "U7", q=w)["rows"] == dataset(desk, "Disputes", "U1", q=w)["rows"] == 1
    assert dataset(desk, "Tickets", "U4", q="DEMO-309", expect=422) == dataset(desk, "Tickets", "U4", q="DEMO-0000", expect=422)  # another market's ticket is not confirmed either


def test_a_refusal_is_recorded_whatever_was_typed(desk):  # MD-11
    count = lambda: (desk.one("SELECT count(*) AS n FROM audit_log WHERE outcome='refused'")["n"], len(history(desk)))  # noqa: E731
    for who, what, body, params, status in (("U2", "tickets", {}, {"country": "a\x00"}, 403), ("U1", "datasets", {"dataset": "Customers", "q": "x\x00"}, {}, 422)):
        before = count()
        desk.person(who).call("POST", "/exports/" + what, body, expect=status, **params)
        assert count() == (before[0] + 1, before[1] + 1)
    assert "x\ufffd" in history(desk)[-1]["text"]


def test_a_moved_category_is_never_replaced_by_a_wider_file(desk):  # MD-08, MD-09
    head, boss = desk.person("U5"), desk.person("U1")
    child = next(x for x in head.get("/insights/tickets")["children"] if x["childId"])
    chosen = {"parentId": child["parentId"], "childId": child["childId"], "from": "2026-11-29", "to": "2026-12-28"}
    assert make(desk, "insights/tickets", "U5", **chosen)["rows"] == head.get("/insights/tickets", **chosen)["metrics"]["tickets"]
    node = desk.one("SELECT data,row_version FROM categories WHERE id=:i", i=child["childId"])
    other = desk.one("SELECT id FROM categories WHERE data->>'parentId' IS NULL AND data->>'queryTypeId'=:q AND id<>:p LIMIT 1", q=node["data"]["queryTypeId"], p=child["parentId"])["id"]
    boss.call("PUT", "/masters/categories/" + child["childId"], {"name": node["data"]["name"], "queryTypeId": node["data"]["queryTypeId"], "parentId": other, "child": True, "revision": node["row_version"]}, expect=200)
    for path in ("insights/tickets", "insights/missed", "insights/questions/questions"):
        assert make(desk, path, "U5", expect=422, **chosen).startswith("The category list changed."), path


def test_a_new_name_keeps_earlier_files(desk):  # MD-11
    made = dataset(desk, "Tickets", "U5")
    f = form(desk, "U5", name="Divya Renamed")
    desk.person("U1").call("PUT", "/admin/users/U5", f, expect=200)
    assert desk.one("SELECT data->>'name' AS n FROM users WHERE id='U5'")["n"] == "Divya Renamed" and rows(fetch(desk, made, "U5"))


def test_one_store_is_named(desk):  # MD-08: the applied market stands beside Download
    p, ticket = enquiry(desk)
    generate(p, ticket)
    manager, head = desk.person("U4"), desk.person("U5")
    assert manager.get("/ai-insights")["scope"] == "Phoenix UK" and head.get("/ai-insights")["scope"] == "All three stores" and head.get("/ai-insights", store="fr")["scope"] == "Phoenix France"
    made = make(desk, "ai-activity", "U4", body={"start": "", "end": "", "store": "all", "snapshot": manager.get("/ai-insights")["snapshot"]})
    assert made["criteria"].startswith("Phoenix UK · All dates · today · IST")


def test_ai_activity_must_be_the_activity_on_screen(desk):  # MD-08
    head = desk.person("U5")
    p, ticket = enquiry(desk)
    generate(p, ticket)
    seen = head.get("/ai-insights")["snapshot"]
    asked = {"start": "", "end": "", "store": "all", "snapshot": seen}
    assert make(desk, "ai-activity", "U5", body=asked)["rows"] == 1
    generate(p, ticket)
    assert make(desk, "ai-activity", "U5", body=asked, expect=409) == "Activity changed. Review the updated report before downloading."
    assert make(desk, "ai-activity", "U5", body={**asked, "snapshot": head.get("/ai-insights")["snapshot"]})["rows"] == 2
    make(desk, "ai-activity", "U7", body=asked, expect=403)


def test_the_complete_file(desk):  # M14.03
    made = make(desk, "package")
    file = fetch(desk, made)
    held = json.loads(file.content)
    assert made["format"] == "json" and file.headers["content-disposition"].endswith('.json"') and file.headers["content-type"].startswith("application/json")
    assert len(held["manifest"]) == 33 == len(held["datasets"]) and len(held["relations"]) == 21 and held["manifest"] == made["manifest"]
    assert made["rows"] == sum(len(v) for v in held["datasets"].values()) == sum(m["rows"] for m in held["manifest"])
    text = file.content.decode().lower()
    assert not any(word in text for word in ('"password', "argon2", "csrf", '"token', "phoenix-local-only"))
    assert make(desk, "package", "U5", expect=403) == "Only an active Super Admin with export access can download the complete demo workspace."


def test_calls_download(desk):
    reply = desk.person("U5").call("POST", "/exports/calls", {})
    assert reply.status_code in (200, 422)
    make(desk, "calls", "U7", expect=403)


def test_unknown_choices_are_refused(desk):
    assert dataset(desk, "Secrets", expect=422) == "Choose a dataset from the list."
    desk.person("U1").call("POST", "/exports/datasets", {"dataset": "Tickets", "q": "x" * 251}, expect=422)
    assert OPEN
