export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "User Service API",
    version: "1.0.0",
    description:
      "User registration, Argon2id login, and JWT authentication (bounded context: Users).",
  },
  paths: {
    "/api/v1/users/register": {
      post: {
        summary: "Register a new user account",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string", example: "Anna" },
                  email: { type: "string", format: "email", example: "anna@sapi.click" },
                  password: { type: "string", minLength: 6, example: "secret123" },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "User registered + JWT returned" },
          "409": { description: "Email already registered" },
        },
      },
    },
    "/api/v1/users/login": {
      post: {
        summary: "Login with email & password (Argon2id verification)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email", example: "armand@sapi.click" },
                  password: { type: "string", example: "password123" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Login successful + JWT returned" },
          "401": { description: "Invalid credentials" },
        },
      },
    },
    "/api/v1/users/me": {
      get: {
        summary: "Get currently authenticated user profile",
        responses: {
          "200": { description: "Current user" },
          "401": { description: "Missing or invalid JWT" },
        },
      },
    },
  },
};
