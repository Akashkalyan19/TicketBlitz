const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const isProd = process.env.NODE_ENV === "production";

function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
    return process.env.JWT_SECRET;
  }
  if (isProd) {
    throw new Error("JWT_SECRET must be set (>= 16 chars) in production");
  }
  return "ticketblitz-dev-jwt-secret-change-in-production";
}

function getTicketSecret() {
  if (process.env.TICKET_SIGNING_SECRET && process.env.TICKET_SIGNING_SECRET.length >= 16) {
    return process.env.TICKET_SIGNING_SECRET;
  }
  return `${getJwtSecret()}:ticket-hmac`;
}

// Password hashing via Node built-in scrypt (zero native module compilation issues)
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith("scrypt:")) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, salt, originalHex] = parts;
  const candidate = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (candidate.length !== original.length) return false;
  return crypto.timingSafeEqual(candidate, original);
}

// JWT helpers
function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.full_name,
      role: user.role,
    },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || "24h" }
  );
}

function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret());
}

// Canonical request SHA-256 hash for idempotency payload mismatch detection
function hashRequestPayload(payload) {
  const canonical = JSON.stringify(
    Object.keys(payload || {})
      .sort()
      .reduce((acc, k) => {
        acc[k] = payload[k];
        return acc;
      }, {})
  );
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

// Signed QR ticket token: <bookingCode>.<nonce>.<hmac16>
function createSignedTicketToken(bookingCode) {
  const nonce = crypto.randomBytes(6).toString("hex");
  const payload = `${bookingCode}.${nonce}`;
  const sig = crypto
    .createHmac("sha256", getTicketSecret())
    .update(payload)
    .digest("hex")
    .slice(0, 20);
  return `${payload}.${sig}`;
}

function verifySignedTicketToken(token) {
  if (!token || typeof token !== "string") return { valid: false };
  const parts = token.split(".");
  if (parts.length !== 3) return { valid: false };
  const [bookingCode, nonce, providedSig] = parts;
  const payload = `${bookingCode}.${nonce}`;
  const expectedSig = crypto
    .createHmac("sha256", getTicketSecret())
    .update(payload)
    .digest("hex")
    .slice(0, 20);

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, bookingCode };
  }
  return { valid: true, bookingCode };
}

function generateBookingCode() {
  // 5 random bytes -> ~1 trillion combinations in readable hex
  return `TB-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
}

module.exports = {
  getJwtSecret,
  hashPassword,
  verifyPassword,
  signAuthToken,
  verifyAuthToken,
  hashRequestPayload,
  createSignedTicketToken,
  verifySignedTicketToken,
  generateBookingCode,
};
