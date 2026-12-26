const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { computePricing } = require("../services/eventService");

const router = express.Router();

const validatePromoSchema = z.object({
  code: z.string().trim().min(1).max(32),
  subtotal_cents: z.coerce.number().int().positive(),
});

// POST /promos/validate - Preview discount + fee breakdown before booking creation
router.post("/validate", validateBody(validatePromoSchema), async (req, res, next) => {
  try {
    const { code, subtotal_cents } = req.validatedBody;
    const result = await pool.query(
      `
      SELECT id, code, discount_type, discount_value, min_subtotal_cents, max_uses, uses_count, active, expires_at
      FROM promo_codes
      WHERE UPPER(code) = UPPER($1)
      `,
      [code]
    );

    if (result.rows.length === 0 || !result.rows[0].active) {
      throw new HttpError(404, "Promo code not found or inactive");
    }

    const promo = result.rows[0];
    if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
      throw new HttpError(400, "Promo code has expired");
    }
    if (promo.max_uses !== null && promo.uses_count >= promo.max_uses) {
      throw new HttpError(400, "Promo code redemption limit reached");
    }
    if (subtotal_cents < promo.min_subtotal_cents) {
      throw new HttpError(
        400,
        `Minimum order subtotal of $${(promo.min_subtotal_cents / 100).toFixed(2)} required`
      );
    }

    res.json({
      valid: true,
      code: promo.code,
      discount_type: promo.discount_type,
      discount_value: promo.discount_value,
      pricing: computePricing(subtotal_cents, promo),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
