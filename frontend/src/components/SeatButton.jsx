import { Lock, Clock } from "lucide-react";

const TIER_ACCENT = {
  VIP: "#2563EB",
  Premium: "#E63B20",
  Standard: "#71717A",
};

export default function SeatButton({
  seat,
  isSelected,
  isUserHold,
  isDimmed,
  isFlashing,
  onClick,
  onHover,
}) {
  const isAvailable = seat.status === "available";
  const canInteract = isAvailable || isUserHold;

  const getStyle = () => {
    if (isSelected) {
      return {
        backgroundColor: "var(--accent)",
        color: "#ffffff",
        borderColor: "var(--accent)",
      };
    }
    if (isAvailable) {
      return {
        backgroundColor: "var(--bg-surface)",
        color: "var(--ink-primary)",
        borderColor: "var(--border-subtle)",
        borderBottomColor: TIER_ACCENT[seat.tier] || "var(--border-subtle)",
        borderBottomWidth: "3px",
      };
    }
    if (seat.status === "held" || seat.status === "pending_payment") {
      return {
        backgroundColor: "var(--amber-soft)",
        color: "var(--amber)",
        borderColor: "var(--amber)",
      };
    }
    return {
      backgroundColor: "var(--bg-subtle)",
      color: "var(--ink-muted)",
      borderColor: "var(--border-subtle)",
    };
  };

  return (
    <button
      type="button"
      onClick={() => canInteract && onClick(seat)}
      onMouseEnter={() => onHover?.(seat)}
      onMouseLeave={() => onHover?.(null)}
      disabled={!canInteract}
      aria-label={`Seat ${seat.seat_code}, ${seat.tier}, ${seat.status.replace("_", " ")}`}
      aria-pressed={isSelected}
      style={getStyle()}
      className={`
        seat-chip w-8 h-8 sm:w-9 sm:h-9 rounded-lg border flex flex-col items-center justify-center
        font-mono-tech text-[10px] sm:text-[11px] font-semibold select-none focus:outline-none focus:ring-2 focus:ring-[#E63B20]
        ${canInteract ? "cursor-pointer" : "cursor-not-allowed opacity-65"}
        ${isUserHold && !isSelected ? "seat-held-pulse" : ""}
        ${isDimmed ? "opacity-20" : ""}
        ${isFlashing ? "seat-flash" : ""}
      `}
      title={`${seat.seat_code} · ${seat.tier} · ${seat.status.replace("_", " ")}${
        seat.held_by ? ` (${seat.held_by_me ? "your hold" : seat.held_by})` : ""
      }`}
    >
      {seat.status === "booked" ? (
        <Lock className="w-3 h-3" />
      ) : (seat.status === "held" || seat.status === "pending_payment") &&
        !isSelected ? (
        <div className="flex flex-col items-center leading-none">
          <Clock className="w-2.5 h-2.5 mb-0.5" />
          <span className="text-[8px]">{seat.seat_code}</span>
        </div>
      ) : (
        <span>{seat.seat_code}</span>
      )}
    </button>
  );
}
