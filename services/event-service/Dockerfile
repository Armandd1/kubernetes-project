FROM oven/bun:1.2-alpine

WORKDIR /app

# Install dependencies first for better Docker layer caching
COPY package.json ./
RUN bun install --production

# Copy application source
COPY src ./src

# Security: never run containers as root (Lecture 1 & Exam Rule #5)
RUN chown -R bun:bun /app
USER bun

EXPOSE 3001
CMD ["bun", "run", "src/index.ts"]
