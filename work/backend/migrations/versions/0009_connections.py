"""Numbers for AI activity and drafts. AI activity is a record of what happened, so it can only be added to."""
from alembic import op

revision, down_revision = "0009", "0008"


def upgrade():
    for name, column in (("ai_event", "ai_events"), ("ai_draft", "ai_drafts")):
        op.execute(f"CREATE SEQUENCE {name}_ids")
        op.execute(f"SELECT setval('{name}_ids', GREATEST(1,(SELECT COALESCE(max(substring(id from '[0-9]+$')::bigint),0) FROM {column})), EXISTS(SELECT 1 FROM {column}))")
        op.execute(f"GRANT USAGE,SELECT ON SEQUENCE {name}_ids TO phoenix_app")
    op.execute("REVOKE UPDATE,DELETE ON ai_events FROM phoenix_app")


def downgrade():
    op.execute("GRANT UPDATE,DELETE ON ai_events TO phoenix_app")
    op.execute("DROP SEQUENCE ai_event_ids, ai_draft_ids")
