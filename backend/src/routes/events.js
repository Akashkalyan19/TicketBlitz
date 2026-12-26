const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { createHold, releaseHold } = require("../services/holdService");
const { recordAudit } = require("../utils/audit");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");

const router = express.Router();

const simulateRaceSchema = z.object({
  seat_id: z.coerce.number().int().positive(),
  concurrency: z.coerce.number().int().min(2).max(50).default(25),
  auto_release: z.boolean().default(true),
  compare_naive: z.boolean().default(true),
});

const simulateDeadlockSchema = z.object({
  seat_ids: z.array(z.coerce.number().int().positive()).min(2).max(2),
  concurrency: z.coerce.number().int().min(2).max(40).default(20),
  auto_release: z.boolean().default(true),
});

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

function summarizeLatencies(attempts) {
  const latencies = attempts.map((a) => a.latency_ms).sort((a, b) => a - b);
  const sum = latencies.reduce((acc, v) => acc + v, 0);
  return {
    min_latency_ms: latencies.length ? Number(latencies[0].toFixed(2)) : 0,
    avg_latency_ms: latencies.length ? Number((sum / latencies.length).toFixed(2)) : 0,
    p50_latency_ms: percentile(latencies, 50),
    p95_latency_ms: percentile(latencies, 95),
    p99_latency_ms: percentile(latencies, 99),
    max_latency_ms: latencies.length
      ? Number(latencies[latencies.length - 1].toFixed(2))
      : 0,
  };
}

/**
 * Sandboxed in-memory simulation of the classic check-then-act race condition
 * (NO row lock). Demonstrates why naive `SELECT status -> await -> UPDATE` double-books.
 * Never mutates the real PostgreSQL database.
 */
async function simulateNaiveRace(concurrency) {
  let seatStatus = "available";
  let bookingsCount = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      // Check happens before any write completes
      if (seatStatus === "available") {
        // Yield across event loop to mimic network/query round-trip
        await new Promise((resolve) => setTimeout(resolve, 4 + Math.random() * 8));
        seatStatus = "held";
        bookingsCount += 1;
      }
    })
  );

  return {
    concurrency,
    winners: bookingsCount,
    double_bookings: Math.max(0, bookingsCount - 1),
    db_invariant_valid: bookingsCount === 1,
  };
}

// GET /events - List all events with live seat counts, price ranges, and waitlist counts
router.get("/", async (req, res, next) => {
  try {
    const { category, q } = req.query;
    const conditions = [];
    const params = [];

    if (category && category !== "All") {
      params.push(category);
      conditions.push(`e.category = $${params.length}`);
    }

    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conditions.push(
        `(e.title ILIKE $${params.length} OR e.venue ILIKE $${params.length} OR e.city ILIKE $${params.length})`
      );
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        e.id,
        e.title,
        e.slug,
        e.category,
        e.venue,
        e.city,
        e.description,
        e.event_date,
        e.rows_count,
        e.cols_count,
        e.poster_theme,
        e.created_at,
        COUNT(s.id)::int AS total_seats,
        COUNT(CASE WHEN s.status = 'available' THEN 1 END)::int AS available_seats,
        COUNT(CASE WHEN s.status = 'held' THEN 1 END)::int AS held_seats,
        COUNT(CASE WHEN s.status = 'pending_payment' THEN 1 END)::int AS pending_payment_seats,
        COUNT(CASE WHEN s.status = 'booked' THEN 1 END)::int AS booked_seats,
        COALESCE(MIN(s.price_cents), 0)::int AS min_price_cents,
        COALESCE(MAX(s.price_cents), 0)::int AS max_price_cents,
        (
          SELECT COUNT(*)::int FROM waitlist_entries w
          WHERE w.event_id = e.id AND w.status IN ('waiting', 'notified')
        ) AS waitlist_count
      FROM events e
      LEFT JOIN seats s ON e.id = s.event_id
      ${whereClause}
      GROUP BY e.id
      ORDER BY e.event_date ASC
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /events/stream/all - Global SSE stream for /engine live telemetry feed
router.get("/stream/all", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      scope: "global",
      pg_notify_active: sse.isPgListenerActive(),
      connected_at: new Date().toISOString(),
    })}\n\n`
  );

  const unsubscribe = sse.subscribe("global", res);
  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

// GET /events/:id - Single event details
router.get("/:id", async (req, res, next) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      throw new HttpError(400, "Invalid event id");
    }

    const result = await pool.query(
      `
      SELECT
        e.id,
        e.title,
        e.slug,
        e.category,
        e.venue,
        e.city,
        e.description,
        e.event_date,
        e.rows_count,
        e.cols_count,
        e.poster_theme,
        e.created_at,
        COUNT(s.id)::int AS total_seats,
        COUNT(CASE WHEN s.status = 'available' THEN 1 END)::int AS available_seats,
        COUNT(CASE WHEN s.status = 'held' THEN 1 END)::int AS held_seats,
        COUNT(CASE WHEN s.status = 'pending_payment' THEN 1 END)::int AS pending_payment_seats,
        COUNT(CASE WHEN s.status = 'booked' THEN 1 END)::int AS booked_seats,
        COALESCE(MIN(s.price_cents), 0)::int AS min_price_cents,
        COALESCE(MAX(s.price_cents), 0)::int AS max_price_cents,
        (
          SELECT COUNT(*)::int FROM waitlist_entries w
          WHERE w.event_id = e.id AND w.status IN ('waiting', 'notified')
        ) AS waitlist_count
      FROM events e
      LEFT JOIN seats s ON e.id = s.event_id
      WHERE e.id = $1
      GROUP BY e.id
      `,
      [eventId]
    );

    if (result.rows.length === 0) {
      throw new HttpError(404, "Event not found");
    }

    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// GET /events/:id/stream - Server-Sent Events for real-time seat updates
router.get("/:id/stream", async (req, res, next) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      throw new HttpError(400, "Invalid event id");
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        event_id: eventId,
        pg_notify_active: sse.isPgListenerActive(),
        connected_at: new Date().toISOString(),
      })}\n\n`
    );

    const unsubscribe = sse.subscribe(eventId, res);
    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  } catch (err) {
    next(err);
  }
});

// POST /events/:id/simulate-race - Interactive concurrency stress benchmark
router.post(
  "/:id/simulate-race",
  validateBody(simulateRaceSchema),
  async (req, res, next) => {
    try {
      if (process.env.ENABLE_STRESS_LAB === "false") {
        throw new HttpError(403, "Stress lab is disabled in this environment");
      }

      const eventId = Number(req.params.id);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        throw new HttpError(400, "Invalid event id");
      }

      const { seat_id, concurrency, auto_release, compare_naive } = req.validatedBody;

      const seatCheck = await pool.query(
        `SELECT id, event_id, seat_code, status FROM seats WHERE id = $1 AND event_id = $2`,
        [seat_id, eventId]
      );

      if (seatCheck.rows.length === 0) {
        throw new HttpError(404, "Seat not found for this event");
      }

      if (seatCheck.rows[0].status !== "available") {
        throw new HttpError(
          409,
          `Seat ${seatCheck.rows[0].seat_code} must be available to run a race simulation`
        );
      }

      metrics.increment("raceSimulationsRun");
      const suiteStart = process.hrtime.bigint();

      const attempts = await Promise.all(
        Array.from({ length: concurrency }, async (_, index) => {
          const workerEmail = `race-bot-${index + 1}@ticketblitz.dev`;
          const start = process.hrtime.bigint();

          try {
            const hold = await createHold({
              seatIds: [seat_id],
              userEmail: workerEmail,
              ttlSeconds: 120,
              broadcastUpdate: false,
              audit: false,
            });
            const durationMs =
              Number(process.hrtime.bigint() - start) / 1_000_000;
            return {
              worker: `Buyer #${String(index + 1).padStart(2, "0")}`,
              outcome: "WINNER",
              http_status: 201,
              hold_id: hold.hold_id,
              latency_ms: Number(durationMs.toFixed(2)),
            };
          } catch (err) {
            const durationMs =
              Number(process.hrtime.bigint() - start) / 1_000_000;
            return {
              worker: `Buyer #${String(index + 1).padStart(2, "0")}`,
              outcome: err.status === 409 ? "LOCK_CONFLICT" : "ERROR",
              http_status: err.status || 500,
              hold_id: null,
              latency_ms: Number(durationMs.toFixed(2)),
            };
          }
        })
      );

      const totalDurationMs =
        Number(process.hrtime.bigint() - suiteStart) / 1_000_000;

      const [seatAfter, activeHoldRows] = await Promise.all([
        pool.query(`SELECT status FROM seats WHERE id = $1`, [seat_id]),
        pool.query(`SELECT id, hold_id FROM seat_holds WHERE seat_id = $1`, [seat_id]),
      ]);

      const winners = attempts.filter((a) => a.outcome === "WINNER");
      const conflicts = attempts.filter((a) => a.outcome === "LOCK_CONFLICT");
      const errors = attempts.filter((a) => a.outcome === "ERROR");

      const dbInvariantValid =
        winners.length === 1 &&
        seatAfter.rows[0]?.status === "held" &&
        activeHoldRows.rows.length === 1;

      const winningHoldId = winners[0]?.hold_id || null;

      if (winningHoldId) {
        sse.broadcast(eventId, "seat_update", {
          event_id: eventId,
          action: "race_winner",
          seat_ids: [seat_id],
          seat_codes: [seatCheck.rows[0].seat_code],
          status: "held",
          held_by: "race-simulation",
          hold_id: winningHoldId,
        });
      }

      let released = false;
      if (auto_release && winningHoldId) {
        await releaseHold({
          holdId: winningHoldId,
          reason: "released",
          isAdmin: true,
          audit: false,
        });
        released = true;
      }

      const latencyStats = summarizeLatencies(attempts);
      const naiveComparison = compare_naive
        ? await simulateNaiveRace(concurrency)
        : null;

      await recordAudit({
        eventId,
        entityType: "system",
        entityId: seat_id,
        action: "race.simulated",
        actorEmail: "system:concurrency-lab",
        requestId: req.requestId,
        metadata: {
          seat_code: seatCheck.rows[0].seat_code,
          concurrency,
          winners: winners.length,
          conflicts: conflicts.length,
          p95_latency_ms: latencyStats.p95_latency_ms,
          db_invariant_valid: dbInvariantValid,
          naive_double_bookings: naiveComparison?.double_bookings ?? null,
        },
      });

      res.json({
        event_id: eventId,
        seat_id,
        seat_code: seatCheck.rows[0].seat_code,
        concurrency,
        winners: winners.length,
        conflicts: conflicts.length,
        errors: errors.length,
        winning_hold_id: winningHoldId,
        released,
        db_invariant_valid: dbInvariantValid,
        total_duration_ms: Number(totalDurationMs.toFixed(2)),
        pool_snapshot: {
          total: pool.totalCount,
          idle: pool.idleCount,
          waiting: pool.waitingCount,
        },
        ...latencyStats,
        naive_comparison: naiveComparison,
        attempts,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /events/:id/simulate-deadlock - Overlapping opposite-order multi-seat test
// Half the buyers send [A, B] and half send [B, A]. Ascending ID lock sorting prevents 40P01 deadlocks.
router.post(
  "/:id/simulate-deadlock",
  validateBody(simulateDeadlockSchema),
  async (req, res, next) => {
    try {
      if (process.env.ENABLE_STRESS_LAB === "false") {
        throw new HttpError(403, "Stress lab is disabled in this environment");
      }

      const eventId = Number(req.params.id);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        throw new HttpError(400, "Invalid event id");
      }

      const { seat_ids, concurrency, auto_release } = req.validatedBody;
      const [idA, idB] = [...new Set(seat_ids)];
      if (!idA || !idB) {
        throw new HttpError(400, "Select two distinct seats for overlap deadlock testing");
      }

      const seatCheck = await pool.query(
        `SELECT id, seat_code, status FROM seats WHERE event_id = $1 AND id = ANY($2::int[]) ORDER BY id ASC`,
        [eventId, [idA, idB]]
      );

      if (seatCheck.rows.length !== 2) {
        throw new HttpError(404, "Both seats must exist in this event");
      }

      const unavailable = seatCheck.rows.filter((s) => s.status !== "available");
      if (unavailable.length > 0) {
        throw new HttpError(
          409,
          `Seats ${unavailable.map((s) => s.seat_code).join(", ")} must be available to run deadlock test`
        );
      }

      metrics.increment("deadlockSimulationsRun");
      const [firstSeat, secondSeat] = seatCheck.rows; // ascending id order
      const suiteStart = process.hrtime.bigint();

      const attempts = await Promise.all(
        Array.from({ length: concurrency }, async (_, index) => {
          const reversed = index % 2 === 1;
          const requestedOrder = reversed
            ? [secondSeat.id, firstSeat.id]
            : [firstSeat.id, secondSeat.id];
          const requestedCodes = reversed
            ? [secondSeat.seat_code, firstSeat.seat_code]
            : [firstSeat.seat_code, secondSeat.seat_code];

          const start = process.hrtime.bigint();
          try {
            const hold = await createHold({
              seatIds: requestedOrder,
              userEmail: `deadlock-bot-${index + 1}@ticketblitz.dev`,
              ttlSeconds: 120,
              broadcastUpdate: false,
              audit: false,
            });
            const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
            return {
              worker: `Tx #${String(index + 1).padStart(2, "0")}`,
              requested_order: requestedCodes,
              acquired_order: [firstSeat.seat_code, secondSeat.seat_code],
              outcome: "WINNER",
              http_status: 201,
              pg_error_code: null,
              hold_id: hold.hold_id,
              latency_ms: Number(durationMs.toFixed(2)),
            };
          } catch (err) {
            const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
            return {
              worker: `Tx #${String(index + 1).padStart(2, "0")}`,
              requested_order: requestedCodes,
              acquired_order: [firstSeat.seat_code, secondSeat.seat_code],
              outcome:
                err.code === "40P01"
                  ? "DEADLOCK"
                  : err.status === 409
                  ? "LOCK_CONFLICT"
                  : "ERROR",
              http_status: err.status || 500,
              pg_error_code: err.code || null,
              hold_id: null,
              latency_ms: Number(durationMs.toFixed(2)),
            };
          }
        })
      );

      const totalDurationMs = Number(process.hrtime.bigint() - suiteStart) / 1_000_000;
      const winners = attempts.filter((a) => a.outcome === "WINNER");
      const conflicts = attempts.filter((a) => a.outcome === "LOCK_CONFLICT");
      const deadlocks = attempts.filter((a) => a.outcome === "DEADLOCK");
      const errors = attempts.filter((a) => a.outcome === "ERROR");

      const activeHoldRows = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM seat_holds WHERE seat_id = ANY($1::int[])`,
        [[firstSeat.id, secondSeat.id]]
      );

      const winningHoldId = winners[0]?.hold_id || null;
      const dbInvariantValid =
        winners.length === 1 &&
        deadlocks.length === 0 &&
        activeHoldRows.rows[0]?.cnt === 2;

      if (auto_release && winningHoldId) {
        await releaseHold({
          holdId: winningHoldId,
          reason: "released",
          isAdmin: true,
          audit: false,
        });
      }

      const latencyStats = summarizeLatencies(attempts);

      await recordAudit({
        eventId,
        entityType: "system",
        action: "deadlock.simulated",
        actorEmail: "system:concurrency-lab",
        requestId: req.requestId,
        metadata: {
          seat_pair: [firstSeat.seat_code, secondSeat.seat_code],
          concurrency,
          deadlocks: deadlocks.length,
          winners: winners.length,
          conflicts: conflicts.length,
          db_invariant_valid: dbInvariantValid,
        },
      });

      res.json({
        event_id: eventId,
        seat_pair: [firstSeat.seat_code, secondSeat.seat_code],
        sorted_lock_order: [firstSeat.id, secondSeat.id],
        concurrency,
        winners: winners.length,
        conflicts: conflicts.length,
        deadlocks: deadlocks.length,
        errors: errors.length,
        released: Boolean(auto_release && winningHoldId),
        db_invariant_valid: dbInvariantValid,
        total_duration_ms: Number(totalDurationMs.toFixed(2)),
        ...latencyStats,
        attempts,
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
