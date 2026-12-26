import { BrowserRouter as Router, Routes, Route, Navigate, Link } from "react-router-dom";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import AuthModal from "./components/AuthModal";
import Home from "./pages/Home";
import EventPage from "./pages/EventPage";
import MyTickets from "./pages/MyTickets";
import Engine from "./pages/Engine";
import VerifyPass from "./pages/VerifyPass";
import Admin from "./pages/Admin";

function NotFound() {
  return (
    <main className="flex-1 flex items-center justify-center p-6">
      <div className="surface-card rounded-2xl p-10 max-w-md text-center space-y-4">
        <div className="font-mono-tech text-xs font-bold" style={{ color: "var(--accent)" }}>
          HTTP 404
        </div>
        <h1 className="font-display text-2xl font-bold">Page not found</h1>
        <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
          The page you&apos;re looking for doesn&apos;t exist on TicketBlitz.
        </p>
        <Link to="/" className="inline-block px-5 py-2.5 rounded-xl text-sm font-semibold btn-primary">
          Back to Events
        </Link>
      </div>
    </main>
  );
}

function App() {
  return (
    <Router>
      <div className="min-h-screen w-full flex flex-col">
        <Navbar />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/event/:id" element={<EventPage />} />
          <Route path="/tickets" element={<MyTickets />} />
          <Route path="/verify" element={<VerifyPass />} />
          <Route path="/verify/:token" element={<VerifyPass />} />
          <Route path="/engine" element={<Engine />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/architecture" element={<Navigate to="/engine" replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        <Footer />
        <AuthModal />
      </div>
    </Router>
  );
}

export default App;
