"""Redis: shared cache, sign-in throttling and worker wake-ups.

PostgreSQL stays the only source of truth. Every function degrades safely when Redis is
unavailable: the cache misses, and throttling falls back to a per-process counter.
"""
import json
import logging
import time
from functools import lru_cache

import redis

from .settings import get_settings

log = logging.getLogger("phoenix")
_local = {}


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


def attempts(key, window):
    """Count a failed sign-in and return the total inside the window."""
    def count():
        pipe = client().pipeline()
        pipe.incr("a:" + key)
        pipe.expire("a:" + key, window, nx=True)
        return pipe.execute()[0]
    total = _safe(count)
    if total is not None:
        return total
    recent = [t for t in _local.get(key, []) if t > time.time() - window] + [time.time()]
    _local[key] = recent
    return len(recent)


def clear_attempts(key):
    _local.pop(key, None)
    _safe(lambda: client().delete("a:" + key))


def wake_worker():
    _safe(lambda: client().publish("jobs", "ready"))
