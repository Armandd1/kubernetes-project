import amqp from "amqplib";
import { pool } from "./db";

const EXCHANGE = "tickets.events";
const QUEUE = "notification-service.queue";

interface IncomingEvent {
  messageId: string;
  bookingId?: string;
  eventTitle?: string;
  customerEmail?: string;
  email?: string;
  name?: string;
  seats?: number;
  reason?: string;
}

export async function startMessaging(): Promise<void> {
  const url = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";

  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const conn = await amqp.connect(url);
      const channel = await conn.createChannel();

      // Publish-Subscribe: listen to seat outcomes AND user registrations
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.reserved");
      await channel.bindQueue(QUEUE, EXCHANGE, "seats.rejected");
      await channel.bindQueue(QUEUE, EXCHANGE, "user.registered");
      channel.prefetch(5);

      console.log(
        "[notification-service] Connected to RabbitMQ (seats.reserved, seats.rejected, user.registered)"
      );

      channel.consume(QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const routingKey = msg.fields.routingKey;
          const event = JSON.parse(msg.content.toString()) as IncomingEvent;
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
  event: IncomingEvent
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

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

    if (routingKey === "user.registered") {
      const email = event.email ?? "";
      const name = event.name ?? "there";
      await client.query(
        `INSERT INTO notifications (booking_id, customer_email, type, message)
         VALUES (NULL, $1, 'WELCOME', $2)`,
        [email, `Welcome to StagePass, ${name}! Your account is ready.`]
      );
      await client.query("COMMIT");
      console.log(`[notification-service] Saved WELCOME notification for ${email}`);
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
      [event.bookingId ?? null, event.customerEmail ?? "", type, message]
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
