#!/bin/sh
set -e

echo "Running versioned database migrations..."
node src/db/migrate.js

if [ "${SEED_IF_EMPTY:-true}" = "true" ]; then
  EVENT_COUNT=$(node -e "
    const pool = require('./src/db/pool');
    pool.query('SELECT COUNT(*)::int AS cnt FROM events')
      .then((r) => { console.log(r.rows[0].cnt); return pool.end(); })
      .catch(() => { console.log(0); return pool.end(); });
  ")
  if [ "${EVENT_COUNT}" = "0" ]; then
    echo "Empty database detected — seeding demo events, users & promo codes..."
    node seed.js
  else
    echo "Database already contains ${EVENT_COUNT} event(s) — skipping seed."
  fi
fi

echo "Starting TicketBlitz v3 API..."
exec node src/server.js
