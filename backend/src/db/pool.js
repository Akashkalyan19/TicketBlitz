require("dotenv").config();
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set");
}

const isNeonHost = process.env.DATABASE_URL.includes("neon.tech");
const poolMax = Number(process.env.PG_POOL_MAX) || (isNeonHost ? 15 : 30);
const idleTimeoutMillis = Number(process.env.PG_IDLE_TIMEOUT_MS) || 30000;
const connectionTimeoutMillis = Number(process.env.PG_CONN_TIMEOUT_MS) || 5000;
const isNeonPooler = process.env.DATABASE_URL.includes("-pooler.");
const statementTimeoutMs = process.env.PG_STATEMENT_TIMEOUT_MS
  ? Number(process.env.PG_STATEMENT_TIMEOUT_MS)
  : isNeonPooler
  ? undefined
  : 15000;

const sslEnabled =
  process.env.PG_SSL === "true" ||
  process.env.DATABASE_URL.includes("sslmode=require");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: poolMax,
  idleTimeoutMillis,
  connectionTimeoutMillis,
  ...(statementTimeoutMs ? { statement_timeout: statementTimeoutMs } : {}),
  ssl: sslEnabled ? { rejectUnauthorized: false } : false,
});

pool.on("error", (err) => {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      message: "pg_pool_idle_client_error",
      error: err.message,
    })
  );
});

module.exports = pool;
