require("dotenv").config();
const app = require("./app");
const pool = require("./db/pool");
const { runMigrations } = require("./db/migrate");
const { seed } = require("../seed");
const logger = require("./utils/logger");
const sse = require("./utils/sse");
const { startCleanupJob, stopCleanupJob } = require("./jobs/cleanupHolds");
const { startRecoveryJob, stopRecoveryJob } = require("./jobs/recoverPayments");

const PORT = process.env.PORT || 3000;
let server = null;

async function bootstrapDatabase() {
  if (process.env.AUTO_MIGRATE === "false") return;

  await runMigrations({ closePool: false });

  if (process.env.SEED_IF_EMPTY !== "false") {
    const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM events`);
    if (res.rows[0].cnt === 0) {
      logger.info("Empty database detected — seeding initial events, users & promo codes...");
      await seed({ closePool: false });
    } else {
      logger.info("Database already seeded — skipping seed", {
        events: res.rows[0].cnt,
      });
    }
  }
}

async function start() {
  try {
    await bootstrapDatabase();
  } catch (err) {
    logger.error("Database bootstrap failed on startup", {
      error: err.message || err.code || String(err),
    });
    process.exit(1);
  }

  server = app.listen(PORT, () => {
    logger.info(`TicketBlitz v3 API listening on port ${PORT}`);
    sse.initPgListener();
    startCleanupJob();
    startRecoveryJob();
  });
}

async function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully...`);
  stopCleanupJob();
  stopRecoveryJob();
  await sse.closePgListener();

  if (!server) {
    await pool.end();
    process.exit(0);
    return;
  }

  server.close(async () => {
    try {
      await pool.end();
      logger.info("PostgreSQL pool closed cleanly");
      process.exit(0);
    } catch (err) {
      logger.error("Error closing PostgreSQL pool", { error: err.message });
      process.exit(1);
    }
  });

  setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start();
