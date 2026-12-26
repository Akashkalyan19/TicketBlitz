require("dotenv").config();
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");

const pool = require("../src/db/pool");
const app = require("../src/app");
const { runMigrations } = require("../src/db/migrate");
const { createEventWithSeats } = require("../src/services/eventService");
const { hashPassword } = require("../src/utils/crypto");

let server;
let baseUrl;
let eventId;
let seats;
let buyerToken;
let otherBuyerToken;
let adminToken;

async function req(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

describe("TicketBlitz v3 Live PostgreSQL Integration Tests", () => {
  before(async () => {
    // 1. Verify migrations are idempotent
    await runMigrations();
    const secondRun = await runMigrations();
    assert.equal(secondRun.appliedCount, 0);

    // 2. Clean slate & fixture setup
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        TRUNCATE audit_events, waitlist_entries, payments, booking_seats, bookings, seat_holds, holds, seats, promo_codes, events, users
        RESTART IDENTITY CASCADE
      `);
      await client.query(
        `INSERT INTO users (email, full_name, password_hash, role) VALUES
          ('buyer@test.dev', 'Test Buyer', $1, 'user'),
          ('other@test.dev', 'Other Buyer', $1, 'user'),
          ('admin@test.dev', 'Test Admin', $2, 'admin')`,
        [hashPassword("Password123!"), hashPassword("AdminPass123!")]
      );
      await client.query(
        `INSERT INTO promo_codes (code, discount_type, discount_value, min_subtotal_cents, max_uses)
         VALUES ('INT20', 'percent', 20, 1000, 10)`
      );
      const { event } = await createEventWithSeats(client, {
        title: "Integration Test Concert",
        category: "Concert",
        venue: "Test Hall",
        city: "London",
        description: "End-to-end concurrency and ledger integration test event.",
        event_date: new Date(Date.now() + 7 * 86400_000).toISOString(),
        rows_count: 4,
        cols_count: 6,
        base_price_cents: 5000,
      });
      eventId = event.id;
      const seatRows = await client.query(
        `SELECT id, seat_code, status FROM seats WHERE event_id = $1 ORDER BY id ASC`,
        [eventId]
      );
      seats = seatRows.rows;
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const [b1, b2, adm] = await Promise.all([
      req("/auth/login", { method: "POST", body: JSON.stringify({ email: "buyer@test.dev", password: "Password123!" }) }),
      req("/auth/login", { method: "POST", body: JSON.stringify({ email: "other@test.dev", password: "Password123!" }) }),
      req("/auth/login", { method: "POST", body: JSON.stringify({ email: "admin@test.dev", password: "AdminPass123!" }) }),
    ]);
    assert.equal(b1.status, 200);
    assert.equal(b2.status, 200);
    assert.equal(adm.status, 200);
    buyerToken = b1.body.token;
    otherBuyerToken = b2.body.token;
    adminToken = adm.body.token;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });

  it("handles 20-way race on a single seat with exactly 1 winner & 19 409 conflicts", async () => {
    const res = await req(`/events/${eventId}/simulate-race`, {
      method: "POST",
      body: JSON.stringify({ seat_id: seats[0].id, concurrency: 20, auto_release: true }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.winners, 1);
    assert.equal(res.body.conflicts, 19);
    assert.equal(res.body.errors, 0);
    assert.equal(res.body.db_invariant_valid, true);
    assert.ok(res.body.p95_latency_ms >= 0);
  });

  it("handles overlapping [A,B] vs [B,A] bursts with zero PostgreSQL deadlocks", async () => {
    const res = await req(`/events/${eventId}/simulate-deadlock`, {
      method: "POST",
      body: JSON.stringify({
        seat_ids: [seats[1].id, seats[2].id],
        concurrency: 20,
        auto_release: true,
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.deadlocks, 0);
    assert.equal(res.body.winners, 1);
    assert.equal(res.body.conflicts, 19);
    assert.equal(res.body.db_invariant_valid, true);
  });

  it("lazily expires stale holds without a ghost 409 window", async () => {
    const targetSeat = seats[3];
    const client = await pool.connect();
    try {
      const h = await client.query(
        `INSERT INTO holds (event_id, user_email, status, expires_at) VALUES ($1, 'ghost@test.dev', 'active', NOW() - INTERVAL '5 seconds') RETURNING id`,
        [eventId]
      );
      await client.query(
        `INSERT INTO seat_holds (hold_id, seat_id, expires_at) VALUES ($1, $2, NOW() - INTERVAL '5 seconds')`,
        [h.rows[0].id, targetSeat.id]
      );
      await client.query(`UPDATE seats SET status = 'held' WHERE id = $1`, [targetSeat.id]);
    } finally {
      client.release();
    }

    const res = await req("/holds", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ seat_ids: [targetSeat.id] }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.lazy_expired_holds, 1);

    // Other user cannot release buyer's hold
    const forbidden = await req(`/holds/${res.body.hold_id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${otherBuyerToken}` },
    });
    assert.equal(forbidden.status, 403);

    // Clean release
    const released = await req(`/holds/${res.body.hold_id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    assert.equal(released.status, 200);
  });

  it("serializes concurrent duplicate POST /payments via advisory lock + verifies QR check-in", async () => {
    const holdRes = await req("/holds", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ seat_ids: [seats[4].id] }),
    });
    assert.equal(holdRes.status, 201);

    const bookingRes = await req("/bookings", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ hold_id: holdRes.body.hold_id, promo_code: "INT20" }),
    });
    assert.equal(bookingRes.status, 201);
    assert.ok(bookingRes.body.discount_cents > 0);

    const idemKey = `conc-idem-${crypto.randomBytes(6).toString("hex")}`;
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        req("/payments", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${buyerToken}`,
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify({
            booking_id: bookingRes.body.booking_id,
            simulate_outcome: "success",
          }),
        })
      )
    );

    assert.ok(burst.every((r) => r.status === 200), "No 500 or 409 errors allowed on parallel identical retry");
    assert.equal(burst.filter((r) => r.body.replayed === false).length, 1);
    assert.equal(burst.filter((r) => r.body.replayed === true).length, 4);

    const payCount = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM payments WHERE booking_id = $1`,
      [bookingRes.body.booking_id]
    );
    assert.equal(payCount.rows[0].cnt, 1);

    const ticketToken = burst[0].body.ticket_token;
    assert.ok(ticketToken);

    // Public verify before check-in
    const verify1 = await req(`/tickets/verify/${encodeURIComponent(ticketToken)}`);
    assert.equal(verify1.status, 200);
    assert.equal(verify1.body.valid, true);

    // Admin check-in succeeds once, blocks second scan with 409
    const scan1 = await req(`/tickets/${encodeURIComponent(ticketToken)}/check-in`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(scan1.status, 200);

    const scan2 = await req(`/tickets/${encodeURIComponent(ticketToken)}/check-in`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(scan2.status, 409);

    // Refund blocked after ticket check-in
    const refundBlocked = await req(`/bookings/${bookingRes.body.booking_id}/refund`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    assert.equal(refundBlocked.status, 409);
  });

  it("refunds an unchecked-in confirmed booking and restores seats to available", async () => {
    const target = seats[5];
    const h = await req("/holds", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ seat_ids: [target.id] }),
    });
    const b = await req("/bookings", {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: JSON.stringify({ hold_id: h.body.hold_id }),
    });
    await req("/payments", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${buyerToken}`,
        "Idempotency-Key": `refund-test-${crypto.randomBytes(4).toString("hex")}`,
      },
      body: JSON.stringify({ booking_id: b.body.booking_id, simulate_outcome: "success" }),
    });

    const refund = await req(`/bookings/${b.body.booking_id}/refund`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    assert.equal(refund.status, 200);
    assert.equal(refund.body.status, "refunded");

    const seatAfter = await pool.query(`SELECT status FROM seats WHERE id = $1`, [target.id]);
    assert.equal(seatAfter.rows[0].status, "available");
  });
});
