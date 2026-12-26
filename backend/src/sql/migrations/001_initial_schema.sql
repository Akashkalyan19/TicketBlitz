-- 001: Initial TicketBlitz schema (non-destructive / idempotent)
-- State machine: available -> held -> pending_payment -> booked

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('Concert', 'Conference', 'Cinema', 'Sports')),
  venue TEXT NOT NULL,
  city TEXT NOT NULL,
  description TEXT NOT NULL,
  event_date TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seats (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  seat_number INTEGER NOT NULL,
  row_label TEXT NOT NULL,
  col_number INTEGER NOT NULL,
  seat_code TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('VIP', 'Premium', 'Standard')),
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'held', 'pending_payment', 'booked')),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (event_id, seat_number),
  UNIQUE (event_id, seat_code)
);

CREATE TABLE IF NOT EXISTS holds (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'converted', 'released', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seat_holds (
  id SERIAL PRIMARY KEY,
  hold_id INTEGER NOT NULL REFERENCES holds(id) ON DELETE CASCADE,
  seat_id INTEGER NOT NULL UNIQUE REFERENCES seats(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  booking_code TEXT NOT NULL UNIQUE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hold_id INTEGER REFERENCES holds(id),
  user_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'confirmed', 'failed', 'cancelled')),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booking_seats (
  id SERIAL PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  seat_id INTEGER NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  UNIQUE (booking_id, seat_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'success', 'failed')),
  response_payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seats_event_number ON seats (event_id, seat_number);
CREATE INDEX IF NOT EXISTS idx_holds_status_expires ON holds (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_seat_holds_hold_id ON seat_holds (hold_id);
CREATE INDEX IF NOT EXISTS idx_bookings_email ON bookings (LOWER(user_email));
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payments (status, created_at);
