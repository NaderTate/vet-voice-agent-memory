// Run schema + seed against Neon. Idempotent — drops + recreates each time.
// Usage (from /backend): npm run db:setup
// Reads SQL from ../../db/{schema,seed}.sql relative to this file.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, neon } from '@neondatabase/serverless';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL not set. Make sure backend/.env has it.');
  process.exit(1);
}

const __dirname = dirname(fileURLToPath(import.meta.url));

// Pool for raw multi-statement DDL/DML (uses pg-compatible WebSocket transport).
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// neon() tagged template for read-side verification queries.
const sql = neon(process.env.DATABASE_URL);

async function runSqlFile(path: string, label: string) {
  console.log(`[db:setup] running ${label}...`);
  const raw = readFileSync(path, 'utf8');

  // Strip line comments, then split on semicolons. Crude but works for this seed.
  const stripped = raw
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  const statements = stripped
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const client = await pool.connect();
  try {
    for (const stmt of statements) {
      try {
        await client.query(stmt);
      } catch (err) {
        console.error(`[db:setup] failed on statement:\n${stmt.slice(0, 200)}...\n`, err);
        throw err;
      }
    }
  } finally {
    client.release();
  }
  console.log(`[db:setup] ✔ ${label} (${statements.length} statements)`);
}

async function verify() {
  const customers = (await sql`SELECT COUNT(*)::int AS n FROM customers`) as { n: number }[];
  const pets = (await sql`SELECT COUNT(*)::int AS n FROM pets`) as { n: number }[];
  const meds = (await sql`SELECT COUNT(*)::int AS n FROM medications`) as { n: number }[];
  const vaccs = (await sql`SELECT COUNT(*)::int AS n FROM vaccinations`) as { n: number }[];
  const visits = (await sql`SELECT COUNT(*)::int AS n FROM visits`) as { n: number }[];
  const appts = (await sql`SELECT COUNT(*)::int AS n FROM appointments`) as { n: number }[];

  console.log('\n[db:setup] verification:');
  console.log(`  customers:     ${customers[0].n}`);
  console.log(`  pets:          ${pets[0].n}`);
  console.log(`  medications:   ${meds[0].n}`);
  console.log(`  vaccinations:  ${vaccs[0].n}`);
  console.log(`  visits:        ${visits[0].n}`);
  console.log(`  appointments:  ${appts[0].n}`);

  const sample = (await sql`
    SELECT c.name AS customer, c.phone, p.name AS pet, p.species
    FROM customers c
    LEFT JOIN pets p ON p.customer_id = c.id
    ORDER BY c.id, p.id
  `) as Array<{ customer: string; phone: string; pet: string | null; species: string | null }>;

  console.log('\n[db:setup] customers + pets:');
  for (const row of sample) {
    console.log(`  ${row.phone}  ${row.customer.padEnd(20)} → ${row.pet ?? '(no pets)'} (${row.species ?? '-'})`);
  }
}

async function main() {
  const dbDir = resolve(__dirname, '..', '..', 'db');
  await runSqlFile(resolve(dbDir, 'schema.sql'), 'schema.sql');
  await runSqlFile(resolve(dbDir, 'seed.sql'), 'seed.sql');
  await verify();
  await pool.end();
  console.log('\n[db:setup] done. Database is ready.');
}

main().catch(async (err) => {
  console.error('[db:setup] fatal:', err);
  await pool.end().catch(() => {});
  process.exit(1);
});
