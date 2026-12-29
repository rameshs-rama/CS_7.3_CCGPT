"""One-use password links for invitations and verified resets.

No email is sent. The link goes to a local capture folder (var/mail) that stands in for the
mail provider; it is never shown to the reviewer, stored in the database or written to a log.
"""
import json
import os
import secrets
from datetime import timedelta

from sqlalchemy import text as sql

from . import auth
from .database import engine
from .errors import Refused
from .settings import get_settings

INVITATION, RESET = timedelta(hours=72), timedelta(minutes=30)
BAD_LINK = "This link has expired or was already used. Ask for a new one."


def issue_link(ctx, user, request_id, valid_for):
    """Create a link in the caller's transaction; it reaches the capture folder only after the commit."""
    revoke_links(ctx.conn, user["id"])
    token = secrets.token_urlsafe(32)
    ctx.ws.flush()  # the account may be new in this transaction
    ctx.conn.execute(sql("INSERT INTO reset_tokens(token_hash,user_id,request_id,expires_at) VALUES(:t,:u,:r,now()+:v)"),
                     {"t": auth.digest(token), "u": user["id"], "r": request_id, "v": valid_for})
    message = {"to": user["email"], "requestId": request_id, "at": ctx.now, "path": "/set-password#" + token}
    ctx.after_commit.append(_capture(request_id, message))


def _capture(request_id, message):
    """Write the message before the commit, so a delivery problem stops the change. Returns the step that releases it."""
    folder = get_settings().var_dir / "mail" / get_settings().mode
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    held = folder / f".{secrets.token_hex(8)}.held"
    with os.fdopen(os.open(held, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as out:
        json.dump(message, out, indent=1)
    return lambda: os.replace(held, folder / f"{request_id}.json")


def has_password(conn, user_id):
    return conn.execute(sql("SELECT 1 FROM credentials WHERE user_id=:u"), {"u": user_id}).first() is not None


def revoke_links(conn, user_id):
    conn.execute(sql("UPDATE reset_tokens SET revoked_at=now() WHERE user_id=:u AND used_at IS NULL AND revoked_at IS NULL"), {"u": user_id})


def set_password(token, password):
    hashed = auth.hash_password(password)
    with engine().begin() as conn:
        row = conn.execute(sql("""UPDATE reset_tokens t SET used_at=now() FROM users u WHERE t.token_hash=:t AND u.id=t.user_id AND t.used_at IS NULL
          AND t.revoked_at IS NULL AND t.expires_at>now() AND u.status IN ('Active','Invited') RETURNING t.user_id,t.request_id,u.status"""), {"t": auth.digest(token)}).first()
        if not row:
            raise Refused(BAD_LINK, code="link_invalid")
        conn.execute(sql("INSERT INTO credentials(user_id,password_hash) VALUES(:u,:h) ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,changed_at=now()"), {"u": row.user_id, "h": hashed})
        auth.revoke_sessions(conn, row.user_id, "Password changed")
        auth._event(conn, row.user_id, "password-set", "committed", row.request_id)
    return row.status
