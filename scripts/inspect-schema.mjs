import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

try {
  const cols = await pool.query(`
    SELECT table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('citizens', 'policy_rulebooks', 'applications', 'audit_events')
    ORDER BY table_name, ordinal_position;
  `);
  console.table(cols.rows);

  const checks = await pool.query(`
    SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid::regclass::text IN ('citizens', 'policy_rulebooks', 'applications', 'audit_events')
      AND contype = 'c';
  `);
  console.table(checks.rows);
} finally {
  await pool.end();
}