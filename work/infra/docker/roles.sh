#!/bin/sh
# Runs once, when the database volume is new: the owner changes the schema, the application account only reads and writes records.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v owner="$PHOENIX_OWNER_PASSWORD" -v app="$PHOENIX_APP_PASSWORD" <<'S'
CREATE ROLE phoenix_owner LOGIN PASSWORD :'owner';
CREATE ROLE phoenix_app LOGIN PASSWORD :'app';
CREATE DATABASE phoenix OWNER phoenix_owner;
\connect phoenix
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO phoenix_owner;
S
