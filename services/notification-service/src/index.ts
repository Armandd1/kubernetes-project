import { Hono } from "hono";
import { cors } from "hono/cors";
import { verify } from "hono/jwt";
import { initDb, pool } from "./db";
import { startMessaging } from "./messaging";
import { openApiSpec } from "./openapi";

const app = new Hono();
app.use("*", cors());

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-jwt-secret-change-in-k8s";

// Liveness & Readiness probes
app.get("/healthz", (c) =>
  c.json({ status: "ok", service: "notification-service" })
);
app.get("/readyz", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ status: "ready", service: "notification-service" });
  } catch {
    return c.json({ status: "not_ready", service: "notification-service" }, 503);
  }
});

// OpenAPI JSON & Swagger UI
app.get("/api/v1/notifications/openapi.json", (c) => c.json(openApiSpec));
app.get("/api/v1/notifications/docs", (c) =>
  c.html(`<!DOCTYPE html>
<html>
  <head>
    <title>Notification Service API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: "/api/v1/notifications/openapi.json", dom_id: "#swagger-ui" });
    </script>
  </body>
</html>`)
);

// List notifications for the authenticated user
app.get("/api/v1/notifications", async (c) => {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) {
    return c.json({ error: "Authentication required" }, 401);
  }
  let email: string;
  try {
    const payload = await verify(auth.slice(7), JWT_SECRET, "HS256");
    if (typeof payload.email !== "string") {
      return c.json({ error: "Invalid token" }, 401);
    }
    email = payload.email;
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }

  const { rows } = await pool.query(
    `SELECT id, booking_id AS "bookingId", customer_email AS "customerEmail",
            type, message, created_at AS "createdAt"
     FROM notifications
     WHERE customer_email = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [email]
  );
  return c.json(rows);
});

async function start() {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await initDb();
      console.log("[notification-service] Database initialized");
      break;
    } catch (err) {
      console.warn(`[notification-service] Waiting for DB (${attempt}/15)...`);
      if (attempt === 15) throw err;
      await Bun.sleep(2000);
    }
  }

  const port = Number(process.env.PORT ?? 3003);
  console.log(`[notification-service] Listening on port ${port}`);
  Bun.serve({ port, fetch: app.fetch });

  startMessaging().catch((err) => {
    console.error("[notification-service] Messaging fatal error:", err);
    process.exit(1);
  });
}

start();
