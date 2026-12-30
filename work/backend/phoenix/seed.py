"""Loads the synthetic reference records. Refuses to run on a database that already has users."""
import json
import re
import sys

from sqlalchemy import create_engine, text as sql

from .auth import hash_password
from .domain.knowledge import keep_version
from .js import from_ms, iso, ms
from .settings import get_settings
from .workspace import MASTER_SECTIONS, MISSING, SETTINGS, SPECS, PgStore, Workspace, dig

LOCAL_PASSWORD = "phoenix-local-only"  # synthetic accounts on loopback
_WHEN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def shift(value, delta):
    """Move every reference instant so the sample records sit around the current time."""
    if isinstance(value, dict):
        return {k: shift(v, delta) for k, v in value.items()}
    if isinstance(value, list):
        return [shift(v, delta) for v in value]
    if isinstance(value, str):
        if _WHEN.match(value):
            return from_ms(ms(value) + delta)
        if _DAY.match(value):
            return from_ms(ms(value) + round(delta / 86400000) * 86400000)[:10]
    return value


def reference(at=None):
    held = json.loads(get_settings().seed_file.read_text("utf8"))
    return shift(held["db"], (ms(at) - ms(held["anchor"])) if at else 0), held


def load(conn, at=None, password=LOCAL_PASSWORD):
    from datetime import datetime, timezone
    at = at or iso(datetime.now(timezone.utc))
    if conn.execute(sql("SELECT count(*) FROM users")).scalar():
        raise SystemExit("This database already has accounts. Use `stack.sh reset` for a fresh synthetic database.")
    state, held = reference(at)
    ws = Workspace(PgStore(conn, "seed"), at)
    for name, spec in SPECS.items():
        rows = dig(state, spec.path)
        if rows is MISSING:
            continue
        for record in (rows[::-1] if spec.newest_first else rows):
            collection = getattr(ws, name)
            collection.complete = True  # empty database: no lookups needed
            collection.add(record)
    for section in MASTER_SECTIONS:
        collection = ws.master(section)
        collection.complete = True
        for record in state["masters"][section]:
            collection.add(record)
    for article in ws.knowledge:
        if article.get("publishedSnapshot"):
            keep_version(ws, article)
    ws.flush()
    for name, path in SETTINGS.items():
        conn.execute(sql("INSERT INTO settings_docs(key,data) VALUES(:k,CAST(:d AS jsonb))"), {"k": name, "d": json.dumps({"value": dig(state, path)})})
    conn.execute(sql("SELECT setval('record_ids',:n)"), {"n": state["next"]})
    conn.execute(sql("SELECT setval('task_ids',:n)"), {"n": state["taskNext"]})
    conn.execute(sql("SELECT setval('email_ids',:n)"), {"n": state["v7"]["emailNext"]})
    for name, used in (("call", state["v7"]["cloudtalk"]["next"]), ("ai_event", state["v7"]["ai"]["eventNext"]), ("ai_draft", state["v7"]["ai"]["draftNext"]), ("knowledge", state["v7"]["knowledgeNext"]), ("review", state["v7"]["reviewNext"])):
        conn.execute(sql(f"SELECT setval('{name}_ids',:n,:used)"), {"n": max(1, used), "used": used > 0})
    hashed = hash_password(password)
    for user in state["users"]:
        conn.execute(sql("INSERT INTO credentials(user_id,password_hash) VALUES(:u,:h)"), {"u": user["id"], "h": hashed})
    conn.execute(sql("INSERT INTO system_state(key,value) VALUES('seed',CAST(:v AS jsonb))"),
                 {"v": json.dumps({"revision": held["revision"], "commit": held["commit"], "at": at, "grants": held["grants"]})})
    return len(state["tickets"])


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--if-empty"]
    when = args[0] if args else None
    with create_engine(get_settings().owner_url).begin() as connection:
        if "--if-empty" in sys.argv and connection.execute(sql("SELECT 1 FROM users LIMIT 1")).first():
            print("Records are already there. Nothing was loaded.")
            sys.exit(0)
        print("Loaded", load(connection, when), "synthetic tickets")
