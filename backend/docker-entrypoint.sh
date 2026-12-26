#!/bin/sh
set -e

echo "Starting TicketBlitz v3 API (auto-migrates & seeds if empty)..."
exec node src/server.js
