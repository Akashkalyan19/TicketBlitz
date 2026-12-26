import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Ticket,
  Clock,
  Trash2,
  ArrowRight,
  ShieldCheck,
  Radio,
  Bell,
} from "lucide-react";
import {
  getEvent,
  getSeats,
  getActiveHolds,
  releaseHold,
  joinWaitlist,
  subscribeToEventStream,
  extractErrorMessage,
  formatPrice,
} from "../api/ticketApi";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";
import SeatGrid from "../components/SeatGrid";
import BookingModal from "../components/BookingModal";
import Timer from "../components/Timer";

export default function EventPage() {
  const { id } = useParams();
  const { user, isAuthenticated, openAuthModal } = useAuth();
  const { pushToast } = useToast();

  const [event, setEvent] = useState(null);
  const [seats, setSeats] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [flashingIds, setFlashingIds] = useState([]);
  const [activeHolds, setActiveHolds] = useState([]);
  const [modalState, setModalState] = useState(null);
  const [sseStatus, setSseStatus] = useState("connecting");
  const [pgNotifyActive, setPgNotifyActive] = useState(false);
  const [activityFeed, setActivityFeed] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const wasReconnectingRef = useRef(false);

  const fetchAll = useCallback(async () => {
    try {
      const [eventData, seatsData] = await Promise.all([getEvent(id), getSeats(id)]);
      setEvent(eventData);
      setSeats(seatsData);

      const availIds = new Set(
        seatsData.filter((s) => s.status === "available").map((s) => s.id)
      );
      setSelectedIds((prev) => prev.filter((sid) => availIds.has(sid)));

      if (isAuthenticated) {
        try {
          const holds = await getActiveHolds(id);
          setActiveHolds(holds);
        } catch {
          setActiveHolds([]);
        }
      } else {
        setActiveHolds([]);
      }
    } catch {
      setError("Failed to load event or seat map.");
    } finally {
      setLoading(false);
    }
  }, [id, isAuthenticated]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Direct in-place SSE state patching (zero thundering-herd HTTP refetches!)
  useEffect(() => {
    return subscribeToEventStream(
      id,
      (payload) => {
        const affected = new Set((payload.seat_ids || []).map(Number));
        if (affected.size === 0) return;

        setSeats((prev) =>
          prev.map((seat) => {
            if (!affected.has(seat.id)) return seat;
            const isMine =
              Boolean(user?.email) &&
              Boolean(payload.held_by) &&
              payload.held_by.toLowerCase() === user.email.toLowerCase();
            return {
              ...seat,
              status: payload.status,
              hold_id: isMine ? payload.hold_id : null,
              held_by: payload.held_by || null,
              held_by_me: isMine,
              hold_expires_at: payload.hold_expires_at || null,
            };
          })
        );

        // Deselect if someone else grabbed a seat we had clicked
        if (payload.status !== "available") {
          setSelectedIds((prev) => prev.filter((sid) => !affected.has(sid)));
        }

        // Trigger visual flash animation on updated seats
        const flashList = Array.from(affected);
        setFlashingIds((prev) => Array.from(new Set([...prev, ...flashList])));
        setTimeout(() => {
          setFlashingIds((prev) => prev.filter((sid) => !affected.has(sid)));
        }, 950);

        const codes = payload.seat_codes?.length
          ? payload.seat_codes.join(", ")
          : `${affected.size} seat(s)`;
        setActivityFeed((prev) => [
          {
            id: `${Date.now()}-${Math.random()}`,
            text: `${codes} → ${payload.action}`,
            status: payload.status,
            at: new Date().toLocaleTimeString(),
          },
          ...prev.slice(0, 6),
        ]);
      },
      (status, info) => {
        setSseStatus(status);
        if (info?.pg_notify_active !== undefined) {
          setPgNotifyActive(Boolean(info.pg_notify_active));
        }
        // Only full resync on reconnect after a drop
        if (status === "reconnecting") {
          wasReconnectingRef.current = true;
        } else if (status === "live" && wasReconnectingRef.current) {
          wasReconnectingRef.current = false;
          fetchAll();
        }
      }
    );
  }, [id, user?.email, fetchAll]);

  const handleSeatClick = (seat) => {
    if (seat.held_by_me) {
      const matchedHold = activeHolds.find((h) => h.hold_id === seat.hold_id);
      setModalState({
        mode: "resume",
        existingHold: matchedHold || {
          hold_id: seat.hold_id,
          event_id: Number(id),
          user_email: seat.held_by,
          expires_at: seat.hold_expires_at,
          seats: [seat],
          total_cents: seat.price_cents,
        },
      });
      return;
    }

    if (seat.status !== "available") return;

    setSelectedIds((prev) => {
      if (prev.includes(seat.id)) return prev.filter((sid) => sid !== seat.id);
      if (prev.length >= 6) {
        pushToast("Maximum 6 seats per reservation.", { type: "info" });
        return prev;
      }
      return [...prev, seat.id];
    });
  };

  const handleSuggestSeats = (suggestedIds, qty, tier) => {
    if (!suggestedIds.length) {
      pushToast(
        `Could not find ${qty} adjacent available seats${tier ? ` in ${tier}` : ""}.`,
        { type: "info" }
      );
      return;
    }
    setSelectedIds(suggestedIds);
    const codes = seats
      .filter((s) => suggestedIds.includes(s.id))
      .map((s) => s.seat_code)
      .join(", ");
    pushToast(`Selected best available: ${codes}`, { type: "success" });
  };

  const handleDiscardActiveHold = async (holdId) => {
    try {
      await releaseHold(holdId);
      pushToast("Hold released.", { type: "info" });
      fetchAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not release hold."), { type: "error" });
    }
  };

  const handleJoinWaitlist = async () => {
    if (!isAuthenticated) {
      openAuthModal("Sign in to join the waitlist for seat releases.");
      return;
    }
    try {
      await joinWaitlist(Number(id), 2);
      pushToast("You're on the waitlist! We'll flag releases automatically.", {
        type: "success",
      });
      fetchAll();
    } catch (err) {
      pushToast(extractErrorMessage(err, "Could not join waitlist."), { type: "error" });
    }
  };

  const availableCount = seats.filter((s) => s.status === "available").length;
  const selectedSeats = seats.filter((s) => selectedIds.includes(s.id));
  const selectedTotalCents = selectedSeats.reduce((sum, s) => sum + s.price_cents, 0);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-10">
        <div className="surface-card rounded-2xl h-96 animate-pulse" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="surface-card rounded-2xl p-8 max-w-md text-center">
          <h2 className="font-display text-xl font-bold mb-2">Event Unavailable</h2>
          <p className="text-sm mb-5" style={{ color: "var(--ink-secondary)" }}>
            {error || "This event could not be found."}
          </p>
          <Link to="/" className="inline-block px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary">
            Back to Events
          </Link>
        </div>
      </div>
    );
  }

  const formattedDate = new Date(event.event_date).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <main className="flex-1 w-full pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
            style={{ color: "var(--ink-secondary)" }}
          >
            <ArrowLeft className="w-4 h-4" />
            Back to all events
          </Link>

          {/* Real-Time SSE Status Pill */}
          <div
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-mono-tech text-[11px] font-semibold"
            style={{
              backgroundColor:
                sseStatus === "live" ? "var(--emerald-soft)" : "var(--amber-soft)",
              borderColor: sseStatus === "live" ? "var(--emerald)" : "var(--amber)",
              color: sseStatus === "live" ? "var(--emerald)" : "var(--amber)",
            }}
          >
            <Radio className={`w-3 h-3 ${sseStatus === "live" ? "live-dot" : ""}`} />
            {sseStatus === "live"
              ? pgNotifyActive
                ? "LIVE · PG NOTIFY"
                : "LIVE SSE"
              : "RECONNECTING..."}
          </div>
        </div>

        {/* Event Header */}
        <div className="surface-card rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  color: "var(--ink-primary)",
                }}
              >
                {event.category}
              </span>
              <span
                className="text-xs font-semibold px-2.5 py-0.5 rounded-full"
                style={{
                  backgroundColor:
                    availableCount > 0 ? "var(--emerald-soft)" : "var(--amber-soft)",
                  color: availableCount > 0 ? "var(--emerald)" : "var(--amber)",
                }}
              >
                {availableCount} seats available
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold">{event.title}</h1>

            <div
              className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm"
              style={{ color: "var(--ink-secondary)" }}
            >
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4" />
                {formattedDate}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-4 h-4" />
                {event.venue}, {event.city}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap lg:flex-col items-end gap-2 shrink-0">
            <div className="lg:text-right">
              <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                Ticket range
              </div>
              <div className="font-display text-2xl font-bold">
                {formatPrice(event.min_price_cents)} – {formatPrice(event.max_price_cents)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleJoinWaitlist}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              Waitlist Alerts
            </button>
          </div>
        </div>

        {/* Main 2-Column Layout */}
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-4">
            <SeatGrid
              seats={seats}
              selectedSeatIds={selectedIds}
              flashingSeatIds={flashingIds}
              onSeatClick={handleSeatClick}
              onSuggestSeats={handleSuggestSeats}
            />

            {/* Live SSE Transition Feed */}
            {activityFeed.length > 0 && (
              <div className="surface-card rounded-xl p-4 space-y-2">
                <div
                  className="font-mono-tech text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5"
                  style={{ color: "var(--ink-muted)" }}
                >
                  <Radio className="w-3 h-3 text-[#10B981]" />
                  Live Seat Transitions (SSE Stream)
                </div>
                <div className="flex flex-wrap gap-2">
                  {activityFeed.map((item) => (
                    <span
                      key={item.id}
                      className="font-mono-tech text-[11px] px-2.5 py-1 rounded-md border"
                      style={{
                        backgroundColor: "var(--bg-subtle)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--ink-secondary)",
                      }}
                    >
                      {item.text} · {item.at}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Sidebar: Order Summary Cart */}
          <aside className="lg:col-span-4 lg:sticky lg:top-22 space-y-4">
            {activeHolds.length > 0 && (
              <div
                className="surface-card rounded-2xl p-5 space-y-3 border"
                style={{ borderColor: "var(--amber)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 text-xs font-semibold"
                    style={{ color: "var(--amber)" }}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Active Reservation
                  </span>
                  <Timer expiresAt={activeHolds[0].expires_at} onExpire={fetchAll} />
                </div>

                <div className="text-sm font-medium">
                  Seats: <strong>{activeHolds[0].seats.map((s) => s.seat_code).join(", ")}</strong>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setModalState({ mode: "resume", existingHold: activeHolds[0] })
                    }
                    className="flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold btn-primary cursor-pointer"
                  >
                    Complete Checkout
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDiscardActiveHold(activeHolds[0].hold_id)}
                    className="p-2.5 rounded-xl btn-secondary cursor-pointer"
                    title="Release held seats"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">Your Selection</h2>
                {selectedSeats.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-xs font-medium hover:underline cursor-pointer"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Clear all
                  </button>
                )}
              </div>

              {selectedSeats.length === 0 ? (
                <div
                  className="py-8 px-4 rounded-xl text-center space-y-2 border border-dashed"
                  style={{
                    backgroundColor: "var(--bg-subtle)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <Ticket className="w-7 h-7 mx-auto" style={{ color: "var(--ink-muted)" }} />
                  <p className="text-sm font-medium">No seats selected yet</p>
                  <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    Click seats on the map or try <strong>Best Available</strong>.
                  </p>
                </div>
              ) : (
                <>
                  <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                    {selectedSeats.map((seat) => (
                      <div
                        key={seat.id}
                        className="py-2.5 flex items-center justify-between gap-2 text-sm"
                      >
                        <div>
                          <div className="font-semibold">
                            Row {seat.row_label} · Seat {seat.col_number}
                          </div>
                          <div className="text-xs" style={{ color: "var(--ink-muted)" }}>
                            {seat.tier} ({seat.seat_code})
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-semibold">{formatPrice(seat.price_cents)}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedIds((prev) => prev.filter((sid) => sid !== seat.id))
                            }
                            className="text-xs hover:text-[#E63B20] cursor-pointer"
                            style={{ color: "var(--ink-muted)" }}
                            aria-label={`Remove seat ${seat.seat_code}`}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div
                    className="pt-4 border-t space-y-2 text-sm"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div
                      className="flex justify-between text-xs"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      <span>Promo codes supported</span>
                      <span className="font-mono-tech">BLITZ20</span>
                    </div>
                    <div className="flex justify-between items-baseline pt-1">
                      <span className="font-semibold">Subtotal</span>
                      <span className="font-display text-2xl font-bold">
                        {formatPrice(selectedTotalCents)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (!isAuthenticated) {
                        openAuthModal("Sign in (or click Demo Buyer) to reserve your seats.");
                        return;
                      }
                      setModalState({ mode: "new" });
                    }}
                    className="w-full py-3 px-4 rounded-xl font-semibold text-sm btn-primary flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Continue to Checkout
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              )}

              <div
                className="pt-3 border-t flex items-center gap-2 text-xs"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-muted)",
                }}
              >
                <ShieldCheck className="w-4 h-4 shrink-0 text-[#0F9D58]" />
                <span>
                  Protected by <code className="font-mono-tech">FOR UPDATE</code> row locks &amp; 10-minute exclusive holds.
                </span>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {modalState && (
        <BookingModal
          event={event}
          seatsToHold={selectedSeats}
          existingHold={modalState.existingHold || null}
          onClose={() => {
            setModalState(null);
            fetchAll();
          }}
          onCompleted={() => {
            setSelectedIds([]);
            fetchAll();
          }}
        />
      )}
    </main>
  );
}
