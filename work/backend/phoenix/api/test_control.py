"""Clock control for dated scenarios. Mounted only when PHOENIX_MODE=test."""
import json

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text as sql

from ..database import current_time, engine

router = APIRouter(tags=["test"])


class Clock(BaseModel):
    fixed: str | None = None
    offsetMinutes: int | None = None


@router.put("/test/clock")
def set_clock(body: Clock):
    value = {"fixed": body.fixed} if body.fixed else {"offset_ms": (body.offsetMinutes or 0) * 60000}
    with engine().begin() as conn:
        conn.execute(sql("INSERT INTO system_state(key,value) VALUES('clock',CAST(:v AS jsonb)) ON CONFLICT(key) DO UPDATE SET value=excluded.value"), {"v": json.dumps(value)})
        return {"now": current_time(conn)}
