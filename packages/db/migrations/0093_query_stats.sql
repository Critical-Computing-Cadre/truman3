-- Postgres's own record of how much time each query takes, so a load test can see which queries use
-- the database's CPU (ADR 123). RDS loads the library already and lets its owner create this; it
-- only records, and changes no table. Plain Postgres lets only a superuser create it, so where the
-- owner may not, or the library isn't there, it's skipped and the update carries on.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
EXCEPTION WHEN insufficient_privilege OR undefined_file OR feature_not_supported THEN
  RAISE NOTICE 'pg_stat_statements was not created: %', SQLERRM;
END
$$;
