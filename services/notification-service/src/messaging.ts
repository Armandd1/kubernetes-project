import amqp from "amqplib";
import { pool } from "./db";

const EXCHANGE = "tickets.events";
const QUEUE = "notification-service.queue";

interface SeatOutcomeEvent {
  messageId: string;
  bookingId: string;
  eventTitle?: string;
  customerEmail: string;
  seats: number;
  reason?: string;
}

export async function startMessaging(): Promise<void> {
  const url = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";

  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const conn = await amqp.connect(url);
      const channel = await conn.createChannel();

      // Publish-Subscribe (Fan-out): own queue bound to the same Topic Exchange!
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.reserved");
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.rejected");
      channel.prefetch(5);

      console.log(
        "[notification-service] Connected to RabbitMQ, subscribed to seats.reserved & seats.rejected"
      );

      channel.consume(QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const routingKey = msg.fields.routingKey;
          const event = JSON.parse(msg.content.toString()) as SeatOutcomeEvent;
          await saveNotification(routingKey, event);
          channel.ack(msg);
        } catch (err) {
          console.error("[notification-service] Error processing message:", err);
          channel.nack(msg, false, true);
        }
      });

      return;
    } catch {
      console.warn(`[notification-service] Waiting for RabbitMQ (${attempt}/20)...`);
      if (attempt === 20) throw new Error("Could not connect to RabbitMQ");
      await Bun.sleep(2000);
    }
  }
}

async function saveNotification(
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

    const title = event.eventTitle ?? "selected event";
    const type = routingKey === "seats.reserved" ? "CONFIRMED" : "CANCELLED";
    const message =
      type === "CONFIRMED"
        ? `Booking confirmed: ${event.seats} ticket(s) reserved for "${title}".`
        : `Booking cancelled for "${title}": ${event.reason ?? "Could not reserve seats"}.`;

    await client.query(
      `INSERT INTO notifications (booking_id, customer_email, type, message)
       VALUES ($1, $2, $3, $4)`,
      [event.bookingId, event.customerEmail, type, message]
    );

    await client.query("COMMIT");
    console.log(
      `[notification-service] Saved ${type} notification for ${event.customerEmail}`
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
