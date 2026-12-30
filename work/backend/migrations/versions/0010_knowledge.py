"""Published guidance that nobody can rewrite, and which AI draft is in whose reply box."""
from alembic import op

revision, down_revision = "0010", "0009"
KEPT = "('ticketId','originalText','sources','contextSnapshot','generatedBy','createdAt')"


def upgrade():
    base = "id text PRIMARY KEY, seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE, row_version integer NOT NULL DEFAULT 1, data jsonb NOT NULL, stored_at timestamptz NOT NULL DEFAULT now()"
    made = "text GENERATED ALWAYS AS (NULLIF(data->>'{}','')) STORED"
    op.execute(f"""CREATE TABLE knowledge_versions({base},
      article_id {made.format('articleId')} NOT NULL REFERENCES knowledge_articles(id) DEFERRABLE INITIALLY DEFERRED,
      version integer GENERATED ALWAYS AS ((data->>'version')::integer) STORED, UNIQUE(article_id,version))""")
    op.execute("""INSERT INTO knowledge_versions(id,data) SELECT id||'@'||(data->'publishedSnapshot'->>'version'),
      (data->'publishedSnapshot')||jsonb_build_object('id',id||'@'||(data->'publishedSnapshot'->>'version'),'articleId',id) FROM knowledge_articles WHERE data ? 'publishedSnapshot' ORDER BY seq""")
    op.execute(f"""CREATE TABLE composer_links({base},
      ticket_id {made.format('ticketId')} NOT NULL REFERENCES tickets(id) DEFERRABLE INITIALLY DEFERRED,
      staff_id {made.format('staffId')} NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED,
      draft_id {made.format('draftId')} REFERENCES ai_drafts(id) DEFERRABLE INITIALLY DEFERRED, UNIQUE(ticket_id,staff_id))""")
    op.execute("CREATE INDEX composer_links_draft ON composer_links(draft_id)")
    op.execute("CREATE INDEX ai_drafts_ticket ON ai_drafts(ticket_id)")
    op.execute("REVOKE ALL ON knowledge_versions, composer_links FROM phoenix_app")
    op.execute("GRANT SELECT,INSERT ON knowledge_versions TO phoenix_app")
    op.execute("GRANT SELECT,INSERT,UPDATE ON composer_links TO phoenix_app")
    op.execute("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO phoenix_app")
    op.execute("REVOKE DELETE ON ai_drafts, knowledge_articles FROM phoenix_app")
    op.execute(f"""CREATE FUNCTION keep_ai_draft_origin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF EXISTS(SELECT 1 FROM unnest(ARRAY[{KEPT[1:-1]}]) k WHERE OLD.data->k IS DISTINCT FROM NEW.data->k) THEN
        RAISE EXCEPTION 'The generated text and its sources are kept as they were.' USING ERRCODE='23514'; END IF;
      RETURN NEW; END $$""")
    op.execute("CREATE TRIGGER ai_drafts_origin BEFORE UPDATE ON ai_drafts FOR EACH ROW EXECUTE FUNCTION keep_ai_draft_origin()")
    op.execute("CREATE SEQUENCE knowledge_ids")
    op.execute("SELECT setval('knowledge_ids', GREATEST(1,(SELECT COALESCE(max(substring(id from 'KB-V7-NEW-([0-9]+)$')::bigint),0) FROM knowledge_articles)), EXISTS(SELECT 1 FROM knowledge_articles WHERE id ~ '^KB-V7-NEW-[0-9]+$'))")
    op.execute("GRANT USAGE,SELECT ON SEQUENCE knowledge_ids TO phoenix_app")


def downgrade():
    op.execute("DROP SEQUENCE knowledge_ids")
    op.execute("DROP TRIGGER ai_drafts_origin ON ai_drafts")
    op.execute("DROP FUNCTION keep_ai_draft_origin()")
    op.execute("GRANT DELETE ON ai_drafts, knowledge_articles TO phoenix_app")
    op.execute("DROP INDEX ai_drafts_ticket")
    op.execute("DROP TABLE composer_links, knowledge_versions")
