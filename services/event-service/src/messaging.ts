import amqp from "amqplib";
import { pool } from "./db";

const EXCHANGE = "tickets.events";
const QUEUE = "event-service.queue";

interface BookingCreatedEvent {
  messageId: string;
  bookingId: string;
  eventId: string;
  customerEmail: string;
  seats: number;
}

export async function startMessaging(): Promise<void> {
  const url = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";

  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const conn = await amqp.connect(url);
      const channel = await conn.createChannel();

      // Durable Topic Exchange + Queue bound to "booking.created"
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.bindQueue(QUEUE, EXCHANGE, "booking.created");
      channel.prefetch(5);

      console.log("[event-service] Connected to RabbitMQ, listening for booking.created");

      channel.consume(QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const event = JSON.parse(msg.content.toString()) as BookingCreatedEvent;
          await handleBookingCreated(channel, event);
          channel.ack(msg);
        } catch (err) {
          console.error("[event-service] Error processing message:", err);
          channel.nack(msg, false, true);
        }
      });

      return;
    } catch {
      console.warn(`[event-service] Waiting for RabbitMQ (${attempt}/20)...`);
      if (attempt === 20) throw new Error("Could not connect to RabbitMQ");
      await Bun.sleep(2000);
    }
  }
}

async function handleBookingCreated(
  channel: amqp.Channel,
  event: BookingCreatedEvent
): Promise<void> {
  const client = await pool.connect();
  let routingKey: "seats.reserved" | "seats.rejected" = "seats.rejected";
  let replyPayload: Record<string, unknown> = {};

  try {
    await client.query("BEGIN");

    // Idempotent consumer check: skip if we already processed this messageId
    const inserted = await client.query(
      `INSERT INTO processed_events (event_id)
       VALUES ($1)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [event.messageId]
    );
    if (inserted.rows.length === 0) {
      await client.query("ROLLBACK");
      console.log(`[event-service] Duplicate message ${event.messageId} ignored`);
      return;
    }

    // Lock the event row to prevent concurrent overbooking
    const { rows } = await client.query<{
      id: string;
      title: string;
      available_seats: number;
    }>("SELECT id, title, available_seats FROM events WHERE id = $1 FOR UPDATE", [
      event.eventId,
    ]);

    if (rows.length === 0) {
      routingKey = "seats.rejected";
      replyPayload = {
        messageId: crypto.randomUUID(),
        bookingId: event.bookingId,
        eventId: event.eventId,
        customerEmail: event.customerEmail,
        seats: event.seats,
        reason: "Event not found",
      };
    } else if (rows[0].available_seats < event.seats) {
      routingKey = "seats.rejected";
      replyPayload = {
        messageId: crypto.randomUUID(),
        bookingId: event.bookingId,
        eventId: event.eventId,
        eventTitle: rows[0].title,
        customerEmail: event.customerEmail,
        seats: event.seats,
        reason: `Not enough seats (available: ${rows[0].available_seats}, requested: ${event.seats})`,
      };
    } else {
      await client.query(
        "UPDATE events SET available_seats = available_seats - $1 WHERE id = $2",
        [event.seats, event.eventId]
      );
      routingKey = "seats.reserved";
      replyPayload = {
        messageId: crypto.randomUUID(),
        bookingId: event.bookingId,
        eventId: event.eventId,
        eventTitle: rows[0].title,
        customerEmail: event.customerEmail,
        seats: event.seats,
      };
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  // Publish outcome to Topic Exchange (both booking-service & notification-service receive it!)
  channel.publish(
    EXCHANGE,
    routingKey,
    Buffer.from(JSON.stringify(replyPayload)),
    { persistent: true }
  );
  console.log(
    `[event-service] Booking ${event.bookingId} -> published ${routingKey}`
  );
}
