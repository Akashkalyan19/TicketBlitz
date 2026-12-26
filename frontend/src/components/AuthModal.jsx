import { useState } from "react";
import { X, Shield, UserCheck, Sparkles, Lock, Mail, User } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";
import { extractErrorMessage } from "../api/ticketApi";

export default function AuthModal() {
  const { authModalOpen, authModalReason, closeAuthModal, login, register, loginDemo } =
    useAuth();
  const { pushToast } = useToast();
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (!authModalOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (mode === "login") {
        const u = await login({ email, password });
        pushToast(`Signed in as ${u.full_name}`, { type: "success" });
      } else {
        const u = await register({ email, full_name: fullName, password });
        pushToast(`Welcome to TicketBlitz, ${u.full_name}!`, { type: "success" });
      }
    } catch (err) {
      setError(extractErrorMessage(err, "Authentication failed."));
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (role) => {
    setLoading(true);
    setError("");
    try {
      const u = await loginDemo(role);
      pushToast(
        role === "admin"
          ? `Signed in as Organizer (${u.email})`
          : `Signed in as Demo Buyer (${u.email})`,
        { type: "success" }
      );
    } catch (err) {
      setError(extractErrorMessage(err, "Demo login unavailable."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={closeAuthModal}
    >
      <div
        className="surface-card rounded-2xl w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-6 py-4 border-b flex items-center justify-between"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div>
            <h2 className="font-display text-lg font-bold">
              {mode === "login" ? "Sign in to TicketBlitz" : "Create your account"}
            </h2>
            {authModalReason && (
              <p className="text-xs mt-0.5" style={{ color: "var(--accent)" }}>
                {authModalReason}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            className="p-1.5 rounded-lg opacity-65 hover:opacity-100 cursor-pointer"
            aria-label="Close sign in dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* One-Click Recruiter Demo Accounts */}
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink-secondary)" }}>
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              Instant Demo Access (JWT Session)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo("user")}
                className="py-2 px-3 rounded-lg text-xs font-semibold btn-secondary flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: "var(--bg-surface)" }}
              >
                <UserCheck className="w-3.5 h-3.5 text-[#0F9D58]" />
                Demo Buyer
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo("admin")}
                className="py-2 px-3 rounded-lg text-xs font-semibold btn-secondary flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: "var(--bg-surface)" }}
              >
                <Shield className="w-3.5 h-3.5" style={{ color: "var(--cobalt)" }} />
                Organizer (Admin)
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div
            className="grid grid-cols-2 p-1 rounded-xl border"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {[
              { id: "login", label: "Sign In" },
              { id: "register", label: "Create Account" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setError("");
                }}
                className="py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer"
                style={{
                  backgroundColor: mode === tab.id ? "var(--bg-surface)" : "transparent",
                  color: mode === tab.id ? "var(--ink-primary)" : "var(--ink-secondary)",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {error && (
            <div
              className="p-3 rounded-xl border text-xs font-medium"
              style={{
                backgroundColor: "rgba(230, 59, 32, 0.1)",
                borderColor: "var(--accent)",
                color: "var(--accent)",
              }}
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "register" && (
              <div className="relative">
                <User
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                  style={{ color: "var(--ink-muted)" }}
                />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full name"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--ink-primary)",
                  }}
                />
              </div>
            )}

            <div className="relative">
              <Mail
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--ink-muted)" }}
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-primary)",
                }}
              />
            </div>

            <div className="relative">
              <Lock
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--ink-muted)" }}
              />
              <input
                type="password"
                required
                minLength={mode === "register" ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "Password (min 8 chars)" : "Password"}
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#E63B20]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-primary)",
                }}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl text-sm font-semibold btn-primary cursor-pointer"
            >
              {loading
                ? "Please wait..."
                : mode === "login"
                ? "Sign In"
                : "Create Account"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
