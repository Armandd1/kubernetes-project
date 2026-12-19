export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Booking Service API",
    version: "1.0.0",
    description:
      "Manages ticket bookings using the Transactional Outbox & Saga patterns (bounded context: Bookings).",
  },
  paths: {
    "/api/v1/bookings": {
      get: {
        summary: "List all bookings",
        responses: { "200": { description: "Array of bookings" } },
      },
      post: {
        summary: "Create a new booking (starts async Saga via Outbox)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["eventId", "customerEmail", "seats"],
                properties: {
                  eventId: { type: "string", format: "uuid" },
                  customerEmail: { type: "string", format: "email", example: "anna@example.com" },
                  seats: { type: "integer", minimum: 1, example: 2 },
                },
              },
            },
          },
        },
        responses: {
          "202": { description: "Booking accepted (PENDING)" },
          "400": { description: "Validation error" },
        },
      },
    },
    "/api/v1/bookings/{id}": {
      get: {
        summary: "Get a single booking by ID",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          "200": { description: "Booking details" },
          "404": { description: "Booking not found" },
        },
      },
    },
    "/api/v1/bookings/outbox": {
      get: {
        summary: "Inspect Transactional Outbox rows (demo/debug)",
        responses: { "200": { description: "Outbox messages" } },
      },
    },
  },
};
