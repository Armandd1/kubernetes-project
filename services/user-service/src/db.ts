import { Pool } from "pg";

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://user_user:user_pass@localhost:5435/user_db",
});

export async function initDb(): Promise<void> {
  // Users table (owned exclusively by user-service)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Seed one demo account on first startup for quick testing & exam demos
  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users"
  );
  if (Number(rows[0].count) === 0) {
    const hash = await Bun.password.hash("password123", {
      algorithm: "argon2id",
      memoryCost: 65536,
      timeCost: 2,
    });
    await pool.query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)`,
      ["Armand", "armand@sapi.click", hash]
    );
    console.log("[user-service] Seeded demo user: armand@sapi.click / password123");
  }
}
