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
      booking_id UUID,
      customer_email TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('CONFIRMED', 'CANCELLED', 'WELCOME')),
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Safe migration if table existed from Checkpoint 5
  await pool.query(`
    ALTER TABLE notifications ALTER COLUMN booking_id DROP NOT NULL;
    ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
    ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
      CHECK (type IN ('CONFIRMED', 'CANCELLED', 'WELCOME'));
  `);

  // 2. Idempotent consumer table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id UUID PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
