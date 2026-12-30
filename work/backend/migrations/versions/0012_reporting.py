"""The query types that count as complaints and enquiries, kept by ID so a rename never empties a report."""
from alembic import op

revision, down_revision = "0012", "0011"


def upgrade():
    # An empty database gets this from its seed. One already in use takes the query types it has now.
    op.execute("""INSERT INTO settings_docs(key,data)
        SELECT 'reporting', jsonb_build_object('value', jsonb_build_object(
            'complaintQueryTypeId', coalesce((SELECT id FROM masters WHERE section='Query Types' AND data->>'name'='Complaint' ORDER BY id LIMIT 1), ''),
            'enquiryQueryTypeId', coalesce((SELECT id FROM masters WHERE section='Query Types' AND data->>'name'='Enquiry' ORDER BY id LIMIT 1), '')))
        WHERE EXISTS (SELECT 1 FROM masters WHERE section='Query Types') ON CONFLICT (key) DO NOTHING""")
