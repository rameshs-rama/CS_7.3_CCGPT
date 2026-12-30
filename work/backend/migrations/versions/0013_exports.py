"""The content of a finished download, kept apart from its history entry and deleted when it expires."""
from alembic import op

revision, down_revision = "0013", "0012"


def upgrade():
    op.execute("""CREATE TABLE export_files(
        export_id text PRIMARY KEY REFERENCES exports(id) DEFERRABLE INITIALLY DEFERRED,
        content bytea NOT NULL, expires_at timestamptz NOT NULL)""")
    op.execute("CREATE INDEX export_files_expiry ON export_files(expires_at)")
    op.execute("CREATE INDEX exports_actor ON exports(actor_id, seq DESC)")
    # History entries and finished files are written once. Only the content is ever removed.
    op.execute("GRANT SELECT,INSERT,DELETE ON export_files TO phoenix_app")
    op.execute("REVOKE UPDATE,DELETE ON exports FROM phoenix_app")
