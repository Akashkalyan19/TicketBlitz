const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { generateBookingCode } = require("../utils/crypto");
const { computePricing } = require("../services/eventService");
const { recordAudit } = require("../utils/audit");
const metrics = require("../utils/metrics");
const sse = require("../utils/sse");

const router = express.Router();

const BOOKING_TTL_SECONDS = 5 * 60; // 5 min to complete payment once converted

const createBookingSchema = z.object({
  hold_id: z.coerce.number().int().positive(),
  promo_code: z.string().trim().max(32).optional().nullable(),
});

// POST /bookings - Convert an active hold into a pending_payment booking
router.post("/", requireAuth, validateBody(createBookingSchema), async (req, res, next) => {
  const { hold_id, promo_code } = req.validatedBody;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const holdRes = await client.query(
      `
      SELECT id, event_id, user_id, user_email, status, expires_at
      FROM holds
      WHERE id = $1
      FOR UPDATE
      `,
      [hold_id]
    );

    if (holdRes.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new HttpError(404, "Hold not found");
    }

    const hold = holdRes.rows[0];

    if (req.user.role !== "admin") {
      const ownerMismatch =
        hold.user_id !== null
          ? Number(hold.user_id) !== Number(req.user.id)
          : hold.user_email.toLowerCase() !== req.user.email;
      if (ownerMismatch) {
        await client.query("ROLLBACK");
        throw new HttpError(403, "Not authorized to convert this hold");
      }
    }

    if (hold.status !== "active") {
      await client.query("ROLLBACK");
      throw new HttpError(409, `Hold is already ${hold.status}`);
    }

    if (new Date(hold.expires_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      throw new HttpError(409, "Hold has expired");
    }

    const seatsRes = await client.query(
      `
      SELECT s.id, s.seat_number, s.seat_code, s.row_label, s.col_number, s.tier, s.price_cents, s.status
      FROM seat_holds sh
      JOIN seats s ON sh.seat_id = s.id
      WHERE sh.hold_id = $1
      ORDER BY s.id ASC
      FOR UPDATE OF s
      `,
      [hold_id]
    );

    if (seatsRes.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new HttpError(409, "No seats associated with this hold");
    }

    const notHeld = seatsRes.rows.filter((s) => s.status !== "held");
    if (notHeld.length > 0) {
      await client.query("ROLLBACK");
      throw new HttpError(409, "One or more seats are no longer held");
    }

    const subtotalCents = seatsRes.rows.reduce((sum, s) => sum + s.price_cents, 0);

    // Optional server-validated promo code (usage is incremented atomically on payment confirmation)
    let promo = null;
    if (promo_code && promo_code.trim()) {
      const promoRes = await client.query(
        `
        SELECT id, code, discount_type, discount_value, min_subtotal_cents, max_uses, uses_count, active, expires_at
        FROM promo_codes
        WHERE UPPER(code) = UPPER($1)
        `,
        [promo_code.trim()]
      );
      if (promoRes.rows.length === 0 || !promoRes.rows[0].active) {
        await client.query("ROLLBACK");
        throw new HttpError(400, "Promo code is invalid or inactive");
      }
      const p = promoRes.rows[0];
      if (p.expires_at && new Date(p.expires_at).getTime() <= Date.now()) {
        await client.query("ROLLBACK");
        throw new HttpError(400, "Promo code has expired");
      }
      if (p.max_uses !== null && p.uses_count >= p.max_uses) {
        await client.query("ROLLBACK");
        throw new HttpError(400, "Promo code redemption limit reached");
      }
      if (subtotalCents < p.min_subtotal_cents) {
        await client.query("ROLLBACK");
        throw new HttpError(
          400,
          `Promo code requires a minimum subtotal of $${(p.min_subtotal_cents / 100).toFixed(2)}`
        );
      }
      promo = p;
    }

    const pricing = computePricing(subtotalCents, promo);

    // Retry booking code generation on the ultra-rare 23505 collision
    let booking = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateBookingCode();
      try {
        const bookingRes = await client.query(
          `
          INSERT INTO bookings (
            booking_code, event_id, hold_id, user_id, user_email, status,
            subtotal_cents, fee_cents, discount_cents, total_cents, promo_code, expires_at
          )
          VALUES ($1, $2, $3, $4, $5, 'pending_payment', $6, $7, $8, $9, $10, NOW() + ($11 * INTERVAL '1 second'))
          RETURNING id, booking_code, status, subtotal_cents, fee_cents, discount_cents, total_cents, promo_code, expires_at, created_at
          `,
          [
            code,
            hold.event_id,
            hold.id,
            hold.user_id || req.user.id,
            hold.user_email,
            pricing.subtotal_cents,
            pricing.fee_cents,
            pricing.discount_cents,
            pricing.total_cents,
            pricing.promo_code,
            BOOKING_TTL_SECONDS,
          ]
        );
        booking = bookingRes.rows[0];
        break;
      } catch (err) {
        if (err.code !== "23505" || attempt === 2) throw err;
      }
    }

    const seatIds = seatsRes.rows.map((s) => s.id);
    const bsValues = [];
    const bsParams = [booking.id];
    for (const s of seatsRes.rows) {
      bsParams.push(s.id, s.price_cents);
      bsValues.push(`($1, $${bsParams.length - 1}, $${bsParams.length})`);
    }

    await client.query(
      `INSERT INTO booking_seats (booking_id, seat_id, price_cents) VALUES ${bsValues.join(", ")}`,
      bsParams
    );

    await client.query(
      `UPDATE seats SET status = 'pending_payment' WHERE id = ANY($1::int[])`,
      [seatIds]
    );
    await client.query(`UPDATE holds SET status = 'converted' WHERE id = $1`, [hold_id]);
    await client.query(`DELETE FROM seat_holds WHERE hold_id = $1`, [hold_id]);

    await recordAudit(
      {
        eventId: hold.event_id,
        entityType: "booking",
        entityId: booking.id,
        action: "booking.created",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: {
          booking_code: booking.booking_code,
          seat_codes: seatsRes.rows.map((s) => s.seat_code),
          total_cents: booking.total_cents,
          promo_code: booking.promo_code,
        },
      },
      client
    );

    await client.query("COMMIT");

    metrics.increment("bookingsCreated");

    sse.broadcast(hold.event_id, "seat_update", {
      event_id: hold.event_id,
      action: "pending_payment",
      seat_ids: seatIds,
      seat_codes: seatsRes.rows.map((s) => s.seat_code),
      status: "pending_payment",
      held_by: hold.user_email,
      hold_id: null,
      hold_expires_at: null,
    });

    res.status(201).json({
      booking_id: booking.id,
      booking_code: booking.booking_code,
      event_id: hold.event_id,
      user_email: hold.user_email,
      status: booking.status,
      subtotal_cents: booking.subtotal_cents,
      fee_cents: booking.fee_cents,
      discount_cents: booking.discount_cents,
      total_cents: booking.total_cents,
      promo_code: booking.promo_code,
      expires_at: booking.expires_at,
      seats: seatsRes.rows,
      created_at: booking.created_at,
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

// GET /bookings - Fetch bookings for signed-in user (admin may filter by ?email=)
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const filterEmail =
      req.user.role === "admin" && req.query.email
        ? req.query.email.trim().toLowerCase()
        : req.user.email;

    const result = await pool.query(
      `
      SELECT
        b.id AS booking_id,
        b.booking_code,
        b.event_id,
        b.user_email,
        b.status,
        b.subtotal_cents,
        b.fee_cents,
        b.discount_cents,
        b.total_cents,
        b.promo_code,
        b.ticket_token,
        b.checked_in_at,
        b.refunded_at,
        b.expires_at,
        b.created_at,
        e.title AS event_title,
        e.venue AS event_venue,
        e.city AS event_city,
        e.category AS event_category,
        e.event_date,
        COALESCE(
          JSON_AGG(
            JSON_BUILD_OBJECT(
              'id', s.id,
              'seat_code', s.seat_code,
              'row_label', s.row_label,
              'col_number', s.col_number,
              'tier', s.tier,
              'price_cents', bs.price_cents
            )
            ORDER BY s.seat_number
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'::json
        ) AS seats,
        (
          SELECT p.idempotency_key
          FROM payments p
          WHERE p.booking_id = b.id AND p.status = 'success' AND p.kind = 'charge'
          ORDER BY p.created_at DESC
          LIMIT 1
        ) AS payment_idempotency_key
      FROM bookings b
      JOIN events e ON b.event_id = e.id
      LEFT JOIN booking_seats bs ON b.id = bs.booking_id
      LEFT JOIN seats s ON bs.seat_id = s.id
      WHERE LOWER(b.user_email) = $1
      GROUP BY b.id, e.id
      ORDER BY b.created_at DESC
      `,
      [filterEmail]
    );

    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// DELETE /bookings/:id - Cancel a pending_payment booking and free its seats
router.delete("/:id", requireAuth, async (req, res, next) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    return next(new HttpError(400, "Invalid booking id"));
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const bookingRes = await client.query(
      `SELECT id, booking_code, event_id, user_id, user_email, status FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId]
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
      throw new HttpError(403, "Not authorized to cancel this booking");
    }

    if (booking.status !== "pending_payment") {
      await client.query("ROLLBACK");
      throw new HttpError(
        409,
        `Cannot cancel booking in status '${booking.status}'`
      );
    }

    const seatRows = await client.query(
      `SELECT bs.seat_id, s.seat_code FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id WHERE bs.booking_id = $1 ORDER BY bs.seat_id ASC`,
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

    await client.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [
      bookingId,
    ]);

    await recordAudit(
      {
        eventId: booking.event_id,
        entityType: "booking",
        entityId: bookingId,
        action: "booking.cancelled",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: { booking_code: booking.booking_code, seat_ids: seatIds },
      },
      client
    );

    await client.query("COMMIT");

    sse.broadcast(booking.event_id, "seat_update", {
      event_id: booking.event_id,
      action: "cancelled",
      seat_ids: seatIds,
      seat_codes: seatRows.rows.map((r) => r.seat_code),
      status: "available",
      held_by: null,
      hold_id: null,
      hold_expires_at: null,
    });

    res.json({ booking_id: bookingId, status: "cancelled", released_seat_ids: seatIds });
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

// POST /bookings/:id/refund - Refund a confirmed, unchecked-in booking & release its seats
router.post("/:id/refund", requireAuth, async (req, res, next) => {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    return next(new HttpError(400, "Invalid booking id"));
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const bookingRes = await client.query(
      `
      SELECT id, booking_code, event_id, user_email, status, total_cents, checked_in_at
      FROM bookings
      WHERE id = $1
      FOR UPDATE
      `,
      [bookingId]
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
      throw new HttpError(403, "Not authorized to refund this booking");
    }

    if (booking.status !== "confirmed") {
      await client.query("ROLLBACK");
      throw new HttpError(
        409,
        `Only confirmed bookings can be refunded (current status: '${booking.status}')`
      );
    }

    if (booking.checked_in_at) {
      await client.query("ROLLBACK");
      throw new HttpError(409, "Cannot refund a ticket that has already been checked in");
    }

    const seatRows = await client.query(
      `SELECT bs.seat_id, s.seat_code FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id WHERE bs.booking_id = $1 ORDER BY bs.seat_id ASC`,
      [bookingId]
    );
    const seatIds = seatRows.rows.map((r) => r.seat_id);

    if (seatIds.length > 0) {
      await client.query(
        `SELECT id FROM seats WHERE id = ANY($1::int[]) ORDER BY id ASC FOR UPDATE`,
        [seatIds]
      );
      await client.query(
        `UPDATE seats SET status = 'available' WHERE id = ANY($1::int[]) AND status = 'booked'`,
        [seatIds]
      );
    }

    const refundKey = `refund-booking-${bookingId}`;
    const refundPayload = {
      status: "refunded",
      kind: "refund",
      booking_id: bookingId,
      booking_code: booking.booking_code,
      amount_cents: booking.total_cents,
      released_seat_ids: seatIds,
    };

    await client.query(
      `
      INSERT INTO payments (booking_id, idempotency_key, amount_cents, status, kind, response_payload)
      VALUES ($1, $2, $3, 'refunded', 'refund', $4::jsonb)
      ON CONFLICT (idempotency_key) DO NOTHING
      `,
      [bookingId, refundKey, booking.total_cents, JSON.stringify(refundPayload)]
    );

    await client.query(
      `UPDATE bookings SET status = 'refunded', refunded_at = NOW() WHERE id = $1`,
      [bookingId]
    );

    // Notify waiting waitlist entries (status marker) when seats open up
    const waitlistNotified = await client.query(
      `
      UPDATE waitlist_entries
      SET status = 'notified'
      WHERE id IN (
        SELECT id FROM waitlist_entries
        WHERE event_id = $1 AND status = 'waiting'
        ORDER BY created_at ASC
        LIMIT 3
      )
      RETURNING id
      `,
      [booking.event_id]
    );

    await recordAudit(
      {
        eventId: booking.event_id,
        entityType: "booking",
        entityId: bookingId,
        action: "booking.refunded",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: {
          booking_code: booking.booking_code,
          amount_cents: booking.total_cents,
          seat_ids: seatIds,
          waitlist_notified: waitlistNotified.rows.length,
        },
      },
      client
    );

    await client.query("COMMIT");

    metrics.increment("bookingsRefunded");

    sse.broadcast(booking.event_id, "seat_update", {
      event_id: booking.event_id,
      action: "refunded",
      seat_ids: seatIds,
      seat_codes: seatRows.rows.map((r) => r.seat_code),
      status: "available",
      held_by: null,
      hold_id: null,
      hold_expires_at: null,
    });

    res.json(refundPayload);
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
