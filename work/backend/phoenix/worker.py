"""Durable background worker.

Jobs are rows claimed with SKIP LOCKED and a lease, so several workers can run, a killed
worker's job is picked up again, and a job that keeps failing stops with its last error kept.
Redis only shortens the wait; without it the worker polls.
"""
import json
import logging
import signal
import threading
import traceback

from sqlalchemy import text as sql

from . import cache
from .database import engine

log = logging.getLogger("phoenix.worker")
HANDLERS = {}
TICKS = []          # functions run on every clock tick
TICK_SECONDS = 20
FAILING = set()     # checks that failed the last time they ran
LEASE_SECONDS = 60
MINE = "id=:i AND status='running' AND attempts=:a"  # the attempt number shows who still holds the lease
REPLACED = "EXISTS(SELECT 1 FROM jobs n WHERE n.kind=jobs.kind AND n.dedupe_key=jobs.dedupe_key AND n.status='queued')"


def handler(kind):
    def register(fn):
        HANDLERS[kind] = fn
        return fn
    return register


def tick(fn):
    TICKS.append(fn)
    return fn


def claim():
    with engine().begin() as conn:
        row = conn.execute(sql("""UPDATE jobs SET status='running',attempts=attempts+1,locked_until=now()+make_interval(secs=>:l)
          WHERE id=(SELECT id FROM jobs WHERE (status='queued' AND run_at<=now()) OR (status='running' AND locked_until<now())
            ORDER BY run_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id,kind,payload,attempts,max_attempts"""), {"l": LEASE_SECONDS}).first()
        return dict(row._mapping) if row else None


def run_one():
    job = claim()
    if not job:
        return False
    try:
        if job["attempts"] > job["max_attempts"]:
            raise RuntimeError("Attempt limit reached after repeated worker interruption")
        HANDLERS[job["kind"]](job["payload"], job)
        done = "UPDATE jobs SET status='done',finished_at=now(),locked_until=NULL,last_error=NULL WHERE " + MINE
        with engine().begin() as conn:
            if not conn.execute(sql(done), {"i": job["id"], "a": job["attempts"]}).rowcount:
                log.warning("Job %s took longer than its lease; another worker has it now", job["id"])
    except Exception as error:
        log.error("Job %s %s failed: %s", job["id"], job["kind"], error)
        with engine().begin() as conn:
            conn.execute(sql("""UPDATE jobs SET last_error=:e,locked_until=NULL,
              status=CASE WHEN attempts>=max_attempts THEN 'failed' WHEN """ + REPLACED + """ THEN 'done' ELSE 'queued' END,
              finished_at=CASE WHEN attempts>=max_attempts OR """ + REPLACED + """ THEN now() END,
              run_at=now()+make_interval(secs=>least(300,power(2,attempts))) WHERE """ + MINE),
                         {"i": job["id"], "a": job["attempts"], "e": traceback.format_exc(limit=3)[-1500:]})
    return True


def run_ticks():
    for fn in TICKS:
        try:
            fn()
            FAILING.discard(fn.__name__)
        except Exception:
            FAILING.add(fn.__name__)
            log.exception("Scheduled check %s failed; it runs again on the next tick", fn.__name__)


def load_handlers():
    from importlib import import_module
    from pathlib import Path
    for path in sorted(Path(__file__).parent.joinpath("background").glob("*.py")):
        if path.stem != "__init__":
            import_module(f"phoenix.background.{path.stem}")


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    stop = threading.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: stop.set())
    load_handlers()
    wake = threading.Event()

    def listen():
        while not stop.is_set():
            try:
                channel = cache.client().pubsub(ignore_subscribe_messages=True)
                channel.subscribe("jobs")
                while not stop.is_set():
                    if channel.get_message(timeout=0.4):
                        wake.set()
            except Exception:
                stop.wait(3)
    threading.Thread(target=listen, daemon=True).start()
    log.info("Worker ready: %s", json.dumps({"jobs": sorted(HANDLERS), "ticks": [t.__name__ for t in TICKS]}))
    waited = TICK_SECONDS
    while not stop.is_set():
        try:
            if waited >= TICK_SECONDS:
                run_ticks()
                waited = 0
            while not stop.is_set() and run_one():
                pass
        except Exception:
            log.exception("Worker loop error; retrying")
            stop.wait(2)
        wake.wait(1)
        wake.clear()
        waited += 1
    log.info("Worker stopped")


if __name__ == "__main__":
    # `python -m` runs this file as a second copy. The handlers register with the imported one, so run that.
    from phoenix.worker import main as run_worker
    run_worker()
