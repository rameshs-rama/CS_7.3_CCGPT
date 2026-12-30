"""Private drafts (BR-14). Only the account that typed one can read, change or discard it."""
import json
import uuid

from sqlalchemy import text as sql

KEEP_DAYS = 14
LIMIT = 250000  # characters: the largest contact the form accepts, whatever its language


def load(conn, user_id, kind, ref):
    row = conn.execute(sql("SELECT body,updated_at FROM private_drafts WHERE user_id=:u AND kind=:k AND ref=:r AND updated_at>now()-make_interval(days=>:d)"),
                       {"u": user_id, "k": kind, "r": ref, "d": KEEP_DAYS}).first()
    return {"body": row.body, "updatedAt": row.updated_at.isoformat()} if row else None


def keep(conn, user_id, kind, ref, body):
    conn.execute(sql("""INSERT INTO private_drafts(user_id,kind,ref,body) VALUES(:u,:k,:r,CAST(:b AS jsonb))
      ON CONFLICT(user_id,kind,ref) DO UPDATE SET body=EXCLUDED.body,updated_at=now()"""), {"u": user_id, "k": kind, "r": ref, "b": json.dumps(body)})


def discard(conn, user_id, kind, ref, saved_as=None, rev=None):
    """With `saved_as`, only the entry saved under that key, or one that names none; a different entry stays.
    With `rev` as well, words typed after that moment stay: the stored entry has moved on."""
    conn.execute(sql("DELETE FROM private_drafts WHERE user_id=:u AND kind=:k AND ref=:r AND (CAST(:s AS text) IS NULL OR COALESCE(body->>'key',:s)=:s) "
                     "AND (CAST(:v AS numeric) IS NULL OR jsonb_typeof(body->'rev') IS DISTINCT FROM 'number' OR (CASE WHEN jsonb_typeof(body->'rev')='number' THEN (body->>'rev')::numeric END)<=:v)"),
                 {"u": user_id, "k": kind, "r": ref, "s": saved_as, "v": rev})


def _unsaved(text, saved):
    """The words that are not in the saved entry. Only a whole, identical beginning counts as saved."""
    rest = text[len(saved):] if text.startswith(saved) else None
    joined = rest and rest[0].isalnum() and saved[-1:].isalnum()  # "told her" is not the start of "told herself"
    return text if rest is None or joined else rest.strip()


def origin(conn, user_id, ticket_id):
    """The AI draft this person's reply box belongs to right now, or nothing for a reply of their own."""
    return conn.execute(sql("SELECT data->>'draftId' FROM composer_links WHERE id=:i"), {"i": f"{ticket_id}|{user_id}"}).scalar() or ""


def leftover(conn, user_id, kind, ref, body):
    """Words from a box that has since become another one. Only what was added to an entry already saved is still wanted."""
    saved = conn.execute(sql("SELECT response->'entry'->>'text' FROM idempotency_keys WHERE actor_id=:u AND key=:k"), {"u": user_id, "k": str(body.get("key") or "")}).scalar()
    text = str(body.get("text") or "").strip()
    if saved is None or origin(conn, user_id, ref) or (rest := _unsaved(text, saved.strip())) == text:
        return False
    if rest:
        keep(conn, user_id, kind, ref, {**body, "text": rest, "key": str(uuid.uuid4()), "origin": ""})
    else:
        discard(conn, user_id, kind, ref)
    return True


def settle(conn, user_id, kind, ref, just_saved=False):
    """Remove what is already saved from a stored draft. A save may have worked although its answer never arrived.
    `just_saved`: the store may still hold an earlier moment of the same typing, which is then saved as well."""
    found = load(conn, user_id, kind, ref)
    body = (found or {}).get("body") or {}
    saved = conn.execute(sql("SELECT response->'entry'->>'text' FROM idempotency_keys WHERE actor_id=:u AND key=:k"), {"u": user_id, "k": str(body.get("key") or "")}).scalar()
    if saved is None:
        return found
    text, saved = str(body.get("text") or "").strip(), saved.strip()
    rest = "" if just_saved and saved.startswith(text) else _unsaved(text, saved)
    if rest:
        keep(conn, user_id, kind, ref, {**body, "text": rest, "key": str(uuid.uuid4())})
    else:
        discard(conn, user_id, kind, ref)
    return load(conn, user_id, kind, ref)


def purge(conn):
    conn.execute(sql("DELETE FROM private_drafts WHERE updated_at<now()-make_interval(days=>:d)"), {"d": KEEP_DAYS})
    conn.execute(sql("DELETE FROM reminder_alerts a USING tasks t WHERE t.id=a.task_id AND t.status<>'open'"))
