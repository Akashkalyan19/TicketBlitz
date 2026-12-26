import axios from "axios";

export const API_BASE_URL =
  import.meta.env.VITE_API_URL?.trim() || "http://localhost:3000";

export const TOKEN_STORAGE_KEY = "ticketblitz_auth_token";

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Attach JWT bearer token automatically if signed in
api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const extractErrorMessage = (err, fallback = "Something went wrong.") => {
  const data = err?.response?.data;
  if (data?.details?.length) {
    return `${data.error}: ${data.details.map((d) => d.message).join(", ")}`;
  }
  return data?.error || err?.message || fallback;
};

// Auth API
export const registerUser = async ({ email, full_name, password }) => {
  const { data } = await api.post("/auth/register", { email, full_name, password });
  return data;
};

export const loginUser = async ({ email, password }) => {
  const { data } = await api.post("/auth/login", { email, password });
  return data;
};

export const loginDemo = async (role = "user") => {
  const { data } = await api.post("/auth/demo", { role });
  return data;
};

export const getMe = async () => {
  const { data } = await api.get("/auth/me");
  return data;
};

// Events API
export const getEvents = async ({ category, q } = {}) => {
  const params = {};
  if (category && category !== "All") params.category = category;
  if (q && q.trim()) params.q = q.trim();
  const { data } = await api.get("/events", { params });
  return data;
};

export const getEvent = async (eventId) => {
  const { data } = await api.get(`/events/${eventId}`);
  return data;
};

export const simulateRace = async (
  eventId,
  { seatId, concurrency = 25, autoRelease = true, compareNaive = true }
) => {
  const { data } = await api.post(`/events/${eventId}/simulate-race`, {
    seat_id: seatId,
    concurrency,
    auto_release: autoRelease,
    compare_naive: compareNaive,
  });
  return data;
};

export const simulateDeadlock = async (
  eventId,
  { seatIds, concurrency = 20, autoRelease = true }
) => {
  const { data } = await api.post(`/events/${eventId}/simulate-deadlock`, {
    seat_ids: seatIds,
    concurrency,
    auto_release: autoRelease,
  });
  return data;
};

// Seats API
export const getSeats = async (eventId) => {
  const { data } = await api.get("/seats", { params: { event_id: eventId } });
  return data;
};

// Holds API
export const createHold = async (seatIds) => {
  const ids = Array.isArray(seatIds) ? seatIds : [seatIds];
  const { data } = await api.post("/holds", { seat_ids: ids });
  return data;
};

export const getActiveHolds = async (eventId) => {
  const { data } = await api.get("/holds", {
    params: eventId ? { event_id: eventId } : {},
  });
  return data;
};

export const releaseHold = async (holdId) => {
  const { data } = await api.delete(`/holds/${holdId}`);
  return data;
};

// Bookings API
export const createBooking = async (holdId, promoCode = null) => {
  const payload = { hold_id: holdId };
  if (promoCode && promoCode.trim()) payload.promo_code = promoCode.trim();
  const { data } = await api.post("/bookings", payload);
  return data;
};

export const getBookings = async () => {
  const { data } = await api.get("/bookings");
  return data;
};

export const cancelBooking = async (bookingId) => {
  const { data } = await api.delete(`/bookings/${bookingId}`);
  return data;
};

export const refundBooking = async (bookingId) => {
  const { data } = await api.post(`/bookings/${bookingId}/refund`);
  return data;
};

// Promos API
export const validatePromo = async (code, subtotalCents) => {
  const { data } = await api.post("/promos/validate", {
    code,
    subtotal_cents: subtotalCents,
  });
  return data;
};

// Payments API (supports 402 payment decline payloads cleanly)
export const processPayment = async (
  bookingId,
  idempotencyKey,
  simulateOutcome = "success"
) => {
  const response = await api.post(
    "/payments",
    { booking_id: bookingId, simulate_outcome: simulateOutcome },
    {
      headers: { "Idempotency-Key": idempotencyKey },
      validateStatus: (status) =>
        (status >= 200 && status < 300) || status === 402,
    }
  );
  return {
    statusCode: response.status,
    requestId: response.headers["x-request-id"] || response.data?.request_id,
    data: response.data,
  };
};

// Tickets & Gate Verification API
export const verifyTicket = async (token) => {
  const response = await api.get(`/tickets/verify/${encodeURIComponent(token)}`, {
    validateStatus: (status) => status < 500,
  });
  return { statusCode: response.status, data: response.data };
};

export const checkInTicket = async (token) => {
  const { data } = await api.post(`/tickets/${encodeURIComponent(token)}/check-in`);
  return data;
};

// Waitlist API
export const joinWaitlist = async (eventId, desiredQty = 1) => {
  const { data } = await api.post("/waitlist", {
    event_id: eventId,
    desired_qty: desiredQty,
  });
  return data;
};

export const getMyWaitlist = async () => {
  const { data } = await api.get("/waitlist/mine");
  return data;
};

export const leaveWaitlist = async (entryId) => {
  const { data } = await api.delete(`/waitlist/${entryId}`);
  return data;
};

// Admin / Organizer API
export const getAdminAnalytics = async () => {
  const { data } = await api.get("/admin/analytics");
  return data;
};

export const createAdminEvent = async (payload) => {
  const { data } = await api.post("/admin/events", payload);
  return data;
};

export const getAdminAudit = async ({ entityType = "all", limit = 40 } = {}) => {
  const { data } = await api.get("/admin/audit", {
    params: { entity_type: entityType, limit },
  });
  return data;
};

export const getAdminPromos = async () => {
  const { data } = await api.get("/admin/promos");
  return data;
};

export const createAdminPromo = async (payload) => {
  const { data } = await api.post("/admin/promos", payload);
  return data;
};

export const triggerAdminCleanup = async () => {
  const { data } = await api.post("/admin/cleanup");
  return data;
};

// Telemetry API
export const getHealth = async () => {
  const { data } = await api.get("/health");
  return data;
};

export const getMetrics = async () => {
  const { data } = await api.get("/metrics");
  return data;
};

// SSE subscription helpers
export const subscribeToEventStream = (eventId, onSeatUpdate, onStatusChange) => {
  const source = new EventSource(`${API_BASE_URL}/events/${eventId}/stream`);

  source.addEventListener("connected", (e) => {
    try {
      const info = JSON.parse(e.data);
      onStatusChange?.("live", info);
    } catch {
      onStatusChange?.("live", null);
    }
  });

  source.addEventListener("seat_update", (e) => {
    try {
      const payload = JSON.parse(e.data);
      onSeatUpdate?.(payload);
    } catch {
      // ignore malformed SSE chunk
    }
  });

  source.onerror = () => {
    onStatusChange?.("reconnecting", null);
  };

  return () => {
    source.close();
  };
};

export const subscribeToGlobalStream = (onSeatUpdate, onStatusChange) => {
  const source = new EventSource(`${API_BASE_URL}/events/stream/all`);

  source.addEventListener("connected", (e) => {
    try {
      onStatusChange?.("live", JSON.parse(e.data));
    } catch {
      onStatusChange?.("live", null);
    }
  });

  source.addEventListener("seat_update", (e) => {
    try {
      onSeatUpdate?.(JSON.parse(e.data));
    } catch {
      // ignore
    }
  });

  source.onerror = () => onStatusChange?.("reconnecting", null);

  return () => source.close();
};

// Formatting & helpers
export const formatPrice = (cents) => {
  const dollars = (Number(cents) || 0) / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: dollars % 1 === 0 ? 0 : 2,
  }).format(dollars);
};

export const generateIdempotencyKey = () => {
  const rand = Math.random().toString(36).substring(2, 10);
  return `idem-${Date.now().toString(36)}-${rand}`;
};

export default api;
