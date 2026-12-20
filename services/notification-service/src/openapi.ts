export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Notification Service API",
    version: "1.0.0",
    description:
      "Subscribes to booking outcome events via Pub-Sub and stores user notifications (bounded context: Notifications).",
  },
  paths: {
    "/api/v1/notifications": {
      get: {
        summary: "List notifications (newest first)",
        parameters: [
          {
            name: "email",
            in: "query",
            required: false,
            schema: { type: "string", format: "email" },
          },
        ],
        responses: {
          "200": { description: "Array of notifications" },
        },
      },
    },
  },
};
