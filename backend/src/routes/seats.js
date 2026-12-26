const express = require("express");
const pool = require("../db/pool");
const { HttpError } = require("../middleware/validate");
const { optionalAuth } = require("../middleware/auth");

const router = express.Router();

function maskEmail(email) {
  if (!email || !email.includes("@")) return null;
  const [name, domain] = email.split("@");
  return `${name[0] || "*"}***@${domain}`;
}

// GET /seats?event_id=X - Get all seats with privacy-safe hold ownership metadata
router.get("/", optionalAuth, async (req, res, next) => {
  try {
    const eventId = Number(req.query.event_id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      throw new HttpError(400, "Valid event_id query parameter required");
    }

    const result = await pool.query(
      `
      SELECT
        s.id,
        s.event_id,
        s.seat_number,
        s.row_label,
        s.col_number,
        s.seat_code,
        s.tier,
        s.price_cents,
        s.status,
        h.id AS hold_id,
        h.user_email AS held_by_raw,
        h.expires_at AS hold_expires_at
      FROM seats s
      LEFT JOIN seat_holds sh ON s.id = sh.seat_id
      LEFT JOIN holds h
        ON sh.hold_id = h.id
        AND h.status = 'active'
        AND h.expires_at > NOW()
      WHERE s.event_id = $1
      ORDER BY s.seat_number ASC
      `,
      [eventId]
    );

    const viewerEmail = req.user?.email || null;
    const isAdmin = req.user?.role === "admin";

    const seats = result.rows.map((row) => {
      const isMine =
        Boolean(viewerEmail) &&
        Boolean(row.held_by_raw) &&
        row.held_by_raw.toLowerCase() === viewerEmail;
      const isExpiredGhost = row.status === "held" && !row.hold_id;

      return {
        id: row.id,
        event_id: row.event_id,
        seat_number: row.seat_number,
        row_label: row.row_label,
        col_number: row.col_number,
        seat_code: row.seat_code,
        tier: row.tier,
        price_cents: row.price_cents,
        // Surface expired ghost holds as available so UI matches lazy-expiry semantics
        status: isExpiredGhost ? "available" : row.status,
        hold_id: isMine || isAdmin ? row.hold_id : null,
        held_by: isMine || isAdmin ? row.held_by_raw : maskEmail(row.held_by_raw),
        held_by_me: isMine,
        hold_expires_at: row.hold_expires_at,
      };
    });

    res.json(seats);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
