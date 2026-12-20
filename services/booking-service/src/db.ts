import { Pool } from "pg";

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://booking_user:booking_pass@localhost:5433/booking_db",
});

export async function initDb(): Promise<void> {
  // 1. Bookings table (owned exclusively by booking-service)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID,
      event_id UUID NOT NULL,
      customer_email TEXT NOT NULL,
      seats INTEGER NOT NULL CHECK (seats > 0),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED')),
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Safe migration for existing databases created before user-service was added
  await pool.query(`
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_id UUID;
  `);

  // 2. Transactional Outbox table (written in the SAME DB transaction as bookings!)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS outbox (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      routing_key TEXT NOT NULL,
      payload JSONB NOT NULL,
      published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // 3. Idempotent consumer table (used in Checkpoint 4 for RabbitMQ replies)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id UUID PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
