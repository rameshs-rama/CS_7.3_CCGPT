"""Engine and the two transaction shapes: a consistent read and a serialisable command."""
import json
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import lru_cache

from sqlalchemy import create_engine, text as sql

from .js import from_ms, iso
from .settings import get_settings

SAVES = 7401  # advisory lock number shared by every save


@lru_cache
def engine():
    return create_engine(get_settings().database_url, pool_size=10, max_overflow=10, pool_pre_ping=True, future=True, hide_parameters=True)  # errors never quote customer data


@contextmanager
def saving(alone=False):
    """A serialisable transaction. Normally many run together; `alone` waits for a turn with no other save running.

    PostgreSQL may stop one of several overlapping saves even when they touch different records. After a few
    such stops the save takes a turn alone, so a busy moment is never shown to a person as a conflict.
    """
    with engine().connect() as conn:
        conn.execution_options(isolation_level="AUTOCOMMIT")
        kind = "" if alone else "_shared"
        conn.execute(sql(f"SELECT pg_advisory_lock{kind}({SAVES})"))  # taken before the snapshot
        conn.commit()
        try:
            conn.execution_options(isolation_level="SERIALIZABLE")
            with conn.begin():
                yield conn
        finally:
            try:
                conn.execution_options(isolation_level="AUTOCOMMIT")
                conn.execute(sql(f"SELECT pg_advisory_unlock{kind}({SAVES})"))
                conn.commit()
            except Exception:
                conn.invalidate()  # closing the connection releases the turn


def current_time(conn) -> str:
    """Server time. The test and demo-review modes may offset it to replay dated scenarios."""
    if get_settings().mode == "test":
        row = conn.execute(sql("SELECT value FROM system_state WHERE key='clock'")).first()
        if row and row.value:
            if "fixed" in row.value:
                return row.value["fixed"]
            return from_ms(int(datetime.now(timezone.utc).timestamp() * 1000) + row.value.get("offset_ms", 0))
    return iso(datetime.now(timezone.utc))


def enqueue(conn, kind, payload=None, dedupe_key=None, delay_seconds=0):
    """Add durable background work in the caller's transaction. Waiting work is shared; work already running may have missed this change, so it runs again."""
    conn.execute(sql("""INSERT INTO jobs(kind,dedupe_key,payload,run_at) VALUES(:k,:d,CAST(:p AS jsonb),now()+make_interval(secs=>:s))
      ON CONFLICT (kind,dedupe_key) WHERE status='queued' DO NOTHING"""),
                 {"k": kind, "d": dedupe_key, "p": json.dumps(payload or {}), "s": delay_seconds})
