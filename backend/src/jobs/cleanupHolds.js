const pool = require("../db/pool");
const logger = require("../utils/logger");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");
const { recordAudit } = require("../utils/audit");

let intervalId = null;

async function cleanupExpiredHolds() {
  const client = await pool.connect();

  try {
    while (true) {
      await client.query("BEGIN");

      // Lock ONE expired active hold without blocking concurrent cleanup workers
      const holdRes = await client.query(`
        SELECT id, event_id
        FROM holds
        WHERE status = 'active'
          AND expires_at <= NOW()
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `);

      if (holdRes.rows.length === 0) {
        await client.query("COMMIT");
        break;
      }

      const { id: holdId, event_id: eventId } = holdRes.rows[0];

      const itemRes = await client.query(
        `SELECT seat_id FROM seat_holds WHERE hold_id = $1 ORDER BY seat_id ASC`,
        [holdId]
      );
      const seatIds = itemRes.rows.map((r) => r.seat_id);

      if (seatIds.length > 0) {
        await client.query(
          `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id ASC FOR UPDATE`,
          [seatIds]
        );
        await client.query(
          `UPDATE seats SET status = 'available' WHERE id = ANY($1::int[]) AND status = 'held'`,
          [seatIds]
        );
      }

      await client.query(`DELETE FROM seat_holds WHERE hold_id = $1`, [holdId]);
      await client.query(`UPDATE holds SET status = 'expired' WHERE id = $1`, [
        holdId,
      ]);

      await recordAudit(
        {
          eventId,
          entityType: "hold",
          entityId: holdId,
          action: "hold.expired",
          actorEmail: "system:cleanup-worker",
          metadata: { seat_ids: seatIds },
        },
        client
      );

      await client.query("COMMIT");

      metrics.increment("expiredHoldsCleaned");
      logger.info("Released expired hold", { holdId, eventId, seatIds });

      if (seatIds.length > 0) {
        sse.broadcast(eventId, "seat_update", {
          event_id: eventId,
          action: "expired",
          seat_ids: seatIds,
          status: "available",
          held_by: null,
          hold_id: null,
          hold_expires_at: null,
        });
      }
    }

    metrics.setTimestamp("lastCleanupAt");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    logger.error("Hold cleanup failed", { error: err.message });
  } finally {
    client.release();
  }
}

function startCleanupJob(intervalMs = 30 * 1000) {
  if (intervalId) return;
  intervalId = setInterval(cleanupExpiredHolds, intervalMs);
}

function stopCleanupJob() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

module.exports = {
  cleanupExpiredHolds,
  startCleanupJob,
  stopCleanupJob,
};
