import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Ticket,
  Sun,
  Moon,
  Terminal,
  ShieldCheck,
  LayoutDashboard,
  LogOut,
  LogIn,
  Menu,
  X,
} from "lucide-react";
import { useTheme } from "../context/useTheme";
import { useAuth } from "../context/useAuth";

export default function Navbar() {
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const { user, isAuthenticated, isAdmin, openAuthModal, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    {
      to: "/",
      label: "Explore",
      active: location.pathname === "/" || location.pathname.startsWith("/event"),
    },
    {
      to: "/tickets",
      label: "My Tickets",
      active: location.pathname === "/tickets",
    },
    {
      to: "/verify",
      label: "Verify Pass",
      active: location.pathname.startsWith("/verify"),
      icon: ShieldCheck,
    },
    {
      to: "/engine",
      label: "Concurrency Lab",
      active: location.pathname === "/engine",
      icon: Terminal,
      live: true,
    },
    ...(isAdmin
      ? [
          {
            to: "/admin",
            label: "Admin",
            active: location.pathname === "/admin",
            icon: LayoutDashboard,
          },
        ]
      : []),
  ];

  return (
    <header
      className="sticky top-0 z-40 border-b backdrop-blur-md transition-colors"
      style={{
        backgroundColor:
          theme === "dark"
            ? "rgba(11, 12, 16, 0.88)"
            : "rgba(247, 246, 242, 0.9)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand */}
        <Link to="/" className="flex items-center gap-2.5 group shrink-0">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center transition-transform group-hover:scale-105"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Ticket className="w-5 h-5 text-white" strokeWidth={2.2} />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span
              className="font-display text-xl font-bold tracking-tight"
              style={{ color: "var(--ink-primary)" }}
            >
              TicketBlitz
            </span>
            <span
              className="font-mono-tech text-[10px] font-bold px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: "var(--bg-subtle)",
                color: "var(--ink-muted)",
              }}
            >
              v3
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden lg:flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: item.active ? "var(--bg-subtle)" : "transparent",
                  color: item.active ? "var(--ink-primary)" : "var(--ink-secondary)",
                }}
              >
                {item.live && (
                  <span
                    className="w-1.5 h-1.5 rounded-full live-dot"
                    style={{ backgroundColor: "var(--emerald)" }}
                  />
                )}
                {Icon && !item.live && <Icon className="w-3.5 h-3.5" />}
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          {isAuthenticated ? (
            <div className="hidden sm:flex items-center gap-2">
              <div
                className="px-3 py-1.5 rounded-lg border flex items-center gap-2 text-xs"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <span className="font-semibold max-w-[120px] truncate">
                  {user.full_name?.split(" ")[0] || user.email}
                </span>
                <span
                  className="font-mono-tech text-[10px] uppercase px-1.5 py-0.5 rounded font-bold"
                  style={{
                    backgroundColor: isAdmin ? "var(--cobalt-soft)" : "var(--emerald-soft)",
                    color: isAdmin ? "var(--cobalt)" : "var(--emerald)",
                  }}
                >
                  {isAdmin ? "Admin" : "Buyer"}
                </span>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="w-9 h-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-secondary)",
                }}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal("")}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold btn-primary cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In
            </button>
          )}

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            className="w-9 h-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              color: "var(--ink-primary)",
            }}
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center border cursor-pointer"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              color: "var(--ink-primary)",
            }}
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div
          className="lg:hidden border-t px-4 py-3 space-y-1"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {navItems.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2 rounded-lg text-sm font-semibold"
              style={{
                backgroundColor: item.active ? "var(--bg-subtle)" : "transparent",
                color: item.active ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
            >
              {item.label}
            </Link>
          ))}
          <div className="pt-2 border-t flex items-center justify-between" style={{ borderColor: "var(--border-subtle)" }}>
            {isAuthenticated ? (
              <>
                <span className="text-xs font-medium truncate">{user.email}</span>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    setMobileOpen(false);
                  }}
                  className="text-xs font-semibold cursor-pointer"
                  style={{ color: "var(--accent)" }}
                >
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  openAuthModal("");
                }}
                className="w-full py-2 rounded-lg text-xs font-semibold btn-primary cursor-pointer"
              >
                Sign In / Try Demo Account
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
