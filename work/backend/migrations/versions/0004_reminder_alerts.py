"""Which reminder alerts a person has already been shown, so none repeats on reload, in a second tab or after downtime."""
from alembic import op

revision, down_revision = "0004", "0003"


def upgrade():
    op.execute("""CREATE TABLE reminder_alerts(
      user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      remind_at timestamptz NOT NULL, alerted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,task_id,remind_at))""")
    op.execute("GRANT SELECT,INSERT,DELETE ON reminder_alerts TO phoenix_app")


def downgrade():
    op.execute("DROP TABLE reminder_alerts")
