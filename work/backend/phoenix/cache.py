"""Redis: shared cache and worker wake-ups. Also the shared limits on password tries, which PostgreSQL keeps.

PostgreSQL stays the only source of truth. When Redis is unavailable the cache misses and nothing else changes.
"""
import json
import logging
import time
from contextlib import contextmanager
from functools import lru_cache

import redis
from sqlalchemy import text as sql

from .database import engine
from .settings import get_settings

log = logging.getLogger("phoenix")


@lru_cache
def client():
    return redis.Redis.from_url(get_settings().redis_url, socket_timeout=0.5, socket_connect_timeout=0.5, decode_responses=True)


def _safe(fn, fallback=None):
    try:
        return fn()
    except redis.RedisError as error:
        log.warning("Redis unavailable: %s", type(error).__name__)
        return fallback


def healthy():
    return bool(_safe(lambda: client().ping(), False))


def version(topic):
    """A topic's generation. Bumping it makes every key built on the old generation unreachable."""
    return _safe(lambda: client().get("v:" + topic) or "0")


def bump(*topics):
    _safe(lambda: [client().incr("v:" + t) for t in topics])


def cached(topic, key, ttl, build):
    generation = version(topic)
    if generation is None:
        return build()
    name = f"c:{topic}:{generation}:{key}"
    held = _safe(lambda: client().get(name))
    if held is not None:
        return json.loads(held)
    value = build()
    _safe(lambda: client().set(name, json.dumps(value), ex=ttl))
    return value


def _count(key, window, change=0):
    """Add to a short-lived count and return its total.

    Kept in PostgreSQL so every API process shares one limit and a Redis fault can neither reset nor split it.
    """
    row = {"k": key, "w": window}
    with engine().begin() as conn:
        conn.execute(sql("SELECT pg_advisory_xact_lock(hashtext(:k))"), row)
        total = conn.execute(sql("SELECT count(*) FROM short_counts WHERE key=:k AND at>clock_timestamp()-make_interval(secs=>:w)"), row).scalar()
        if not change:
            return total
        if change > 0:
            conn.execute(sql("DELETE FROM short_counts WHERE at<now()-interval '1 day'"))
            conn.execute(sql("INSERT INTO short_counts(key) VALUES(:k)"), row)
        else:
            conn.execute(sql("DELETE FROM short_counts WHERE ctid=(SELECT ctid FROM short_counts WHERE key=:k LIMIT 1)"), row)
        return total + change


def take(key, window, limit):
    """Use one of the `limit` tries allowed inside the window. False when none is left; that costs nothing extra."""
    with engine().begin() as conn:
        row = {"k": "a:" + key, "w": window, "l": limit}
        conn.execute(sql("SELECT pg_advisory_xact_lock(hashtext(:k))"), row)
        conn.execute(sql("DELETE FROM short_counts WHERE at<now()-interval '1 day'"))
        return conn.execute(sql("""INSERT INTO short_counts(key) SELECT :k WHERE
          (SELECT count(*) FROM short_counts WHERE key=:k AND at>clock_timestamp()-make_interval(secs=>:w))<:l"""), row).rowcount == 1


@contextmanager
def password_check(key, window, limit):
    """Yields whether this check may go ahead.

    Checks are counted before they run, so parallel guesses share one limit. One that arrives over the
    limit waits for those already running: a correct password among them clears the count, so several
    correct sign-ins at the same moment do not lock each other out.
    """
    def admitted():
        _count("f:" + key, 10, 1)  # shows as running before it is counted, so nobody gives up in between
        if take(key, window, limit):
            return True
        _count("f:" + key, 10, -1)
        return False

    allowed, quiet = admitted(), 0
    for _ in range(50):
        if allowed or quiet > 1:
            break
        time.sleep(0.1)
        quiet = 0 if _count("f:" + key, 10) > 0 else quiet + 1
        allowed = _count("a:" + key, window) < limit and admitted()
    if not allowed:
        yield False
        return
    try:
        yield True
    finally:
        _count("f:" + key, 10, -1)


def clear_attempts(key):
    """A correct password starts the count again. Never call this inside a transaction: it needs its own connection."""
    with engine().begin() as conn:
        conn.execute(sql("DELETE FROM short_counts WHERE key=:k"), {"k": "a:" + key})


def wake_worker():
    _safe(lambda: client().publish("jobs", "ready"))
