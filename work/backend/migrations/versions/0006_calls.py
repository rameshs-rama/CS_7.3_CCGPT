"""Call numbers and the identities that make a replayed call event harmless."""
from alembic import op

revision, down_revision = "0006", "0005"

BUSY = "('Agent ringing','Customer ringing','In progress')"
DONE = "('Completed','No answer','Busy','Failed','Missed','Cancelled')"


def upgrade():
    op.execute("CREATE SEQUENCE call_ids")
    op.execute("GRANT USAGE,SELECT ON SEQUENCE call_ids TO phoenix_app")
    op.execute(r"SELECT setval('call_ids',coalesce(n,1),n IS NOT NULL) FROM (SELECT max(substring(id FROM 'CALL-DEMO-(\d{1,9})$')::bigint) AS n FROM calls) x")
    op.execute("ALTER TABLE calls DROP COLUMN state")
    op.execute("ALTER TABLE calls " + ", ".join(f"ADD COLUMN {column} text GENERATED ALWAYS AS (data->>'{key}') STORED" for column, key in
                                                (("status", "status"), ("phone", "phone"), ("agent_id", "agentUserId"), ("call_uuid", "callUuid"), ("request_id", "requestId"))))
    # Finished calls are never read again when setup changes hands. Only the unfinished ones are looked up.
    op.execute(f"""ALTER TABLE calls ADD COLUMN settled text GENERATED ALWAYS AS (CASE WHEN data->>'status' IN {DONE} AND COALESCE(data->>'disposition','')<>''
      AND (COALESCE(data->>'followupRequired','false')<>'true' OR COALESCE(data->>'followupCompletedAt','')<>'') THEN 'yes' END) STORED""")
    op.execute("CREATE INDEX calls_unsettled ON calls(seq) WHERE settled IS NULL")
    op.execute("CREATE UNIQUE INDEX calls_uuid ON calls(call_uuid)")
    op.execute("CREATE UNIQUE INDEX calls_request ON calls(request_id)")
    op.execute("CREATE INDEX calls_phone ON calls(phone)")
    op.execute(f"CREATE UNIQUE INDEX calls_one_conversation ON calls(agent_id) WHERE status IN {BUSY}")
    op.execute("ALTER TABLE tickets ADD COLUMN pending_call_id text GENERATED ALWAYS AS (data->>'pendingCallId') STORED REFERENCES calls(id) DEFERRABLE INITIALLY DEFERRED")
    op.execute("CREATE UNIQUE INDEX tickets_pending_call ON tickets(pending_call_id)")


def downgrade():
    op.execute("ALTER TABLE tickets DROP COLUMN pending_call_id")
    op.execute("ALTER TABLE calls DROP COLUMN status, DROP COLUMN phone, DROP COLUMN agent_id, DROP COLUMN call_uuid, DROP COLUMN request_id, DROP COLUMN settled")
    op.execute("ALTER TABLE calls ADD COLUMN state text GENERATED ALWAYS AS (NULLIF(data->>'state','')) STORED")
    op.execute("DROP SEQUENCE call_ids")
