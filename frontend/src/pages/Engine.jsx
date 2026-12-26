import { useState, useEffect, useCallback } from "react";
import {
  RefreshCw,
  Activity,
  Database,
  ShieldCheck,
  Radio,
  Clock,
  BookOpen,
  Layers,
} from "lucide-react";
import {
  getEvents,
  getSeats,
  getMetrics,
  getHealth,
  subscribeToGlobalStream,
  API_BASE_URL,
} from "../api/ticketApi";
import ConcurrencyLab from "../components/ConcurrencyLab";

export default function Engine() {
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [seats, setSeats] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [health, setHealth] = useState(null);
  const [sseEvents, setSseEvents] = useState([]);
  const [streamStatus, setStreamStatus] = useState("connecting");
  const [loading, setLoading] = useState(true);

  const refreshTelemetry = useCallback(async () => {
    setLoading(true);
    try {
      const [evList, m, h] = await Promise.all([
        getEvents(),
        getMetrics(),
        getHealth(),
      ]);
      setEvents(evList);
      setMetrics(m);
      setHealth(h);

      if (evList.length > 0) {
        const targetId = selectedEventId || String(evList[0].id);
        setSelectedEventId(targetId);
        const seatList = await getSeats(targetId);
        setSeats(seatList);
      }
    } catch {
      // keep offline UI state clean
    } finally {
      setLoading(false);
    }
  }, [selectedEventId]);

  useEffect(() => {
    refreshTelemetry();
  }, [refreshTelemetry]);

  useEffect(() => {
    return subscribeToGlobalStream(
      (payload) => {
        setSseEvents((prev) => [
          {
            id: `${Date.now()}-${Math.random()}`,
            eventId: payload.event_id,
            action: payload.action,
            seats: payload.seat_codes?.join(", ") || `${payload.seat_ids?.length || 0} seats`,
            status: payload.status,
            at: new Date().toLocaleTimeString(),
          },
          ...prev.slice(0, 14),
        ]);
      },
      (status) => setStreamStatus(status)
    );
  }, []);

  const handleEventChange = async (newId) => {
    setSelectedEventId(newId);
    try {
      const seatList = await getSeats(newId);
      setSeats(seatList);
    } catch {
      setSeats([]);
    }
  };

  const runtime = metrics?.runtime || {};
  const db = metrics?.database || {};
  const pool = health?.pool || metrics?.pool || {};

  return (
    <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10 space-y-8">
      {/* Header */}
      <div
        className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b pb-6"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div>
          <span
            className="font-mono-tech text-xs uppercase tracking-wider font-semibold"
            style={{ color: "var(--accent)" }}
          >
            Systems Diagnostics &amp; Interactive Proof
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold mt-1">
            Concurrency Lab &amp; Live Telemetry
          </h1>
          <p className="text-sm mt-1" style={{ color: "var(--ink-secondary)" }}>
            Benchmark row-level locks, test deadlock-free overlapping holds, and inspect live PostgreSQL pool metrics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-secondary inline-flex items-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Swagger Docs
          </a>
          <a
            href={`${API_BASE_URL}/metrics/prometheus`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-secondary inline-flex items-center gap-1.5"
          >
            <Activity className="w-3.5 h-3.5" />
            /metrics/prometheus
          </a>
          <button
            type="button"
            onClick={refreshTelemetry}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-primary inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          {
            label: "DB Health",
            value: health?.status === "ok" ? `${health.db_latency_ms}ms` : "OFFLINE",
            icon: Activity,
          },
          {
            label: "PG Pool",
            value: pool.total !== undefined ? `${pool.total}/${pool.max || 30}` : "—",
            icon: Layers,
          },
          {
            label: "Waiting",
            value: pool.waiting ?? "—",
            icon: Clock,
          },
          {
            label: "Available",
            value: db.available_seats ?? "—",
            icon: Database,
          },
          {
            label: "Pending Pay",
            value: db.pending_payment_seats ?? "—",
            icon: Clock,
          },
          {
            label: "409 Blocked",
            value: runtime.holdConflictsPrevented ?? "—",
            icon: ShieldCheck,
          },
          {
            label: "Lazy Expired",
            value: runtime.lazyExpirations ?? "—",
            icon: RefreshCw,
          },
          {
            label: "Idem Replays",
            value: runtime.idempotentReplays ?? "—",
            icon: RefreshCw,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="surface-card rounded-xl p-3.5 space-y-1">
              <div
                className="flex items-center gap-1 text-[10px] font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span className="truncate">{item.label}</span>
              </div>
              <div className="font-mono-tech text-base font-bold">{item.value}</div>
            </div>
          );
        })}
      </div>

      {/* Main Split: Lab Console + Architecture & Live Stream */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="text-xs font-semibold shrink-0">Target Event</label>
            <select
              value={selectedEventId}
              onChange={(e) => handleEventChange(e.target.value)}
              className="flex-1 px-3.5 py-2 rounded-xl border text-xs font-medium focus:outline-none"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink-primary)",
              }}
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.available_seats} open)
                </option>
              ))}
            </select>
          </div>

          {selectedEventId && (
            <ConcurrencyLab
              eventId={Number(selectedEventId)}
              seats={seats}
              onSimulationComplete={refreshTelemetry}
            />
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          {/* Global SSE Pub/Sub Monitor */}
          <div className="surface-card rounded-2xl overflow-hidden">
            <div
              className="px-5 py-3.5 border-b flex items-center justify-between"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Radio
                  className={`w-4 h-4 ${streamStatus === "live" ? "live-dot" : ""}`}
                  style={{ color: streamStatus === "live" ? "var(--emerald)" : "var(--amber)" }}
                />
                Global SSE Pub/Sub Feed
              </div>
              <span
                className="font-mono-tech text-[10px] font-bold px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: health?.pg_notify_active
                    ? "var(--emerald-soft)"
                    : "var(--bg-subtle)",
                  color: health?.pg_notify_active
                    ? "var(--emerald)"
                    : "var(--ink-muted)",
                }}
              >
                {health?.pg_notify_active ? "PG LISTEN/NOTIFY" : "IN-MEMORY FALLBACK"}
              </span>
            </div>
            <div className="p-4 max-h-60 overflow-y-auto space-y-1.5 font-mono-tech text-[11px]">
              {sseEvents.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                  Waiting for seat transitions — run a race test or hold a seat in another tab!
                </p>
              ) : (
                sseEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <span className="truncate">
                      E{ev.eventId} · {ev.seats} → <strong>{ev.action}</strong>
                    </span>
                    <span className="text-[10px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                      {ev.at}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Lock Ordering & Architecture Invariants */}
          <div className="surface-card rounded-2xl p-5 space-y-3 text-xs">
            <h2 className="font-display text-base font-bold">
              Formal Concurrency Guarantees
            </h2>
            {[
              {
                title: "Strict Lock Acquisition Order",
                code: "holds (ASC) → seats (ASC) | bookings → seats (ASC) → promo_codes",
                desc: "Eliminates circular-wait cycles across holds, cleanup workers, bookings, and refunds.",
              },
              {
                title: "Advisory-Lock Idempotent Payments",
                code: "pg_advisory_xact_lock(hashtext('idem:' || key))",
                desc: "Serializes parallel duplicate retries cleanly (0 HTTP 500s) + SHA-256 payload mismatch returns 422.",
              },
              {
                title: "Zero Ghost-409 Lazy Expiration",
                code: "FOR UPDATE OF h SKIP LOCKED (expires_at <= NOW())",
                desc: "Expired holds are reclaimed synchronously inside POST /holds before locking target seats.",
              },
              {
                title: "HMAC-Signed Gate Verification",
                code: "TB-CODE.nonce.HMAC-SHA256 (timingSafeEqual)",
                desc: "Prevents forged QR tickets and atomically blocks double-entry scans with 409 Conflict.",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="p-3 rounded-xl border space-y-1"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="font-semibold">{item.title}</div>
                <div
                  className="font-mono-tech text-[10px] break-all"
                  style={{ color: "var(--accent)" }}
                >
                  {item.code}
                </div>
                <p style={{ color: "var(--ink-secondary)" }}>{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
