require("dotenv").config();
const axios = require("axios");
const crypto = require("crypto");
const pool = require("./src/db/pool");

const BASE_URL = process.env.API_URL || "http://localhost:3000";
const CONCURRENCY = 20;

async function attempt(i, seatId, token) {
  await new Promise((r) => setTimeout(r, 30));
  const authHeaders = { Authorization: `Bearer ${token}` };

  try {
    const holdRes = await axios.post(
      `${BASE_URL}/holds`,
      { seat_ids: [seatId] },
      { headers: authHeaders }
    );

    const holdId = holdRes.data.hold_id;
    const bookingRes = await axios.post(
      `${BASE_URL}/bookings`,
      { hold_id: holdId },
      { headers: authHeaders }
    );

    const bookingId = bookingRes.data.booking_id;
    const idempotencyKey = `test-idem-${bookingId}-${crypto.randomBytes(4).toString("hex")}`;

    // Fire duplicate payment simultaneously to test advisory-lock serialization
    const [pay1, pay2] = await Promise.all([
      axios.post(
        `${BASE_URL}/payments`,
        { booking_id: bookingId, simulate_outcome: "success" },
        { headers: { ...authHeaders, "Idempotency-Key": idempotencyKey } }
      ),
      axios.post(
        `${BASE_URL}/payments`,
        { booking_id: bookingId, simulate_outcome: "success" },
        { headers: { ...authHeaders, "Idempotency-Key": idempotencyKey } }
      ),
    ]);

    const flags = [pay1.data.replayed, pay2.data.replayed].sort();
    if (flags[0] !== false || flags[1] !== true) {
      throw new Error("Concurrent idempotency replay assertion failed");
    }

    return { success: true, bookingId };
  } catch (err) {
    return { success: false, status: err.response?.status };
  }
}

async function run() {
  const demoAuth = await axios.post(`${BASE_URL}/auth/demo`, { role: "user" });
  const token = demoAuth.data.token;

  const seatRes = await pool.query(
    "SELECT id, seat_code FROM seats WHERE status = 'available' ORDER BY id LIMIT 1"
  );

  if (seatRes.rows.length === 0) {
    throw new Error("No available seats found. Run `npm run seed` first.");
  }

  const { id: seatId, seat_code: seatCode } = seatRes.rows[0];
  console.log(
    `Running concurrent stress test (${CONCURRENCY} buyers + parallel payment retries) on seat ${seatCode} (id=${seatId})...`
  );

  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) => attempt(i, seatId, token))
  );

  const successes = results.filter((r) => r.success).length;
  const conflicts = results.filter((r) => !r.success && r.status === 409).length;
  console.log({ successes, conflicts, total: CONCURRENCY });

  const seat = await pool.query("SELECT status FROM seats WHERE id = $1", [seatId]);
  const holds = await pool.query("SELECT * FROM seat_holds WHERE seat_id = $1", [seatId]);
  const bookings = await pool.query(
    "SELECT b.* FROM bookings b JOIN booking_seats bs ON b.id = bs.booking_id WHERE bs.seat_id = $1",
    [seatId]
  );
  const payments = await pool.query(
    "SELECT p.* FROM payments p JOIN booking_seats bs ON p.booking_id = bs.booking_id WHERE bs.seat_id = $1",
    [seatId]
  );

  console.log("Final DB State:", {
    seatStatus: seat.rows[0].status,
    activeHolds: holds.rows.length,
    bookings: bookings.rows.length,
    payments: payments.rows.length,
  });

  if (
    successes !== 1 ||
    conflicts !== CONCURRENCY - 1 ||
    seat.rows[0].status !== "booked" ||
    holds.rows.length !== 0 ||
    bookings.rows.length !== 1 ||
    payments.rows.length !== 1
  ) {
    throw new Error("❌ DB INVARIANT VIOLATION");
  }

  console.log("✅ DB invariants & parallel idempotency replay hold under concurrency");
  await pool.end();
  process.exit(0);
}

run().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
