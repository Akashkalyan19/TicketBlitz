const pool = require("../db/pool");
const logger = require("../utils/logger");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");
const { recordAudit } = require("../utils/audit");

let intervalId = null;

async function recoverStuckPayments() {
  const client = await pool.connect();

  try {
    while (true) {
      await client.query("BEGIN");

      // Recover bookings stuck in pending_payment past expires_at (or > 5m for legacy rows)
      const stuckRes = await client.query(`
        SELECT b.id AS booking_id, b.event_id, b.booking_code
        FROM bookings b
        WHERE b.status = 'pending_payment'
          AND COALESCE(b.expires_at, b.created_at + INTERVAL '5 minutes') <= NOW()
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `);

      if (stuckRes.rows.length === 0) {
        await client.query("COMMIT");
        break;
      }

      const {
        booking_id: bookingId,
        event_id: eventId,
        booking_code: bookingCode,
      } = stuckRes.rows[0];

      await client.query(
        `
        UPDATE payments
        SET status = 'failed', updated_at = NOW()
        WHERE booking_id = $1 AND status = 'pending'
        `,
        [bookingId]
      );

      await client.query(`UPDATE bookings SET status = 'failed' WHERE id = $1`, [
        bookingId,
      ]);

      const seatRows = await client.query(
        `SELECT seat_id FROM booking_seats WHERE booking_id = $1 ORDER BY seat_id ASC`,
        [bookingId]
      );
      const seatIds = seatRows.rows.map((r) => r.seat_id);

      if (seatIds.length > 0) {
        await client.query(
          `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id ASC FOR UPDATE`,
          [seatIds]
        );
        await client.query(
          `UPDATE seats SET status = 'available' WHERE id = ANY($1::int[]) AND status = 'pending_payment'`,
          [seatIds]
        );
      }

      await recordAudit(
        {
          eventId,
          entityType: "booking",
          entityId: bookingId,
          action: "booking.recovered",
          actorEmail: "system:recovery-worker",
          metadata: { booking_code: bookingCode, seat_ids: seatIds },
        },
        client
      );

      await client.query("COMMIT");

      metrics.increment("stuckPaymentsRecovered");
      logger.info("Recovered abandoned/stuck booking", {
        bookingId,
        eventId,
        seatIds,
      });

      if (seatIds.length > 0) {
        sse.broadcast(eventId, "seat_update", {
          event_id: eventId,
          action: "recovered",
          seat_ids: seatIds,
          status: "available",
          held_by: null,
          hold_id: null,
          hold_expires_at: null,
        });
      }
    }

    metrics.setTimestamp("lastRecoveryAt");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    logger.error("Payment recovery failed", { error: err.message });
  } finally {
    client.release();
  }
}

function startRecoveryJob(intervalMs = 60 * 1000) {
  if (intervalId) return;
  intervalId = setInterval(recoverStuckPayments, intervalMs);
}

function stopRecoveryJob() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

module.exports = {
  recoverStuckPayments,
  startRecoveryJob,
  stopRecoveryJob,
};
