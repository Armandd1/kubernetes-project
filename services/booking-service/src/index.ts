import { Hono, Context } from "hono";
import { cors } from "hono/cors";
import { verify } from "hono/jwt";
import { initDb, pool } from "./db";
import { startMessaging } from "./messaging";
import { openApiSpec } from "./openapi";

const app = new Hono();
app.use("*", cors());

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-jwt-secret-change-in-k8s";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthUser {
  userId: string;
  email: string;
  name: string;
}

async function getAuthUser(c: Context): Promise<AuthUser | null> {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  try {
    const payload = await verify(auth.slice(7), JWT_SECRET, "HS256");
    if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
      return null;
    }
    return {
      userId: payload.sub,
      email: payload.email,
      name: typeof payload.name === "string" ? payload.name : "",
    };
  } catch {
    return null;
  }
}

// Liveness & Readiness probes
app.get("/healthz", (c) => c.json({ status: "ok", service: "booking-service" }));
app.get("/readyz", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ status: "ready", service: "booking-service" });
  } catch {
    return c.json({ status: "not_ready", service: "booking-service" }, 503);
  }
});

// OpenAPI JSON & Swagger UI
app.get("/api/v1/bookings/openapi.json", (c) => c.json(openApiSpec));
app.get("/api/v1/bookings/docs", (c) =>
  c.html(`<!DOCTYPE html>
<html>
  <head>
    <title>Booking Service API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: "/api/v1/bookings/openapi.json", dom_id: "#swagger-ui" });
    </script>
  </body>
</html>`)
);

// Inspect Transactional Outbox (useful to verify Outbox pattern!)
app.get("/api/v1/bookings/outbox", async (c) => {
  const { rows } = await pool.query(
    `SELECT id, routing_key AS "routingKey", payload, published, created_at AS "createdAt"
     FROM outbox
     ORDER BY created_at DESC
     LIMIT 50`
  );
  return c.json(rows);
});

// List bookings for the authenticated user
app.get("/api/v1/bookings", async (c) => {
  const user = await getAuthUser(c);
  if (!user) {
    return c.json({ error: "Authentication required" }, 401);
  }
  const { rows } = await pool.query(
    `SELECT id, user_id AS "userId", event_id AS "eventId",
            customer_email AS "customerEmail", seats, status, reason,
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM bookings
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [user.userId]
  );
  return c.json(rows);
});

// Get single booking belonging to authenticated user
app.get("/api/v1/bookings/:id", async (c) => {
  const user = await getAuthUser(c);
  if (!user) {
    return c.json({ error: "Authentication required" }, 401);
  }
  const id = c.req.param("id");
  if (!UUID_REGEX.test(id)) {
    return c.json({ error: "Invalid booking ID" }, 400);
  }
  const { rows } = await pool.query(
    `SELECT id, user_id AS "userId", event_id AS "eventId",
            customer_email AS "customerEmail", seats, status, reason,
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM bookings
     WHERE id = $1 AND user_id = $2`,
    [id, user.userId]
  );
  if (rows.length === 0) {
    return c.json({ error: "Booking not found" }, 404);
  }
  return c.json(rows[0]);
});

// Create booking using the TRANSACTIONAL OUTBOX pattern (authenticated)
app.post("/api/v1/bookings", async (c) => {
  const user = await getAuthUser(c);
  if (!user) {
    return c.json({ error: "Please sign in to reserve tickets" }, 401);
  }

  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.eventId !== "string" ||
    !UUID_REGEX.test(body.eventId) ||
    !Number.isInteger(body.seats) ||
    body.seats < 1
  ) {
    return c.json(
      { error: "Required: eventId (UUID), seats (integer >= 1)" },
      400
    );
  }

  const client = await pool.connect();
  try {
    // Single ACID transaction: save booking AND outbox event together
    await client.query("BEGIN");

    const { rows } = await client.query(
      `INSERT INTO bookings (user_id, event_id, customer_email, seats, status)
       VALUES ($1, $2, $3, $4, 'PENDING')
       RETURNING id, user_id AS "userId", event_id AS "eventId",
                 customer_email AS "customerEmail", seats, status, reason,
                 created_at AS "createdAt", updated_at AS "updatedAt"`,
      [user.userId, body.eventId, user.email, body.seats]
    );
    const booking = rows[0];

    const outboxPayload = {
      messageId: crypto.randomUUID(),
      bookingId: booking.id,
      userId: user.userId,
      eventId: booking.eventId,
      customerEmail: user.email,
      seats: booking.seats,
    };

    await client.query(
      `INSERT INTO outbox (routing_key, payload, published)
       VALUES ($1, $2::jsonb, FALSE)`,
      ["booking.created", JSON.stringify(outboxPayload)]
    );

    await client.query("COMMIT");
    return c.json(booking, 202);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[booking-service] Failed to create booking:", err);
    return c.json({ error: "Internal server error" }, 500);
  } finally {
    client.release();
  }
});

async function start() {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await initDb();
      console.log("[booking-service] Database initialized");
      break;
    } catch (err) {
      console.warn(`[booking-service] Waiting for DB (${attempt}/15)...`);
      if (attempt === 15) throw err;
      await Bun.sleep(2000);
    }
  }

  const port = Number(process.env.PORT ?? 3002);
  console.log(`[booking-service] Listening on port ${port}`);
  Bun.serve({ port, fetch: app.fetch });

  startMessaging().catch((err) => {
    console.error("[booking-service] Messaging fatal error:", err);
    process.exit(1);
  });
}

start();
