"""Finds RMAs, shipments, purchases and payment attempts by their reference, and stops one being recorded twice."""
from alembic import op

revision, down_revision = "0008", "0007"

# The same two lists as phoenix.workspace.reference_key. They replace the shorter ones of migration 0007.
DASH = "[\u02d7\u058a\u05be\u1400\u1806\u2010-\u2015\u2043\u2212\u2e3a\u2e3b\ufe58]"
NOT_SEEN = "[\x01-\x20\x7f-\xa0\xad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\U0001d159\U0001d173-\U0001d17a\U000e0000-\U000e0fff]"
_OLD_DASH, _OLD_BLANK = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58", "\t\n\v\f\r \u1680\u2028\u2029\u00ad\u200b\u200c\u200d\u2060\ufeff"
ORDER, LINK = "data->'orderSnapshot'->>'order'", "data->'shopifyLink'->>'orderName'"


def escaped(characters):
    """Written as escapes, so the stored definition can be read."""
    return "".join(c if c in "[]-" else f"\\U{ord(c):08x}" for c in characters)


def ref(value):
    return f"public.reference_key({value})"


def _by_order(key):
    """The two columns of migration 0007 that hold an order."""
    op.execute("ALTER TABLE service_requests DROP COLUMN order_ref")
    op.execute("ALTER TABLE tickets DROP COLUMN linked_order")
    op.execute(f"ALTER TABLE service_requests ADD COLUMN order_ref text GENERATED ALWAYS AS ({key(ORDER)}) STORED")
    op.execute(f"ALTER TABLE tickets ADD COLUMN linked_order text GENERATED ALWAYS AS (CASE WHEN COALESCE(data->'shopifyLink'->>'invalidatedAt','')='' THEN {key(LINK)} END) STORED")
    op.execute("CREATE INDEX service_requests_order_ref ON service_requests(order_ref)")
    op.execute("CREATE INDEX tickets_linked_order ON tickets(linked_order)")


def upgrade():
    op.execute(f"""CREATE FUNCTION reference_key(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
      SELECT NULLIF(lower(ltrim(regexp_replace(regexp_replace(normalize(value,NFKC),'{escaped(DASH)}','-','g'),'{escaped(NOT_SEEN)}','','g'),'#')),'') $f$""")
    _by_order(ref)
    for table, column, value in (("service_requests", "shipment_ref", "data->'shipment'->>'reference'"), ("returns", "rma_ref", "data->>'rma'"), ("returns", "dispatch_ref", "data->>'dispatch'"),
                                 ("refunds", "order_ref", "data->>'order'"), ("disputes", "order_ref", "data->>'orderReference'"), ("disputes", "external_ref", "data->>'externalReference'"), ("payment_attempts", "reference_key", "data->>'reference'")):
        op.execute(f"ALTER TABLE {table} ADD COLUMN {column} text GENERATED ALWAYS AS ({ref(value)}) STORED")
    op.execute("ALTER TABLE payment_attempts ADD COLUMN credit_dispute_id text GENERATED ALWAYS AS (NULLIF(data->>'creditDisputeId','')) STORED")
    for table, column in (("service_requests", "shipment_ref"), ("returns", "rma_ref"), ("returns", "dispatch_ref"), ("payment_attempts", "reference_key")):
        op.execute(f"CREATE UNIQUE INDEX {table}_{column} ON {table}({column})")
    for table, column in (("refunds", "order_ref"), ("refunds", "request_id"), ("disputes", "order_ref"), ("disputes", "ticket_id"), ("returns", "request_id"), ("payment_attempts", "refund_id"), ("payment_attempts", "credit_dispute_id"), ("disputes", "external_ref")):
        op.execute(f"CREATE INDEX IF NOT EXISTS {table}_{column}_lookup ON {table}({column})")
    # Every order a ticket names or was ever linked to.
    op.execute(f"""CREATE FUNCTION purchase_refs(data jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
      SELECT COALESCE(array_agg(DISTINCT r) FILTER (WHERE r IS NOT NULL),'{{}}') FROM (
        SELECT {ref('v')} AS r FROM (
          SELECT data->>'order' AS v UNION ALL SELECT data->'shopifyLink'->>'orderName'
          UNION ALL SELECT e->k->>'orderName' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(data->'shopifyHistory')='array' THEN data->'shopifyHistory' ELSE '[]'::jsonb END) e, unnest(ARRAY['before','after']) k) named) refs $f$""")
    op.execute("ALTER TABLE tickets ADD COLUMN purchase_refs text[] GENERATED ALWAYS AS (purchase_refs(data)) STORED")
    op.execute("CREATE INDEX tickets_purchase_refs ON tickets USING gin(purchase_refs)")


def downgrade():
    op.execute("ALTER TABLE tickets DROP COLUMN purchase_refs")
    op.execute("DROP FUNCTION purchase_refs(jsonb)")
    for table, columns in (("service_requests", ("shipment_ref",)), ("returns", ("rma_ref", "dispatch_ref")), ("refunds", ("order_ref",)), ("disputes", ("order_ref", "external_ref")), ("payment_attempts", ("reference_key", "credit_dispute_id"))):
        for column in columns:
            op.execute(f"ALTER TABLE {table} DROP COLUMN {column}")
    for table, column in (("refunds", "request_id"), ("disputes", "ticket_id"), ("returns", "request_id"), ("payment_attempts", "refund_id")):
        op.execute(f"DROP INDEX {table}_{column}_lookup")
    _by_order(lambda value: f"NULLIF(lower(ltrim(translate(normalize({value},NFKC),'{_OLD_DASH}{_OLD_BLANK}','{'-' * len(_OLD_DASH)}'),'#')),'')")
    op.execute("DROP FUNCTION reference_key(text)")
