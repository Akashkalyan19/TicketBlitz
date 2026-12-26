import { useState, useEffect, useRef } from "react";
import { Clock } from "lucide-react";

export default function Timer({ expiresAt, onExpire }) {
  const [now, setNow] = useState(() => Date.now());
  const expiredRef = useRef(false);

  const expiryMs = new Date(expiresAt).getTime();
  const timeLeft = Math.max(0, Math.floor((expiryMs - now) / 1000));

  useEffect(() => {
    expiredRef.current = false;

    const interval = setInterval(() => {
      const current = Date.now();
      setNow(current);

      if (current >= expiryMs && !expiredRef.current) {
        expiredRef.current = true;
        clearInterval(interval);
        onExpire?.();
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [expiryMs, onExpire]);

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const isUrgent = timeLeft <= 60;

  return (
    <div
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono-tech text-xs font-semibold border"
      style={{
        backgroundColor: isUrgent ? "rgba(230, 59, 32, 0.12)" : "var(--bg-subtle)",
        borderColor: isUrgent ? "var(--accent)" : "var(--border-subtle)",
        color: isUrgent ? "var(--accent)" : "var(--ink-primary)",
      }}
    >
      <Clock className="w-3.5 h-3.5" />
      <span>
        {String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}
      </span>
    </div>
  );
}
