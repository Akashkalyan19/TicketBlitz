import { Link } from "react-router-dom";
import { Ticket, Terminal, BookOpen, ShieldCheck, ExternalLink } from "lucide-react";
import { API_BASE_URL } from "../api/ticketApi";

export default function Footer() {
  return (
    <footer
      className="border-t mt-auto"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div
            className="w-7 h-7 rounded-md flex items-center justify-center"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Ticket className="w-4 h-4 text-white" />
          </div>
          <div>
            <span className="font-display font-bold text-sm">TicketBlitz v3</span>
            <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
              Concurrent seat reservation engine · PostgreSQL row locking · LISTEN/NOTIFY SSE
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-medium">
          <Link to="/" className="hover:underline" style={{ color: "var(--ink-secondary)" }}>
            Events
          </Link>
          <Link to="/tickets" className="hover:underline" style={{ color: "var(--ink-secondary)" }}>
            My Tickets
          </Link>
          <Link
            to="/verify"
            className="inline-flex items-center gap-1 hover:underline"
            style={{ color: "var(--ink-secondary)" }}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Verify Pass
          </Link>
          <Link
            to="/engine"
            className="inline-flex items-center gap-1 hover:underline"
            style={{ color: "var(--ink-secondary)" }}
          >
            <Terminal className="w-3.5 h-3.5" />
            Concurrency Lab
          </Link>
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:underline"
            style={{ color: "var(--ink-muted)" }}
          >
            <BookOpen className="w-3.5 h-3.5" />
            API Docs
          </a>
          <a
            href="https://github.com/Akashkalyan19/TicketBlitz"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:underline"
            style={{ color: "var(--ink-muted)" }}
          >
            GitHub
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </footer>
  );
}
