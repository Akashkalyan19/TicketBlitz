import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  Printer,
  CheckCircle2,
  CalendarPlus,
  ShieldCheck,
  RotateCcw,
  BadgeCheck,
} from "lucide-react";
import { formatPrice } from "../api/ticketApi";
import { downloadTicketIcs } from "../utils/calendar";

export default function TicketPass({
  booking,
  eventTitle,
  eventVenue,
  eventDate,
  showPrint = true,
  onRefund = null,
}) {
  const code =
    booking.booking_code || `TB-${String(booking.booking_id).padStart(6, "0")}`;
  const seats = booking.seats || [];
  const token = booking.ticket_token || null;
  const verifyPath = token ? `/verify/${encodeURIComponent(token)}` : `/verify`;
  const qrValue =
    typeof window !== "undefined" && token
      ? `${window.location.origin}/verify/${encodeURIComponent(token)}`
      : code;

  const formattedDate = eventDate
    ? new Date(eventDate).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  const checkedIn = Boolean(booking.checked_in_at);

  return (
    <div className="surface-card rounded-2xl overflow-hidden">
      {/* Top Banner */}
      <div
        className="px-5 py-3 flex items-center justify-between gap-3 border-b"
        style={{
          backgroundColor: "var(--bg-subtle)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2 text-xs font-semibold">
          {checkedIn ? (
            <>
              <BadgeCheck className="w-4 h-4" style={{ color: "var(--cobalt)" }} />
              <span style={{ color: "var(--cobalt)" }}>Checked In at Gate</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4 text-[#0F9D58]" />
              <span>
                Confirmed Pass · {seats.length || 1}{" "}
                {(seats.length || 1) === 1 ? "Guest" : "Guests"}
              </span>
            </>
          )}
        </div>
        <span
          className="font-mono-tech text-xs font-bold"
          style={{ color: "var(--accent)" }}
        >
          {code}
        </span>
      </div>

      {/* Main Body */}
      <div className="p-5 space-y-3.5">
        <div>
          <p className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
            {eventVenue || `Event #${booking.event_id}`}
          </p>
          <h4 className="font-display text-lg font-bold leading-snug mt-0.5">
            {eventTitle || `Event #${booking.event_id}`}
          </h4>
          {formattedDate && (
            <p className="text-xs mt-1" style={{ color: "var(--ink-secondary)" }}>
              {formattedDate}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {seats.map((seat) => (
            <div
              key={seat.id || seat.seat_code}
              className="px-2.5 py-1 rounded-lg border text-xs flex items-center gap-2"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <span className="font-mono-tech font-bold">{seat.seat_code}</span>
              <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                {seat.tier}
              </span>
            </div>
          ))}
        </div>

        {booking.promo_code && (
          <div className="text-[11px] font-mono-tech" style={{ color: "var(--emerald)" }}>
            Promo {booking.promo_code} applied (−{formatPrice(booking.discount_cents)})
          </div>
        )}
      </div>

      {/* Perforated Divider */}
      <div className="ticket-divider mx-2 my-0.5" />

      {/* Stub Footer with Real Scannable QR Code */}
      <div className="p-5 pt-4 flex items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div>
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
              Ticket holder
            </div>
            <div className="text-xs font-semibold truncate">{booking.user_email}</div>
          </div>

          <div>
            <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
              Total paid
            </div>
            <div className="font-display text-xl font-bold">
              {formatPrice(booking.total_cents ?? booking.amount_cents)}
            </div>
          </div>

          {/* Action Strip */}
          <div className="flex flex-wrap items-center gap-3 pt-1 no-print">
            {token && (
              <Link
                to={verifyPath}
                className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                style={{ color: "var(--emerald)" }}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Verify QR
              </Link>
            )}
            {eventDate && (
              <button
                type="button"
                onClick={() =>
                  downloadTicketIcs({
                    bookingCode: code,
                    title: eventTitle || `TicketBlitz Event #${booking.event_id}`,
                    venue: eventVenue || "",
                    eventDate,
                    seats,
                  })
                }
                className="inline-flex items-center gap-1 text-xs font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--cobalt)" }}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                .ics
              </button>
            )}
            {showPrint && (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 text-xs font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--ink-secondary)" }}
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
            )}
            {onRefund && !checkedIn && (
              <button
                type="button"
                onClick={() => onRefund(booking)}
                className="inline-flex items-center gap-1 text-xs font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--accent)" }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Refund
              </button>
            )}
          </div>
        </div>

        <div className="p-2 rounded-xl bg-white border border-[#E2DFD7] shrink-0 text-center">
          <QRCodeSVG value={qrValue} size={76} level="M" />
          <div className="font-mono-tech text-[8px] font-bold text-[#111111] mt-1 tracking-wider">
            {token ? "HMAC-SIGNED" : code}
          </div>
        </div>
      </div>
    </div>
  );
}
