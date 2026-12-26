-- 002: TicketBlitz v3 — Auth, Promo Codes, Refunds, Signed QR Tickets, Audit Ledger & Waitlist

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  min_subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal_cents >= 0),
  max_uses INTEGER,
  uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Extend events with seating layout metadata and poster theme
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS rows_count INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS cols_count INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS poster_theme TEXT;

-- Extend holds with user ownership
ALTER TABLE holds
  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- Extend bookings with user ownership, explicit expiry, pricing breakdown, QR check-in, and refunds
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subtotal_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promo_code TEXT,
  ADD COLUMN IF NOT EXISTS ticket_token TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS checked_in_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;

-- Backfill subtotal_cents on any legacy bookings
UPDATE bookings
SET subtotal_cents = total_cents
WHERE subtotal_cents = 0 AND total_cents > 0;

-- Expand bookings.status CHECK constraint to allow 'refunded'
DO $$
DECLARE
  cname text;
BEGIN
  FOR cname IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'bookings'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE bookings DROP CONSTRAINT %I', cname);
  END LOOP;
  ALTER TABLE bookings
    ADD CONSTRAINT bookings_status_check
    CHECK (status IN ('pending_payment', 'confirmed', 'failed', 'cancelled', 'refunded'));
END $$;

-- Extend payments with request hash for idempotency payload mismatch detection + ledger kind
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS request_hash TEXT,
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'charge';

DO $$
DECLARE
  cname text;
BEGIN
  FOR cname IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'payments'
      AND con.contype = 'c'
      AND (
        pg_get_constraintdef(con.oid) LIKE '%status%'
        OR pg_get_constraintdef(con.oid) LIKE '%kind%'
      )
  LOOP
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', cname);
  END LOOP;
  ALTER TABLE payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'success', 'failed', 'refunded'));
  ALTER TABLE payments
    ADD CONSTRAINT payments_kind_check
    CHECK (kind IN ('charge', 'refund'));
END $$;

-- Immutable audit event log for every critical state transition
CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL CHECK (
    entity_type IN ('hold', 'booking', 'payment', 'seat', 'ticket', 'event', 'user', 'waitlist', 'system')
  ),
  entity_id INTEGER,
  action TEXT NOT NULL,
  actor_email TEXT,
  request_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Event waitlist for sold-out / high-demand drops
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_email TEXT NOT NULL,
  desired_qty INTEGER NOT NULL DEFAULT 1 CHECK (desired_qty BETWEEN 1 AND 6),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'fulfilled', 'cancelled')),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (event_id, user_email)
);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_holds_user_id ON holds (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_pending_expires
  ON bookings (expires_at)
  WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_event_created ON audit_events (event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_waitlist_event_status ON waitlist_entries (event_id, status, created_at);
