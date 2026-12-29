"""Fixtures. Each API test gets its own PostgreSQL database cloned from a migrated, seeded template."""
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text as sql

sys.path.insert(0, str(Path(__file__).parent))
BACKEND = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1:55432"
OWNER = f"postgresql+psycopg://phoenix_owner:phoenix_owner_local@{HOST}/"
APP = f"postgresql+psycopg://phoenix_app:phoenix_app_local@{HOST}/"
WORKER = os.environ.get("PYTEST_XDIST_WORKER", "gw0")
os.environ.update(PHOENIX_MODE="test", PHOENIX_REDIS_URL=f"redis://127.0.0.1:56379/{3 + int(WORKER[2:]) % 12}",
                  PHOENIX_DATABASE_URL=APP + "unset", PHOENIX_OWNER_URL=OWNER + "unset")
from reference import ANCHOR, Pair, Reference  # noqa: E402


@pytest.fixture(scope="session")
def template():
    subprocess.run([str(BACKEND.parent / "scripts" / "stack.sh"), "data"], check=True)
    name = f"phoenix_tmpl_{WORKER}"
    admin = create_engine(OWNER + "postgres", isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(sql(f"DROP DATABASE IF EXISTS {name}"))
        conn.execute(sql(f"CREATE DATABASE {name}"))
    env = {**os.environ, "PHOENIX_OWNER_URL": OWNER + name}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, env=env, check=True, capture_output=True)
    subprocess.run([sys.executable, "-m", "phoenix.seed", ANCHOR], cwd=BACKEND, env=env, check=True, capture_output=True)
    owner = create_engine(OWNER + name)
    with owner.begin() as conn:
        conn.execute(sql("INSERT INTO system_state(key,value) VALUES('clock',CAST(:v AS jsonb))"), {"v": json.dumps({"fixed": ANCHOR})})
    owner.dispose()
    yield name, admin
    with admin.connect() as conn:
        conn.execute(sql(f"DROP DATABASE IF EXISTS {name}"))


class Person:
    """A signed-in member of staff with their own cookie jar and CSRF token."""

    def __init__(self, desk, user_id):
        from fastapi.testclient import TestClient
        from phoenix import auth
        self.desk, self.id = desk, user_id
        self.http = TestClient(desk.app, raise_server_exceptions=True)
        with desk.engine.begin() as conn:
            token, self.csrf, self.session_id = auth.open_session(conn, user_id, "pytest")
        self.http.cookies.set(auth.COOKIE, token)

    def call(self, method, path, body=None, key=None, expect=None, **params):
        headers = {"x-csrf-token": self.csrf, **({"idempotency-key": key} if key else {})}
        reply = self.http.request(method, "/v1" + path, json=body, headers=headers, params=params or None)
        if expect is not None:
            assert reply.status_code == expect, f"{method} {path} as {self.id}: {reply.status_code} {reply.text[:600]}"
        return reply

    def get(self, path, expect=200, **params):
        return self.call("GET", path, expect=expect, **params).json()

    def post(self, path, body=None, expect=200, key=None):
        return self.call("POST", path, body or {}, key=key, expect=expect).json()

    def refused(self, path, body=None, status=None, method="POST"):
        """The refusal message. Fails if the action was allowed."""
        reply = self.call(method, path, body or {})
        assert reply.status_code in ((status,) if status else (401, 403, 404, 409, 422)), f"Not refused: {reply.status_code} {reply.text[:400]}"
        return reply.json()["error"]["message"]


class Desk:
    def __init__(self, app, engine):
        self.app, self.engine, self._people = app, engine, {}

    def person(self, user_id, fresh=False):
        if fresh or user_id not in self._people:
            self._people[user_id] = Person(self, user_id)
        return self._people[user_id]

    def at(self, value):
        with self.engine.begin() as conn:
            conn.execute(sql("UPDATE system_state SET value=CAST(:v AS jsonb) WHERE key='clock'"), {"v": json.dumps({"fixed": value})})
        return self

    def rows(self, statement, **params):
        with self.engine.connect() as conn:
            return [dict(r._mapping) for r in conn.execute(sql(statement), params)]

    def version(self, table, key, section=None):
        """The stored version a screen would have been showing."""
        return self.one(f"SELECT row_version AS v FROM {table} WHERE id=:k" + (" AND section=:s" if section else ""), k=key, **({"s": section} if section else {}))["v"]

    def one(self, statement, **params):
        found = self.rows(statement, **params)
        assert len(found) == 1, f"{len(found)} rows"
        return found[0]


@pytest.fixture
def desk(template, monkeypatch, tmp_path):
    from phoenix import cache, database, settings
    name, admin = template
    mine = "phoenix_t_" + uuid.uuid4().hex[:12]
    with admin.connect() as conn:
        conn.execute(sql(f"CREATE DATABASE {mine} TEMPLATE {name}"))
    monkeypatch.setenv("PHOENIX_DATABASE_URL", APP + mine)
    monkeypatch.setenv("PHOENIX_OWNER_URL", OWNER + mine)
    monkeypatch.setenv("PHOENIX_VAR_DIR", str(tmp_path))  # captured links stay private to one test
    for held in (settings.get_settings, database.engine, cache.client):
        held.cache_clear()
    try:
        cache.client().flushdb()
    except Exception:
        pass
    from phoenix.main import app
    engine = database.engine()
    yield Desk(app, engine)
    engine.dispose()
    database.engine.cache_clear()
    with admin.connect() as conn:
        conn.execute(sql(f"DROP DATABASE IF EXISTS {mine}"))  # waits for closing connections


@pytest.fixture(scope="session")
def _reference():
    held = Reference()
    yield held
    held.close()


@pytest.fixture
def pair(_reference):
    return Pair(_reference)
