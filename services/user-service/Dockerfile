FROM oven/bun:1.2-alpine

WORKDIR /app

COPY package.json ./
RUN bun install --production

COPY src ./src

# Security: never run containers as root
RUN chown -R bun:bun /app
USER bun

EXPOSE 3004
CMD ["bun", "run", "src/index.ts"]
