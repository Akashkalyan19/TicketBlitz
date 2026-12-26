import { useState, useCallback, useRef } from "react";
import { CheckCircle2, AlertCircle, Info, Radio, X } from "lucide-react";
import { ToastContext } from "./useToast";

const STYLES = {
  success: { border: "var(--emerald)", color: "var(--emerald)", Icon: CheckCircle2 },
  error: { border: "var(--accent)", color: "var(--accent)", Icon: AlertCircle },
  live: { border: "var(--amber)", color: "var(--amber)", Icon: Radio },
  info: { border: "var(--cobalt)", color: "var(--cobalt)", Icon: Info },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idCounter = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (message, { type = "info", duration = 4000 } = {}) => {
      idCounter.current += 1;
      const id = idCounter.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
      if (duration > 0) {
        setTimeout(() => dismiss(id), duration);
      }
      return id;
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ pushToast, dismiss }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const s = STYLES[t.type] || STYLES.info;
          const Icon = s.Icon;
          return (
            <div
              key={t.id}
              className="pointer-events-auto surface-card rounded-xl px-4 py-3 flex items-start gap-2.5 border toast-enter"
              style={{ borderLeftWidth: "3px", borderLeftColor: s.border }}
            >
              <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color: s.color }} />
              <p className="text-xs font-medium flex-1 leading-relaxed">{t.message}</p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="p-0.5 rounded opacity-60 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
