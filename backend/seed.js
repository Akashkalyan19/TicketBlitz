/**
 * Seed script (idempotent reset for dev / demo environments)
 * Inserts:
 * - Demo Buyer & Demo Organizer accounts (for instant JWT testing)
 * - Active promo codes (BLITZ20, FIRST15, VIP50)
 * - 6 curated events across Concert, Conference, Cinema, and Sports with tiered seats
 * - Sample bookings/audit events so /admin analytics look rich immediately
 */

require("dotenv").config();
const pool = require("./src/db/pool");
const { hashPassword, createSignedTicketToken, generateBookingCode } = require("./src/utils/crypto");
const { createEventWithSeats, computePricing } = require("./src/services/eventService");

const EVENTS = [
  {
    title: "Summer Indie Night",
    slug: "summer-indie-night",
    category: "Concert",
    venue: "Music Hall",
    city: "Austin",
    description:
      "Live music from three local indie bands. Doors open at 7 PM.",
    daysFromNow: 6,
    base_price_cents: 4500,
    rows_count: 10,
    cols_count: 10,
    poster_theme: "kinetic",
    preBookedCount: 22,
  },
  {
    title: "Dev Meetup 2026",
    slug: "dev-meetup-2026",
    category: "Conference",
    venue: "Tech Hub",
    city: "Seattle",
    description:
      "Short talks, live demos, and free pizza with local developers.",
    daysFromNow: 12,
    base_price_cents: 6000,
    rows_count: 10,
    cols_count: 10,
    poster_theme: "summit",
    preBookedCount: 30,
  },
  {
    title: "Interstellar Movie Night",
    slug: "interstellar-movie-night",
    category: "Cinema",
    venue: "Grand Theater",
    city: "Chicago",
    description:
      "Catch Interstellar back on the big screen with full theater sound.",
    daysFromNow: 3,
    base_price_cents: 1800,
    rows_count: 10,
    cols_count: 10,
    poster_theme: "imax",
    preBookedCount: 38,
  },
  {
    title: "City Basketball Finals",
    slug: "city-basketball-finals",
    category: "Sports",
    venue: "Metro Arena",
    city: "New York",
    description:
      "The final championship game of the season. Great views from every row.",
    daysFromNow: 9,
    base_price_cents: 5500,
    rows_count: 10,
    cols_count: 10,
    poster_theme: "courtside",
    preBookedCount: 52,
  },
  {
    title: "Acoustic Rooftop Session",
    slug: "acoustic-rooftop-session",
    category: "Concert",
    venue: "Skyline Deck",
    city: "San Francisco",
    description:
      "A relaxed sunset concert with acoustic guitars and chill vibes.",
    daysFromNow: 16,
    base_price_cents: 3500,
    rows_count: 8,
    cols_count: 10,
    poster_theme: "synth",
    preBookedCount: 14,
  },
  {
    title: "Classic Sci-Fi Double Feature",
    slug: "classic-scifi-double-feature",
    category: "Cinema",
    venue: "Downtown Cinema",
    city: "Boston",
    description:
      "Two fan-favorite sci-fi movies back to back with a snack break in between.",
    daysFromNow: 21,
    base_price_cents: 2200,
    rows_count: 10,
    cols_count: 10,
    poster_theme: "neon",
    preBookedCount: 28,
  },
];

const PROMOS = [
  { code: "BLITZ20", discount_type: "percent", discount_value: 20, min_subtotal_cents: 5000, max_uses: 500 },
  { code: "FIRST15", discount_type: "percent", discount_value: 15, min_subtotal_cents: 0, max_uses: null },
  { code: "SAVE25", discount_type: "fixed", discount_value: 2500, min_subtotal_cents: 10000, max_uses: 200 },
];

async function seed({ closePool = true } = {}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(`
      TRUNCATE
        audit_events,
        waitlist_entries,
        payments,
        booking_seats,
        bookings,
        seat_holds,
        holds,
        seats,
        promo_codes,
        events,
        users
      RESTART IDENTITY CASCADE
    `);

    // 1. Demo users
    const buyerRes = await client.query(
      `
      INSERT INTO users (email, full_name, password_hash, role)
      VALUES ($1, $2, $3, 'user')
      RETURNING id, email
      `,
      ["buyer@ticketblitz.dev", "Alex Rivera (Demo Buyer)", hashPassword("TicketBlitz123!")]
    );
    const organizerRes = await client.query(
      `
      INSERT INTO users (email, full_name, password_hash, role)
      VALUES ($1, $2, $3, 'admin')
      RETURNING id, email
      `,
      ["organizer@ticketblitz.dev", "Maya Chen (Demo Organizer)", hashPassword("Organizer123!")]
    );

    const buyer = buyerRes.rows[0];
    const organizer = organizerRes.rows[0];

    // 2. Promo codes
    for (const p of PROMOS) {
      await client.query(
        `
        INSERT INTO promo_codes (code, discount_type, discount_value, min_subtotal_cents, max_uses)
        VALUES ($1, $2, $3, $4, $5)
        `,
        [p.code, p.discount_type, p.discount_value, p.min_subtotal_cents, p.max_uses]
      );
    }

    // 3. Events + Seats
    let totalSeats = 0;
    const createdEvents = [];
    for (const ev of EVENTS) {
      const eventDate = new Date(Date.now() + ev.daysFromNow * 24 * 60 * 60 * 1000);
      const { event, seatsCreated } = await createEventWithSeats(
        client,
        { ...ev, event_date: eventDate.toISOString() },
        ev.preBookedCount
      );
      createdEvents.push(event);
      totalSeats += seatsCreated;
    }

    // 4. Create 2 sample confirmed bookings for Demo Buyer so My Tickets & Admin look alive right away
    for (const targetEvent of [createdEvents[0], createdEvents[2]]) {
      const seatsRes = await client.query(
        `
        SELECT id, seat_code, price_cents FROM seats
        WHERE event_id = $1 AND status = 'available' AND row_label IN ('A', 'B')
        ORDER BY seat_number ASC
        LIMIT 2
        `,
        [targetEvent.id]
      );

      if (seatsRes.rows.length === 2) {
        const subtotal = seatsRes.rows.reduce((sum, s) => sum + s.price_cents, 0);
        const pricing = computePricing(subtotal, null);
        const bookingCode = generateBookingCode();
        const ticketToken = createSignedTicketToken(bookingCode);

        const bRes = await client.query(
          `
          INSERT INTO bookings (
            booking_code, event_id, user_id, user_email, status,
            subtotal_cents, fee_cents, discount_cents, total_cents, ticket_token
          )
          VALUES ($1, $2, $3, $4, 'confirmed', $5, $6, $7, $8, $9)
          RETURNING id
          `,
          [
            bookingCode,
            targetEvent.id,
            buyer.id,
            buyer.email,
            pricing.subtotal_cents,
            pricing.fee_cents,
            pricing.discount_cents,
            pricing.total_cents,
            ticketToken,
          ]
        );
        const bookingId = bRes.rows[0].id;

        for (const s of seatsRes.rows) {
          await client.query(
            `INSERT INTO booking_seats (booking_id, seat_id, price_cents) VALUES ($1, $2, $3)`,
            [bookingId, s.id, s.price_cents]
          );
          await client.query(`UPDATE seats SET status = 'booked' WHERE id = $1`, [s.id]);
        }

        await client.query(
          `
          INSERT INTO payments (booking_id, idempotency_key, amount_cents, status, kind, response_payload)
          VALUES ($1, $2, $3, 'success', 'charge', $4::jsonb)
          `,
          [
            bookingId,
            `seed-idem-${bookingCode}`,
            pricing.total_cents,
            JSON.stringify({
              status: "success",
              booking_id: bookingId,
              booking_code: bookingCode,
              amount_cents: pricing.total_cents,
              seat_codes: seatsRes.rows.map((s) => s.seat_code),
            }),
          ]
        );

        await client.query(
          `
          INSERT INTO audit_events (event_id, entity_type, entity_id, action, actor_email, metadata)
          VALUES ($1, 'booking', $2, 'booking.confirmed', $3, $4::jsonb)
          `,
          [
            targetEvent.id,
            bookingId,
            buyer.email,
            JSON.stringify({
              booking_code: bookingCode,
              seat_codes: seatsRes.rows.map((s) => s.seat_code),
              seeded: true,
            }),
          ]
        );
      }
    }

    await client.query(
      `
      INSERT INTO audit_events (entity_type, action, actor_email, metadata)
      VALUES ('system', 'seed.completed', $1, $2::jsonb)
      `,
      [
        organizer.email,
        JSON.stringify({ events: createdEvents.length, seats: totalSeats, promos: PROMOS.length }),
      ]
    );

    await client.query("COMMIT");

    console.log("✅ TicketBlitz v3 seed complete");
    console.log({
      eventsCreated: createdEvents.length,
      seatsCreated: totalSeats,
      promosCreated: PROMOS.length,
      demoBuyer: "buyer@ticketblitz.dev / TicketBlitz123!",
      demoOrganizer: "organizer@ticketblitz.dev / Organizer123!",
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("❌ Seed failed:", err);
    if (closePool) {
      process.exit(1);
    }
    throw err;
  } finally {
    client.release();
    if (closePool) {
      await pool.end();
    }
  }
}

if (require.main === module) {
  seed({ closePool: true });
}

module.exports = { seed };
