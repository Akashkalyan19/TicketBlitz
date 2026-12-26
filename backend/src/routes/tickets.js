const express = require("express");
const pool = require("../db/pool");
const { HttpError } = require("../middleware/validate");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { verifySignedTicketToken } = require("../utils/crypto");
const { recordAudit } = require("../utils/audit");
const metrics = require("../utils/metrics");

const router = express.Router();

// GET /tickets/verify/:token - Public cryptographic QR pass verification (no PII exposed)
router.get("/verify/:token", async (req, res, next) => {
  try {
    const token = req.params.token?.trim();
    if (!token) {
      throw new HttpError(400, "Ticket token required");
    }

    const hmac = verifySignedTicketToken(token);
    if (!hmac.valid) {
      return res.status(400).json({
        valid: false,
        signature_valid: false,
        reason: "Invalid or tampered ticket signature",
      });
    }

    const result = await pool.query(
      `
      SELECT
        b.id AS booking_id,
        b.booking_code,
        b.status,
        b.checked_in_at,
        b.refunded_at,
        b.event_id,
        e.title AS event_title,
        e.venue AS event_venue,
        e.city AS event_city,
        e.event_date,
        e.category AS event_category,
        COALESCE(
          JSON_AGG(
            JSON_BUILD_OBJECT('seat_code', s.seat_code, 'tier', s.tier, 'row_label', s.row_label, 'col_number', s.col_number)
            ORDER BY s.seat_number
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'::json
        ) AS seats
      FROM bookings b
      JOIN events e ON b.event_id = e.id
      LEFT JOIN booking_seats bs ON b.id = bs.booking_id
      LEFT JOIN seats s ON bs.seat_id = s.id
      WHERE b.ticket_token = $1
      GROUP BY b.id, e.id
      `,
      [token]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        valid: false,
        signature_valid: true,
        reason: "Ticket record not found",
      });
    }

    const ticket = result.rows[0];
    const isAdmissible = ticket.status === "confirmed" && !ticket.checked_in_at;

    res.json({
      valid: isAdmissible,
      signature_valid: true,
      already_checked_in: Boolean(ticket.checked_in_at),
      reason: isAdmissible
        ? "Authentic pass ready for entry"
        : ticket.checked_in_at
        ? `Already scanned at ${new Date(ticket.checked_in_at).toISOString()}`
        : `Pass status is '${ticket.status}'`,
      ticket,
    });
  } catch (err) {
    next(err);
  }
});

// POST /tickets/:token/check-in - Organizer gate scan (prevents double-entry under concurrency)
router.post("/:token/check-in", requireAuth, requireAdmin, async (req, res, next) => {
  const token = req.params.token?.trim();
  const hmac = verifySignedTicketToken(token);
  if (!hmac.valid) {
    return next(new HttpError(400, "Invalid or tampered ticket signature"));
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const bookingRes = await client.query(
      `
      SELECT id, booking_code, event_id, status, checked_in_at
      FROM bookings
      WHERE ticket_token = $1
      FOR UPDATE
      `,
      [token]
    );

    if (bookingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new HttpError(404, "Ticket not found");
    }

    const booking = bookingRes.rows[0];
    if (booking.status !== "confirmed") {
      await client.query("ROLLBACK");
      throw new HttpError(409, `Cannot check in ticket with status '${booking.status}'`);
    }

    if (booking.checked_in_at) {
      await client.query("ROLLBACK");
      throw new HttpError(
        409,
        `Ticket ${booking.booking_code} was already checked in at ${new Date(booking.checked_in_at).toISOString()}`
      );
    }

    const upd = await client.query(
      `
      UPDATE bookings
      SET checked_in_at = NOW(), checked_in_by = $2
      WHERE id = $1
      RETURNING checked_in_at
      `,
      [booking.id, req.user.id]
    );

    await recordAudit(
      {
        eventId: booking.event_id,
        entityType: "ticket",
        entityId: booking.id,
        action: "ticket.checked_in",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: { booking_code: booking.booking_code },
      },
      client
    );

    await client.query("COMMIT");
    metrics.increment("ticketsCheckedIn");

    res.json({
      checked_in: true,
      booking_code: booking.booking_code,
      checked_in_at: upd.rows[0].checked_in_at,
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
