const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const swaggerUi = require("swagger-ui-express");

const pool = require("./db/pool");
const logger = require("./utils/logger");
const metrics = require("./utils/metrics");
const sse = require("./utils/sse");
const openApiSpec = require("./openapi");
const { HttpError } = require("./middleware/validate");

const authRoute = require("./routes/auth");
const eventsRoute = require("./routes/events");
const seatsRoute = require("./routes/seats");
const holdsRoute = require("./routes/holds");
const bookingsRoute = require("./routes/bookings");
const paymentsRoute = require("./routes/payments");
const promosRoute = require("./routes/promos");
const ticketsRoute = require("./routes/tickets");
const waitlistRoute = require("./routes/waitlist");
const adminRoute = require("./routes/admin");

const app = express();

// Trust reverse proxy (nginx / cloud load balancer) for accurate rate-limiting & IP headers
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: false, // Swagger UI & SSE API server; SPA enforces CSP at nginx
  })
);

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean)
  : null;

app.use(
  cors({
    origin: allowedOrigins
      ? (origin, cb) => {
          if (!origin || allowedOrigins.includes(origin)) {
            return cb(null, true);
          }
          cb(new HttpError(403, "Origin not allowed by CORS policy"));
        }
      : true,
    credentials: true,
    exposedHeaders: ["X-Request-Id"],
  })
);

app.use(express.json({ limit: "100kb" }));

// Request correlation ID & structured telemetry
app.use((req, res, next) => {
  const reqId = req.headers["x-request-id"] || logger.createRequestId();
  req.requestId = reqId;
  res.setHeader("X-Request-Id", reqId);
  metrics.increment("totalRequests");

  const start = Date.now();
  res.on("finish", () => {
    if (!req.path.startsWith("/health") && !req.path.startsWith("/docs")) {
      logger.info("http_request", {
        reqId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    }
  });
  next();
});

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, please slow down briefly." },
});

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many auth attempts, please wait a moment." },
});

const labLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Stress lab rate limit reached. Wait a few seconds." },
});

app.use(apiLimiter);

// OpenAPI 3.1 + interactive Swagger UI
app.get("/openapi.json", (req, res) => res.json(openApiSpec));
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

// Liveness & Readiness Probes
app.get("/health/live", (req, res) => {
  res.json({ status: "alive", uptime_seconds: metrics.getSnapshot().uptime_seconds });
});

app.get("/health/ready", async (req, res) => {
  try {
    const start = Date.now();
    await pool.query("SELECT 1");
    res.json({
      status: "ready",
      db: "connected",
      db_latency_ms: Date.now() - start,
      pg_notify_active: sse.isPgListenerActive(),
    });
  } catch (err) {
    res.status(503).json({
      status: "not_ready",
      db: "disconnected",
      error: err.message,
    });
  }
});

app.get("/health", async (req, res) => {
  try {
    const start = Date.now();
    await pool.query("SELECT 1");
    res.json({
      status: "ok",
      version: "3.0.0",
      db: "connected",
      db_latency_ms: Date.now() - start,
      pool: {
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
        max: pool.options?.max ?? null,
      },
      sse_subscribers: sse.getActiveSubscriberCount(),
      pg_notify_active: sse.isPgListenerActive(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      status: "degraded",
      db: "disconnected",
      error: err.message,
    });
  }
});

async function queryDbCounts() {
  const dbCounts = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM events) AS events_count,
      (SELECT COUNT(*)::int FROM seats WHERE status = 'available') AS available_seats,
      (SELECT COUNT(*)::int FROM seats WHERE status = 'held') AS held_seats,
      (SELECT COUNT(*)::int FROM seats WHERE status = 'pending_payment') AS pending_payment_seats,
      (SELECT COUNT(*)::int FROM seats WHERE status = 'booked') AS booked_seats,
      (SELECT COUNT(*)::int FROM holds WHERE status = 'active' AND expires_at > NOW()) AS active_holds,
      (SELECT COUNT(*)::int FROM bookings WHERE status = 'confirmed') AS confirmed_bookings,
      (SELECT COUNT(*)::int FROM bookings WHERE status = 'refunded') AS refunded_bookings,
      (SELECT COUNT(*)::int FROM payments WHERE status = 'success' AND kind = 'charge') AS successful_payments,
      (SELECT COUNT(*)::int FROM waitlist_entries WHERE status IN ('waiting', 'notified')) AS waitlist_entries
  `);
  return dbCounts.rows[0];
}

app.get("/metrics", async (req, res, next) => {
  try {
    const db = await queryDbCounts();
    res.json({
      runtime: metrics.getSnapshot(),
      sse_subscribers: sse.getActiveSubscriberCount(),
      pg_notify_active: sse.isPgListenerActive(),
      pool: {
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
        max: pool.options?.max ?? null,
      },
      database: db,
    });
  } catch (err) {
    next(err);
  }
});

app.get("/metrics/prometheus", async (req, res, next) => {
  try {
    const db = await queryDbCounts();
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.send(
      metrics.toPrometheusText({
        sse_subscribers: sse.getActiveSubscriberCount(),
        pg_pool_total: pool.totalCount,
        pg_pool_idle: pool.idleCount,
        pg_pool_waiting: pool.waitingCount,
        ...db,
      })
    );
  } catch (err) {
    next(err);
  }
});

// API Routes
app.use("/auth", authLimiter, authRoute);
app.use("/events/:id/simulate-race", labLimiter);
app.use("/events/:id/simulate-deadlock", labLimiter);
app.use("/events", eventsRoute);
app.use("/seats", seatsRoute);
app.use("/holds", holdsRoute);
app.use("/bookings", bookingsRoute);
app.use("/payments", paymentsRoute);
app.use("/promos", promosRoute);
app.use("/tickets", ticketsRoute);
app.use("/waitlist", waitlistRoute);
app.use("/admin", adminRoute);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

// Global error handler
app.use((err, req, res, next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({
      error: err.message,
      request_id: req.requestId,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  logger.error("unhandled_error", {
    reqId: req.requestId,
    error: err.message,
    code: err.code,
    stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
  });

  res.status(500).json({ error: "Internal server error", request_id: req.requestId });
});

module.exports = app;
