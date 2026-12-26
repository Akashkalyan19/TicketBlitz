import { useState, useMemo } from "react";
import { Sparkles } from "lucide-react";
import SeatButton from "./SeatButton";
import { formatPrice } from "../api/ticketApi";

const TIER_DOT = {
  VIP: "#2563EB",
  Premium: "#E63B20",
  Standard: "#71717A",
};

const TIER_ORDER = ["VIP", "Premium", "Standard"];

export default function SeatGrid({
  seats,
  selectedSeatIds,
  flashingSeatIds = [],
  onSeatClick,
  onSuggestSeats,
}) {
  const [tierFilter, setTierFilter] = useState("All");
  const [hoveredSeat, setHoveredSeat] = useState(null);
  const [bestQty, setBestQty] = useState(2);

  const { sections, rowsByLabel, tierPrices, colsPerRow } = useMemo(() => {
    const byRow = {};
    const prices = {};
    const tierRowsMap = { VIP: new Set(), Premium: new Set(), Standard: new Set() };
    let maxCol = 0;

    for (const s of seats) {
      if (!byRow[s.row_label]) byRow[s.row_label] = [];
      byRow[s.row_label].push(s);
      if (!prices[s.tier]) prices[s.tier] = s.price_cents;
      if (tierRowsMap[s.tier]) tierRowsMap[s.tier].add(s.row_label);
      if (s.col_number > maxCol) maxCol = s.col_number;
    }

    for (const row of Object.values(byRow)) {
      row.sort((a, b) => a.col_number - b.col_number);
    }

    const builtSections = TIER_ORDER.map((tier) => ({
      tier,
      dotColor: TIER_DOT[tier],
      rows: Array.from(tierRowsMap[tier]).sort(),
    })).filter((sec) => sec.rows.length > 0);

    return {
      sections: builtSections,
      rowsByLabel: byRow,
      tierPrices: prices,
      colsPerRow: maxCol || 10,
    };
  }, [seats]);

  // Finds best N contiguous available seats closest to stage & center aisle
  const handleFindBestSeats = () => {
    const targetTier = tierFilter === "All" ? null : tierFilter;
    const centerCol = (colsPerRow + 1) / 2;
    let bestCandidate = null;
    let bestScore = Infinity;

    const sortedRows = Object.keys(rowsByLabel).sort();
    sortedRows.forEach((rowLabel, rowIdx) => {
      const rowSeats = rowsByLabel[rowLabel];
      for (let i = 0; i <= rowSeats.length - bestQty; i++) {
        const slice = rowSeats.slice(i, i + bestQty);
        if (slice.some((s) => s.status !== "available")) continue;
        if (targetTier && slice.some((s) => s.tier !== targetTier)) continue;

        const avgCol = slice.reduce((sum, s) => sum + s.col_number, 0) / bestQty;
        const score = rowIdx * 3 + Math.abs(avgCol - centerCol);
        if (score < bestScore) {
          bestScore = score;
          bestCandidate = slice.map((s) => s.id);
        }
      }
    });

    onSuggestSeats?.(bestCandidate || [], bestQty, targetTier);
  };

  const splitIndex = Math.ceil(colsPerRow / 2);

  return (
    <div className="surface-card rounded-2xl p-4 sm:p-6 space-y-5">
      {/* Top Toolbar: Tier Filter + Hover Preview */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {["All", ...sections.map((s) => s.tier)].map((tier) => {
            const active = tierFilter === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => setTierFilter(tier)}
                className="px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--ink-primary)" : "var(--bg-subtle)",
                  color: active ? "var(--bg-canvas)" : "var(--ink-secondary)",
                  borderColor: active ? "var(--ink-primary)" : "var(--border-subtle)",
                }}
              >
                {tier}
                {tier !== "All" && tierPrices[tier]
                  ? ` · ${formatPrice(tierPrices[tier])}`
                  : ""}
              </button>
            );
          })}
        </div>

        {/* Smart Best Adjacent Seat Picker */}
        <div className="flex items-center gap-1.5">
          <select
            value={bestQty}
            onChange={(e) => setBestQty(Number(e.target.value))}
            aria-label="Number of adjacent seats"
            className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
              color: "var(--ink-primary)",
            }}
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "seat" : "together"}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleFindBestSeats}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            Best Available
          </button>
        </div>
      </div>

      {/* Hover Status Bar */}
      <div className="flex justify-center">
        <div
          className="text-xs px-3.5 py-1.5 rounded-full border font-medium text-center"
          style={{
            backgroundColor: "var(--bg-subtle)",
            borderColor: "var(--border-subtle)",
            color: "var(--ink-secondary)",
          }}
        >
          {hoveredSeat ? (
            <span style={{ color: "var(--ink-primary)" }}>
              Row {hoveredSeat.row_label} · Seat {hoveredSeat.col_number} ({hoveredSeat.tier}) ·{" "}
              <strong>{formatPrice(hoveredSeat.price_cents)}</strong> ·{" "}
              <span className="capitalize">{hoveredSeat.status.replace("_", " ")}</span>
            </span>
          ) : (
            <span>Select up to 6 available seats · Seats sync live across all tabs</span>
          )}
        </div>
      </div>

      {/* Curved Stage / Screen */}
      <div className="pt-2 pb-4 text-center">
        <div className="max-w-md mx-auto">
          <svg viewBox="0 0 400 28" className="w-full h-7 overflow-visible">
            <path
              d="M 10 24 Q 200 -4, 390 24"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.9"
            />
            <path
              d="M 35 28 Q 200 4, 365 28"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="1"
              opacity="0.3"
            />
          </svg>
          <div
            className="text-[11px] font-semibold uppercase tracking-[0.28em]"
            style={{ color: "var(--ink-muted)" }}
          >
            Stage / Screen
          </div>
        </div>
      </div>

      {/* Curved Amphitheater Venue Map */}
      <div className="overflow-x-auto pb-2">
        <div className="min-w-[460px] flex flex-col items-center gap-5">
          {sections.map((section) => (
            <div key={section.tier} className="w-full flex flex-col items-center gap-1.5">
              <div className="flex items-center gap-2 mb-1">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: section.dotColor }}
                />
                <span className="text-xs font-semibold">{section.tier}</span>
                {tierPrices[section.tier] && (
                  <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    · {formatPrice(tierPrices[section.tier])}
                  </span>
                )}
              </div>

              {section.rows.map((rowLabel, idxInSection) => {
                const rowSeats = rowsByLabel[rowLabel];
                const leftWing = rowSeats.slice(0, splitIndex);
                const rightWing = rowSeats.slice(splitIndex);
                // Subtle amphitheater arc spread on back rows
                const aisleWidth = Math.min(36, 18 + idxInSection * 2);

                return (
                  <div key={rowLabel} className="flex items-center gap-2">
                    <span
                      className="w-5 font-mono-tech text-xs font-semibold text-right"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {rowLabel}
                    </span>

                    <div className="flex gap-1 sm:gap-1.5">
                      {leftWing.map((seat) => (
                        <SeatButton
                          key={seat.id}
                          seat={seat}
                          isSelected={selectedSeatIds.includes(seat.id)}
                          isUserHold={Boolean(seat.held_by_me)}
                          isDimmed={tierFilter !== "All" && seat.tier !== tierFilter}
                          isFlashing={flashingSeatIds.includes(seat.id)}
                          onClick={onSeatClick}
                          onHover={setHoveredSeat}
                        />
                      ))}
                    </div>

                    <div
                      className="flex items-center justify-center shrink-0"
                      style={{ width: `${aisleWidth}px` }}
                    >
                      <div
                        className="w-px h-5"
                        style={{ backgroundColor: "var(--border-subtle)" }}
                      />
                    </div>

                    <div className="flex gap-1 sm:gap-1.5">
                      {rightWing.map((seat) => (
                        <SeatButton
                          key={seat.id}
                          seat={seat}
                          isSelected={selectedSeatIds.includes(seat.id)}
                          isUserHold={Boolean(seat.held_by_me)}
                          isDimmed={tierFilter !== "All" && seat.tier !== tierFilter}
                          isFlashing={flashingSeatIds.includes(seat.id)}
                          onClick={onSeatClick}
                          onHover={setHoveredSeat}
                        />
                      ))}
                    </div>

                    <span
                      className="w-5 font-mono-tech text-xs font-semibold text-left"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {rowLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Legend */}
      <div
        className="pt-4 border-t flex flex-wrap items-center justify-center gap-5 text-xs"
        style={{
          borderColor: "var(--border-subtle)",
          color: "var(--ink-secondary)",
        }}
      >
        <div className="flex items-center gap-2">
          <span
            className="w-4 h-4 rounded border"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          />
          <span>Available</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-4 h-4 rounded" style={{ backgroundColor: "var(--accent)" }} />
          <span>Selected</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-4 h-4 rounded border"
            style={{
              backgroundColor: "var(--amber-soft)",
              borderColor: "var(--amber)",
            }}
          />
          <span>Held / Pending</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-4 h-4 rounded border opacity-60"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          />
          <span>Booked</span>
        </div>
      </div>
    </div>
  );
}
