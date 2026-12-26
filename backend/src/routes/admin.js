const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { createEventWithSeats } = require("../services/eventService");
const { cleanupExpiredHolds } = require("../jobs/cleanupHolds");
const { recoverStuckPayments } = require("../jobs/recoverPayments");
const { recordAudit } = require("../utils/audit");

const router = express.Router();

// Protect all /admin routes
router.use(requireAuth, requireAdmin);

const createEventSchema = z.object({
  title: z.string().trim().min(3).max(120),
  category: z.enum(["Concert", "Conference", "Cinema", "Sports"]),
  venue: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(500),
  event_date: z.string().refine((v) => !Number.isNaN(Date.parse(v)), {
    message: "Valid ISO date required",
  }),
  rows_count: z.coerce.number().int().min(3).max(15).default(10),
  cols_count: z.coerce.number().int().min(4).max(14).default(10),
  base_price_cents: z.coerce.number().int().min(500).max(500000),
  poster_theme: z.string().trim().max(32).optional(),
});

const createPromoSchema = z.object({
  code: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/),
  discount_type: z.enum(["percent", "fixed"]),
  discount_value: z.coerce.number().int().positive(),
  min_subtotal_cents: z.coerce.number().int().min(0).default(0),
  max_uses: z.coerce.number().int().positive().nullable().optional(),
});

// GET /admin/analytics - Revenue, occupancy, funnel & tier breakdown
router.get("/analytics", async (req, res, next) => {
  try {
    const [summaryRes, tierRes, eventRes, funnelRes, recentAuditRes] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT COALESCE(SUM(amount_cents), 0)::bigint FROM payments WHERE kind = 'charge' AND status = 'success') AS gross_revenue_cents,
          (SELECT COALESCE(SUM(amount_cents), 0)::bigint FROM payments WHERE kind = 'refund') AS refunded_cents,
          (SELECT COUNT(*)::int FROM bookings WHERE status = 'confirmed') AS confirmed_bookings,
          (SELECT COUNT(*)::int FROM bookings WHERE checked_in_at IS NOT NULL) AS checked_in_tickets,
          (SELECT COUNT(*)::int FROM bookings WHERE status = 'refunded') AS refunded_bookings,
          (SELECT COUNT(*)::int FROM seats) AS total_seats,
          (SELECT COUNT(*)::int FROM seats WHERE status = 'booked') AS booked_seats,
          (SELECT COUNT(*)::int FROM seats WHERE status = 'held') AS held_seats,
          (SELECT COUNT(*)::int FROM seats WHERE status = 'pending_payment') AS pending_payment_seats,
          (SELECT COUNT(*)::int FROM waitlist_entries WHERE status IN ('waiting', 'notified')) AS waitlist_total
      `),
      pool.query(`
        SELECT
          s.tier,
          COUNT(*)::int AS total_seats,
          COUNT(CASE WHEN s.status = 'booked' THEN 1 END)::int AS booked_seats,
          COALESCE(SUM(CASE WHEN s.status = 'booked' THEN s.price_cents ELSE 0 END), 0)::bigint AS revenue_cents
        FROM seats s
        GROUP BY s.tier
        ORDER BY
          CASE s.tier WHEN 'VIP' THEN 1 WHEN 'Premium' THEN 2 ELSE 3 END
      `),
      pool.query(`
        SELECT
          e.id,
          e.title,
          e.category,
          e.city,
          COUNT(s.id)::int AS total_seats,
          COUNT(CASE WHEN s.status = 'booked' THEN 1 END)::int AS booked_seats,
          COUNT(CASE WHEN s.status = 'available' THEN 1 END)::int AS available_seats,
          COALESCE(SUM(CASE WHEN s.status = 'booked' THEN s.price_cents ELSE 0 END), 0)::bigint AS revenue_cents
        FROM events e
        LEFT JOIN seats s ON s.event_id = e.id
        GROUP BY e.id
        ORDER BY revenue_cents DESC, e.event_date ASC
      `),
      pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM holds) AS holds_total,
          (SELECT COUNT(*)::int FROM holds WHERE status = 'converted') AS holds_converted,
          (SELECT COUNT(*)::int FROM holds WHERE status = 'expired') AS holds_expired,
          (SELECT COUNT(*)::int FROM bookings) AS bookings_total,
          (SELECT COUNT(*)::int FROM bookings WHERE status = 'confirmed') AS bookings_confirmed
      `),
      pool.query(`
        SELECT id, event_id, entity_type, entity_id, action, actor_email, request_id, metadata, created_at
        FROM audit_events
        ORDER BY created_at DESC
        LIMIT 25
      `),
    ]);

    const s = summaryRes.rows[0];
    res.json({
      summary: {
        gross_revenue_cents: Number(s.gross_revenue_cents),
        refunded_cents: Number(s.refunded_cents),
        net_revenue_cents: Number(s.gross_revenue_cents) - Number(s.refunded_cents),
        confirmed_bookings: s.confirmed_bookings,
        checked_in_tickets: s.checked_in_tickets,
        refunded_bookings: s.refunded_bookings,
        total_seats: s.total_seats,
        booked_seats: s.booked_seats,
        held_seats: s.held_seats,
        pending_payment_seats: s.pending_payment_seats,
        occupancy_pct:
          s.total_seats > 0
            ? Number(((s.booked_seats / s.total_seats) * 100).toFixed(1))
            : 0,
        waitlist_total: s.waitlist_total,
      },
      revenue_by_tier: tierRes.rows.map((r) => ({
        ...r,
        revenue_cents: Number(r.revenue_cents),
      })),
      revenue_by_event: eventRes.rows.map((r) => ({
        ...r,
        revenue_cents: Number(r.revenue_cents),
        occupancy_pct:
          r.total_seats > 0
            ? Number(((r.booked_seats / r.total_seats) * 100).toFixed(1))
            : 0,
      })),
      funnel: funnelRes.rows[0],
      recent_audit: recentAuditRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

// POST /admin/events - Create new event & auto-generate tiered seat grid
router.post("/events", validateBody(createEventSchema), async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { event, seatsCreated } = await createEventWithSeats(client, req.validatedBody, 0);

    await recordAudit(
      {
        eventId: event.id,
        entityType: "event",
        entityId: event.id,
        action: "event.created",
        actorEmail: req.user.email,
        requestId: req.requestId,
        metadata: { title: event.title, seats_created: seatsCreated },
      },
      client
    );

    await client.query("COMMIT");
    res.status(201).json({ event, seats_created: seatsCreated });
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

// GET /admin/audit - Filterable immutable audit log
router.get("/audit", async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const entityType = req.query.entity_type?.trim();
    const params = [];
    let where = "";

    if (entityType && entityType !== "all") {
      params.push(entityType);
      where = `WHERE entity_type = $${params.length}`;
    }

    params.push(limit);
    const result = await pool.query(
      `
      SELECT id, event_id, entity_type, entity_id, action, actor_email, request_id, metadata, created_at
      FROM audit_events
      ${where}
      ORDER BY created_at DESC
      LIMIT $${params.length}
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// GET /admin/promos
router.get("/promos", async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT id, code, discount_type, discount_value, min_subtotal_cents, max_uses, uses_count, active, expires_at, created_at
      FROM promo_codes
      ORDER BY created_at DESC
    `);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// POST /admin/promos
router.post("/promos", validateBody(createPromoSchema), async (req, res, next) => {
  try {
    const { code, discount_type, discount_value, min_subtotal_cents, max_uses } =
      req.validatedBody;
    if (discount_type === "percent" && discount_value > 90) {
      throw new HttpError(400, "Percentage discount cannot exceed 90%");
    }

    const result = await pool.query(
      `
      INSERT INTO promo_codes (code, discount_type, discount_value, min_subtotal_cents, max_uses)
      VALUES (UPPER($1), $2, $3, $4, $5)
      RETURNING id, code, discount_type, discount_value, min_subtotal_cents, max_uses, uses_count, active, created_at
      `,
      [code, discount_type, discount_value, min_subtotal_cents, max_uses ?? null]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return next(new HttpError(409, "Promo code already exists"));
    }
    next(err);
  }
});

// POST /admin/cleanup - Trigger background workers immediately
router.post("/cleanup", async (req, res, next) => {
  try {
    await Promise.all([cleanupExpiredHolds(), recoverStuckPayments()]);
    res.json({ ok: true, executed_at: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
