-- PostgreSQL extensions used by the platform.
-- Runs once on first container initialization (docker-entrypoint-initdb.d).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
