import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { Ticket, Trash2, Bell, LogIn, RefreshCw } from "lucide-react";
import {
  getBookings,
  cancelBooking,
  refundBooking,
  getMyWaitlist,
  leaveWaitlist,
  extractErrorMessage,
  formatPrice,
} from "../api/ticketApi";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";
import TicketPass from "../components/TicketPass";

export default function MyTickets() {
  const { user, isAuthenticated, initializing, openAuthModal, loginDemo } = useAuth();
  const { pushToast } = useToast();
  const [bookings, setBookings] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [loading, setLoading] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [bData, wData] = await Promise.all([getBookings(), getMyWaitlist()]);
      setBookings(bData);
      setWaitlist(wData);
    } catch (err) {
      pushToast(extractErrorMessage(err, "Failed to load tickets."), { type: "error" });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, pushToast]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleCancelPending = async (bookingId) => {
    try {
      await cancelBooking(bookingId);
      pushToast("Pending order cancelled and seats released.", { type: "info" });
      fetchAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not cancel order."), { type: "error" });
    }
  };

  const handleRefund = async (booking) => {
    try {
      await refundBooking(booking.booking_id);
      pushToast(
        `Refunded ${booking.booking_code} (${formatPrice(booking.total_cents)}). Seats returned to live map.`,
        { type: "success" }
      );
      fetchAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not refund booking."), { type: "error" });
    }
  };

  const handleLeaveWaitlist = async (entryId) => {
    try {
      await leaveWaitlist(entryId);
      pushToast("Removed from waitlist.", { type: "info" });
      fetchAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not update waitlist."), { type: "error" });
    }
  };

  const confirmed = bookings.filter((b) => b.status === "confirmed");
  const others = bookings.filter((b) => b.status !== "confirmed");

  if (!initializing && !isAuthenticated) {
    return (
      <main className="flex-1 max-w-2xl mx-auto w-full px-4 sm:px-6 py-16">
        <div className="surface-card rounded-2xl p-10 text-center space-y-4">
          <Ticket className="w-10 h-10 mx-auto" style={{ color: "var(--accent)" }} />
          <h1 className="font-display text-2xl font-bold">Sign in to view your passes</h1>
          <p className="text-sm max-w-md mx-auto" style={{ color: "var(--ink-secondary)" }}>
            Bookings are strictly protected by JWT ownership checks so nobody else can look up your tickets by email.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => loginDemo("user")}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
            >
              Try Demo Buyer (Pre-Seeded Passes)
            </button>
            <button
              type="button"
              onClick={() => openAuthModal("")}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-secondary inline-flex items-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign In
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-10 space-y-8">
      <div
        className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b pb-6"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold">My Tickets</h1>
          <p className="text-sm mt-1" style={{ color: "var(--ink-secondary)" }}>
            Signed in as <strong>{user?.email}</strong> · HMAC-signed QR passes &amp; refunds
          </p>
        </div>

        <button
          type="button"
          onClick={fetchAll}
          className="px-4 py-2 rounded-xl text-xs font-semibold btn-secondary inline-flex items-center gap-2 self-start cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {loading && (
        <div className="grid md:grid-cols-2 gap-6">
          {[1, 2].map((i) => (
            <div key={i} className="surface-card rounded-2xl h-64 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && bookings.length === 0 && waitlist.length === 0 && (
        <div className="surface-card rounded-2xl p-12 text-center space-y-2">
          <h3 className="font-display text-lg font-bold">No tickets yet</h3>
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            Grab seats on any upcoming event to see your verifiable QR passes here.
          </p>
          <Link
            to="/"
            className="inline-block mt-3 px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary"
          >
            Browse Events
          </Link>
        </div>
      )}

      {confirmed.length > 0 && (
        <section className="space-y-4">
          <h2
            className="text-xs font-semibold uppercase tracking-wider"
            style={{ color: "var(--emerald)" }}
          >
            Confirmed E-Ticket Passes ({confirmed.length})
          </h2>
          <div className="grid md:grid-cols-2 gap-6">
            {confirmed.map((b) => (
              <TicketPass
                key={b.booking_id}
                booking={b}
                eventTitle={b.event_title}
                eventVenue={`${b.event_venue}, ${b.event_city}`}
                eventDate={b.event_date}
                onRefund={handleRefund}
              />
            ))}
          </div>
        </section>
      )}

      {waitlist.length > 0 && (
        <section className="space-y-3">
          <h2
            className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
            style={{ color: "var(--cobalt)" }}
          >
            <Bell className="w-3.5 h-3.5" />
            Waitlist Alerts ({waitlist.length})
          </h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {waitlist.map((w) => (
              <div
                key={w.id}
                className="surface-card rounded-xl p-4 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-display font-bold text-sm">{w.event_title}</div>
                  <div className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                    {w.desired_qty} seats ·{" "}
                    <span
                      className="font-mono-tech uppercase font-semibold"
                      style={{
                        color: w.status === "notified" ? "var(--emerald)" : "var(--amber)",
                      }}
                    >
                      {w.status}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleLeaveWaitlist(w.id)}
                  className="p-2 rounded-lg btn-secondary cursor-pointer"
                  aria-label="Leave waitlist"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2
            className="text-xs font-semibold uppercase tracking-wider"
            style={{ color: "var(--ink-muted)" }}
          >
            Pending, Cancelled &amp; Refunded ({others.length})
          </h2>
          <div className="space-y-3">
            {others.map((b) => (
              <div
                key={b.booking_id}
                className="surface-card rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tech text-xs font-bold">{b.booking_code}</span>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full capitalize"
                      style={{
                        backgroundColor:
                          b.status === "refunded" ? "var(--cobalt-soft)" : "var(--bg-subtle)",
                        color:
                          b.status === "refunded" ? "var(--cobalt)" : "var(--ink-secondary)",
                      }}
                    >
                      {b.status.replace("_", " ")}
                    </span>
                  </div>
                  <div className="font-display font-bold mt-1">{b.event_title}</div>
                  <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                    Seats: {b.seats.map((s) => s.seat_code).join(", ")} ·{" "}
                    {formatPrice(b.total_cents)}
                  </div>
                </div>

                {b.status === "pending_payment" && (
                  <button
                    type="button"
                    onClick={() => handleCancelPending(b.booking_id)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-secondary inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[#E63B20]" />
                    Cancel Order
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
