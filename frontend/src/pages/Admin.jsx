import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Shield,
  Plus,
  RefreshCw,
  Tag,
  DollarSign,
  Users,
  Ticket,
  Trash2,
  ClipboardList,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import {
  getAdminAnalytics,
  createAdminEvent,
  getAdminAudit,
  getAdminPromos,
  createAdminPromo,
  triggerAdminCleanup,
  extractErrorMessage,
  formatPrice,
} from "../api/ticketApi";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";

export default function Admin() {
  const { isAdmin, initializing, loginDemo } = useAuth();
  const { pushToast } = useToast();

  const [analytics, setAnalytics] = useState(null);
  const [audit, setAudit] = useState([]);
  const [auditFilter, setAuditFilter] = useState("all");
  const [promos, setPromos] = useState([]);
  const [loading, setLoading] = useState(false);

  const [eventForm, setEventForm] = useState({
    title: "",
    category: "Concert",
    venue: "",
    city: "",
    description: "",
    event_date: new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 16),
    rows_count: 8,
    cols_count: 10,
    base_price_dollars: 55,
  });

  const [promoForm, setPromoForm] = useState({
    code: "",
    discount_type: "percent",
    discount_value: 15,
    min_subtotal_dollars: 0,
    max_uses: 100,
  });

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [aData, audData, pData] = await Promise.all([
        getAdminAnalytics(),
        getAdminAudit({ entityType: auditFilter, limit: 35 }),
        getAdminPromos(),
      ]);
      setAnalytics(aData);
      setAudit(audData);
      setPromos(pData);
    } catch (err) {
      pushToast(extractErrorMessage(err, "Failed to load organizer dashboard."), {
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }, [isAdmin, auditFilter, pushToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateEvent = async (e) => {
    e.preventDefault();
    try {
      const res = await createAdminEvent({
        title: eventForm.title,
        category: eventForm.category,
        venue: eventForm.venue,
        city: eventForm.city,
        description: eventForm.description,
        event_date: new Date(eventForm.event_date).toISOString(),
        rows_count: Number(eventForm.rows_count),
        cols_count: Number(eventForm.cols_count),
        base_price_cents: Math.round(Number(eventForm.base_price_dollars) * 100),
      });
      pushToast(
        `Created "${res.event.title}" with ${res.seats_created} seats!`,
        { type: "success" }
      );
      setEventForm((prev) => ({
        ...prev,
        title: "",
        venue: "",
        city: "",
        description: "",
      }));
      loadAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not create event."), { type: "error" });
    }
  };

  const handleCreatePromo = async (e) => {
    e.preventDefault();
    try {
      await createAdminPromo({
        code: promoForm.code.toUpperCase(),
        discount_type: promoForm.discount_type,
        discount_value:
          promoForm.discount_type === "fixed"
            ? Math.round(Number(promoForm.discount_value) * 100)
            : Number(promoForm.discount_value),
        min_subtotal_cents: Math.round(Number(promoForm.min_subtotal_dollars) * 100),
        max_uses: promoForm.max_uses ? Number(promoForm.max_uses) : null,
      });
      pushToast(`Promo ${promoForm.code.toUpperCase()} created!`, { type: "success" });
      setPromoForm((prev) => ({ ...prev, code: "" }));
      loadAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not create promo."), { type: "error" });
    }
  };

  const handleRunCleanup = async () => {
    try {
      await triggerAdminCleanup();
      pushToast("Background cleanup & recovery workers executed.", { type: "success" });
      loadAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Cleanup failed."), { type: "error" });
    }
  };

  if (!initializing && !isAdmin) {
    return (
      <main className="flex-1 max-w-xl mx-auto w-full px-4 sm:px-6 py-16">
        <div className="surface-card rounded-2xl p-10 text-center space-y-4">
          <Shield className="w-10 h-10 mx-auto" style={{ color: "var(--cobalt)" }} />
          <h1 className="font-display text-2xl font-bold">Organizer Privileges Required</h1>
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            This dashboard is protected by JWT role-based access control (<code className="font-mono-tech">role === &apos;admin&apos;</code>).
          </p>
          <button
            type="button"
            onClick={() => loginDemo("admin")}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
          >
            Sign In as Demo Organizer
          </button>
        </div>
      </main>
    );
  }

  const s = analytics?.summary || {};
  const tierChart = (analytics?.revenue_by_tier || []).map((t) => ({
    tier: t.tier,
    revenue: Number((t.revenue_cents / 100).toFixed(2)),
    booked: t.booked_seats,
  }));

  return (
    <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-10 space-y-8">
      <div
        className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b pb-6"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div>
          <span
            className="font-mono-tech text-xs uppercase tracking-wider font-semibold"
            style={{ color: "var(--cobalt)" }}
          >
            RBAC Admin Console
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold mt-1">
            Organizer Dashboard
          </h1>
          <p className="text-sm mt-1" style={{ color: "var(--ink-secondary)" }}>
            Revenue analytics, dynamic event provisioning, promo codes, and immutable audit ledger.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRunCleanup}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Run Cleanup Now
          </button>
          <button
            type="button"
            onClick={loadAll}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-primary inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Gross Revenue", value: formatPrice(s.gross_revenue_cents || 0), icon: DollarSign },
          { label: "Net Revenue", value: formatPrice(s.net_revenue_cents || 0), icon: DollarSign },
          { label: "Occupancy", value: `${s.occupancy_pct ?? 0}%`, icon: Ticket },
          { label: "Confirmed Orders", value: s.confirmed_bookings ?? 0, icon: Shield },
          { label: "Gate Check-Ins", value: s.checked_in_tickets ?? 0, icon: Users },
          { label: "Waitlist Queue", value: s.waitlist_total ?? 0, icon: Users },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="surface-card rounded-xl p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                <Icon className="w-3.5 h-3.5" />
                <span>{kpi.label}</span>
              </div>
              <div className="font-mono-tech text-xl font-bold">{kpi.value}</div>
            </div>
          );
        })}
      </div>

      {/* Revenue Chart + Event Breakdown */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 surface-card rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-lg font-bold">Booked Value by Tier ($)</h2>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tierChart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="tier" tick={{ fill: "var(--ink-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "var(--ink-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    fontSize: "12px",
                    borderRadius: "10px",
                  }}
                />
                <Bar dataKey="revenue" fill="#e63b20" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 surface-card rounded-2xl p-5 space-y-3 overflow-x-auto">
          <h2 className="font-display text-lg font-bold">Event Performance</h2>
          <table className="w-full text-xs text-left min-w-[480px]">
            <thead>
              <tr className="border-b" style={{ borderColor: "var(--border-subtle)", color: "var(--ink-muted)" }}>
                <th className="py-2 pr-3 font-semibold">Event</th>
                <th className="py-2 px-2 font-semibold">City</th>
                <th className="py-2 px-2 font-semibold">Booked</th>
                <th className="py-2 px-2 font-semibold">Occupancy</th>
                <th className="py-2 pl-2 font-semibold text-right">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
              {(analytics?.revenue_by_event || []).map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2.5 pr-3 font-medium">
                    <Link to={`/event/${ev.id}`} className="hover:underline">
                      {ev.title}
                    </Link>
                  </td>
                  <td className="py-2.5 px-2" style={{ color: "var(--ink-secondary)" }}>{ev.city}</td>
                  <td className="py-2.5 px-2 font-mono-tech">
                    {ev.booked_seats}/{ev.total_seats}
                  </td>
                  <td className="py-2.5 px-2 font-mono-tech">{ev.occupancy_pct}%</td>
                  <td className="py-2.5 pl-2 font-mono-tech font-bold text-right">
                    {formatPrice(ev.revenue_cents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Event + Promo Codes */}
      <div className="grid lg:grid-cols-12 gap-6">
        <form onSubmit={handleCreateEvent} className="lg:col-span-7 surface-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <h2 className="font-display text-lg font-bold">Create New Event &amp; Auto-Generate Seat Map</h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <input
              required
              placeholder="Event title"
              value={eventForm.title}
              onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
              className="sm:col-span-2 px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <select
              value={eventForm.category}
              onChange={(e) => setEventForm({ ...eventForm, category: e.target.value })}
              className="px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            >
              <option>Concert</option>
              <option>Conference</option>
              <option>Cinema</option>
              <option>Sports</option>
            </select>
            <input
              type="datetime-local"
              required
              value={eventForm.event_date}
              onChange={(e) => setEventForm({ ...eventForm, event_date: e.target.value })}
              className="px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <input
              required
              placeholder="Venue"
              value={eventForm.venue}
              onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
              className="px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <input
              required
              placeholder="City"
              value={eventForm.city}
              onChange={(e) => setEventForm({ ...eventForm, city: e.target.value })}
              className="px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <textarea
              required
              minLength={10}
              rows={2}
              placeholder="Short description..."
              value={eventForm.description}
              onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
              className="sm:col-span-2 px-3.5 py-2.5 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <label className="space-y-1">
              <span style={{ color: "var(--ink-muted)" }}>Rows (3–15)</span>
              <input
                type="number"
                min={3}
                max={15}
                value={eventForm.rows_count}
                onChange={(e) => setEventForm({ ...eventForm, rows_count: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border font-mono-tech"
                style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span style={{ color: "var(--ink-muted)" }}>Cols (4–14)</span>
                <input
                  type="number"
                  min={4}
                  max={14}
                  value={eventForm.cols_count}
                  onChange={(e) => setEventForm({ ...eventForm, cols_count: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border font-mono-tech"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--ink-muted)" }}>Base Price ($)</span>
                <input
                  type="number"
                  min={5}
                  value={eventForm.base_price_dollars}
                  onChange={(e) => setEventForm({ ...eventForm, base_price_dollars: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border font-mono-tech"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                />
              </label>
            </div>
          </div>

          <button type="submit" className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer">
            Publish Event ({eventForm.rows_count * eventForm.cols_count} Seats)
          </button>
        </form>

        <div className="lg:col-span-5 surface-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4" style={{ color: "var(--emerald)" }} />
            <h2 className="font-display text-lg font-bold">Promo Codes</h2>
          </div>

          <form onSubmit={handleCreatePromo} className="grid grid-cols-2 gap-2 text-xs">
            <input
              required
              placeholder="CODE (e.g. LAUNCH25)"
              value={promoForm.code}
              onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value.toUpperCase() })}
              className="col-span-2 px-3 py-2 rounded-xl border font-mono-tech uppercase"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <select
              value={promoForm.discount_type}
              onChange={(e) => setPromoForm({ ...promoForm, discount_type: e.target.value })}
              className="px-3 py-2 rounded-xl border"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            >
              <option value="percent">% Percent</option>
              <option value="fixed">$ Fixed</option>
            </select>
            <input
              type="number"
              min={1}
              required
              value={promoForm.discount_value}
              onChange={(e) => setPromoForm({ ...promoForm, discount_value: e.target.value })}
              className="px-3 py-2 rounded-xl border font-mono-tech"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            />
            <button type="submit" className="col-span-2 py-2 rounded-xl text-xs font-semibold btn-secondary cursor-pointer">
              Add Promo Code
            </button>
          </form>

          <div className="space-y-2 max-h-48 overflow-y-auto">
            {promos.map((p) => (
              <div
                key={p.id}
                className="px-3 py-2 rounded-xl border flex items-center justify-between text-xs"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div>
                  <span className="font-mono-tech font-bold">{p.code}</span>
                  <span className="ml-2" style={{ color: "var(--ink-secondary)" }}>
                    {p.discount_type === "percent"
                      ? `${p.discount_value}% off`
                      : `${formatPrice(p.discount_value)} off`}
                  </span>
                </div>
                <span className="font-mono-tech text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {p.uses_count}/{p.max_uses ?? "∞"} used
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Immutable Audit Ledger */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div
          className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <h2 className="font-display text-lg font-bold">Immutable Audit Event Ledger</h2>
          </div>

          <select
            value={auditFilter}
            onChange={(e) => setAuditFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <option value="all">All Entities</option>
            <option value="hold">Holds</option>
            <option value="booking">Bookings</option>
            <option value="payment">Payments</option>
            <option value="ticket">Tickets</option>
            <option value="system">System / Lab</option>
          </select>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y font-mono-tech text-[11px]" style={{ borderColor: "var(--border-subtle)" }}>
          {audit.length === 0 ? (
            <p className="p-8 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
              No audit records match this filter yet.
            </p>
          ) : (
            audit.map((a) => (
              <div key={a.id} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--accent)",
                    }}
                  >
                    {a.action}
                  </span>
                  <span style={{ color: "var(--ink-secondary)" }}>
                    {a.actor_email || "system"}
                  </span>
                  <span className="truncate max-w-md" style={{ color: "var(--ink-muted)" }}>
                    {JSON.stringify(a.metadata)}
                  </span>
                </div>
                <span className="text-[10px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                  {new Date(a.created_at).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
