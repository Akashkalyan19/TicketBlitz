process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/ticketdb";

const { describe, it, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const pool = require("../src/db/pool");
const app = require("../src/app");
const sse = require("../src/utils/sse");
const {
  hashPassword,
  verifyPassword,
  signAuthToken,
  hashRequestPayload,
  createSignedTicketToken,
  verifySignedTicketToken,
} = require("../src/utils/crypto");
const { computePricing } = require("../src/services/eventService");

let server;
let baseUrl;
let buyerToken;
let adminToken;

async function request(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}

describe("TicketBlitz v3 API Unit & Validation Tests", () => {
  before(async () => {
    buyerToken = signAuthToken({
      id: 1,
      email: "buyer@ticketblitz.dev",
      full_name: "Demo Buyer",
      role: "user",
    });
    adminToken = signAuthToken({
      id: 2,
      email: "organizer@ticketblitz.dev",
      full_name: "Demo Organizer",
      role: "admin",
    });

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });

  it("scrypt password hashing & verification round-trips safely", () => {
    const hash = hashPassword("StrongPass!2026");
    assert.ok(hash.startsWith("scrypt:"));
    assert.equal(verifyPassword("StrongPass!2026", hash), true);
    assert.equal(verifyPassword("WrongPass", hash), false);
  });

  it("HMAC ticket tokens verify cleanly and reject tampering", () => {
    const token = createSignedTicketToken("TB-ABC1234567");
    const ok = verifySignedTicketToken(token);
    assert.equal(ok.valid, true);
    assert.equal(ok.bookingCode, "TB-ABC1234567");

    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    assert.equal(verifySignedTicketToken(tampered).valid, false);
  });

  it("computePricing calculates percentage and fixed promos with 5% service fee", () => {
    const pct = computePricing(10000, { code: "BLITZ20", discount_type: "percent", discount_value: 20 });
    assert.equal(pct.discount_cents, 2000);
    assert.equal(pct.fee_cents, 400);
    assert.equal(pct.total_cents, 8400);

    const fixed = computePricing(10000, { code: "SAVE25", discount_type: "fixed", discount_value: 2500 });
    assert.equal(fixed.discount_cents, 2500);
    assert.equal(fixed.fee_cents, 375);
    assert.equal(fixed.total_cents, 7875);
  });

  it("GET /health/live and /health return 200 with correlation ID", async () => {
    const live = await request("/health/live");
    assert.equal(live.status, 200);
    assert.equal(live.body.status, "alive");

    const queryMock = mock.method(pool, "query", async () => ({ rows: [{ "?column?": 1 }] }));
    try {
      const res = await request("/health");
      assert.equal(res.status, 200);
      assert.equal(res.body.status, "ok");
      assert.equal(res.body.version, "3.0.0");
      assert.ok(res.headers.get("x-request-id"));
    } finally {
      queryMock.mock.restore();
    }
  });

  it("GET /openapi.json serves OpenAPI 3.1 specification", async () => {
    const res = await request("/openapi.json");
    assert.equal(res.status, 200);
    assert.equal(res.body.openapi, "3.1.0");
    assert.ok(res.body.paths["/payments"]);
    assert.ok(res.body.paths["/events/{id}/simulate-deadlock"]);
  });

  it("POST /holds enforces JWT authentication with 401", async () => {
    const res = await request("/holds", {
      method: "POST",
      body: JSON.stringify({ seat_ids: [1] }),
    });
    assert.equal(res.status, 401);
  });

  it("POST /holds validates 1..6 seat selection with 400", async () => {
    const empty = await request("/holds", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ seat_ids: [] }),
    });
    assert.equal(empty.status, 400);

    const tooMany = await request("/holds", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ seat_ids: [1, 2, 3, 4, 5, 6, 7] }),
    });
    assert.equal(tooMany.status, 400);
  });

  it("POST /holds returns 409 when seat is already held", async () => {
    const fakeClient = {
      query: async (sql) => {
        if (sql.includes("FROM seats")) {
          return {
            rows: [
              {
                id: 5,
                event_id: 1,
                seat_number: 5,
                row_label: "A",
                col_number: 5,
                seat_code: "A5",
                tier: "VIP",
                price_cents: 14300,
                status: "held",
              },
            ],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const connectMock = mock.method(pool, "connect", async () => fakeClient);
    try {
      const res = await request("/holds", {
        method: "POST",
        headers: { Authorization: `Bearer ${buyerToken}` },
        body: JSON.stringify({ seat_ids: [5] }),
      });
      assert.equal(res.status, 409);
      assert.match(res.body.error, /A5/);
    } finally {
      connectMock.mock.restore();
    }
  });

  it("POST /payments requires Idempotency-Key header", async () => {
    const res = await request("/payments", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ booking_id: 1 }),
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Idempotency-Key/i);
  });

  it("POST /payments replays cached receipt on matching key and returns 422 on payload mismatch", async () => {
    const originalHash = hashRequestPayload({ booking_id: 42, simulate_outcome: "success" });
    const fakeClient = {
      query: async (sql) => {
        if (sql.includes("FROM payments")) {
          return {
            rows: [
              {
                id: 99,
                booking_id: 42,
                status: "success",
                amount_cents: 6500,
                request_hash: originalHash,
                response_payload: {
                  status: "success",
                  payment_id: 99,
                  booking_id: 42,
                  booking_code: "TB-ABC1234567",
                  amount_cents: 6500,
                },
              },
            ],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    };

    const connectMock = mock.method(pool, "connect", async () => fakeClient);
    try {
      const replay = await request("/payments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${buyerToken}`,
          "Idempotency-Key": "idem-replay-test-1",
        },
        body: JSON.stringify({ booking_id: 42, simulate_outcome: "success" }),
      });
      assert.equal(replay.status, 200);
      assert.equal(replay.body.replayed, true);
      assert.equal(replay.body.booking_code, "TB-ABC1234567");

      const mismatch = await request("/payments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${buyerToken}`,
          "Idempotency-Key": "idem-replay-test-1",
        },
        body: JSON.stringify({ booking_id: 42, simulate_outcome: "fail" }),
      });
      assert.equal(mismatch.status, 422);
    } finally {
      connectMock.mock.restore();
    }
  });

  it("GET /tickets/verify/:token rejects invalid HMAC signatures", async () => {
    const res = await request("/tickets/verify/TB-FAKE.000000.badsignature");
    assert.equal(res.status, 400);
    assert.equal(res.body.signature_valid, false);
  });

  it("GET /admin/analytics enforces RBAC (401 unauth, 403 buyer, allowed admin)", async () => {
    const unauth = await request("/admin/analytics");
    assert.equal(unauth.status, 401);

    const forbidden = await request("/admin/analytics", {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    assert.equal(forbidden.status, 403);

    const queryMock = mock.method(pool, "query", async () => ({
      rows: [
        {
          gross_revenue_cents: 0,
          refunded_cents: 0,
          confirmed_bookings: 0,
          checked_in_tickets: 0,
          refunded_bookings: 0,
          total_seats: 0,
          booked_seats: 0,
          held_seats: 0,
          pending_payment_seats: 0,
          waitlist_total: 0,
        },
      ],
    }));
    try {
      const ok = await request("/admin/analytics", {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(ok.status, 200);
    } finally {
      queryMock.mock.restore();
    }
  });

  it("SSE hub delivers formatted events to event and global subscribers", () => {
    const eventChunks = [];
    const globalChunks = [];
    const unsubEvent = sse.subscribe(77, { write: (c) => eventChunks.push(c) });
    const unsubGlobal = sse.subscribe("global", { write: (c) => globalChunks.push(c) });

    sse.broadcast(77, "seat_update", { seat_ids: [1, 2], status: "held" });
    unsubEvent();
    unsubGlobal();

    assert.equal(eventChunks.length, 1);
    assert.equal(globalChunks.length, 1);
    assert.match(eventChunks[0], /^event: seat_update/);
    assert.match(eventChunks[0], /"status":"held"/);
  });
});
