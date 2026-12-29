"""Short-lived counts of password tries, shared by every API process."""
from alembic import op

revision, down_revision = "0002", "0001"


def upgrade():
    op.execute("CREATE UNLOGGED TABLE short_counts(key text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp())")
    op.execute("CREATE INDEX short_counts_key ON short_counts(key,at)")
    op.execute("GRANT SELECT,INSERT,DELETE ON short_counts TO phoenix_app")


def downgrade():
    op.execute("DROP TABLE short_counts")
