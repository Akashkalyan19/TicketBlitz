import { useState } from "react";
import { Link } from "react-router-dom";
import {
  X,
  CreditCard,
  AlertCircle,
  ArrowRight,
  Lock,
  CheckCircle2,
  Repeat,
  Tag,
  ShieldCheck,
} from "lucide-react";
import Timer from "./Timer";
import TicketPass from "./TicketPass";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";
import {
  createHold,
  releaseHold,
  createBooking,
  processPayment,
  cancelBooking,
  validatePromo,
  generateIdempotencyKey,
  extractErrorMessage,
  formatPrice,
} from "../api/ticketApi";

const STEPS = {
  REVIEW: "review",
  PAYMENT: "payment",
  SUCCESS: "success",
  EXPIRED: "expired",
};

export default function BookingModal({
  event,
  seatsToHold,
  existingHold,
  onClose,
  onCompleted,
}) {
  const { user, isAuthenticated, loginDemo } = useAuth();
  const { pushToast } = useToast();

  const [step, setStep] = useState(existingHold ? STEPS.PAYMENT : STEPS.REVIEW);
  const [holdInfo, setHoldInfo] = useState(existingHold || null);
  const [bookingInfo, setBookingInfo] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());
  const [simulateOutcome, setSimulateOutcome] = useState("success");
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [paymentLog, setPaymentLog] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const activeSeats = holdInfo?.seats || seatsToHold || [];
  const rawSubtotalCents = activeSeats.reduce((sum, s) => sum + (s.price_cents || 0), 0);

  const previewDiscountCents = appliedPromo?.pricing?.discount_cents ?? bookingInfo?.discount_cents ?? 0;
  const previewFeeCents =
    bookingInfo?.fee_cents ??
    appliedPromo?.pricing?.fee_cents ??
    Math.round(Math.max(0, rawSubtotalCents - previewDiscountCents) * 0.05);
  const totalDueCents =
    bookingInfo?.total_cents ??
    appliedPromo?.pricing?.total_cents ??
    rawSubtotalCents + previewFeeCents;

  const handleApplyPromo = async () => {
    if (!promoInput.trim()) return;
    setError("");
    try {
      const res = await validatePromo(promoInput.trim(), rawSubtotalCents);
      setAppliedPromo(res);
      pushToast(`Promo ${res.code} applied!`, { type: "success" });
    } catch (err) {
      setAppliedPromo(null);
      setError(extractErrorMessage(err, "Invalid promo code."));
    }
  };

  const handleReserveSeats = async (e) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setError("Sign in first to lock seats atomically under your account.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const result = await createHold(seatsToHold.map((s) => s.id));
      setHoldInfo(result);
      pushToast(`Held ${result.seats.map((s) => s.seat_code).join(", ")} for 10 min`, {
        type: "success",
      });
      setStep(STEPS.PAYMENT);
    } catch (err) {
      setError(
        extractErrorMessage(err, "One or more seats were just claimed. Please pick another seat.")
      );
    } finally {
      setLoading(false);
    }
  };

  const executePaymentCall = async (isRetryReplay = false) => {
    setLoading(true);
    setError("");

    try {
      let currentBooking = bookingInfo;
      if (!currentBooking) {
        currentBooking = await createBooking(
          holdInfo.hold_id,
          appliedPromo?.code || null
        );
        setBookingInfo(currentBooking);
      }

      const outcomeToSend = isRetryReplay
        ? paymentLog[0]?.outcomeSent || simulateOutcome
        : simulateOutcome;

      const { statusCode, requestId, data } = await processPayment(
        currentBooking.booking_id,
        idempotencyKey,
        outcomeToSend
      );

      setPaymentLog((prev) => [
        {
          at: new Date().toLocaleTimeString(),
          httpStatus: statusCode,
          requestId,
          idempotencyKey,
          outcomeSent: outcomeToSend,
          replayed: Boolean(data.replayed),
          paymentId: data.payment_id,
          status: data.status,
          payload: data,
        },
        ...prev,
      ]);

      if (data.status === "success") {
        setBookingInfo((prev) => ({
          ...prev,
          ticket_token: data.ticket_token || prev?.ticket_token,
          status: "confirmed",
        }));
        onCompleted?.();
        if (isRetryReplay) {
          pushToast("Duplicate POST /payments safely replayed from ledger!", {
            type: "info",
          });
        } else {
          pushToast("Payment confirmed — signed QR ticket issued!", {
            type: "success",
          });
        }
        setStep(STEPS.SUCCESS);
      } else {
        setError(data.error || "Payment declined by simulated gateway.");
        // Allow user to either replay the declined key OR mint a fresh key to retry cleanly
        if (isRetryReplay) {
          pushToast("Declined response replayed identically (402).", { type: "live" });
        }
      }
    } catch (err) {
      const msg = extractErrorMessage(err, "Checkout could not be completed.");
      setError(msg);
      if (msg.toLowerCase().includes("expired")) {
        setStep(STEPS.EXPIRED);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleMintNewKeyAndRetry = () => {
    setIdempotencyKey(generateIdempotencyKey());
    setSimulateOutcome("success");
    setError("");
    pushToast("Generated new Idempotency-Key for retry attempt.", { type: "info" });
  };

  const handleCancelAndRelease = async () => {
    setLoading(true);
    try {
      if (bookingInfo?.booking_id && bookingInfo.status === "pending_payment") {
        await cancelBooking(bookingInfo.booking_id);
      } else if (holdInfo?.hold_id) {
        await releaseHold(holdInfo.hold_id);
      }
      pushToast("Seats released back to live map.", { type: "info" });
      onCompleted?.();
      onClose();
    } catch {
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleExpire = () => {
    setError("Your 10-minute reservation expired and seats were released.");
    setStep(STEPS.EXPIRED);
    onCompleted?.();
  };

  const lastPayment = paymentLog[0] || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="surface-card rounded-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 py-4 border-b flex items-center justify-between sticky top-0 z-10"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div>
            <h2 className="font-display text-lg font-bold">
              {step === STEPS.SUCCESS
                ? "Confirmed — You're going!"
                : step === STEPS.EXPIRED
                ? "Reservation Expired"
                : "Checkout"}
            </h2>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              {activeSeats.length}{" "}
              {activeSeats.length === 1 ? "seat" : "seats"} · {event?.title}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {holdInfo?.expires_at && step === STEPS.PAYMENT && (
              <Timer expiresAt={holdInfo.expires_at} onExpire={handleExpire} />
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg opacity-65 hover:opacity-100 cursor-pointer"
              aria-label="Close checkout"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div
              className="p-3.5 rounded-xl border text-xs font-medium flex items-start gap-2"
              style={{
                backgroundColor: "rgba(230, 59, 32, 0.1)",
                borderColor: "var(--accent)",
                color: "var(--accent)",
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: Review & Hold */}
          {step === STEPS.REVIEW && (
            <form onSubmit={handleReserveSeats} className="space-y-5">
              <div
                className="p-4 rounded-xl border space-y-2.5"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Selected Seats</span>
                  <span>{formatPrice(rawSubtotalCents)}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeSeats.map((s) => (
                    <span
                      key={s.id}
                      className="px-2.5 py-1 rounded-md border text-xs font-medium"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <strong>{s.seat_code}</strong> · {s.tier} ·{" "}
                      {formatPrice(s.price_cents)}
                    </span>
                  ))}
                </div>
              </div>

              {!isAuthenticated ? (
                <div
                  className="p-4 rounded-xl border space-y-3"
                  style={{
                    backgroundColor: "var(--cobalt-soft)",
                    borderColor: "var(--cobalt)",
                  }}
                >
                  <p className="text-xs font-medium">
                    Sign in to bind this atomic 10-minute seat hold to your JWT account.
                  </p>
                  <button
                    type="button"
                    onClick={() => loginDemo("user")}
                    className="px-4 py-2 rounded-lg text-xs font-semibold btn-primary cursor-pointer"
                  >
                    Instant Demo Buyer Sign-In
                  </button>
                </div>
              ) : (
                <div
                  className="p-3.5 rounded-xl border flex items-center justify-between text-xs"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <span style={{ color: "var(--ink-secondary)" }}>Reserving as</span>
                  <span className="font-semibold">{user.email}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !isAuthenticated}
                className="w-full py-3 px-4 rounded-xl font-semibold text-sm btn-primary flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading
                  ? "Acquiring FOR UPDATE row lock..."
                  : "Hold Seats for 10 Minutes"}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          {/* STEP 2: Payment + Promo + Idempotency Lab */}
          {step === STEPS.PAYMENT && (
            <div className="space-y-4">
              {/* Promo Code Bar (only before booking created) */}
              {!bookingInfo && (
                <div className="space-y-1.5">
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Tag
                        className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                        style={{ color: "var(--ink-muted)" }}
                      />
                      <input
                        type="text"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder="Promo code (try BLITZ20)"
                        className="w-full pl-9 pr-3 py-2 rounded-xl border text-xs font-mono-tech uppercase focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
                        style={{
                          backgroundColor: "var(--bg-surface)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--ink-primary)",
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyPromo}
                      className="px-4 py-2 rounded-xl text-xs font-semibold btn-secondary cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                  <div className="flex gap-2 text-[10px] font-mono-tech" style={{ color: "var(--ink-muted)" }}>
                    <span>Try:</span>
                    {["BLITZ20", "FIRST15", "SAVE25"].map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setPromoInput(code)}
                        className="underline hover:text-[#E63B20] cursor-pointer"
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Order Breakdown */}
              <div
                className="p-4 rounded-xl border space-y-2 text-xs"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex justify-between" style={{ color: "var(--ink-secondary)" }}>
                  <span>Seats ({activeSeats.map((s) => s.seat_code).join(", ")})</span>
                  <span>{formatPrice(rawSubtotalCents)}</span>
                </div>
                {previewDiscountCents > 0 && (
                  <div className="flex justify-between font-semibold" style={{ color: "var(--emerald)" }}>
                    <span>Promo Discount ({appliedPromo?.code || bookingInfo?.promo_code})</span>
                    <span>−{formatPrice(previewDiscountCents)}</span>
                  </div>
                )}
                <div className="flex justify-between" style={{ color: "var(--ink-secondary)" }}>
                  <span>Box Office Fee (5%)</span>
                  <span>{formatPrice(previewFeeCents)}</span>
                </div>
                <div
                  className="pt-2 border-t flex justify-between items-baseline"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <span className="text-sm font-semibold">Total due</span>
                  <span className="font-display text-xl font-bold">
                    {formatPrice(totalDueCents)}
                  </span>
                </div>
              </div>

              {/* Simulated Gateway & Idempotency Playground */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4" />
                    <span className="text-xs font-semibold">Simulated Payment Gateway</span>
                  </div>
                  <CheckCircle2 className="w-4 h-4 text-[#0F9D58]" />
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: "success", label: "Approve" },
                    { id: "fail", label: "Decline (402)" },
                    { id: "random", label: "Random 70/30" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={Boolean(lastPayment)}
                      onClick={() => setSimulateOutcome(opt.id)}
                      className="py-1.5 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-50"
                      style={{
                        backgroundColor:
                          simulateOutcome === opt.id ? "var(--ink-primary)" : "var(--bg-subtle)",
                        color:
                          simulateOutcome === opt.id ? "var(--bg-canvas)" : "var(--ink-secondary)",
                        borderColor:
                          simulateOutcome === opt.id ? "var(--ink-primary)" : "var(--border-subtle)",
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div
                  className="p-2.5 rounded-lg font-mono-tech text-[10px] break-all border"
                  style={{
                    backgroundColor: "var(--bg-subtle)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  <span className="opacity-65">Idempotency-Key: </span>
                  <strong style={{ color: "var(--ink-primary)" }}>{idempotencyKey}</strong>
                </div>

                {lastPayment && lastPayment.status === "failed" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => executePaymentCall(true)}
                      disabled={loading}
                      className="flex-1 py-2 px-3 rounded-lg text-[11px] font-semibold btn-secondary inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      Replay Declined Key (402)
                    </button>
                    <button
                      type="button"
                      onClick={handleMintNewKeyAndRetry}
                      className="flex-1 py-2 px-3 rounded-lg text-[11px] font-semibold btn-primary cursor-pointer"
                    >
                      Mint New Key &amp; Retry
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleCancelAndRelease}
                  disabled={loading}
                  className="sm:w-1/3 py-3 px-4 rounded-xl text-sm font-semibold btn-secondary cursor-pointer"
                >
                  Release Seats
                </button>
                <button
                  type="button"
                  onClick={() => executePaymentCall(false)}
                  disabled={loading || (lastPayment?.status === "failed")}
                  className="sm:w-2/3 py-3 px-4 rounded-xl text-sm font-semibold btn-primary flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  {loading ? "Processing..." : `Pay ${formatPrice(totalDueCents)}`}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Confirmed Ticket + Live Idempotency Replay Proof */}
          {step === STEPS.SUCCESS && bookingInfo && (
            <div className="space-y-4">
              <TicketPass
                booking={{ ...bookingInfo, user_email: user?.email || holdInfo?.user_email }}
                eventTitle={event?.title}
                eventVenue={`${event?.venue}, ${event?.city}`}
                eventDate={event?.event_date}
              />

              {/* Live Idempotency Replay Tester */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <ShieldCheck className="w-4 h-4" style={{ color: "var(--emerald)" }} />
                    Idempotency Ledger Verification
                  </div>
                  <button
                    type="button"
                    onClick={() => executePaymentCall(true)}
                    disabled={loading}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-semibold btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: "var(--bg-surface)" }}
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    Send Duplicate POST /payments
                  </button>
                </div>

                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {paymentLog.map((entry, idx) => (
                    <div
                      key={`${entry.requestId}-${idx}`}
                      className="p-2 rounded-lg border font-mono-tech text-[10px] flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: entry.replayed ? "var(--cobalt)" : "var(--emerald)",
                      }}
                    >
                      <span className="truncate">
                        {entry.httpStatus} · payment #{entry.paymentId} · req:{entry.requestId?.slice(0, 6)}
                      </span>
                      <span
                        className="px-1.5 py-0.5 rounded font-bold shrink-0"
                        style={{
                          backgroundColor: entry.replayed ? "var(--cobalt-soft)" : "var(--emerald-soft)",
                          color: entry.replayed ? "var(--cobalt)" : "var(--emerald)",
                        }}
                      >
                        replayed: {String(entry.replayed)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Link
                  to="/tickets"
                  onClick={onClose}
                  className="py-2.5 px-4 rounded-xl text-center text-sm font-semibold btn-secondary"
                >
                  My Tickets
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2.5 px-4 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: Expired */}
          {step === STEPS.EXPIRED && (
            <div className="text-center space-y-4 py-2">
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Please select available seats from the venue map to try again.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
              >
                Back to Seat Map
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
