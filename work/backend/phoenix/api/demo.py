"""Approved demo role selector. Mounted only when PHOENIX_MODE=demo, on its own database."""
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel
from sqlalchemy import text as sql

from .. import auth
from ..database import engine
from ..errors import Denied
from .http import client_label
from .session import set_cookie

router = APIRouter(tags=["demo"])


class Choice(BaseModel):
    userId: str = "U2"


@router.get("/demo/accounts")
def accounts():
    with engine().connect() as conn:
        rows = conn.execute(sql("""SELECT u.id,u.name,u.email,u.scope,array_agg(r.name ORDER BY l.position) AS roles FROM users u
          JOIN user_roles l ON l.user_id=u.id AND l.valid_to IS NULL JOIN roles r ON r.id=l.role_id
          WHERE u.status='Active' GROUP BY u.id,u.name,u.email,u.scope,u.seq ORDER BY u.seq"""))
        return {"accounts": [dict(r._mapping) for r in rows]}


@router.post("/demo/session")
def switch(body: Choice, request: Request, response: Response):
    with engine().begin() as conn:
        if not conn.execute(sql("SELECT 1 FROM users WHERE id=:u AND status='Active'"), {"u": body.userId}).first():
            raise Denied("Choose an active demo account.")
        old = request.cookies.get(auth.COOKIE)
        if old:
            conn.execute(sql("UPDATE sessions SET revoked_at=now(),revoked_reason='Demo role changed' WHERE token_hash=:t AND revoked_at IS NULL"), {"t": auth.digest(old)})
        token, csrf, _ = auth.open_session(conn, body.userId, client_label(request))
    set_cookie(response, token)
    return {"userId": body.userId, "csrfToken": csrf}
