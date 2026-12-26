import { Component } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="surface-card rounded-2xl p-8 max-w-md text-center space-y-4">
            <AlertTriangle
              className="w-10 h-10 mx-auto"
              style={{ color: "var(--accent)" }}
            />
            <h1 className="font-display text-2xl font-bold">
              Something went wrong
            </h1>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              {this.state.error?.message || "An unexpected interface error occurred."}
            </p>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload TicketBlitz
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
