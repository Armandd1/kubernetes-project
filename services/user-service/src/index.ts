import { Hono } from "hono";
import { cors } from "hono/cors";
import { sign, verify } from "hono/jwt";
import { initDb, pool } from "./db";
import { publishUserRegistered, startMessaging } from "./messaging";
import { openApiSpec } from "./openapi";

const app = new Hono();
app.use("*", cors());

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-jwt-secret-change-in-k8s";

async function issueToken(user: { id: string; name: string; email: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      sub: user.id,
      name: user.name,
      email: user.email,
      iat: now,
      exp: now + 60 * 60 * 24, // 24 hours
    },
    JWT_SECRET,
    "HS256"
  );
}

// Liveness & Readiness probes
app.get("/healthz", (c) => c.json({ status: "ok", service: "user-service" }));
app.get("/readyz", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ status: "ready", service: "user-service" });
  } catch {
    return c.json({ status: "not_ready", service: "user-service" }, 503);
  }
});

// OpenAPI JSON & Swagger UI
app.get("/api/v1/users/openapi.json", (c) => c.json(openApiSpec));
app.get("/api/v1/users/docs", (c) =>
  c.html(`<!DOCTYPE html>
<html>
  <head>
    <title>User Service API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: "/api/v1/users/openapi.json", dom_id: "#swagger-ui" });
    </script>
  </body>
</html>`)
);

// Register new user
app.post("/api/v1/users/register", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.name !== "string" ||
    !body.name.trim() ||
    typeof body.email !== "string" ||
    !body.email.includes("@") ||
    typeof body.password !== "string" ||
    body.password.length < 6
  ) {
    return c.json(
      { error: "Required: name, valid email, password (min 6 characters)" },
      400
    );
  }

  const email = body.email.trim().toLowerCase();
  const name = body.name.trim();
  const passwordHash = await Bun.password.hash(body.password, {
    algorithm: "argon2id",
    memoryCost: 65536,
    timeCost: 2,
  });

  try {
    const { rows } = await pool.query<{ id: string; name: string; email: string }>(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email`,
      [name, email, passwordHash]
    );
    const user = rows[0];
    const token = await issueToken(user);

    publishUserRegistered({
      messageId: crypto.randomUUID(),
      userId: user.id,
      name: user.name,
      email: user.email,
    });

    return c.json({ token, user }, 201);
  } catch (err: unknown) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
      return c.json({ error: "Email is already registered" }, 409);
    }
    console.error("[user-service] Register error:", err);
    return c.json({ error: "Internal server error" }, 500);
  }
});

// Login (Argon2id verification — real CPU-bound workload, great for HPA demo!)
app.post("/api/v1/users/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.email !== "string" ||
    typeof body.password !== "string"
  ) {
    return c.json({ error: "Required: email and password" }, 400);
  }

  const email = body.email.trim().toLowerCase();
  const { rows } = await pool.query<{
    id: string;
    name: string;
    email: string;
    password_hash: string;
  }>("SELECT id, name, email, password_hash FROM users WHERE email = $1", [email]);

  if (rows.length === 0) {
    return c.json({ error: "Invalid email or password" }, 401);
  }

  const valid = await Bun.password.verify(body.password, rows[0].password_hash);
  if (!valid) {
    return c.json({ error: "Invalid email or password" }, 401);
  }

  const user = { id: rows[0].id, name: rows[0].name, email: rows[0].email };
  const token = await issueToken(user);
  return c.json({ token, user });
});

// Get current authenticated user
app.get("/api/v1/users/me", async (c) => {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) {
    return c.json({ error: "Missing Bearer token" }, 401);
  }
  try {
    const payload = await verify(auth.slice(7), JWT_SECRET, "HS256");
    return c.json({
      id: payload.sub,
      name: payload.name,
      email: payload.email,
    });
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }
});

async function start() {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await initDb();
      console.log("[user-service] Database initialized");
      break;
    } catch (err) {
      console.warn(`[user-service] Waiting for DB (${attempt}/15)...`);
      if (attempt === 15) throw err;
      await Bun.sleep(2000);
    }
  }

  const port = Number(process.env.PORT ?? 3004);
  console.log(`[user-service] Listening on port ${port}`);
  Bun.serve({ port, fetch: app.fetch });

  startMessaging().catch((err) => {
    console.error("[user-service] Messaging fatal error:", err);
  });
}

start();
