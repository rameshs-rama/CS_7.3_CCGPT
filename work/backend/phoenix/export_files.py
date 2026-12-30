"""The content of finished downloads. It is written once and removed when its time is up; the history entry stays."""
from sqlalchemy import text as sql

from .settings import get_settings


def keep(conn, export_id, text):
    conn.execute(sql("INSERT INTO export_files(export_id,content,expires_at) VALUES(:i,:c,now()+make_interval(mins=>:m))"), {"i": export_id, "c": text.encode(), "m": get_settings().export_ttl_minutes})


def content(conn, export_id):
    """None once it has expired, whether or not it was already removed."""
    found = conn.execute(sql("SELECT content FROM export_files WHERE export_id=:i AND expires_at>now()"), {"i": export_id}).scalar()
    return None if found is None else bytes(found).decode()


def ready(conn, export_ids):
    return set(conn.execute(sql("SELECT export_id FROM export_files WHERE export_id=ANY(:i) AND expires_at>now()"), {"i": list(export_ids)}).scalars())


def purge(conn):
    conn.execute(sql("DELETE FROM export_files WHERE expires_at<now()"))
