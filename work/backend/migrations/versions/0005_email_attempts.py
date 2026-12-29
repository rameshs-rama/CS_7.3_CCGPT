"""Email numbers, one open reply attempt per ticket, and stored messages that cannot be rewritten."""
from alembic import op

revision, down_revision = "0005", "0004"

MESSAGE = ("id", "mailboxId", "threadId", "from", "to", "cc", "subject", "text", "receivedAt", "recordedAt", "attachments", "attribution")
REPLY = ("ticketId", "mailboxId", "threadId", "inReplyTo", "from", "to", "cc", "subject", "text", "respondsTo", "acknowledgementOnly", "language", "actorId", "queuedAt", "attribution")


def upgrade():
    op.execute("CREATE SEQUENCE email_ids")
    op.execute("GRANT USAGE,SELECT ON SEQUENCE email_ids TO phoenix_app")
    op.execute(r"""SELECT setval('email_ids',GREATEST(1,(SELECT max(substring(id FROM 'EMAIL-(\d{1,9})$')::bigint) FROM
      (SELECT id FROM tickets UNION ALL SELECT id FROM customers UNION ALL SELECT id FROM outbound_messages) x)))""")
    # A message sent to an address outside the approved mailboxes is held for review, so it may name any mailbox.
    op.execute("ALTER TABLE email_messages DROP CONSTRAINT email_messages_mailbox_id_fkey")
    op.execute("CREATE UNIQUE INDEX outbound_one_open ON outbound_messages((data->>'ticketId')) WHERE data->>'status' IN ('Queued','Outcome unknown')")
    op.execute("""CREATE FUNCTION refuse_mail_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE field text; BEGIN
        IF TG_OP='DELETE' THEN RAISE EXCEPTION 'A stored email cannot be removed' USING ERRCODE='insufficient_privilege'; END IF;
        FOREACH field IN ARRAY TG_ARGV LOOP
          IF OLD.data->field IS DISTINCT FROM NEW.data->field THEN RAISE EXCEPTION 'A stored email cannot be rewritten (%)',field USING ERRCODE='insufficient_privilege'; END IF;
        END LOOP; RETURN NEW; END $$""")
    for table, fields in (("email_messages", MESSAGE), ("outbound_messages", REPLY)):
        op.execute(f"CREATE TRIGGER {table}_fixed BEFORE UPDATE OR DELETE ON {table} FOR EACH ROW EXECUTE FUNCTION refuse_mail_rewrite({','.join(repr(f) for f in fields)})")


def downgrade():
    for table in ("email_messages", "outbound_messages"):
        op.execute(f"DROP TRIGGER {table}_fixed ON {table}")
    op.execute("DROP FUNCTION refuse_mail_rewrite")
    op.execute("DROP INDEX outbound_one_open")
    op.execute("ALTER TABLE email_messages ADD CONSTRAINT email_messages_mailbox_id_fkey FOREIGN KEY(mailbox_id) REFERENCES mailboxes(id) DEFERRABLE INITIALLY DEFERRED NOT VALID")
    op.execute("DROP SEQUENCE email_ids")
