/**
 * What the test suite (tests/run.mjs) changes when the release audit runs it (AUDIT_MESURES): its
 * throwaway PostgreSQL keeps the statistics of every query (pg_stat_statements), read at the end
 * by scripts/audit/database.mjs --requetes. Without the audit, nothing changes.
 * @param {string | null} audit the measures folder, or null
 * @returns {string[]} arguments of the postgres server, after the image
 */
export function auditPostgresArgs(audit) {
  if (!audit) return []
  return [
    '-c',
    'shared_preload_libraries=pg_stat_statements',
    '-c',
    'pg_stat_statements.track=all',
    '-c',
    'pg_stat_statements.max=10000',
  ]
}

/**
 * The extension, in a schema of its own (`audit`): in `public`, its views would differ from the
 * configuration and fail the migrations test (tests/migrations.integration.ts).
 */
export const AUDIT_EXTENSION_SQL =
  'CREATE SCHEMA IF NOT EXISTS audit; CREATE EXTENSION IF NOT EXISTS pg_stat_statements SCHEMA audit'
