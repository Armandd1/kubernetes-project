import { Pool } from "pg";

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://event_user:event_pass@localhost:5432/event_db",
});

export async function initDb(): Promise<void> {
  // 1. Events table (owned exclusively by event-service)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title TEXT NOT NULL,
      venue TEXT NOT NULL,
      event_date TIMESTAMPTZ NOT NULL,
      total_seats INTEGER NOT NULL CHECK (total_seats > 0),
      available_seats INTEGER NOT NULL CHECK (available_seats >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 2. Idempotent consumer table (used in Checkpoint 4 for RabbitMQ deduplication)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id UUID PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Seed two starter events only if table is empty
  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM events"
  );
  if (Number(rows[0].count) === 0) {
    await pool.query(
      `INSERT INTO events (title, venue, event_date, total_seats, available_seats)
       VALUES
         ('Kubernetes & Cloud Native Meetup', 'Sapientia Aula', NOW() + INTERVAL '14 days', 50, 50),
         ('Indie Rock Night', 'Marosvásárhely Kultúrpalota', NOW() + INTERVAL '30 days', 5, 5)`
    );
  }
}
