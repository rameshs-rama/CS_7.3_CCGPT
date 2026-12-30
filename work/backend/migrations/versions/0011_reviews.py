"""One invitation per customer and target, and the numbers invitations are given."""
from alembic import op

revision, down_revision = "0011", "0010"


def upgrade():
    made = "text GENERATED ALWAYS AS (NULLIF(data->>'{}','')) STORED"
    op.execute(f"ALTER TABLE reviews ADD COLUMN customer_id {made.format('customerId')} REFERENCES customers(id) DEFERRABLE INITIALLY DEFERRED")
    op.execute("CREATE INDEX reviews_ticket ON reviews(ticket_id)")
    op.execute("CREATE INDEX reviews_customer ON reviews(customer_id)")
    op.execute("CREATE UNIQUE INDEX reviews_target ON reviews((data->>'targetKey')) WHERE status NOT IN ('Failed','Cancelled locally','Skipped')")
    op.execute("REVOKE DELETE ON reviews, review_suppressions FROM phoenix_app")
    op.execute("CREATE SEQUENCE review_ids")
    op.execute("SELECT setval('review_ids', GREATEST(1,(SELECT COALESCE(max(substring(id from 'REVIEW-V7-([0-9]+)$')::bigint),0) FROM reviews)), EXISTS(SELECT 1 FROM reviews))")
    op.execute("GRANT USAGE,SELECT ON SEQUENCE review_ids TO phoenix_app")


def downgrade():
    op.execute("DROP SEQUENCE review_ids")
    op.execute("GRANT DELETE ON reviews, review_suppressions TO phoenix_app")
    op.execute("DROP INDEX reviews_target, reviews_customer, reviews_ticket")
    op.execute("ALTER TABLE reviews DROP COLUMN customer_id")
