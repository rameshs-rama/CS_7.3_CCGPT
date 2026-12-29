"""Unsaved work, private to the account that typed it (BR-14)."""
from alembic import op

revision, down_revision = "0003", "0002"


def upgrade():
    op.execute("""CREATE TABLE private_drafts(
      user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind text NOT NULL, ref text NOT NULL,
      body jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,kind,ref))""")
    op.execute("CREATE INDEX private_drafts_age ON private_drafts(updated_at)")
    op.execute("GRANT SELECT,INSERT,UPDATE,DELETE ON private_drafts TO phoenix_app")


def downgrade():
    op.execute("DROP TABLE private_drafts")
