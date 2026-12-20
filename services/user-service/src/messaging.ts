import amqp from "amqplib";

const EXCHANGE = "tickets.events";
let channel: amqp.Channel | null = null;

export async function startMessaging(): Promise<void> {
  const url = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";

  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const conn = await amqp.connect(url);
      channel = await conn.createChannel();
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      console.log("[user-service] Connected to RabbitMQ");
      return;
    } catch {
      console.warn(`[user-service] Waiting for RabbitMQ (${attempt}/20)...`);
      if (attempt === 20) throw new Error("Could not connect to RabbitMQ");
      await Bun.sleep(2000);
    }
  }
}

export function publishUserRegistered(payload: {
  messageId: string;
  userId: string;
  name: string;
  email: string;
}): void {
  if (!channel) {
    console.warn("[user-service] RabbitMQ not ready, skipping user.registered event");
    return;
  }
  channel.publish(
    EXCHANGE,
    "user.registered",
    Buffer.from(JSON.stringify(payload)),
    { persistent: true }
  );
  console.log(`[user-service] Published user.registered for ${payload.email}`);
}
