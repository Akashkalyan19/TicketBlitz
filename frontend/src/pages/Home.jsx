import { useState, useEffect, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  Search,
  MapPin,
  Calendar,
  ArrowRight,
  Sparkles,
  Music,
  Film,
  Trophy,
  Mic2,
  ShieldCheck,
  Zap,
  Radio,
  QrCode,
  Users,
} from "lucide-react";
import { getEvents, getHealth, getMetrics, formatPrice } from "../api/ticketApi";
import EventPoster from "../components/EventPoster";

const CATEGORIES = ["All", "Concert", "Conference", "Cinema", "Sports"];

const CATEGORY_ICON = {
  Concert: Music,
  Conference: Mic2,
  Cinema: Film,
  Sports: Trophy,
};

export default function Home() {
  const [events, setEvents] = useState([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("date");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [telemetry, setTelemetry] = useState(null);

  const fetchEvents = useCallback(async () => {
    try {
      setError("");
      const data = await getEvents({ category, q: search });
      setEvents(data);
    } catch {
      setError("Unable to load events right now. Please check your API connection.");
    } finally {
      setLoading(false);
    }
  }, [category, search]);

  useEffect(() => {
    const timer = setTimeout(fetchEvents, search ? 200 : 0);
    return () => clearTimeout(timer);
  }, [fetchEvents, search]);

  useEffect(() => {
    Promise.all([getHealth(), getMetrics()])
      .then(([health, metrics]) => setTelemetry({ health, metrics }))
      .catch(() => setTelemetry(null));
  }, []);

  const sortedEvents = useMemo(() => {
    const copy = [...events];
    if (sortBy === "price") {
      copy.sort((a, b) => (a.min_price_cents || 0) - (b.min_price_cents || 0));
    } else if (sortBy === "availability") {
      copy.sort((a, b) => (b.available_seats || 0) - (a.available_seats || 0));
    } else {
      copy.sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
    }
    return copy;
  }, [events, sortBy]);

  const featuredEvent =
    category === "All" && !search.trim() && sortedEvents.length > 0
      ? sortedEvents[0]
      : null;

  const formatDateLong = (dateString) =>
    new Date(dateString).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const getDateParts = (dateString) => {
    const d = new Date(dateString);
    return {
      month: d.toLocaleDateString("en-US", { month: "short" }).toUpperCase(),
      day: String(d.getDate()).padStart(2, "0"),
    };
  };

  return (
    <main className="flex-1 w-full">
      {/* Spotlight Hero */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-5">
        {featuredEvent ? (
          <div
            className="rounded-2xl overflow-hidden border grid lg:grid-cols-12"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            {/* Left Copy */}
            <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-[#E63B20]/10 text-[#E63B20]">
                  <Sparkles className="w-3.5 h-3.5" />
                  Featured Event · Real-Time Seat Locking
                </div>

                <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold leading-[1.05]">
                  {featuredEvent.title}
                </h1>

                <p
                  className="text-sm sm:text-base max-w-xl"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {featuredEvent.description}
                </p>

                <div
                  className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm pt-1"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-4 h-4" />
                    {formatDateLong(featuredEvent.event_date)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-4 h-4" />
                    {featuredEvent.venue}, {featuredEvent.city}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  to={`/event/${featuredEvent.id}`}
                  className="px-6 py-3 rounded-xl font-semibold text-sm btn-primary inline-flex items-center gap-2"
                >
                  Get Tickets · From {formatPrice(featuredEvent.min_price_cents)}
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/engine"
                  className="px-4 py-3 rounded-xl font-semibold text-sm btn-secondary inline-flex items-center gap-2"
                >
                  <Zap className="w-4 h-4" style={{ color: "var(--accent)" }} />
                  Launch Race Lab
                </Link>
                <span
                  className="text-xs font-semibold px-3 py-1.5 rounded-full"
                  style={{
                    backgroundColor: "var(--emerald-soft)",
                    color: "var(--emerald)",
                  }}
                >
                  {featuredEvent.available_seats} seats open
                </span>
              </div>
            </div>

            {/* Right Bespoke Poster */}
            <EventPoster
              themeKey={featuredEvent.poster_theme}
              category={featuredEvent.category}
              className="lg:col-span-5 min-h-[240px] lg:min-h-full p-8"
            >
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-white/15 backdrop-blur-sm uppercase tracking-wider">
                  {featuredEvent.category}
                </span>
                <span className="font-mono-tech text-xs opacity-85">
                  {featuredEvent.city.toUpperCase()}
                </span>
              </div>

              <div className="my-auto py-6">
                <div className="font-mono-tech text-xs uppercase tracking-widest opacity-80">
                  Reserved Seating · Signed QR Pass
                </div>
                <div className="font-display text-5xl font-bold mt-1">
                  {getDateParts(featuredEvent.event_date).month}{" "}
                  {getDateParts(featuredEvent.event_date).day}
                </div>
              </div>

              <div className="flex items-center justify-between text-xs border-t border-white/25 pt-3">
                <span className="opacity-90 truncate pr-3">{featuredEvent.venue}</span>
                <span className="font-mono-tech font-bold shrink-0">
                  {formatPrice(featuredEvent.min_price_cents)} –{" "}
                  {formatPrice(featuredEvent.max_price_cents)}
                </span>
              </div>
            </EventPoster>
          </div>
        ) : (
          <div className="py-4">
            <h1 className="font-display text-3xl sm:text-4xl font-bold">
              Upcoming Live Events
            </h1>
            <p className="text-sm mt-1" style={{ color: "var(--ink-secondary)" }}>
              Concerts, cinema screenings, engineering summits, and championship games.
            </p>
          </div>
        )}
      </section>

      {/* Architecture Credibility Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-6">
        <div
          className="rounded-xl border px-4 py-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {[
            {
              icon: ShieldCheck,
              label: "Deadlock-Free Row Locks",
              sub: "ORDER BY id ASC FOR UPDATE",
              color: "var(--emerald)",
            },
            {
              icon: Radio,
              label: telemetry?.health?.status === "ok"
                ? `Live · ${telemetry.health.db_latency_ms}ms DB RTT`
                : "PG LISTEN/NOTIFY SSE",
              sub: telemetry?.health?.pg_notify_active
                ? "Multi-instance pub/sub active"
                : "Real-time seat map sync",
              color: "var(--cobalt)",
            },
            {
              icon: Zap,
              label: "Advisory-Lock Idempotency",
              sub: "Zero duplicate charges on retry",
              color: "var(--amber)",
            },
            {
              icon: QrCode,
              label: "HMAC-Signed QR Passes",
              sub: "Gate check-in blocks double entry",
              color: "var(--accent)",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: "var(--bg-subtle)" }}
                >
                  <Icon className="w-4 h-4" style={{ color: item.color }} />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold truncate">{item.label}</div>
                  <div
                    className="font-mono-tech text-[10px] truncate"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {item.sub}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Discovery Controls + Grid */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-16 pt-1">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-7">
          {/* Category Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className="px-4 py-2 rounded-full text-xs sm:text-sm font-semibold border transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--ink-primary)" : "var(--bg-surface)",
                    color: active ? "var(--bg-canvas)" : "var(--ink-secondary)",
                    borderColor: active ? "var(--ink-primary)" : "var(--border-subtle)",
                  }}
                >
                  {cat === "All" ? "All Events" : cat}
                </button>
              );
            })}
          </div>

          {/* Search & Sort */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative sm:w-64">
              <Search
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--ink-muted)" }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search artist, venue, city..."
                className="w-full pl-10 pr-3.5 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-primary)",
                }}
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-3.5 py-2 rounded-xl border text-sm font-medium focus:outline-none cursor-pointer"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink-primary)",
              }}
              aria-label="Sort events"
            >
              <option value="date">Soonest Date</option>
              <option value="price">Lowest Price</option>
              <option value="availability">Most Seats Open</option>
            </select>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="surface-card rounded-2xl overflow-hidden h-80 animate-pulse"
              >
                <div className="h-36" style={{ backgroundColor: "var(--bg-subtle)" }} />
                <div className="p-5 space-y-3">
                  <div className="h-4 w-1/3 rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                  <div className="h-6 w-4/5 rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                  <div className="h-4 w-2/3 rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Error */}
        {!loading && error && (
          <div className="surface-card rounded-2xl p-10 text-center max-w-md mx-auto">
            <h2 className="font-display text-xl font-bold mb-2">
              Unable to load events
            </h2>
            <p className="text-sm mb-5" style={{ color: "var(--ink-secondary)" }}>
              {error}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                fetchEvents();
              }}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
            >
              Try Again
            </button>
          </div>
        )}

        {/* Empty */}
        {!loading && !error && sortedEvents.length === 0 && (
          <div className="surface-card rounded-2xl p-12 text-center">
            <h3 className="font-display text-xl font-bold mb-1">
              No events match your search
            </h3>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Try another keyword or reset your category filter.
            </p>
          </div>
        )}

        {/* Event Cards Grid */}
        {!loading && !error && sortedEvents.length > 0 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {sortedEvents.map((ev) => {
              const CatIcon = CATEGORY_ICON[ev.category] || Music;
              const date = getDateParts(ev.event_date);
              const total = ev.total_seats || 100;
              const avail = ev.available_seats || 0;
              const takenPct = Math.min(100, Math.round(((total - avail) / total) * 100));
              const lowInventory = avail > 0 && takenPct >= 40;

              return (
                <Link
                  key={ev.id}
                  to={`/event/${ev.id}`}
                  className="surface-card surface-card-interactive rounded-2xl overflow-hidden flex flex-col justify-between group"
                >
                  <div>
                    <EventPoster
                      themeKey={ev.poster_theme}
                      category={ev.category}
                      className="h-36 p-4"
                    >
                      <div className="flex items-start justify-between">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-black/30 backdrop-blur-sm">
                          <CatIcon className="w-3.5 h-3.5" />
                          {ev.category}
                        </span>

                        <div className="bg-white text-[#111111] rounded-lg px-2.5 py-1 text-center shadow-sm">
                          <div className="font-mono-tech text-[10px] font-bold text-[#E63B20] leading-none">
                            {date.month}
                          </div>
                          <div className="font-display text-lg font-bold leading-tight">
                            {date.day}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] font-mono-tech opacity-90">
                        <span>{ev.city.toUpperCase()}</span>
                        <span>{takenPct}% CLAIMED</span>
                      </div>
                    </EventPoster>

                    <div className="p-5 space-y-3">
                      <h2 className="font-display text-lg font-bold leading-snug group-hover:text-[#E63B20] transition-colors">
                        {ev.title}
                      </h2>

                      <div className="space-y-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 shrink-0" />
                          <span>{formatDateLong(ev.event_date)}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {ev.venue} · {ev.city}
                          </span>
                        </div>
                      </div>

                      {/* Occupancy Progress Bar */}
                      <div className="space-y-1 pt-0.5">
                        <div
                          className="h-1.5 rounded-full overflow-hidden"
                          style={{ backgroundColor: "var(--bg-subtle)" }}
                        >
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${takenPct}%`,
                              backgroundColor:
                                avail === 0
                                  ? "var(--ink-muted)"
                                  : lowInventory
                                  ? "var(--amber)"
                                  : "var(--emerald)",
                            }}
                          />
                        </div>
                        {ev.waitlist_count > 0 && (
                          <div
                            className="inline-flex items-center gap-1 text-[10px] font-medium"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            <Users className="w-3 h-3" />
                            {ev.waitlist_count} waiting for releases
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div
                    className="px-5 py-3.5 border-t flex items-center justify-between gap-2"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div>
                      <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        From
                      </div>
                      <div className="font-display text-lg font-bold leading-none">
                        {formatPrice(ev.min_price_cents)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
                        style={{
                          backgroundColor:
                            avail === 0
                              ? "var(--bg-subtle)"
                              : lowInventory
                              ? "var(--amber-soft)"
                              : "var(--emerald-soft)",
                          color:
                            avail === 0
                              ? "var(--ink-muted)"
                              : lowInventory
                              ? "var(--amber)"
                              : "var(--emerald)",
                        }}
                      >
                        {avail === 0 ? "Sold Out" : `${avail} left`}
                      </span>
                      <span className="text-xs font-semibold inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                        Seats <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
