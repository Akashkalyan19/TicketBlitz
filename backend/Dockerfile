# TicketBlitz Backend — Production Multi-Stage Image
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Non-root runtime user
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY src ./src
COPY seed.js ./
COPY test-concurrent.js ./
COPY docker-entrypoint.sh ./

RUN chmod +x ./docker-entrypoint.sh && chown -R node:node /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health/live || exit 1

ENTRYPOINT ["./docker-entrypoint.sh"]
