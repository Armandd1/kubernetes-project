import amqp from "amqplib";
import { pool } from "./db";

const EXCHANGE = "tickets.events";
const QUEUE = "booking-service.queue";

interface SeatOutcomeEvent {
  messageId: string;
  bookingId: string;
  reason?: string;
}

export async function startMessaging(): Promise<void> {
  const url = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";

  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const conn = await amqp.connect(url);
      const channel = await conn.createChannel();

      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.reserved");
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.rejected");
      channel.prefetch(5);

      console.log("[booking-service] Connected to RabbitMQ");

      // 1. Saga reply consumer (CONFIRMED or CANCELLED compensation)
      channel.consume(QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const routingKey = msg.fields.routingKey;
          const event = JSON.parse(msg.content.toString()) as SeatOutcomeEvent;
          await handleSeatOutcome(routingKey, event);
          channel.ack(msg);
        } catch (err) {
          console.error("[booking-service] Error handling reply:", err);
          channel.nack(msg, false, true);
        }
      });

      // 2. Transactional Outbox publisher loop (runs every 1s)
      setInterval(() => {
        publishPendingOutbox(channel).catch((err) =>
          console.error("[booking-service] Outbox publish error:", err)
        );
      }, 1000);

      // Run immediately once on startup
      await publishPendingOutbox(channel);
      return;
    } catch {
      console.warn(`[booking-service] Waiting for RabbitMQ (${attempt}/20)...`);
      if (attempt === 20) throw new Error("Could not connect to RabbitMQ");
      await Bun.sleep(2000);
    }
  }
}

async function publishPendingOutbox(channel: amqp.Channel): Promise<void> {
  const { rows } = await pool.query<{
    id: string;
    routing_key: string;
    payload: Record<string, unknown>;
  }>(
    `SELECT id, routing_key, payload
     FROM outbox
     WHERE published = FALSE
     ORDER BY created_at ASC
     LIMIT 20`
  );

  for (const row of rows) {
    channel.publish(
      EXCHANGE,
      row.routing_key,
      Buffer.from(JSON.stringify(row.payload)),
      { persistent: true }
    );
    await pool.query("UPDATE outbox SET published = TRUE WHERE id = $1", [
      row.id,
    ]);
    console.log(
      `[booking-service] Outbox published ${row.routing_key} (outboxId=${row.id})`
    );
  }
}

async function handleSeatOutcome(
  routingKey: string,
  event: SeatOutcomeEvent
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Idempotent consumer check
    const inserted = await client.query(
      `INSERT INTO processed_events (event_id)
       VALUES ($1)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [event.messageId]
    );
    if (inserted.rows.length === 0) {
      await client.query("ROLLBACK");
      return;
    }

    if (routingKey === "seats.reserved") {
      await client.query(
        `UPDATE bookings
         SET status = 'CONFIRMED', reason = NULL, updated_at = NOW()
         WHERE id = $1`,
        [event.bookingId]
      );
      console.log(`[booking-service] Booking ${event.bookingId} -> CONFIRMED`);
    } else if (routingKey === "seats.rejected") {
      // Saga compensation: mark PENDING booking as CANCELLED
      await client.query(
        `UPDATE bookings
         SET status = 'CANCELLED', reason = $2, updated_at = NOW()
         WHERE id = $1`,
        [event.bookingId, event.reason ?? "Seat reservation rejected"]
      );
      console.log(
        `[booking-service] Booking ${event.bookingId} -> CANCELLED (${event.reason})`
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
