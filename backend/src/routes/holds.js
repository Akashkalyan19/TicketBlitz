const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { createHold, releaseHold } = require("../services/holdService");

const router = express.Router();

const createHoldSchema = z
  .object({
    seat_id: z.coerce.number().int().positive().optional(),
    seat_ids: z.array(z.coerce.number().int().positive()).min(1).max(6).optional(),
  })
  .refine(
    (data) => data.seat_id !== undefined || (data.seat_ids && data.seat_ids.length > 0),
    { message: "Provide seat_id or seat_ids" }
  );

// POST /holds - Hold 1..6 seats atomically for authenticated user
router.post("/", requireAuth, validateBody(createHoldSchema), async (req, res, next) => {
  try {
    const { seat_id, seat_ids } = req.validatedBody;
    const ids = seat_ids && seat_ids.length > 0 ? seat_ids : [seat_id];

    const hold = await createHold({
      seatIds: ids,
      userEmail: req.user.email,
      userId: req.user.id,
      requestId: req.requestId,
    });

    res.status(201).json(hold);
  } catch (err) {
    next(err);
  }
});

// GET /holds - Fetch active holds for the signed-in user (admin may pass ?email=...)
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const targetEmail =
      req.user.role === "admin" && req.query.email
        ? req.query.email.trim().toLowerCase()
        : req.user.email;
    const eventId = req.query.event_id ? Number(req.query.event_id) : null;

    const params = [targetEmail];
    let eventFilter = "";
    if (eventId && Number.isInteger(eventId) && eventId > 0) {
      params.push(eventId);
      eventFilter = `AND h.event_id = $${params.length}`;
    }

    const result = await pool.query(
      `
      SELECT
        h.id AS hold_id,
        h.event_id,
        h.user_email,
        h.expires_at,
        h.created_at,
        COALESCE(SUM(s.price_cents), 0)::int AS total_cents,
        JSON_AGG(
          JSON_BUILD_OBJECT(
            'id', s.id,
            'seat_number', s.seat_number,
            'seat_code', s.seat_code,
            'row_label', s.row_label,
            'col_number', s.col_number,
            'tier', s.tier,
            'price_cents', s.price_cents,
            'status', s.status
          )
          ORDER BY s.seat_number
        ) AS seats
      FROM holds h
      JOIN seat_holds sh ON h.id = sh.hold_id
      JOIN seats s ON sh.seat_id = s.id
      WHERE LOWER(h.user_email) = $1
        AND h.status = 'active'
        AND h.expires_at > NOW()
        ${eventFilter}
      GROUP BY h.id
      ORDER BY h.created_at DESC
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// DELETE /holds/:id - Explicitly release an active hold (enforces ownership)
router.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    const holdId = Number(req.params.id);
    if (!Number.isInteger(holdId) || holdId <= 0) {
      throw new HttpError(400, "Invalid hold id");
    }

    const result = await releaseHold({
      holdId,
      userEmail: req.user.email,
      userId: req.user.id,
      isAdmin: req.user.role === "admin",
      requestId: req.requestId,
      reason: "released",
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
