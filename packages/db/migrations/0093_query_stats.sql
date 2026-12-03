-- Postgres's own record of how much time each query takes, so a load test can see which queries use
-- the database's CPU (ADR 123). RDS loads the library already; this makes its view readable. It
-- only records, and changes no table.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
