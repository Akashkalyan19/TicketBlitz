const pool = require("../db/pool");
const logger = require("./logger");

/**
 * Append an immutable audit event. Pass a transaction `client` to make the audit
 * entry strictly atomic with the domain state mutation.
 */
async function recordAudit(
  {
    eventId = null,
    entityType,
    entityId = null,
    action,
    actorEmail = null,
    requestId = null,
    metadata = {},
  },
  client = null
) {
  const runner = client || pool;
  try {
    await runner.query(
      `
      INSERT INTO audit_events (event_id, entity_type, entity_id, action, actor_email, request_id, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      `,
      [
        eventId,
        entityType,
        entityId,
        action,
        actorEmail ? String(actorEmail).trim().toLowerCase() : null,
        requestId,
        JSON.stringify(metadata || {}),
      ]
    );
  } catch (err) {
    // Never break unit tests or non-transactional telemetry writes
    if (client) throw err;
    logger.warn("audit_write_failed", { action, error: err.message });
  }
}

module.exports = { recordAudit };
