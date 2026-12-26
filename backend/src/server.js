require("dotenv").config();
const app = require("./app");
const pool = require("./db/pool");
const logger = require("./utils/logger");
const sse = require("./utils/sse");
const { startCleanupJob, stopCleanupJob } = require("./jobs/cleanupHolds");
const { startRecoveryJob, stopRecoveryJob } = require("./jobs/recoverPayments");

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, () => {
  logger.info(`TicketBlitz v3 API listening on port ${PORT}`);
  sse.initPgListener();
  startCleanupJob();
  startRecoveryJob();
});

async function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully...`);
  stopCleanupJob();
  stopRecoveryJob();
  await sse.closePgListener();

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
