"""Finds every request and verified ticket of one order without reading all of them."""
from alembic import op

revision, down_revision = "0007", "0006"

# The same spelling rules as phoenix.workspace.reference_key: one width of character, one kind of dash, no blanks and no leading #.
# Letters outside ASCII are compared by the application, because databases differ in how they lower-case them.
DASHES = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58"
BLANK = "\t\n\v\f\r \u1680\u2028\u2029\u00ad\u200b\u200c\u200d\u2060\ufeff"
REFERENCE = f"NULLIF(lower(ltrim(translate(normalize({{}},NFKC),'{DASHES}{BLANK}','{'-' * len(DASHES)}'),'#')),'')"


def upgrade():
    order, link = REFERENCE.format("data->'orderSnapshot'->>'order'"), REFERENCE.format("data->'shopifyLink'->>'orderName'")
    op.execute(f"""ALTER TABLE service_requests ADD COLUMN order_ref text GENERATED ALWAYS AS ({order}) STORED,
      ADD COLUMN store_order text GENERATED ALWAYS AS (NULLIF(data->'orderSnapshot'->>'orderId','')) STORED,
      ADD COLUMN escalated text GENERATED ALWAYS AS (CASE WHEN COALESCE(data->>'escalatedAt','')<>'' THEN 'yes' END) STORED""")
    op.execute(f"ALTER TABLE tickets ADD COLUMN linked_order text GENERATED ALWAYS AS (CASE WHEN COALESCE(data->'shopifyLink'->>'invalidatedAt','')='' THEN {link} END) STORED")
    for table, column in (("service_requests", "order_ref"), ("service_requests", "store_order"), ("service_requests", "previous_id"), ("tickets", "linked_order")):
        op.execute(f"CREATE INDEX {table}_{column} ON {table}({column})")
    op.execute("CREATE INDEX service_requests_escalated ON service_requests(seq) WHERE escalated IS NOT NULL")


def downgrade():
    op.execute("ALTER TABLE service_requests DROP COLUMN order_ref, DROP COLUMN store_order, DROP COLUMN escalated")
    op.execute("ALTER TABLE tickets DROP COLUMN linked_order")
    op.execute("DROP INDEX service_requests_previous_id")
