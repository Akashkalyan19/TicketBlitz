import { useState, useEffect } from "react";
import {
  Zap,
  ShieldCheck,
  AlertCircle,
  Terminal,
  GitMerge,
  AlertTriangle,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { simulateRace, simulateDeadlock, extractErrorMessage } from "../api/ticketApi";

export default function ConcurrencyLab({ eventId, seats, onSimulationComplete }) {
  const availableSeats = seats.filter((s) => s.status === "available");
  const [mode, setMode] = useState("race"); // "race" | "deadlock"
  const [targetSeatId, setTargetSeatId] = useState("");
  const [secondSeatId, setSecondSeatId] = useState("");
  const [concurrency, setConcurrency] = useState(25);
  const [autoRelease, setAutoRelease] = useState(true);
  const [compareNaive, setCompareNaive] = useState(true);
  const [running, setRunning] = useState(false);
  const [raceResult, setRaceResult] = useState(null);
  const [deadlockResult, setDeadlockResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      availableSeats.length > 0 &&
      !availableSeats.some((s) => String(s.id) === String(targetSeatId))
    ) {
      setTargetSeatId(String(availableSeats[0].id));
    }
    if (
      availableSeats.length > 1 &&
      (!availableSeats.some((s) => String(s.id) === String(secondSeatId)) ||
        String(secondSeatId) === String(targetSeatId))
    ) {
      const alt = availableSeats.find((s) => String(s.id) !== String(targetSeatId));
      if (alt) setSecondSeatId(String(alt.id));
    }
  }, [availableSeats, targetSeatId, secondSeatId]);

  const handleRunRace = async () => {
    if (!targetSeatId) return;
    setRunning(true);
    setError("");
    try {
      const data = await simulateRace(eventId, {
        seatId: Number(targetSeatId),
        concurrency,
        autoRelease,
        compareNaive,
      });
      setRaceResult(data);
      onSimulationComplete?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Race simulation failed."));
    } finally {
      setRunning(false);
    }
  };

  const handleRunDeadlock = async () => {
    if (!targetSeatId || !secondSeatId || targetSeatId === secondSeatId) return;
    setRunning(true);
    setError("");
    try {
      const data = await simulateDeadlock(eventId, {
        seatIds: [Number(targetSeatId), Number(secondSeatId)],
        concurrency: Math.min(40, concurrency),
        autoRelease,
      });
      setDeadlockResult(data);
      onSimulationComplete?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Deadlock simulation failed."));
    } finally {
      setRunning(false);
    }
  };

  const activeResult = mode === "race" ? raceResult : deadlockResult;
  const chartData =
    activeResult?.attempts?.slice(0, 30).map((a) => ({
      name: a.worker.replace("Buyer ", "B").replace("Tx ", "T"),
      ms: a.latency_ms,
      outcome: a.outcome,
    })) || [];

  return (
    <section className="bg-[#111318] text-[#F4F1EA] rounded-2xl border border-[#262934] shadow-xl overflow-hidden flex flex-col">
      {/* Console Header */}
      <div className="px-5 py-3.5 border-b border-[#262934] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-[#B9FF66]" />
          <span className="font-mono-tech text-xs font-bold uppercase tracking-widest">
            CONCURRENCY LAB v3
          </span>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#1A1D24] border border-[#2D313D]">
          <button
            type="button"
            onClick={() => {
              setMode("race");
              setError("");
            }}
            className={`px-2.5 py-1 rounded-md font-mono-tech text-[10px] font-bold transition-colors cursor-pointer ${
              mode === "race"
                ? "bg-[#B9FF66] text-[#111111]"
                : "text-[#9E9A90] hover:text-white"
            }`}
          >
            Race Burst
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("deadlock");
              setError("");
            }}
            className={`px-2.5 py-1 rounded-md font-mono-tech text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              mode === "deadlock"
                ? "bg-[#B9FF66] text-[#111111]"
                : "text-[#9E9A90] hover:text-white"
            }`}
          >
            <GitMerge className="w-3 h-3" />
            Deadlock Overlap
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="p-5 space-y-4">
        <p className="text-xs text-[#B8B4AA] leading-relaxed">
          {mode === "race" ? (
            <>
              Fire simultaneous competing PostgreSQL transactions at one seat and compare{" "}
              <code className="text-[#B9FF66]">SELECT ... FOR UPDATE</code> against a naive
              unlocked check-then-act flow.
            </>
          ) : (
            <>
              Fire overlapping multi-seat requests in opposite order (half send{" "}
              <code className="text-[#B9FF66]">[A, B]</code>, half send{" "}
              <code className="text-[#F59E0B]">[B, A]</code>). Ascending ID lock sorting
              guarantees <strong>0</strong> PostgreSQL <code className="text-[#B9FF66]">40P01</code>{" "}
              deadlocks.
            </>
          )}
        </p>

        <div className={`grid gap-3 ${mode === "deadlock" ? "grid-cols-3" : "grid-cols-2"}`}>
          <div>
            <label className="block font-mono-tech text-[10px] uppercase tracking-wider text-[#9E9A90] mb-1">
              {mode === "deadlock" ? "Seat A" : "Target Seat"}
            </label>
            <select
              value={targetSeatId}
              onChange={(e) => setTargetSeatId(e.target.value)}
              disabled={running || availableSeats.length === 0}
              className="w-full px-2.5 py-2 rounded-lg bg-[#1A1D24] border border-[#343842] text-white font-mono-tech text-xs focus:outline-none focus:border-[#B9FF66]"
            >
              {availableSeats.length === 0 ? (
                <option value="">None open</option>
              ) : (
                availableSeats.slice(0, 30).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.seat_code} ({s.tier})
                  </option>
                ))
              )}
            </select>
          </div>

          {mode === "deadlock" && (
            <div>
              <label className="block font-mono-tech text-[10px] uppercase tracking-wider text-[#9E9A90] mb-1">
                Seat B
              </label>
              <select
                value={secondSeatId}
                onChange={(e) => setSecondSeatId(e.target.value)}
                disabled={running || availableSeats.length < 2}
                className="w-full px-2.5 py-2 rounded-lg bg-[#1A1D24] border border-[#343842] text-white font-mono-tech text-xs focus:outline-none focus:border-[#B9FF66]"
              >
                {availableSeats.slice(0, 30).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.seat_code} ({s.tier})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block font-mono-tech text-[10px] uppercase tracking-wider text-[#9E9A90] mb-1">
              Concurrency
            </label>
            <select
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              disabled={running}
              className="w-full px-2.5 py-2 rounded-lg bg-[#1A1D24] border border-[#343842] text-white font-mono-tech text-xs focus:outline-none focus:border-[#B9FF66]"
            >
              <option value={10}>10 Buyers</option>
              <option value={25}>25 Buyers</option>
              <option value={40}>40 Buyers</option>
              {mode === "race" && <option value={50}>50 Buyers</option>}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#B8B4AA]">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRelease}
              onChange={(e) => setAutoRelease(e.target.checked)}
              className="accent-[#B9FF66]"
            />
            <span>Auto-release winner after invariant check</span>
          </label>
          {mode === "race" && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={compareNaive}
                onChange={(e) => setCompareNaive(e.target.checked)}
                className="accent-[#B9FF66]"
              />
              <span>Compare vs. naive unlocked</span>
            </label>
          )}
        </div>

        <button
          type="button"
          onClick={mode === "race" ? handleRunRace : handleRunDeadlock}
          disabled={
            running ||
            availableSeats.length === 0 ||
            (mode === "deadlock" && (availableSeats.length < 2 || targetSeatId === secondSeatId))
          }
          className="w-full py-2.5 px-4 rounded-lg bg-[#B9FF66] hover:bg-[#a6f54c] disabled:opacity-50 text-[#111111] font-mono-tech text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Zap className={`w-4 h-4 ${running ? "animate-bounce" : ""}`} />
          {running
            ? `Firing ${concurrency} Concurrent Transactions...`
            : mode === "race"
            ? `Launch ${concurrency}-Buyer Race Test`
            : `Launch ${concurrency}-Tx Overlap Deadlock Test`}
        </button>

        {error && (
          <div className="p-3 rounded-lg bg-[#E63B20]/15 border border-[#E63B20] text-[#FCA5A5] text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Results */}
        {activeResult && (
          <div className="space-y-4 pt-3 border-t border-[#262934]">
            {/* Invariant Banner */}
            <div
              className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 font-mono-tech text-xs ${
                activeResult.db_invariant_valid
                  ? "bg-[#0F9D58]/15 border-[#0F9D58] text-[#6EE7B7]"
                  : "bg-[#E63B20]/15 border-[#E63B20] text-[#FCA5A5]"
              }`}
            >
              <span className="flex items-center gap-1.5 font-bold">
                <ShieldCheck className="w-4 h-4" />
                {activeResult.db_invariant_valid
                  ? mode === "race"
                    ? `INVARIANT PASS · SEAT ${activeResult.seat_code}`
                    : `ZERO DEADLOCKS · ${activeResult.seat_pair.join(" + ")}`
                  : "INVARIANT CHECK FAILED"}
              </span>
              <span>Total: {activeResult.total_duration_ms}ms</span>
            </div>

            {/* Naive vs Locked Side-by-Side Comparison */}
            {mode === "race" && raceResult?.naive_comparison && (
              <div className="grid grid-cols-2 gap-2.5 text-xs font-mono-tech">
                <div className="p-3 rounded-lg bg-[#E63B20]/10 border border-[#E63B20]/50 space-y-1">
                  <div className="flex items-center gap-1 text-[#FCA5A5] font-bold text-[10px]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    NAIVE CHECK-THEN-ACT
                  </div>
                  <div className="text-lg font-bold text-[#FF6B57]">
                    {raceResult.naive_comparison.winners} Winners
                  </div>
                  <div className="text-[10px] text-[#FCA5A5]/80">
                    {raceResult.naive_comparison.double_bookings} double-bookings!
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#0F9D58]/10 border border-[#0F9D58]/50 space-y-1">
                  <div className="flex items-center gap-1 text-[#6EE7B7] font-bold text-[10px]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    POSTGRES FOR UPDATE
                  </div>
                  <div className="text-lg font-bold text-[#B9FF66]">
                    {raceResult.winners} Winner
                  </div>
                  <div className="text-[10px] text-[#6EE7B7]/80">
                    0 double-bookings · {raceResult.conflicts} clean 409s
                  </div>
                </div>
              </div>
            )}

            {/* KPI Percentiles */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono-tech text-center">
              {[
                { label: "WINNER", val: activeResult.winners, color: "#B9FF66" },
                { label: "409 LOCK", val: activeResult.conflicts, color: "#F59E0B" },
                {
                  label: mode === "deadlock" ? "40P01 DLK" : "ERRORS",
                  val: mode === "deadlock" ? activeResult.deadlocks : activeResult.errors,
                  color:
                    (mode === "deadlock" ? activeResult.deadlocks : activeResult.errors) === 0
                      ? "#6EE7B7"
                      : "#FF6B57",
                },
                { label: "P50", val: `${activeResult.p50_latency_ms}ms`, color: "#F4F1EA" },
                { label: "P95", val: `${activeResult.p95_latency_ms}ms`, color: "#60A5FA" },
                { label: "P99", val: `${activeResult.p99_latency_ms}ms`, color: "#C084FC" },
              ].map((stat) => (
                <div key={stat.label} className="p-2 rounded-lg bg-[#1A1D24] border border-[#2D313D]">
                  <div className="text-sm font-bold" style={{ color: stat.color }}>
                    {stat.val}
                  </div>
                  <div className="text-[9px] text-[#9E9A90]">{stat.label}</div>
                </div>
              ))}
            </div>

            {/* Latency Distribution Chart */}
            {chartData.length > 0 && (
              <div className="p-3 rounded-lg bg-[#0D0E12] border border-[#262934] space-y-2">
                <div className="flex items-center justify-between font-mono-tech text-[10px] text-[#9E9A90]">
                  <span>TRANSACTION LOCK WAIT LATENCY (ms)</span>
                  <span>MIN {activeResult.min_latency_ms}ms · MAX {activeResult.max_latency_ms}ms</span>
                </div>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#222530" vertical={false} />
                      <XAxis dataKey="name" tick={{ fill: "#71717A", fontSize: 9 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: "#71717A", fontSize: 9 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#181B22",
                          borderColor: "#343842",
                          fontSize: "11px",
                          fontFamily: "JetBrains Mono, monospace",
                          color: "#F4F1EA",
                        }}
                      />
                      <Bar dataKey="ms" radius={[3, 3, 0, 0]}>
                        {chartData.map((entry, idx) => (
                          <Cell
                            key={idx}
                            fill={
                              entry.outcome === "WINNER"
                                ? "#B9FF66"
                                : entry.outcome === "DEADLOCK"
                                ? "#FF4D35"
                                : "#F59E0B"
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Worker Trace Log */}
            <div>
              <div className="flex items-center justify-between font-mono-tech text-[10px] text-[#9E9A90] mb-1">
                <span>WORKER TRACE ({activeResult.attempts.length})</span>
                {mode === "deadlock" && (
                  <span>SORTED LOCK IDs: [{activeResult.sorted_lock_order.join(", ")}]</span>
                )}
              </div>
              <div className="max-h-48 overflow-y-auto rounded-lg bg-[#0B0C10] border border-[#262934] divide-y divide-[#1A1D24] font-mono-tech text-[11px]">
                {activeResult.attempts.map((a, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-1.5 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[#D1D5DB] shrink-0">{a.worker}</span>
                      {a.requested_order && (
                        <span className="text-[10px] text-[#71717A] truncate">
                          [{a.requested_order.join(",")}] → [{a.acquired_order.join(",")}]
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[#6B7280]">{a.latency_ms}ms</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          a.outcome === "WINNER"
                            ? "bg-[#B9FF66] text-[#111111]"
                            : a.outcome === "DEADLOCK"
                            ? "bg-[#E63B20] text-white"
                            : "bg-[#27272A] text-[#F59E0B]"
                        }`}
                      >
                        {a.http_status} {a.outcome}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
