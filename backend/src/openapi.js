const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "TicketBlitz Concurrent Reservation Engine API",
    version: "3.0.0",
    description:
      "Production-grade event ticketing API featuring deterministic PostgreSQL row locking, advisory-locked idempotent payments, LISTEN/NOTIFY SSE streaming, JWT RBAC, HMAC-signed QR tickets, promo codes, refunds, and an interactive concurrency stress lab.",
  },
  servers: [{ url: "/", description: "Current host" }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
  },
  paths: {
    "/health": { get: { tags: ["Ops"], summary: "Combined health + DB pool probe", responses: { 200: { description: "Healthy" } } } },
    "/health/live": { get: { tags: ["Ops"], summary: "Liveness probe", responses: { 200: { description: "Alive" } } } },
    "/health/ready": { get: { tags: ["Ops"], summary: "Readiness probe (PostgreSQL)", responses: { 200: { description: "Ready" }, 503: { description: "Not ready" } } } },
    "/metrics": { get: { tags: ["Ops"], summary: "JSON runtime & database metrics", responses: { 200: { description: "Metrics snapshot" } } } },
    "/metrics/prometheus": { get: { tags: ["Ops"], summary: "Prometheus scrape endpoint", responses: { 200: { description: "text/plain metrics" } } } },

    "/auth/register": { post: { tags: ["Auth"], summary: "Register a buyer account", responses: { 201: { description: "JWT + user" } } } },
    "/auth/login": { post: { tags: ["Auth"], summary: "Sign in with email & password", responses: { 200: { description: "JWT + user" } } } },
    "/auth/demo": { post: { tags: ["Auth"], summary: "One-click demo session (user or admin)", responses: { 200: { description: "JWT + demo user" } } } },
    "/auth/me": { get: { tags: ["Auth"], security: [{ bearerAuth: [] }], summary: "Current authenticated profile", responses: { 200: { description: "User profile" } } } },

    "/events": { get: { tags: ["Events"], summary: "List events with filters & live seat counts", responses: { 200: { description: "Array of events" } } } },
    "/events/{id}": { get: { tags: ["Events"], summary: "Get single event details", responses: { 200: { description: "Event" } } } },
    "/events/{id}/stream": { get: { tags: ["Events"], summary: "SSE stream for real-time seat updates (PG LISTEN/NOTIFY)", responses: { 200: { description: "text/event-stream" } } } },
    "/events/stream/all": { get: { tags: ["Events"], summary: "Global SSE telemetry stream", responses: { 200: { description: "text/event-stream" } } } },
    "/events/{id}/simulate-race": { post: { tags: ["Concurrency Lab"], summary: "Run N-buyer lock race benchmark (+ naive comparison)", responses: { 200: { description: "Race benchmark telemetry & latency percentiles" } } } },
    "/events/{id}/simulate-deadlock": { post: { tags: ["Concurrency Lab"], summary: "Run overlapping [A,B] vs [B,A] deadlock test", responses: { 200: { description: "Deadlock test result (0 40P01 errors)" } } } },

    "/seats": { get: { tags: ["Seats"], summary: "Get seats & active hold metadata for an event", responses: { 200: { description: "Seat list" } } } },

    "/holds": {
      get: { tags: ["Holds"], security: [{ bearerAuth: [] }], summary: "List active holds for authenticated user", responses: { 200: { description: "Holds list" } } },
      post: { tags: ["Holds"], security: [{ bearerAuth: [] }], summary: "Atomically hold 1..6 seats (lazy expiry + ascending FOR UPDATE)", responses: { 201: { description: "Hold created" }, 409: { description: "Seat conflict" } } },
    },
    "/holds/{id}": {
      delete: { tags: ["Holds"], security: [{ bearerAuth: [] }], summary: "Release an active hold", responses: { 200: { description: "Released" } } },
    },

    "/bookings": {
      get: { tags: ["Bookings"], security: [{ bearerAuth: [] }], summary: "List bookings for authenticated user", responses: { 200: { description: "Bookings" } } },
      post: { tags: ["Bookings"], security: [{ bearerAuth: [] }], summary: "Convert hold to pending_payment booking with optional promo code", responses: { 201: { description: "Booking created" } } },
    },
    "/bookings/{id}": {
      delete: { tags: ["Bookings"], security: [{ bearerAuth: [] }], summary: "Cancel pending_payment booking", responses: { 200: { description: "Cancelled" } } },
    },
    "/bookings/{id}/refund": {
      post: { tags: ["Bookings"], security: [{ bearerAuth: [] }], summary: "Refund confirmed unchecked-in booking & release seats", responses: { 200: { description: "Refunded" } } },
    },

    "/payments": {
      post: {
        tags: ["Payments"],
        security: [{ bearerAuth: [] }],
        summary: "Process advisory-locked idempotent payment (Idempotency-Key required)",
        parameters: [
          {
            in: "header",
            name: "Idempotency-Key",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          200: { description: "Payment confirmed or replayed" },
          402: { description: "Payment declined (or replayed decline)" },
          422: { description: "Key reused with different request payload" },
        },
      },
    },

    "/promos/validate": { post: { tags: ["Promos"], summary: "Preview promo discount & fee breakdown", responses: { 200: { description: "Pricing breakdown" } } } },

    "/tickets/verify/{token}": { get: { tags: ["Tickets"], summary: "Verify HMAC-signed QR ticket pass", responses: { 200: { description: "Verification status" } } } },
    "/tickets/{token}/check-in": { post: { tags: ["Tickets"], security: [{ bearerAuth: [] }], summary: "Organizer gate check-in (blocks double entry)", responses: { 200: { description: "Checked in" }, 409: { description: "Already checked in" } } } },

    "/waitlist": { post: { tags: ["Waitlist"], security: [{ bearerAuth: [] }], summary: "Join event waitlist", responses: { 201: { description: "Joined" } } } },
    "/waitlist/mine": { get: { tags: ["Waitlist"], security: [{ bearerAuth: [] }], summary: "List user's waitlist entries", responses: { 200: { description: "Entries" } } } },
    "/waitlist/{id}": { delete: { tags: ["Waitlist"], security: [{ bearerAuth: [] }], summary: "Leave waitlist", responses: { 200: { description: "Removed" } } } },

    "/admin/analytics": { get: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "Revenue, occupancy, funnel & recent audit log", responses: { 200: { description: "Analytics snapshot" } } } },
    "/admin/events": { post: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "Create event with custom tiered seat map", responses: { 201: { description: "Event created" } } } },
    "/admin/audit": { get: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "Query immutable audit ledger", responses: { 200: { description: "Audit events" } } } },
    "/admin/promos": {
      get: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "List promo codes", responses: { 200: { description: "Promo codes" } } },
      post: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "Create promo code", responses: { 201: { description: "Promo created" } } },
    },
    "/admin/cleanup": { post: { tags: ["Admin"], security: [{ bearerAuth: [] }], summary: "Run hold cleanup & payment recovery immediately", responses: { 200: { description: "Completed" } } } },
  },
};

module.exports = openApiSpec;
