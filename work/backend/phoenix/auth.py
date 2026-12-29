"""Local sign-in: Argon2id passwords, opaque server-side sessions, CSRF token, step-up."""
import hashlib
import secrets
from datetime import timedelta
from functools import lru_cache

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from sqlalchemy import text as sql

from . import cache
from .database import engine
from .errors import Denied, Refused, SignInRequired
from .settings import get_settings

COOKIE = "phoenix_session"
BAD_LOGIN = "Email or password not recognised."


@lru_cache
def hasher():
    return PasswordHasher()


@lru_cache
def _decoy():
    return hasher().hash(secrets.token_urlsafe(16))


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def hash_password(password):
    if len(password) < 12:
        raise Refused("Use at least 12 characters for the password.")
    return hasher().hash(password)


def _verify(stored, password):
    try:
        return hasher().verify(stored, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def _event(conn, user_id, action, outcome, reason=None, session_id=None):
    conn.execute(sql("INSERT INTO audit_log(actor_id,session_id,action,outcome,entity_type,entity_id,reason) VALUES(:u,CAST(:s AS uuid),:a,:o,'user',:u,:r)"),
                 {"u": user_id, "s": session_id, "a": action, "o": outcome, "r": reason})


def open_session(conn, user_id, client_label=""):
    s, token, csrf = get_settings(), secrets.token_urlsafe(32), secrets.token_urlsafe(24)
    row = conn.execute(sql("""INSERT INTO sessions(user_id,token_hash,csrf_token,idle_expires_at,expires_at,step_up_at,client)
      VALUES(:u,:t,:c,now()+:i,now()+:a,now(),:l) RETURNING id"""),
                       {"u": user_id, "t": digest(token), "c": csrf, "i": timedelta(minutes=s.session_idle_minutes), "a": timedelta(hours=s.session_absolute_hours), "l": client_label[:200]}).one()
    return token, csrf, str(row.id)


def sign_in(email, password, address="", client_label=""):
    s, email = get_settings(), (email or "").strip().lower()
    throttle = f"login:{digest(email)[:24]}:{address}"
    with cache.password_check(throttle, s.login_window_seconds, s.login_attempts) as allowed:
        if not allowed:
            raise Denied("Too many sign-in attempts. Wait 15 minutes or ask an administrator.", code="throttled")
        with engine().begin() as conn:
            row = conn.execute(sql("SELECT u.id,u.status,c.password_hash FROM users u LEFT JOIN credentials c ON c.user_id=u.id WHERE lower(u.email)=:e"), {"e": email}).first()
            valid = _verify(row.password_hash if row and row.password_hash else _decoy(), password or "")
            if row and row.password_hash and valid and row.status == "Active":
                token, csrf, session_id = open_session(conn, row.id, client_label)
                _event(conn, row.id, "sign-in", "committed", session_id=session_id)
            else:
                token = None
                _event(conn, row.id if row else None, "sign-in", "refused", "Sign-in refused")
        if token:  # after the transaction: clearing may need a connection of its own
            cache.clear_attempts(throttle)
            return token, csrf, row.id
    raise SignInRequired(BAD_LOGIN, code="bad_credentials")


def resolve(token, active=True):
    """The live session for a cookie, or SignInRequired. Always read from PostgreSQL so revocation is immediate.

    A background refresh (`active=False`) does not count as the person using the desk.
    """
    if not token:
        raise SignInRequired("Sign in to continue.")
    with engine().begin() as conn:
        row = conn.execute(sql("""UPDATE sessions SET last_seen_at=now(),idle_expires_at=CASE WHEN :a THEN LEAST(expires_at,now()+:i) ELSE idle_expires_at END
          WHERE token_hash=:t AND revoked_at IS NULL AND idle_expires_at>now() AND expires_at>now()
          RETURNING id,user_id,csrf_token,expires_at,step_up_at,now() AS at"""),
                           {"t": digest(token), "a": active, "i": timedelta(minutes=get_settings().session_idle_minutes)}).first()
    if not row:
        raise SignInRequired("Your session has ended. Sign in again to continue.")
    return dict(row._mapping)


def sign_out(session):
    with engine().begin() as conn:
        conn.execute(sql("UPDATE sessions SET revoked_at=now(),revoked_reason='Signed out' WHERE id=:i AND revoked_at IS NULL"), {"i": session["id"]})
        _event(conn, session["user_id"], "sign-out", "committed", session_id=str(session["id"]))


def revoke_sessions(conn, user_id, reason, keep=None):
    """End a person's sessions inside the transaction that changed their access."""
    return conn.execute(sql("UPDATE sessions SET revoked_at=now(),revoked_reason=:r WHERE user_id=:u AND revoked_at IS NULL AND (CAST(:k AS uuid) IS NULL OR id<>CAST(:k AS uuid))"),
                        {"u": user_id, "r": reason, "k": str(keep) if keep else None}).rowcount


def step_up(session, password):
    """Confirm the password again before a sensitive administration change."""
    s, throttle = get_settings(), "step:" + session["user_id"]
    with cache.password_check(throttle, s.login_window_seconds, s.login_attempts) as allowed:
        if not allowed:
            raise Denied("Too many attempts. Sign in again.", code="throttled")
        with engine().begin() as conn:
            stored = conn.execute(sql("SELECT password_hash FROM credentials WHERE user_id=:u"), {"u": session["user_id"]}).scalar()
            confirmed = bool(stored) and _verify(stored, password or "")
            if confirmed:
                conn.execute(sql("UPDATE sessions SET step_up_at=now() WHERE id=:i"), {"i": session["id"]})
                _event(conn, session["user_id"], "step-up", "committed", session_id=str(session["id"]))
            else:
                _event(conn, session["user_id"], "step-up", "refused", "Password not confirmed", str(session["id"]))
        if confirmed:
            cache.clear_attempts(throttle)
            return
    raise Denied("Password not recognised.", code="step_up_failed")


def require_step_up(session):
    s = get_settings()
    if s.demo:
        return  # the isolated demo has no personal passwords
    if not session["step_up_at"] or session["at"] - session["step_up_at"] > timedelta(minutes=s.step_up_minutes):
        raise Denied("Confirm your password to continue with this change.", code="step_up_required")
