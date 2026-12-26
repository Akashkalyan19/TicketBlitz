import { useState, useEffect, useCallback } from "react";
import { useParams } from "react-router-dom";
import {
  ShieldCheck,
  ShieldAlert,
  QrCode,
  BadgeCheck,
  Search,
  AlertCircle,
} from "lucide-react";
import { verifyTicket, checkInTicket, extractErrorMessage } from "../api/ticketApi";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";

export default function VerifyPass() {
  const { token: urlToken } = useParams();
  const { isAdmin, loginDemo } = useAuth();
  const { pushToast } = useToast();

  const [tokenInput, setTokenInput] = useState(urlToken || "");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkInError, setCheckInError] = useState("");

  const runVerify = useCallback(async (tok) => {
    const cleaned = tok?.trim();
    if (!cleaned) return;
    setLoading(true);
    setCheckInError("");
    try {
      const { data } = await verifyTicket(cleaned);
      setResult({ token: cleaned, ...data });
    } catch (err) {
      setResult({
        token: cleaned,
        valid: false,
        signature_valid: false,
        reason: extractErrorMessage(err, "Verification failed"),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (urlToken) {
      setTokenInput(urlToken);
      runVerify(urlToken);
    }
  }, [urlToken, runVerify]);

  const handleCheckIn = async () => {
    if (!result?.token) return;
    setCheckingIn(true);
    setCheckInError("");
    try {
      await checkInTicket(result.token);
      pushToast(`Guest checked in (${result.ticket?.booking_code})!`, { type: "success" });
      await runVerify(result.token);
    } catch (err) {
      setCheckInError(extractErrorMessage(err, "Check-in blocked."));
    } finally {
      setCheckingIn(false);
    }
  };

  return (
    <main className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-10 space-y-6">
      <div className="space-y-1">
        <span
          className="font-mono-tech text-xs font-bold uppercase tracking-wider"
          style={{ color: "var(--accent)" }}
        >
          Gate Scanner &amp; Cryptographic Pass Audit
        </span>
        <h1 className="font-display text-3xl sm:text-4xl font-bold">
          Verify QR E-Ticket
        </h1>
        <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
          Validates HMAC-SHA256 pass signatures and lets organizers execute single-entry gate check-ins.
        </p>
      </div>

      {/* Token Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runVerify(tokenInput);
        }}
        className="surface-card rounded-2xl p-5 flex flex-col sm:flex-row gap-2.5"
      >
        <div className="relative flex-1">
          <QrCode
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
            style={{ color: "var(--ink-muted)" }}
          />
          <input
            type="text"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Paste signed token (TB-XXXX.nonce.hmac...)"
            className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-xs font-mono-tech focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
              color: "var(--ink-primary)",
            }}
          />
        </div>
        <button
          type="submit"
          disabled={loading || !tokenInput.trim()}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Search className="w-4 h-4" />
          {loading ? "Checking..." : "Verify"}
        </button>
      </form>

      {/* Try Tampered Example */}
      {!result && (
        <div
          className="p-4 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--ink-secondary)",
          }}
        >
          <span>Want to test tamper detection right away?</span>
          <button
            type="button"
            onClick={() => {
              const fake = "TB-TAMPERED99.deadbe.00112233445566778899";
              setTokenInput(fake);
              runVerify(fake);
            }}
            className="font-mono-tech font-bold underline cursor-pointer"
            style={{ color: "var(--accent)" }}
          >
            Test Forged Signature →
          </button>
        </div>
      )}

      {/* Verification Output */}
      {result && (
        <div
          className="surface-card rounded-2xl overflow-hidden border"
          style={{
            borderColor: result.valid
              ? "var(--emerald)"
              : result.already_checked_in
              ? "var(--amber)"
              : "var(--accent)",
          }}
        >
          <div
            className="px-6 py-4 flex items-center gap-3"
            style={{
              backgroundColor: result.valid
                ? "var(--emerald-soft)"
                : result.already_checked_in
                ? "var(--amber-soft)"
                : "rgba(230, 59, 32, 0.12)",
            }}
          >
            {result.valid ? (
              <ShieldCheck className="w-6 h-6 shrink-0" style={{ color: "var(--emerald)" }} />
            ) : result.already_checked_in ? (
              <BadgeCheck className="w-6 h-6 shrink-0" style={{ color: "var(--amber)" }} />
            ) : (
              <ShieldAlert className="w-6 h-6 shrink-0" style={{ color: "var(--accent)" }} />
            )}
            <div>
              <div className="font-display font-bold text-lg">
                {result.valid
                  ? "Authentic Pass — Ready for Entry"
                  : result.already_checked_in
                  ? "Already Scanned — Entry Blocked"
                  : "Invalid or Rejected Pass"}
              </div>
              <div className="text-xs opacity-85">{result.reason}</div>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                <div style={{ color: "var(--ink-muted)" }}>HMAC Signature</div>
                <div
                  className="font-mono-tech font-bold mt-0.5"
                  style={{ color: result.signature_valid ? "var(--emerald)" : "var(--accent)" }}
                >
                  {result.signature_valid ? "VALID (timingSafeEqual)" : "TAMPERED / INVALID"}
                </div>
              </div>
              {result.ticket && (
                <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                  <div style={{ color: "var(--ink-muted)" }}>Booking Code &amp; Status</div>
                  <div className="font-mono-tech font-bold mt-0.5">
                    {result.ticket.booking_code} · {result.ticket.status.toUpperCase()}
                  </div>
                </div>
              )}
            </div>

            {result.ticket && (
              <div className="space-y-2 text-sm">
                <div className="font-display font-bold text-lg">
                  {result.ticket.event_title}
                </div>
                <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                  {result.ticket.event_venue}, {result.ticket.event_city}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {result.ticket.seats.map((s) => (
                    <span
                      key={s.seat_code}
                      className="px-2.5 py-1 rounded-md border font-mono-tech text-xs font-bold"
                      style={{
                        backgroundColor: "var(--bg-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {s.seat_code} · {s.tier}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {checkInError && (
              <div
                className="p-3 rounded-xl border text-xs flex items-center gap-2"
                style={{
                  backgroundColor: "rgba(230, 59, 32, 0.1)",
                  borderColor: "var(--accent)",
                  color: "var(--accent)",
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{checkInError}</span>
              </div>
            )}

            {result.ticket && (
              <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "var(--border-subtle)" }}>
                {isAdmin ? (
                  <button
                    type="button"
                    disabled={checkingIn}
                    onClick={handleCheckIn}
                    className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
                  >
                    {checkingIn
                      ? "Scanning..."
                      : result.already_checked_in
                      ? "Test Duplicate Gate Scan (Expect 409)"
                      : "Check In Guest (Gate Scan)"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => loginDemo("admin")}
                    className="px-4 py-2 rounded-xl text-xs font-semibold btn-secondary cursor-pointer"
                  >
                    Sign In as Organizer to Check In Guest
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
