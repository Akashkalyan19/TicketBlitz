const pool = require("../db/pool");
const { HttpError } = require("../middleware/validate");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");
const { recordAudit } = require("../utils/audit");

/**
 * Atomically hold 1..6 seats using deterministic row-level locking:
 *   Global lock order: holds (expired cleanup first, ASC) -> seats (ASC)
 * Includes lazy expiration so expired holds never cause a false 409 ghost window.
 */
async function createHold({
  seatIds,
  userEmail,
  userId = null,
  requestId = null,
  ttlSeconds = 600,
  broadcastUpdate = true,
  audit = true,
}) {
  const sortedIds = [...new Set(seatIds.map(Number))].sort((a, b) => a - b);
  if (sortedIds.length === 0 || sortedIds.length > 6) {
    throw new HttpError(400, "Select between 1 and 6 seats per hold");
  }

  const normalizedEmail = userEmail.trim().toLowerCase();
  const client = await pool.connect();
  const lazilyExpiredBroadcasts = [];

  try {
    await client.query("BEGIN");

    // 1. Lazy expiration: reclaim any expired active holds touching these seats BEFORE locking seats
    //    (preserves global lock order: holds -> seats, preventing deadlocks with cleanupHolds).
    const expiredHoldRows = await client.query(
      `
      SELECT h.id, h.event_id
      FROM holds h
      WHERE h.status = 'active'
        AND h.expires_at <= NOW()
        AND EXISTS (
          SELECT 1
          FROM seat_holds sh
          WHERE sh.hold_id = h.id
            AND sh.seat_id = ANY($1::int[])
        )
      ORDER BY h.id ASC
      FOR UPDATE SKIP LOCKED
      `,
      [sortedIds]
    );

    if (expiredHoldRows.rows.length > 0) {
      const expiredHoldIds = expiredHoldRows.rows.map((r) => r.id);
      const expiredSeatsRes = await client.query(
        `
        SELECT seat_id
        FROM seat_holds
        WHERE hold_id = ANY($1::int[])
        ORDER BY seat_id ASC
        `,
        [expiredHoldIds]
      );
      const expiredSeatIds = [...new Set(expiredSeatsRes.rows.map((r) => r.seat_id))].sort(
        (a, b) => a - b
      );

      if (expiredSeatIds.length > 0) {
        await client.query(
          `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id ASC FOR UPDATE`,
          [expiredSeatIds]
        );
        await client.query(
          `UPDATE seats SET status = 'available' WHERE id = ANY($1::int[]) AND status = 'held'`,
          [expiredSeatIds]
        );
      }

      await client.query(`DELETE FROM seat_holds WHERE hold_id = ANY($1::int[])`, [
        expiredHoldIds,
      ]);
      await client.query(
        `UPDATE holds SET status = 'expired' WHERE id = ANY($1::int[])`,
        [expiredHoldIds]
      );

      for (const eh of expiredHoldRows.rows) {
        metrics.increment("lazyExpirations");
        if (audit) {
          await recordAudit(
            {
              eventId: eh.event_id,
              entityType: "hold",
              entityId: eh.id,
              action: "hold.expired",
              actorEmail: "system:lazy-expiry",
              requestId,
              metadata: { reclaimed_seat_ids: expiredSeatIds },
            },
            client
          );
        }
        lazilyExpiredBroadcasts.push({ eventId: eh.event_id, seatIds: expiredSeatIds });
      }
    }

    // 2. Lock requested seats in ascending ID order to eliminate circular-wait deadlocks
    const seatRes = await client.query(
      `
      SELECT id, event_id, seat_number, row_label, col_number, seat_code, tier, price_cents, status
      FROM seats
      WHERE id = ANY($1::int[])
      ORDER BY id ASC
      FOR UPDATE
      `,
      [sortedIds]
    );

    if (seatRes.rows.length !== sortedIds.length) {
      await client.query("ROLLBACK");
      throw new HttpError(404, "One or more seats not found");
    }

    const eventIds = new Set(seatRes.rows.map((s) => s.event_id));
    if (eventIds.size > 1) {
      await client.query("ROLLBACK");
      throw new HttpError(400, "All seats in a hold must belong to the same event");
    }

    const unavailable = seatRes.rows.filter((s) => s.status !== "available");
    if (unavailable.length > 0) {
      metrics.increment("holdConflictsPrevented");
      await client.query("ROLLBACK");
      throw new HttpError(
        409,
        `Seat${unavailable.length > 1 ? "s" : ""} ${unavailable
          .map((s) => s.seat_code)
          .join(", ")} no longer available`,
        { unavailable_seat_codes: unavailable.map((s) => s.seat_code) }
      );
    }

    const eventId = seatRes.rows[0].event_id;

    const holdRes = await client.query(
      `
      INSERT INTO holds (event_id, user_id, user_email, status, expires_at)
      VALUES ($1, $2, $3, 'active', NOW() + ($4 * INTERVAL '1 second'))
      RETURNING id, expires_at, created_at
      `,
      [eventId, userId, normalizedEmail, ttlSeconds]
    );

    const hold = holdRes.rows[0];

    const valueClauses = [];
    const params = [hold.id, hold.expires_at];
    for (const sid of sortedIds) {
      params.push(sid);
      valueClauses.push(`($1, $${params.length}, $2)`);
    }

    await client.query(
      `
      INSERT INTO seat_holds (hold_id, seat_id, expires_at)
      VALUES ${valueClauses.join(", ")}
      `,
      params
    );

    await client.query(
      `UPDATE seats SET status = 'held' WHERE id = ANY($1::int[])`,
      [sortedIds]
    );

    if (audit) {
      await recordAudit(
        {
          eventId,
          entityType: "hold",
          entityId: hold.id,
          action: "hold.created",
          actorEmail: normalizedEmail,
          requestId,
          metadata: {
            seat_ids: sortedIds,
            seat_codes: seatRes.rows.map((s) => s.seat_code),
            ttl_seconds: ttlSeconds,
          },
        },
        client
      );
    }

    await client.query("COMMIT");

    metrics.increment("holdsCreated");

    const totalCents = seatRes.rows.reduce((sum, s) => sum + s.price_cents, 0);

    if (broadcastUpdate) {
      for (const exp of lazilyExpiredBroadcasts) {
        sse.broadcast(exp.eventId, "seat_update", {
          event_id: exp.eventId,
          action: "expired",
          seat_ids: exp.seatIds,
          status: "available",
          held_by: null,
          hold_id: null,
          hold_expires_at: null,
        });
      }

      sse.broadcast(eventId, "seat_update", {
        event_id: eventId,
        action: "held",
        seat_ids: sortedIds,
        seat_codes: seatRes.rows.map((s) => s.seat_code),
        status: "held",
        held_by: normalizedEmail,
        hold_id: hold.id,
        hold_expires_at: hold.expires_at,
      });
    }

    return {
      hold_id: hold.id,
      event_id: eventId,
      user_email: normalizedEmail,
      expires_at: hold.expires_at,
      seat_ids: sortedIds,
      seats: seatRes.rows.map((s) => ({ ...s, status: "held" })),
      total_cents: totalCents,
      lazy_expired_holds: lazilyExpiredBroadcasts.length,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error if already rolled back
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Release an active hold and restore its seats to 'available'.
 */
async function releaseHold({
  holdId,
  userEmail = null,
  userId = null,
  isAdmin = false,
  requestId = null,
  reason = "released",
  audit = true,
  broadcastUpdate = true,
}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const holdRes = await client.query(
      `SELECT id, event_id, user_id, user_email, status FROM holds WHERE id = $1 FOR UPDATE`,
      [holdId]
    );

    if (holdRes.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new HttpError(404, "Hold not found");
    }

    const hold = holdRes.rows[0];

    if (!isAdmin) {
      const emailMismatch =
        userEmail && hold.user_email !== userEmail.trim().toLowerCase();
      const idMismatch =
        userId !== null && hold.user_id !== null && Number(hold.user_id) !== Number(userId);
      if (emailMismatch || idMismatch) {
        await client.query("ROLLBACK");
        throw new HttpError(403, "Not authorized to release this hold");
      }
    }

    if (hold.status !== "active") {
      await client.query("ROLLBACK");
      throw new HttpError(409, `Hold is already ${hold.status}`);
    }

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
    await client.query(`UPDATE holds SET status = $2 WHERE id = $1`, [
      holdId,
      reason,
    ]);

    if (audit) {
      await recordAudit(
        {
          eventId: hold.event_id,
          entityType: "hold",
          entityId: hold.id,
          action: reason === "expired" ? "hold.expired" : "hold.released",
          actorEmail: userEmail || hold.user_email,
          requestId,
          metadata: { seat_ids: seatIds, reason },
        },
        client
      );
    }

    await client.query("COMMIT");

    metrics.increment("holdsReleased");

    if (broadcastUpdate && seatIds.length > 0) {
      sse.broadcast(hold.event_id, "seat_update", {
        event_id: hold.event_id,
        action: reason,
        seat_ids: seatIds,
        status: "available",
        held_by: null,
        hold_id: null,
        hold_expires_at: null,
      });
    }

    return {
      hold_id: hold.id,
      event_id: hold.event_id,
      released_seat_ids: seatIds,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  createHold,
  releaseHold,
};
