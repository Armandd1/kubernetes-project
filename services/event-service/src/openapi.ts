export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Event Service API",
    version: "1.0.0",
    description: "Manages events and available ticket seats (bounded context: Events).",
  },
  paths: {
    "/api/v1/events": {
      get: {
        summary: "List all events",
        responses: {
          "200": { description: "Array of events" },
        },
      },
      post: {
        summary: "Create a new event",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["title", "venue", "eventDate", "totalSeats"],
                properties: {
                  title: { type: "string", example: "Jazz Festival" },
                  venue: { type: "string", example: "Main Square" },
                  eventDate: { type: "string", format: "date-time", example: "2027-05-20T19:00:00Z" },
                  totalSeats: { type: "integer", minimum: 1, example: 100 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Event created" },
          "400": { description: "Validation error" },
        },
      },
    },
    "/api/v1/events/{id}": {
      get: {
        summary: "Get a single event by ID",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        ],
        responses: {
          "200": { description: "Event details" },
          "404": { description: "Event not found" },
        },
      },
    },
  },
};
