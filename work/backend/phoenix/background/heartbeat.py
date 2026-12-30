"""The worker leaves the time of its last round and how many scheduled checks are failing, so Developer tools can tell a stopped or stuck worker from a quiet one."""
from sqlalchemy import text as sql

from ..database import engine
from ..worker import FAILING, tick


@tick
def leave_a_sign():
    with engine().begin() as conn:
        conn.execute(sql("INSERT INTO system_state(key,value) VALUES('worker',jsonb_build_object('at',now(),'failing',CAST(:n AS int))) ON CONFLICT(key) DO UPDATE SET value=excluded.value"), {"n": len(FAILING)})
