# TicketBlitz v3 — Distributed-Ready Concurrent Seat Reservation Engine

[![CI/CD](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)](backend/package.json)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](backend/src/sql/migrations)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](frontend/package.json)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.1%20%2F%20Swagger-85EA2D?logo=swagger&logoColor=black)](backend/src/openapi.js)

A production-grade full-stack event ticketing system engineered for burst concurrency with **zero double-bookings**, **deadlock-free multi-seat row locking**, **advisory-locked idempotent payments**, **multi-instance PostgreSQL `LISTEN/NOTIFY` SSE**, **JWT RBAC**, **HMAC-signed QR gate verification**, **versioned migrations**, **Docker Compose**, and **GitHub Actions CI/CD**.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser (React 19 + Vite + Recharts)"]
    UI["Seat Map, Checkout Lab,\nQR Passes, Verify Scanner,\nConcurrency Lab & Admin"]
  end

  subgraph Edge["Nginx Reverse Proxy (Alpine)"]
    NGX["SPA Static Assets\n+ /api/ SSE Proxy\n(proxy_buffering off)"]
  end

  subgraph API["TicketBlitz v3 API (Node 22 + Express 5)"]
    AUTH["JWT Auth & RBAC\n(scrypt + timingSafeEqual)"]
    CORE["Holds / Bookings / Payments\nPromos / Waitlist / QR Verify"]
    LAB["Concurrency Lab\nRace + Deadlock Overlap Tests"]
    BG["SKIP LOCKED Workers\n(Hold Expiry & Crash Recovery)"]
    SSE["SSE Hub\n(PG LISTEN/NOTIFY)"]
  end

  subgraph DB["PostgreSQL 16"]
    TX["Row Locks (ORDER BY id ASC)\nAdvisory Locks (Idempotency)\nUNIQUE(seat_id) on seat_holds"]
    LEDGER["Payments Ledger +\nImmutable audit_events"]
    PUBSUB["LISTEN / NOTIFY\nticketblitz_seat_updates"]
  end

  UI -->|HTTPS / REST + EventSource| NGX
  NGX -->|HTTP/1.1| API
  AUTH --> CORE
  CORE --> TX
  CORE --> LEDGER
  CORE --> PUBSUB
  LAB --> TX
  BG --> TX
  PUBSUB -->|Real-time fan-out| SSE
  SSE -->|seat_update push| UI
```

---

## Key Engineering Highlights

### 1. Deadlock-Free Multi-Seat Row Locking (`ORDER BY id ASC FOR UPDATE`)
- Requested seat IDs (`1..6` per hold) are deduplicated and sorted ascending before acquiring PostgreSQL row locks.
- **Global lock order invariant:**
  - `holds (ASC) -> seats (ASC)`
  - `pg_advisory_xact_lock('idem:<key>') -> bookings -> seats (ASC) -> promo_codes`
- Verified live via the **Deadlock Overlap Test** (`POST /events/:id/simulate-deadlock`): competing `[A, B]` and `[B, A]` transactions execute concurrently with **0 PostgreSQL `40P01` deadlocks**.

### 2. Zero Ghost-`409` Lazy Hold Expiration
- Previously, seats could appear unowned after expiry while waiting for the 30s background worker.
- `POST /holds` now synchronously reclaims expired active holds touching the requested seats using `FOR UPDATE OF h SKIP LOCKED` *inside the same transaction* before locking target seats, eliminating false conflicts.

### 3. Race-Safe Advisory-Locked Idempotent Payments
```mermaid
sequenceDiagram
  participant C as Client (Retry Storm)
  participant A as Express API
  participant P as PostgreSQL

  par Identical Parallel POST /payments (Same Idempotency-Key)
    C->>A: Request #1 (Idempotency-Key: K1)
    C->>A: Request #2 (Idempotency-Key: K1)
  end
  A->>P: pg_advisory_xact_lock(hashtext('idem:K1'))
  Note over P: Request #1 commits payment + HMAC QR token
  P-->>A: #1 returns 200 { replayed: false }
  Note over P: Request #2 acquires lock, reads committed row & verifies SHA-256 hash
  P-->>A: #2 returns 200 { replayed: true } (zero duplicate charge / zero 500s)
```
- Reusing the same `Idempotency-Key` with a modified payload returns **`422 Unprocessable Entity`**.
- Interactive **Idempotency Playground** inside checkout lets recruiters simulate `402` declines, mint retry keys, and click **"Send Duplicate `POST /payments`"** to inspect `replayed: false` vs `replayed: true`.

### 4. Multi-Instance Real-Time SSE (`PostgreSQL LISTEN / NOTIFY`)
- Zero Redis required locally — `NOTIFY ticketblitz_seat_updates` keeps SSE streams synchronized across horizontally scaled API replicas, with automatic exponential backoff reconnect and in-memory fallback for offline unit tests.
- Frontend patches seat state **in place** from SSE payloads (no thundering-herd full refetches), flashing updated seats live across browser tabs.

### 5. Auth, RBAC, HMAC-Signed QR Passes & Immutable Audit Ledger
- **Auth (`crypto.scrypt` + JWT):** Full register/login plus gated one-click **Demo Buyer** and **Demo Organizer (Admin)** sessions (`DEMO_MODE=true`).
- **HMAC-SHA256 QR Verification:** Tickets encode `/verify/<bookingCode>.<nonce>.<hmac20>` using `crypto.timingSafeEqual`; organizer gate check-in blocks double-entry scans with `409 Conflict` and blocks refunds after check-in.
- **Versioned SQL Migrations (`schema_migrations`):** Non-destructive, idempotent numbered migrations (`001_initial_schema.sql`, `002_v3_auth_ledger_audit.sql`).
- **Observability:** Correlation `X-Request-Id`, `/health/live`, `/health/ready`, JSON `/metrics`, **Prometheus `/metrics/prometheus`**, and **OpenAPI 3.1 / Swagger UI** at `/docs`.

---

## Quickstart — Option A: Docker Compose (Recommended)

One command spins up **PostgreSQL 16**, **TicketBlitz v3 API** (auto-migrates & seeds on empty DB), and **Nginx + React Frontend** (with SSE-safe reverse proxying):

```bash
docker compose up --build
```

- **Web App:** http://localhost:8080
- **API & Swagger Docs:** http://localhost:3000/docs
- **Prometheus Metrics:** http://localhost:3000/metrics/prometheus

---

## Quickstart — Option B: Local Development

### 1. Backend
```bash
cd backend
npm install
cp .env.example .env
# Edit .env with your local PostgreSQL DATABASE_URL (default db: ticketdb)

createdb ticketdb   # or CREATE DATABASE ticketdb in psql
npm run migrate
npm run seed
npm run dev
```

### 2. Frontend
```bash
cd frontend
npm install
# Optional: set VITE_API_URL=http://localhost:3000 in .env
npm run dev
```

### Demo Accounts & Promo Codes
| Type | Value |
| :--- | :--- |
| **Demo Buyer** | `buyer@ticketblitz.dev` / `TicketBlitz123!` |
| **Demo Organizer (Admin)** | `organizer@ticketblitz.dev` / `Organizer123!` |
| **Promo Codes** | `BLITZ20` (20% off, \$50+ min), `FIRST15` (15% off), `SAVE25` (\$25 off, \$100+ min) |

---

## Testing & CI/CD Pipeline

Every push and PR triggers [`.github/workflows/ci.yml`](.github/workflows/ci.yml):
1. **Backend Job (PostgreSQL 16 service container):** Runs idempotent migrations twice, seeds data, executes unit tests (`npm test`), and runs live PostgreSQL concurrency integration tests (`npm run test:integration` — 20-way race, `[A,B]`/`[B,A]` deadlock overlap, lazy expiry, 5-way parallel duplicate `POST /payments`, QR check-in double-scan guard, refunds).
2. **Frontend Job:** ESLint, Vitest + React Testing Library (`npm test`), and Vite production build.
3. **Docker Job:** Multi-stage image builds for backend & frontend; publishes tagged images to **GitHub Container Registry (GHCR)** on pushes to `main`.

```bash
# Backend unit tests (offline)
cd backend && npm test

# Backend live PostgreSQL integration suite
cd backend && npm run test:integration

# Standalone CLI stress test (20 buyers + parallel idempotency retry)
cd backend && npm run test:concurrent

# Frontend lint, Vitest tests & production build
cd frontend && npm run lint && npm test && npm run build
```

---

## Core API Overview (Full Spec at `/docs`)

| Domain | Endpoints |
| :--- | :--- |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `POST /auth/demo`, `GET /auth/me` |
| **Events & SSE** | `GET /events`, `GET /events/:id`, `GET /events/:id/stream`, `GET /events/stream/all` |
| **Concurrency Lab** | `POST /events/:id/simulate-race`, `POST /events/:id/simulate-deadlock` |
| **Seats & Holds** | `GET /seats?event_id=X`, `POST /holds`, `GET /holds`, `DELETE /holds/:id` |
| **Bookings & Promos** | `POST /bookings`, `GET /bookings`, `DELETE /bookings/:id`, `POST /bookings/:id/refund`, `POST /promos/validate` |
| **Payments** | `POST /payments` (`Idempotency-Key` required; supports `success` / `fail` / `random`) |
| **Tickets & Waitlist** | `GET /tickets/verify/:token`, `POST /tickets/:token/check-in` (admin), `POST /waitlist`, `GET /waitlist/mine`, `DELETE /waitlist/:id` |
| **Admin (RBAC)** | `GET /admin/analytics`, `POST /admin/events`, `GET /admin/audit`, `GET/POST /admin/promos`, `POST /admin/cleanup` |
| **Observability** | `GET /health`, `GET /health/live`, `GET /health/ready`, `GET /metrics`, `GET /metrics/prometheus`, `GET /openapi.json`, `GET /docs` |

---

## License
MIT
