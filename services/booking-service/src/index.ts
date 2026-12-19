import { Hono } from "hono";
import { cors } from "hono/cors";
import { initDb, pool } from "./db";
import { startMessaging } from "./messaging";
import { openApiSpec } from "./openapi";

const app = new Hono();
app.use("*", cors());

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

// List all bookings
app.get("/api/v1/bookings", async (c) => {
  const { rows } = await pool.query(
    `SELECT id, event_id AS "eventId", customer_email AS "customerEmail",
            seats, status, reason, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM bookings
     ORDER BY created_at DESC`
  );
  return c.json(rows);
});

// Get single booking
app.get("/api/v1/bookings/:id", async (c) => {
  const id = c.req.param("id");
  if (!UUID_REGEX.test(id)) {
    return c.json({ error: "Invalid booking ID" }, 400);
  }
  const { rows } = await pool.query(
    `SELECT id, event_id AS "eventId", customer_email AS "customerEmail",
            seats, status, reason, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM bookings
     WHERE id = $1`,
    [id]
  );
  if (rows.length === 0) {
    return c.json({ error: "Booking not found" }, 404);
  }
  return c.json(rows[0]);
});

// Create booking using the TRANSACTIONAL OUTBOX pattern
app.post("/api/v1/bookings", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.eventId !== "string" ||
    !UUID_REGEX.test(body.eventId) ||
    typeof body.customerEmail !== "string" ||
    !body.customerEmail.includes("@") ||
    !Number.isInteger(body.seats) ||
    body.seats < 1
  ) {
    return c.json(
      { error: "Required: eventId (UUID), customerEmail (email), seats (integer >= 1)" },
      400
    );
  }

  const client = await pool.connect();
  try {
    // Single ACID transaction: save booking AND outbox event together
    await client.query("BEGIN");

    const { rows } = await client.query(
      `INSERT INTO bookings (event_id, customer_email, seats, status)
       VALUES ($1, $2, $3, 'PENDING')
       RETURNING id, event_id AS "eventId", customer_email AS "customerEmail",
                 seats, status, reason, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [body.eventId, body.customerEmail.trim(), body.seats]
    );
    const booking = rows[0];

    const outboxPayload = {
      messageId: crypto.randomUUID(),
      bookingId: booking.id,
      eventId: booking.eventId,
      customerEmail: booking.customerEmail,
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
