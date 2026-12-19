import { Hono } from "hono";
import { cors } from "hono/cors";
import { initDb, pool } from "./db";
import { startMessaging } from "./messaging";
import { openApiSpec } from "./openapi";

const app = new Hono();
app.use("*", cors());

// Liveness probe (Kubernetes checks if the process is alive)
app.get("/healthz", (c) => c.json({ status: "ok", service: "event-service" }));

// Readiness probe (Kubernetes checks if DB connection is ready)
app.get("/readyz", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ status: "ready", service: "event-service" });
  } catch {
    return c.json({ status: "not_ready", service: "event-service" }, 503);
  }
});

// OpenAPI JSON & Swagger UI
app.get("/api/v1/events/openapi.json", (c) => c.json(openApiSpec));
app.get("/api/v1/events/docs", (c) =>
  c.html(`<!DOCTYPE html>
<html>
  <head>
    <title>Event Service API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: "/api/v1/events/openapi.json", dom_id: "#swagger-ui" });
    </script>
  </body>
</html>`)
);

// List all events
app.get("/api/v1/events", async (c) => {
  const { rows } = await pool.query(
    `SELECT id, title, venue, event_date AS "eventDate",
            total_seats AS "totalSeats", available_seats AS "availableSeats",
            created_at AS "createdAt"
     FROM events
     ORDER BY event_date ASC`
  );
  return c.json(rows);
});

// Get single event
app.get("/api/v1/events/:id", async (c) => {
  const id = c.req.param("id");
  const { rows } = await pool.query(
    `SELECT id, title, venue, event_date AS "eventDate",
            total_seats AS "totalSeats", available_seats AS "availableSeats",
            created_at AS "createdAt"
     FROM events
     WHERE id = $1`,
    [id]
  );
  if (rows.length === 0) {
    return c.json({ error: "Event not found" }, 404);
  }
  return c.json(rows[0]);
});

// Create new event
app.post("/api/v1/events", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.title !== "string" ||
    !body.title.trim() ||
    typeof body.venue !== "string" ||
    !body.venue.trim() ||
    typeof body.eventDate !== "string" ||
    !Number.isInteger(body.totalSeats) ||
    body.totalSeats < 1
  ) {
    return c.json(
      { error: "Required: title (string), venue (string), eventDate (ISO string), totalSeats (integer >= 1)" },
      400
    );
  }

  const { rows } = await pool.query(
    `INSERT INTO events (title, venue, event_date, total_seats, available_seats)
     VALUES ($1, $2, $3, $4, $4)
     RETURNING id, title, venue, event_date AS "eventDate",
               total_seats AS "totalSeats", available_seats AS "availableSeats",
               created_at AS "createdAt"`,
    [body.title.trim(), body.venue.trim(), body.eventDate, body.totalSeats]
  );

  return c.json(rows[0], 201);
});

// Wait for DB with simple retry on startup
async function start() {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await initDb();
      console.log("[event-service] Database initialized");
      break;
    } catch (err) {
      console.warn(`[event-service] Waiting for DB (${attempt}/15)...`);
      if (attempt === 15) throw err;
      await Bun.sleep(2000);
    }
  }

  const port = Number(process.env.PORT ?? 3001);
  console.log(`[event-service] Listening on port ${port}`);
  Bun.serve({ port, fetch: app.fetch });

  startMessaging().catch((err) => {
    console.error("[event-service] Messaging fatal error:", err);
    process.exit(1);
  });
}

start();
