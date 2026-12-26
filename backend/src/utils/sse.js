const { Client } = require("pg");
const pool = require("../db/pool");
const logger = require("./logger");

const CHANNEL = "ticketblitz_seat_updates";

// In-memory SSE subscriber registry keyed by eventId (plus "global" for /engine live feed)
const clientsByEvent = new Map();

let pgListener = null;
let listenerReady = false;
let shuttingDown = false;
let reconnectTimer = null;
let reconnectAttempts = 0;

function subscribe(eventId, res) {
  const key = String(eventId);
  if (!clientsByEvent.has(key)) {
    clientsByEvent.set(key, new Set());
  }
  clientsByEvent.get(key).add(res);

  return () => {
    const set = clientsByEvent.get(key);
    if (set) {
      set.delete(res);
      if (set.size === 0) {
        clientsByEvent.delete(key);
      }
    }
  };
}

function dispatchLocal(eventId, eventName, payload) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;

  const targets = [clientsByEvent.get(String(eventId))];
  if (String(eventId) !== "global") {
    targets.push(clientsByEvent.get("global"));
  }

  for (const clients of targets) {
    if (!clients || clients.size === 0) continue;
    for (const res of clients) {
      try {
        res.write(data);
      } catch {
        clients.delete(res);
      }
    }
  }
}

/**
 * Broadcast an event across all API instances using PostgreSQL LISTEN/NOTIFY.
 * Falls back to local dispatch when the PG listener is not active (e.g., offline unit tests).
 */
function broadcast(eventId, eventName, payload) {
  const envelope = {
    eventId: String(eventId),
    eventName,
    payload: {
      ...payload,
      emitted_at: payload?.emitted_at || new Date().toISOString(),
    },
  };

  if (listenerReady && process.env.DATABASE_URL) {
    const serialized = JSON.stringify(envelope);
    // Postgres NOTIFY payload limit is 8000 bytes
    if (serialized.length < 7500) {
      pool
        .query("SELECT pg_notify($1, $2)", [CHANNEL, serialized])
        .catch((err) => {
          logger.warn("sse_pg_notify_failed_fallback_local", {
            error: err.message,
          });
          dispatchLocal(envelope.eventId, envelope.eventName, envelope.payload);
        });
      return;
    }
  }

  dispatchLocal(envelope.eventId, envelope.eventName, envelope.payload);
}

async function initPgListener() {
  const listenerUrl = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!listenerUrl || shuttingDown) return;

  try {
    const sslEnabled =
      process.env.PG_SSL === "true" ||
      listenerUrl.includes("sslmode=require");

    const client = new Client({
      connectionString: listenerUrl,
      ssl: sslEnabled ? { rejectUnauthorized: false } : false,
    });

    client.on("notification", (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;
      try {
        const envelope = JSON.parse(msg.payload);
        dispatchLocal(envelope.eventId, envelope.eventName, envelope.payload);
      } catch {
        // ignore malformed notification
      }
    });

    client.on("error", (err) => {
      logger.warn("sse_pg_listener_error", { error: err.message });
      listenerReady = false;
      scheduleReconnect();
    });

    client.on("end", () => {
      listenerReady = false;
      if (!shuttingDown) {
        scheduleReconnect();
      }
    });

    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);

    pgListener = client;
    listenerReady = true;
    reconnectAttempts = 0;
    logger.info("sse_pg_listener_connected", { channel: CHANNEL });
  } catch (err) {
    listenerReady = false;
    logger.warn("sse_pg_listener_unavailable", { error: err.message });
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (shuttingDown || reconnectTimer) return;
  reconnectAttempts += 1;
  const delayMs = Math.min(30000, 1000 * 2 ** Math.min(reconnectAttempts, 5));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    initPgListener();
  }, delayMs);
  reconnectTimer.unref?.();
}

async function closePgListener() {
  shuttingDown = true;
  listenerReady = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pgListener) {
    try {
      await pgListener.end();
    } catch {
      // ignore
    }
    pgListener = null;
  }
}

function getActiveSubscriberCount() {
  let total = 0;
  for (const set of clientsByEvent.values()) {
    total += set.size;
  }
  return total;
}

function isPgListenerActive() {
  return listenerReady;
}

module.exports = {
  subscribe,
  broadcast,
  initPgListener,
  closePgListener,
  getActiveSubscriberCount,
  isPgListenerActive,
};
