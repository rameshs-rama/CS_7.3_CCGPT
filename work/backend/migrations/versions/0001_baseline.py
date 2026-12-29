"""Baseline schema.

Every aggregate row keeps its full record in `data` (jsonb) and exposes the fields that
matter for identity, relationships, uniqueness and filtering as STORED generated columns,
so a constraint or index can never disagree with the record it protects.
`row_version` is the optimistic lock. It is separate from the business `version` in the record.

Revision ID: 0001
Revises:
"""
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def text(key):
    return f"text GENERATED ALWAYS AS (NULLIF(data->>'{key}','')) STORED"


def flag(key):
    return f"boolean GENERATED ALWAYS AS (COALESCE((data->>'{key}')::boolean,false)) STORED"


def minor(key):
    return f"bigint GENERATED ALWAYS AS (round((data->>'{key}')::numeric*100)::bigint) STORED"


def table(name, columns="", key="id text PRIMARY KEY"):
    extra = f",\n {columns}" if columns else ""
    op.execute(
        f"CREATE TABLE {name}(\n {key},\n seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,\n"
        f" row_version integer NOT NULL DEFAULT 1,\n data jsonb NOT NULL,\n"
        f" stored_at timestamptz NOT NULL DEFAULT now(){extra})"
    )


FK = "DEFERRABLE INITIALLY DEFERRED"

def upgrade():
    # Identity and access -------------------------------------------------------------
    table("roles", f"name {text('name')}")
    op.execute("CREATE UNIQUE INDEX roles_name ON roles(lower(name))")
    op.execute(f"""CREATE TABLE role_grants(
      role_id text NOT NULL REFERENCES roles(id) {FK}, grant_key text NOT NULL, position integer NOT NULL,
      valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, changed_by text,
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY)""")
    op.execute("CREATE UNIQUE INDEX role_grants_current ON role_grants(role_id,grant_key) WHERE valid_to IS NULL")
    table("users", f"name {text('name')}, email {text('email')}, status {text('status')}, scope {text('scope')}")
    op.execute("CREATE UNIQUE INDEX users_email ON users(lower(email))")
    op.execute(f"""CREATE TABLE user_roles(
      user_id text NOT NULL REFERENCES users(id) {FK}, role_id text NOT NULL REFERENCES roles(id) {FK},
      position integer NOT NULL, valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, changed_by text,
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY)""")
    op.execute("CREATE UNIQUE INDEX user_roles_current ON user_roles(user_id,role_id) WHERE valid_to IS NULL")
    op.execute(f"""CREATE TABLE credentials(
      user_id text PRIMARY KEY REFERENCES users(id) {FK}, password_hash text NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now())""")
    op.execute(f"""CREATE TABLE sessions(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users(id) {FK},
      token_hash text NOT NULL UNIQUE, csrf_token text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
      idle_expires_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, step_up_at timestamptz,
      revoked_at timestamptz, revoked_reason text, client text)""")
    op.execute("CREATE INDEX sessions_user ON sessions(user_id) WHERE revoked_at IS NULL")
    op.execute(f"""CREATE TABLE reset_tokens(
      token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) {FK}, request_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
      used_at timestamptz, revoked_at timestamptz)""")
    table("reset_requests", f"requester_id {text('requesterId')} REFERENCES users(id) {FK}, email {text('email')}, status {text('status')}")

    # Catalogue -----------------------------------------------------------------------
    table("masters", f"name {text('name')}, active {flag('active')}", key="section text NOT NULL, id text NOT NULL, PRIMARY KEY(section,id)")
    table("products", f"name {text('name')}, sku {text('sku')}, active {flag('active')}, deleted {flag('deleted')}")
    op.execute("CREATE UNIQUE INDEX products_sku ON products(upper(sku)) WHERE NOT deleted")
    table("categories", f"name {text('name')}, query_type_id {text('queryTypeId')}, parent_id {text('parentId')} REFERENCES categories(id) {FK}, active {flag('active')}, deleted {flag('deleted')}")

    # Customers and tickets -----------------------------------------------------------
    table("customers", f"name {text('name')}, email text GENERATED ALWAYS AS (lower(NULLIF(data->>'email',''))) STORED, phone_digits text GENERATED ALWAYS AS (NULLIF(regexp_replace(data->>'phone','\\D','','g'),'')) STORED, country {text('country')}, merged_into {text('mergedInto')} REFERENCES customers(id) {FK}")
    op.execute("CREATE INDEX customers_email ON customers(email)")
    op.execute("CREATE INDEX customers_phone ON customers(phone_digits)")
    table("tickets", f"""customer_id {text('customerId')} NOT NULL REFERENCES customers(id) {FK},
      status {text('status')} NOT NULL, country {text('country')} NOT NULL, owner_id {text('ownerId')} REFERENCES users(id) {FK},
      worker_id {text('workerId')} REFERENCES users(id) {FK}, product_id {text('productId')} REFERENCES products(id) {FK},
      category_id {text('categoryId')}, contact_id {text('contactId')}, order_ref {text('order')}, is_test {flag('test')},
      created text GENERATED ALWAYS AS (data->>'created') STORED""")
    for column in ("customer_id", "status", "owner_id", "worker_id", "contact_id", "created", "order_ref"):
        op.execute(f"CREATE INDEX tickets_{column} ON tickets({column})")
    table("questions", f"ticket_id text NOT NULL REFERENCES tickets(id) {FK}, category_id {text('categoryId')}, status {text('status')}, task_id {text('taskId')}, contact_id {text('contactId')}")
    op.execute("CREATE INDEX questions_ticket ON questions(ticket_id)")
    table("ticket_events", f"actor_id {text('actorId')}, type {text('type')}",
          key=f"ticket_id text NOT NULL REFERENCES tickets(id) {FK}, position integer NOT NULL, PRIMARY KEY(ticket_id,position)")
    table("tasks", f"""ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, source_type {text('sourceType')} NOT NULL,
      source_id {text('sourceId')}, step {text('step')} NOT NULL, owner_id {text('ownerId')}, status {text('status')} NOT NULL,
      due_at text GENERATED ALWAYS AS (data->>'dueAt') STORED""")
    op.execute("CREATE UNIQUE INDEX tasks_one_open ON tasks(source_type,source_id,step) WHERE status='open'")
    op.execute("CREATE INDEX tasks_ticket ON tasks(ticket_id)")
    op.execute("CREATE INDEX tasks_open_due ON tasks(due_at) WHERE status='open'")

    # Service, logistics and money ----------------------------------------------------
    table("service_requests", f"ticket_id {text('ticketId')} NOT NULL REFERENCES tickets(id) {FK}, kind {text('kind')} NOT NULL, status {text('status')} NOT NULL, requester_id {text('requesterId')} REFERENCES users(id) {FK}, previous_id {text('previousId')}, superseded_by {text('supersededBy')}")
    op.execute("CREATE INDEX service_requests_ticket ON service_requests(ticket_id)")
    table("returns", f"ticket_id {text('ticketId')} NOT NULL REFERENCES tickets(id) {FK}, request_id {text('requestId')} NOT NULL REFERENCES service_requests(id) {FK}, rma {text('rma')}, warehouse {text('warehouse')}")
    op.execute("CREATE UNIQUE INDEX returns_rma ON returns(upper(rma))")
    op.execute("CREATE INDEX returns_ticket ON returns(ticket_id)")
    table("return_waivers", f"return_id text NOT NULL REFERENCES returns(id) {FK}, status {text('status')}")
    table("unmatched_parcels", f"reference {text('reference')}, warehouse {text('warehouse')}, status {text('status')}, return_id {text('returnId')} REFERENCES returns(id) {FK}")
    table("refund_ledgers", f"ledger_key {text('key')}, currency {text('currency')}")
    table("refunds", f"ticket_id {text('ticketId')} NOT NULL REFERENCES tickets(id) {FK}, request_id {text('requestId')}, status {text('status')}, ledger_id {text('ledgerId')} REFERENCES refund_ledgers(id) {FK}, currency {text('currency')}, goods_minor {minor('goods')}, shipping_minor {minor('shipping')}, paid_minor {minor('paid')}")
    op.execute("CREATE INDEX refunds_ticket ON refunds(ticket_id)")
    op.execute("CREATE INDEX refunds_ledger ON refunds(ledger_id)")
    table("payment_attempts", f"refund_id text NOT NULL REFERENCES refunds(id) {FK}, result {text('result')}, amount_minor {minor('amount')}, reference {text('reference')}, CHECK(amount_minor>0)")
    table("disputes", f"ticket_id {text('ticketId')} NOT NULL REFERENCES tickets(id) {FK}, status {text('status')}, provider_reference {text('providerReference')}")

    # Protected changes and imports ---------------------------------------------------
    table("protected_changes", f"customer_id {text('customerId')} REFERENCES customers(id) {FK}, field {text('field')}, status {text('status')}, requester_id {text('requesterId')}")
    table("import_batches")
    table("exports", f"actor_id {text('actorId')}, dataset {text('dataset')}")

    # Service tools -------------------------------------------------------------------
    table("mailboxes", f"store_id {text('storeId')} UNIQUE, email {text('email')} UNIQUE")
    table("mailbox_connections", f"email {text('email')}, status {text('status')}")
    table("email_messages", f"mailbox_id {text('mailboxId')} REFERENCES mailboxes(id) {FK}, message_id {text('id')}, thread_id {text('threadId')}, ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, direction {text('direction')}, UNIQUE(mailbox_id,message_id)", key="key text PRIMARY KEY")
    op.execute("CREATE INDEX email_messages_ticket ON email_messages(ticket_id)")
    table("outbound_messages", f"ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, state {text('state')}")
    table("shops", f"domain {text('domain')} UNIQUE")
    table("store_orders", f"store_id {text('storeId')} REFERENCES shops(id) {FK}, name {text('name')}, UNIQUE(store_id,id)")
    op.execute("CREATE INDEX store_orders_name ON store_orders(name)")
    table("knowledge_articles", f"status {text('status')}, store_id {text('storeId')}, product_id {text('productId')} REFERENCES products(id) {FK}, category_id {text('categoryId')} REFERENCES categories(id) {FK}")
    table("ai_drafts", f"ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, status {text('status')}")
    table("ai_events", f"ticket_id {text('ticketId')}, type {text('type')}")
    table("calls", f"ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, market_id {text('marketId')}, state {text('state')}")
    table("call_events", f"event_id {text('eventId')} UNIQUE, call_uuid {text('callUuid')}", key="id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
    table("reviews", f"ticket_id {text('ticketId')} REFERENCES tickets(id) {FK}, status {text('status')}")
    table("review_suppressions", f"customer_id {text('customerId')}, store_id {text('storeId')}", key="id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
    table("settings_docs", "", key="key text PRIMARY KEY")
    table("service_audit", f"ticket_id {text('ticketId')}, actor_id {text('actorId')}", key="id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
    table("admin_log", f"actor_id {text('actorId')}", key="id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")

    # Cross-cutting guarantees ---------------------------------------------------------
    op.execute("""CREATE TABLE audit_log(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp(),
      actor_id text, session_id uuid, action text NOT NULL, outcome text NOT NULL CHECK(outcome IN ('committed','refused')),
      entity_type text, entity_id text, reason text, correlation_id text, idempotency_key text,
      roles jsonb, scope text, changes jsonb NOT NULL DEFAULT '[]')""")
    op.execute("CREATE INDEX audit_entity ON audit_log(entity_type,entity_id)")
    op.execute("""CREATE TABLE idempotency_keys(
      actor_id text NOT NULL, key text NOT NULL, request_hash text NOT NULL, status integer NOT NULL, response jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,key))""")
    op.execute("""CREATE TABLE jobs(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, dedupe_key text, payload jsonb NOT NULL DEFAULT '{}',
      status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed')),
      run_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 5,
      locked_until timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz)""")
    op.execute("CREATE UNIQUE INDEX jobs_dedupe ON jobs(kind,dedupe_key) WHERE status='queued'")
    op.execute("CREATE INDEX jobs_ready ON jobs(run_at) WHERE status IN ('queued','running')")
    op.execute("CREATE TABLE system_state(key text PRIMARY KEY, value jsonb NOT NULL)")
    for name in ("record", "task", "service"):
        op.execute(f"CREATE SEQUENCE {name}_ids")

    # Append-only histories: enforced for every account, including the owner, by trigger.
    op.execute("""CREATE FUNCTION refuse_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE='insufficient_privilege'; END $$""")
    for name in ("audit_log", "ticket_events", "service_audit", "admin_log", "call_events"):
        op.execute(f"CREATE TRIGGER {name}_append_only BEFORE UPDATE OR DELETE ON {name} FOR EACH ROW EXECUTE FUNCTION refuse_history_change()")
        op.execute(f"CREATE TRIGGER {name}_no_truncate BEFORE TRUNCATE ON {name} FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change()")

    # Least privilege for the application account.
    op.execute("GRANT USAGE ON SCHEMA public TO phoenix_app")
    op.execute("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO phoenix_app")
    op.execute("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO phoenix_app")
    op.execute("REVOKE UPDATE,DELETE ON audit_log,ticket_events,service_audit,admin_log,call_events FROM phoenix_app")
    op.execute("REVOKE INSERT,UPDATE,DELETE ON alembic_version FROM phoenix_app")


def downgrade():
    op.execute("""DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'alembic_version' LOOP
        EXECUTE format('DROP TABLE IF EXISTS %I CASCADE', r.tablename); END LOOP;
      FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname='public' LOOP
        EXECUTE format('DROP SEQUENCE IF EXISTS %I CASCADE', r.sequencename); END LOOP; END $$""")
    op.execute("DROP FUNCTION IF EXISTS refuse_history_change()")
