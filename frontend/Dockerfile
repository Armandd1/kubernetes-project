# Stage 1: Build React + TypeScript with Bun & Vite
FROM oven/bun:1.2-alpine AS builder

WORKDIR /app
COPY package.json ./
RUN bun install
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN bun run build

# Stage 2: Serve static files with non-root nginx (UID 101, port 8080)
FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
