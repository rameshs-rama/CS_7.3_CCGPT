"""Who may decide what: 3 countries, 7 kinds of request and 10 people give the 210 combinations of the approved package (MD-01).

Each combination has its own records, its own signed-in session and one decision sent to the server. The expected answer
comes from the written rule, not from the code: the Head of CS, a Super Admin and the Country Manager of that market may decide.
"""
import json

import pytest
from sqlalchemy import text as sql

from phoenix.domain.replacements import PATHS
from test_m07_requests import FREE, ask_waiver, change, decision, exception, ready, request, waiver_body
from test_m09_logistics import ask, source

COUNTRIES = {"United Kingdom": "GBP", "United States": "USD", "France": "EUR"}
CHECKS = ("Cancellation", "Return", *PATHS, "Partial RMA waiver", "Refund allocation")
PEOPLE = ("U1", "U2", "U3", "U4", "U5", "U6", "U7", "U-DEVELOPER", "LOCAL-CM", "INACTIVE-CM")


def managers(desk, country):
    with desk.engine.begin() as conn:
        for name, status in (("LOCAL-CM", "Active"), ("INACTIVE-CM", "Inactive")):
            extra = {"id": name, "name": f"Synthetic {status} manager", "email": f"{name.lower()}@example.com", "scope": country, "status": status}
            conn.execute(sql("INSERT INTO users(id,data) SELECT :i, (data - 'personId') || CAST(:d AS jsonb) FROM users WHERE id='U4'"), {"i": name, "d": json.dumps(extra)})
            conn.execute(sql("INSERT INTO user_roles(user_id,role_id,position) VALUES(:i,'cm',0)"), {"i": name})


def prepare(desk, country, check):
    """A pending decision asked for by an ordinary colleague: (address, a complete decision, how to read the record)."""
    if check == "Partial RMA waiver":
        change(desk, "tickets", "DEMO-611", country=country)
        w = ask_waiver(desk, desk.person("U6"), ownerId="U5")["id"]
        return f"/waivers/{w}/decision", waiver_body(desk.person("U5"), w), ("return_waivers", w)
    change(desk, "tickets", FREE, country=country)
    asker = ready(desk, "U3")
    if check == "Refund allocation":
        r = ask(desk, currency=COUNTRIES[country], goods=10)["id"]
        source(desk, r)
        token = desk.person("U5").get(f"/refunds/{r}/forms/decide")["token"]
        return f"/refunds/{r}/decision", {"token": token, "decision": "Approve", "note": "Checked", "checkedBalance": True}, ("refunds", r)
    if check == PATHS[2]:
        r = exception(desk, asker, owner="U5")["id"]
    else:
        kind = check if check in ("Cancellation", "Return") else "Replacement"
        condition = {"Cancellation": "Confirm warehouse stop", "Return": "Warehouse receipt required"}.get(check, check)
        r = request(desk, asker, kind=kind, condition=condition, ownerId="U5", out=[{"productId": "SKU-1", "expected": 1}] if kind == "Replacement" else [])["id"]
    return f"/requests/{r}/decision", decision(desk.person("U5"), r), ("service_requests", r)


@pytest.mark.parametrize("identity", PEOPLE)
@pytest.mark.parametrize("check", CHECKS)
@pytest.mark.parametrize("country", COUNTRIES)
def test_decision(desk, country, check, identity):  # MD-01
    managers(desk, country)
    path, body, (table, key) = prepare(desk, country, check)
    record = lambda: desk.one(f"SELECT data FROM {table} WHERE id=:i", i=key)["data"]  # noqa: E731
    before = record()
    may = identity in ("U1", "U5", "LOCAL-CM") or identity == "U4" and country == "United Kingdom"
    reply = desk.person(identity).call("POST", path, body)
    after = record()
    if may:
        assert reply.status_code == 200, reply.text
        assert after["status"] == "Approved"
        assert identity in (after.get("actorId"), (after.get("authorization") or {}).get("actorId"), (after.get("waiver") or {}).get("actorId"), next((h.get("actorId") for h in reversed(after.get("history") or [])), None), after.get("approverId"))
    else:
        assert reply.status_code == (401 if identity == "INACTIVE-CM" else 403), reply.text
        assert after == before
