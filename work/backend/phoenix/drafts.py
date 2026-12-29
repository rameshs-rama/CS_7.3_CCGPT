"""Private drafts (BR-14). Only the account that typed one can read, change or discard it."""
import json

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


def discard(conn, user_id, kind, ref, saved_as=None):
    """With `saved_as`, only the entry saved under that key, or one that names none; a different entry stays."""
    conn.execute(sql("DELETE FROM private_drafts WHERE user_id=:u AND kind=:k AND ref=:r AND (CAST(:s AS text) IS NULL OR COALESCE(body->>'key',:s)=:s)"),
                 {"u": user_id, "k": kind, "r": ref, "s": saved_as})


def purge(conn):
    conn.execute(sql("DELETE FROM private_drafts WHERE updated_at<now()-make_interval(days=>:d)"), {"d": KEEP_DAYS})
