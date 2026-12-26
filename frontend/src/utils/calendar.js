function escapeIcs(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

function toIcsDate(dateInput) {
  const d = new Date(dateInput);
  return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

export function downloadTicketIcs({ bookingCode, title, venue, eventDate, seats }) {
  const start = new Date(eventDate || Date.now());
  const end = new Date(start.getTime() + 2.5 * 60 * 60 * 1000);
  const seatList = (seats || []).map((s) => s.seat_code).join(", ");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TicketBlitz//Concurrent Box Office//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${bookingCode}@ticketblitz.dev`,
    `DTSTAMP:${toIcsDate(new Date())}`,
    `DTSTART:${toIcsDate(start)}`,
    `DTEND:${toIcsDate(end)}`,
    `SUMMARY:${escapeIcs(title)}`,
    `LOCATION:${escapeIcs(venue)}`,
    `DESCRIPTION:${escapeIcs(
      `TicketBlitz Confirmed Pass\nBooking Code: ${bookingCode}\nSeats: ${seatList}`
    )}`,
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ticketblitz-${bookingCode}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
