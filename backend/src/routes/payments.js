const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const {
  hashRequestPayload,
  createSignedTicketToken,
} = require("../utils/crypto");
const { recordAudit } = require("../utils/audit");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");

const router = express.Router();

const paymentSchema = z.object({
  booking_id: z.coerce.number().int().positive(),
  simulate_outcome: z.enum(["success", "fail", "random"]).default("success"),
});

/**
 * POST /payments — Race-safe idempotent payment processing.
 * Serializes concurrent duplicate requests sharing the same Idempotency-Key via
 * pg_advisory_xact_lock(hashtext('idem:' || key)) so parallel retries cleanly replay
 * the committed response instead of failing with a 23505 unique-key error.
 */
router.post("/", requireAuth, validateBody(paymentSchema), async (req, res, next) => {
  const { booking_id, simulate_outcome } = req.validatedBody;
  const idempotencyKey = req.headers["idempotency-key"]?.toString().trim();

  if (!idempotencyKey) {
    return next(new HttpError(400, "Missing Idempotency-Key header"));
  }
  if (idempotencyKey.length < 4 || idempotencyKey.length > 128) {
    return next(
      new HttpError(400, "Idempotency-Key must be between 4 and 128 characters")
    );
  }

  const requestHash = hashRequestPayload({ booking_id, simulate_outcome });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Serialize concurrent requests sharing this exact Idempotency-Key
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `idem:${idempotencyKey}`,
    ]);

    // 2. Check existing idempotency record (now race-free)
    const existingRes = await client.query(
      `
      SELECT id, booking_id, status, amount_cents, request_hash, response_payload
      FROM payments
      WHERE idempotency_key = $1
      FOR UPDATE
      `,
      [idempotencyKey]
    );

    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.booking_id !== booking_id) {
        await client.query("ROLLBACK");
        throw new HttpError(
          409,
          "Idempotency-Key was already used for a different booking"
        );
      }
      if (existing.request_hash && existing.request_hash !== requestHash) {
        await client.query("ROLLBACK");
        throw new HttpError(
          422,
          "Idempotency-Key was already used with a different request payload"
        );
      }

      await recordAudit(
        {
          entityType: "payment",
          entityId: existing.id,
          action: "payment.replayed",
          actorEmail: req.user.email,
          requestId: req.requestId,
          metadata: { booking_id, idempotency_key: idempotencyKey },
        },
        client
      );

      await client.query("COMMIT");
      metrics.increment("idempotentReplays");

      const cached = existing.response_payload || {
        status: existing.status,
        payment_id: existing.id,
        booking_id: existing.booking_id,
        amount_cents: existing.amount_cents,
      };

      const httpCode = existing.status === "failed" ? 402 : 200;
      return res.status(httpCode).json({
        ...cached,
        idempotency_key: idempotencyKey,
        request_id: req.requestId,
        replayed: true,
      });
    }

    // 3. Lock booking
    const bookingRes = await client.query(
      `
      SELECT id, booking_code, event_id, user_email, status, total_cents, promo_code, expires_at
      FROM bookings
      WHERE id = $1
      FOR UPDATE
      `,
      [booking_id]
    );

    if (bookingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new HttpError(404, "Booking not found");
    }

    const booking = bookingRes.rows[0];

    if (
      req.user.role !== "admin" &&
      booking.user_email.toLowerCase() !== req.user.email
    ) {
      await client.query("ROLLBACK");
      throw new HttpError(403, "Not authorized to pay for this booking");
    }

    if (booking.status === "confirmed") {
      await client.query("ROLLBACK");
      throw new HttpError(409, "Booking has already been paid");
    }

    if (booking.status !== "pending_payment") {
      await client.query("ROLLBACK");
      throw new HttpError(
        409,
        `Cannot pay for booking in status '${booking.status}'`
      );
    }

    if (booking.expires_at && new Date(booking.expires_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      throw new HttpError(409, "Booking payment window has expired");
    }

    // 4. Create pending payment row
    const paymentRes = await client.query(
      `
      INSERT INTO payments (booking_id, idempotency_key, amount_cents, status, kind, request_hash)
      VALUES ($1, $2, $3, 'pending', 'charge', $4)
      RETURNING id
      `,
      [booking.id, idempotencyKey, booking.total_cents, requestHash]
    );
    const paymentId = paymentRes.rows[0].id;

    // 5. Evaluate simulated payment gateway outcome
    let isSuccess = true;
    if (simulate_outcome === "fail") {
      isSuccess = false;
    } else if (simulate_outcome === "random") {
      isSuccess = Math.random() > 0.3;
    }

    if (!isSuccess) {
      const failPayload = {
        status: "failed",
        error: "Payment declined by simulated gateway (insufficient funds)",
        payment_id: paymentId,
        booking_id: booking.id,
        booking_code: booking.booking_code,
        amount_cents: booking.total_cents,
      };

      await client.query(
        `
        UPDATE payments
        SET status = 'failed', response_payload = $2::jsonb, updated_at = NOW()
        WHERE id = $1
        `,
        [paymentId, JSON.stringify(failPayload)]
      );

      await recordAudit(
        {
          eventId: booking.event_id,
          entityType: "payment",
          entityId: paymentId,
          action: "payment.failed",
          actorEmail: req.user.email,
          requestId: req.requestId,
          metadata: { booking_code: booking.booking_code, amount_cents: booking.total_cents },
        },
        client
      );

      await client.query("COMMIT");
      metrics.increment("paymentsProcessed");

      return res.status(402).json({
        ...failPayload,
        idempotency_key: idempotencyKey,
        request_id: req.requestId,
        replayed: false,
      });
    }

    // 6. Payment succeeded -> lock seats ASC -> confirm -> sign QR token -> increment promo
    const seatRows = await client.query(
      `SELECT bs.seat_id, s.seat_code FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id WHERE bs.booking_id = $1 ORDER BY bs.seat_id ASC`,
      [booking.id]
    );
    const seatIds = seatRows.rows.map((r) => r.seat_id);

    if (seatIds.length > 0) {
      await client.query(
        `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id ASC FOR UPDATE`,
        [seatIds]
      );
      await client.query(
        `UPDATE seats SET status = 'booked' WHERE id = ANY($1::int[])`,
        [seatIds]
      );
    }

    // Atomically increment promo redemption count (locked after bookings & seats)
    if (booking.promo_code) {
      const promoUpd = await client.query(
        `
        UPDATE promo_codes
        SET uses_count = uses_count + 1
        WHERE UPPER(code) = UPPER($1)
          AND (max_uses IS NULL OR uses_count < max_uses)
        RETURNING id
        `,
        [booking.promo_code]
      );
      if (promoUpd.rows.length === 0) {
        await client.query("ROLLBACK");
        throw new HttpError(409, "Promo code limit was just reached. Please re-book without promo.");
      }
    }

    const ticketToken = createSignedTicketToken(booking.booking_code);

    await client.query(
      `UPDATE bookings SET status = 'confirmed', ticket_token = $2 WHERE id = $1`,
      [booking.id, ticketToken]
    );

    const successPayload = {
      status: "success",
      payment_id: paymentId,
      booking_id: booking.id,
      booking_code: booking.booking_code,
      ticket_token: ticketToken,
      amount_cents: booking.total_cents,
      seat_ids: seatIds,
      seat_codes: seatRows.rows.map((r) => r.seat_code),
    };

    await client.query(
      `
      UPDATE payments
      SET status = 'success', response_payload = $2::jsonb, updated_at = NOW()
      WHERE id = $1
      `,
      [paymentId, JSON.stringify(successPayload)]
    );

    await recordAudit(
      {
        eventId: booking.event_id,
        entityType: "payment",
        entityId: paymentId,
        action: "payment.succeeded",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: {
          booking_code: booking.booking_code,
          amount_cents: booking.total_cents,
          idempotency_key: idempotencyKey,
        },
      },
      client
    );

    await recordAudit(
      {
        eventId: booking.event_id,
        entityType: "booking",
        entityId: booking.id,
        action: "booking.confirmed",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: {
          booking_code: booking.booking_code,
          seat_codes: seatRows.rows.map((r) => r.seat_code),
        },
      },
      client
    );

    await client.query("COMMIT");

    metrics.increment("paymentsProcessed");
    metrics.increment("bookingsConfirmed");

    sse.broadcast(booking.event_id, "seat_update", {
      event_id: booking.event_id,
      action: "booked",
      seat_ids: seatIds,
      seat_codes: seatRows.rows.map((r) => r.seat_code),
      status: "booked",
      held_by: null,
      hold_id: null,
      hold_expires_at: null,
    });

    return res.json({
      ...successPayload,
      idempotency_key: idempotencyKey,
      request_id: req.requestId,
      replayed: false,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
