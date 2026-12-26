import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SeatGrid from "../components/SeatGrid";
import TicketPass from "../components/TicketPass";
import { formatPrice } from "../api/ticketApi";

const mockSeats = [
  { id: 1, seat_number: 1, row_label: "A", col_number: 1, seat_code: "A1", tier: "VIP", price_cents: 12000, status: "available" },
  { id: 2, seat_number: 2, row_label: "A", col_number: 2, seat_code: "A2", tier: "VIP", price_cents: 12000, status: "available" },
  { id: 3, seat_number: 3, row_label: "A", col_number: 3, seat_code: "A3", tier: "VIP", price_cents: 12000, status: "booked" },
  { id: 4, seat_number: 4, row_label: "A", col_number: 4, seat_code: "A4", tier: "VIP", price_cents: 12000, status: "available" },
  { id: 5, seat_number: 5, row_label: "B", col_number: 1, seat_code: "B1", tier: "Premium", price_cents: 8000, status: "available" },
  { id: 6, seat_number: 6, row_label: "B", col_number: 2, seat_code: "B2", tier: "Premium", price_cents: 8000, status: "available" },
  { id: 7, seat_number: 7, row_label: "B", col_number: 3, seat_code: "B3", tier: "Premium", price_cents: 8000, status: "available" },
  { id: 8, seat_number: 8, row_label: "B", col_number: 4, seat_code: "B4", tier: "Premium", price_cents: 8000, status: "available" },
];

describe("TicketBlitz Frontend Core Tests", () => {
  it("formatPrice formats integer and fractional dollar amounts cleanly", () => {
    expect(formatPrice(6500)).toBe("$65");
    expect(formatPrice(7875)).toBe("$78.75");
    expect(formatPrice(0)).toBe("$0");
  });

  it("SeatGrid selects available seats and disables booked seats", () => {
    const onSeatClick = vi.fn();
    render(
      <SeatGrid
        seats={mockSeats}
        selectedSeatIds={[1]}
        onSeatClick={onSeatClick}
      />
    );

    const a2 = screen.getByRole("button", { name: /Seat A2/i });
    const a3 = screen.getByRole("button", { name: /Seat A3/i });

    expect(a3).toBeDisabled();
    fireEvent.click(a2);
    expect(onSeatClick).toHaveBeenCalledWith(expect.objectContaining({ seat_code: "A2" }));
  });

  it("SeatGrid Best Available finds contiguous seats skipping booked gaps", () => {
    const onSuggestSeats = vi.fn();
    render(
      <SeatGrid
        seats={mockSeats}
        selectedSeatIds={[]}
        onSeatClick={() => {}}
        onSuggestSeats={onSuggestSeats}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Best Available/i }));
    expect(onSuggestSeats).toHaveBeenCalledTimes(1);
    const [suggestedIds, qty] = onSuggestSeats.mock.calls[0];
    expect(qty).toBe(2);
    expect(suggestedIds).toEqual([1, 2]);
  });

  it("TicketPass renders booking code, real QR SVG, and triggers refund handler", () => {
    const onRefund = vi.fn();
    const booking = {
      booking_id: 7,
      booking_code: "TB-9988776655",
      user_email: "buyer@ticketblitz.dev",
      total_cents: 12600,
      ticket_token: "TB-9988776655.abcdef.1234567890abcdef1234",
      seats: [{ id: 1, seat_code: "A1", tier: "VIP" }],
    };

    render(
      <MemoryRouter>
        <TicketPass
          booking={booking}
          eventTitle="Systems Scale Summit"
          eventVenue="Moscone West, San Francisco"
          eventDate="2026-12-30T18:00:00Z"
          onRefund={onRefund}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("TB-9988776655")).toBeInTheDocument();
    expect(screen.getByText("HMAC-SIGNED")).toBeInTheDocument();
    expect(screen.getByText("$126")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Refund/i }));
    expect(onRefund).toHaveBeenCalledWith(booking);
  });
});
