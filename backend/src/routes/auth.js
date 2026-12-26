const express = require("express");
const { z } = require("zod");
const pool = require("../db/pool");
const { validateBody, HttpError } = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { hashPassword, verifyPassword, signAuthToken } = require("../utils/crypto");
const { recordAudit } = require("../utils/audit");

const router = express.Router();

const registerSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  full_name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  password: z.string().min(1, "Password required"),
});

const demoSchema = z.object({
  role: z.enum(["user", "admin"]).default("user"),
});

const DEMO_ACCOUNTS = {
  user: {
    email: "buyer@ticketblitz.dev",
    full_name: "Alex Rivera (Demo Buyer)",
    role: "user",
  },
  admin: {
    email: "organizer@ticketblitz.dev",
    full_name: "Maya Chen (Demo Organizer)",
    role: "admin",
  },
};

function sanitizeUser(u) {
  return {
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    role: u.role,
    created_at: u.created_at,
  };
}

// POST /auth/register
router.post("/register", validateBody(registerSchema), async (req, res, next) => {
  try {
    const { email, full_name, password } = req.validatedBody;
    const normalizedEmail = email.toLowerCase();

    const existing = await pool.query(
      `SELECT id FROM users WHERE LOWER(email) = $1`,
      [normalizedEmail]
    );
    if (existing.rows.length > 0) {
      throw new HttpError(409, "An account with this email already exists");
    }

    const passwordHash = hashPassword(password);
    const result = await pool.query(
      `
      INSERT INTO users (email, full_name, password_hash, role)
      VALUES ($1, $2, $3, 'user')
      RETURNING id, email, full_name, role, created_at
      `,
      [normalizedEmail, full_name, passwordHash]
    );

    const user = result.rows[0];
    const token = signAuthToken(user);

    await recordAudit({
      entityType: "user",
      entityId: user.id,
      action: "user.registered",
      actorEmail: user.email,
      requestId: req.requestId,
      metadata: { role: user.role },
    });

    res.status(201).json({ token, user: sanitizeUser(user) });
  } catch (err) {
    if (err.code === "23505") {
      return next(new HttpError(409, "An account with this email already exists"));
    }
    next(err);
  }
});

// POST /auth/login
router.post("/login", validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.validatedBody;
    const normalizedEmail = email.toLowerCase();

    const result = await pool.query(
      `SELECT id, email, full_name, password_hash, role, created_at FROM users WHERE LOWER(email) = $1`,
      [normalizedEmail]
    );

    if (result.rows.length === 0) {
      throw new HttpError(401, "Invalid email or password");
    }

    const user = result.rows[0];
    if (!verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, "Invalid email or password");
    }

    const token = signAuthToken(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

// POST /auth/demo - One-click recruiter demo login (gated by DEMO_MODE env flag)
router.post("/demo", validateBody(demoSchema), async (req, res, next) => {
  try {
    if (process.env.DEMO_MODE === "false") {
      throw new HttpError(403, "Demo login is disabled in this environment");
    }

    const { role } = req.validatedBody;
    const account = DEMO_ACCOUNTS[role];

    const result = await pool.query(
      `SELECT id, email, full_name, role, created_at FROM users WHERE LOWER(email) = $1`,
      [account.email]
    );

    let user = result.rows[0];
    if (!user) {
      const dummyHash = hashPassword(
        role === "admin" ? "Organizer123!" : "TicketBlitz123!"
      );
      const inserted = await pool.query(
        `
        INSERT INTO users (email, full_name, password_hash, role)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
        RETURNING id, email, full_name, role, created_at
        `,
        [account.email, account.full_name, dummyHash, account.role]
      );
      user = inserted.rows[0];
    }

    const token = signAuthToken(user);
    res.json({ token, user: sanitizeUser(user), demo: true });
  } catch (err) {
    next(err);
  }
});

// GET /auth/me
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, email, full_name, role, created_at FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (result.rows.length === 0) {
      throw new HttpError(404, "User not found");
    }
    res.json({ user: sanitizeUser(result.rows[0]) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
