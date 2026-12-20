import { Pool } from "pg";

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://notification_user:notification_pass@localhost:5434/notification_db",
});

export async function initDb(): Promise<void> {
  // 1. Notifications table (owned exclusively by notification-service)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id UUID NOT NULL,
      customer_email TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('CONFIRMED', 'CANCELLED')),
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 2. Idempotent consumer table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id UUID PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
