const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { recordAudit } = require("../utils/audit");

const router = express.Router();

const joinSchema = z.object({
  event_id: z.coerce.number().int().positive(),
  desired_qty: z.coerce.number().int().min(1).max(6).default(1),
});

// POST /waitlist - Join event waitlist
router.post("/", requireAuth, validateBody(joinSchema), async (req, res, next) => {
  try {
    const { event_id, desired_qty } = req.validatedBody;

    const eventCheck = await pool.query(`SELECT id, title FROM events WHERE id = $1`, [
      event_id,
    ]);
    if (eventCheck.rows.length === 0) {
      throw new HttpError(404, "Event not found");
    }

    const result = await pool.query(
      `
      INSERT INTO waitlist_entries (event_id, user_id, user_email, desired_qty, status)
      VALUES ($1, $2, $3, $4, 'waiting')
      ON CONFLICT (event_id, user_email)
      DO UPDATE SET desired_qty = EXCLUDED.desired_qty, status = 'waiting'
      RETURNING id, event_id, user_email, desired_qty, status, created_at
      `,
      [event_id, req.user.id, req.user.email, desired_qty]
    );

    await recordAudit({
      eventId: event_id,
      entityType: "waitlist",
      entityId: result.rows[0].id,
      action: "waitlist.joined",
      actorEmail: req.user.email,
      requestId: req.requestId,
      metadata: { desired_qty },
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

// GET /waitlist/mine
router.get("/mine", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `
      SELECT
        w.id,
        w.event_id,
        w.desired_qty,
        w.status,
        w.created_at,
        e.title AS event_title,
        e.venue AS event_venue,
        e.city AS event_city,
        e.event_date
      FROM waitlist_entries w
      JOIN events e ON e.id = w.event_id
      WHERE LOWER(w.user_email) = $1
      ORDER BY w.created_at DESC
      `,
      [req.user.email]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// DELETE /waitlist/:id
router.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      throw new HttpError(400, "Invalid waitlist id");
    }

    const result = await pool.query(
      `
      DELETE FROM waitlist_entries
      WHERE id = $1 AND (LOWER(user_email) = $2 OR $3 = 'admin')
      RETURNING id
      `,
      [entryId, req.user.email, req.user.role]
    );

    if (result.rows.length === 0) {
      throw new HttpError(404, "Waitlist entry not found");
    }

    res.json({ deleted: true, id: entryId });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
