const { verifyAuthToken } = require("../utils/crypto");
const { HttpError } = require("./validate");

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice(7).trim() || null;
}

function optionalAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const claims = verifyAuthToken(token);
    req.user = {
      id: Number(claims.sub),
      email: String(claims.email).toLowerCase(),
      full_name: claims.name,
      role: claims.role,
    };
  } catch {
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return next(new HttpError(401, "Authentication required. Please sign in."));
  }

  try {
    const claims = verifyAuthToken(token);
    req.user = {
      id: Number(claims.sub),
      email: String(claims.email).toLowerCase(),
      full_name: claims.name,
      role: claims.role,
    };
    next();
  } catch {
    next(new HttpError(401, "Session expired or invalid token. Please sign in again."));
  }
}

function requireAdmin(req, res, next) {
  if (!req.user) {
    return next(new HttpError(401, "Authentication required."));
  }
  if (req.user.role !== "admin") {
    return next(new HttpError(403, "Organizer privileges required."));
  }
  next();
}

module.exports = {
  optionalAuth,
  requireAuth,
  requireAdmin,
};
