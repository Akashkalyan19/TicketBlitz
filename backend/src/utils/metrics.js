const startedAt = Date.now();

const metrics = {
  totalRequests: 0,
  holdsCreated: 0,
  holdsReleased: 0,
  holdConflictsPrevented: 0,
  bookingsCreated: 0,
  bookingsConfirmed: 0,
  bookingsRefunded: 0,
  paymentsProcessed: 0,
  idempotentReplays: 0,
  expiredHoldsCleaned: 0,
  lazyExpirations: 0,
  stuckPaymentsRecovered: 0,
  ticketsCheckedIn: 0,
  raceSimulationsRun: 0,
  deadlockSimulationsRun: 0,
  lastCleanupAt: null,
  lastRecoveryAt: null,
};

function increment(key, amount = 1) {
  if (typeof metrics[key] === "number") {
    metrics[key] += amount;
  }
}

function setTimestamp(key) {
  metrics[key] = new Date().toISOString();
}

function getSnapshot() {
  return {
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    ...metrics,
  };
}

function toPrometheusText(extra = {}) {
  const lines = [
    "# HELP ticketblitz_uptime_seconds Process uptime in seconds",
    "# TYPE ticketblitz_uptime_seconds gauge",
    `ticketblitz_uptime_seconds ${Math.floor((Date.now() - startedAt) / 1000)}`,
  ];

  for (const [key, val] of Object.entries(metrics)) {
    if (typeof val !== "number") continue;
    const metricName = `ticketblitz_${key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}_total`;
    lines.push(`# TYPE ${metricName} counter`);
    lines.push(`${metricName} ${val}`);
  }

  for (const [key, val] of Object.entries(extra)) {
    if (typeof val !== "number") continue;
    lines.push(`# TYPE ticketblitz_${key} gauge`);
    lines.push(`ticketblitz_${key} ${val}`);
  }

  return `${lines.join("\n")}\n`;
}

module.exports = {
  increment,
  setTimestamp,
  getSnapshot,
  toPrometheusText,
};
