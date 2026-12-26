const ROW_ALPHABET = "ABCDEFGHIJKLMNO".split("");
const SERVICE_FEE_RATE = 0.05; // 5% platform box-office fee

function slugify(title) {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base}-${suffix}`;
}

function getTierForRow(rowIndex, totalRows, basePriceCents) {
  const vipCutoff = Math.max(1, Math.ceil(totalRows * 0.2));
  const premiumCutoff = Math.max(vipCutoff + 1, Math.ceil(totalRows * 0.6));

  if (rowIndex < vipCutoff) {
    return { tier: "VIP", priceCents: Math.round(basePriceCents * 2.2) };
  }
  if (rowIndex < premiumCutoff) {
    return { tier: "Premium", priceCents: Math.round(basePriceCents * 1.45) };
  }
  return { tier: "Standard", priceCents: basePriceCents };
}

function computePricing(subtotalCents, promo = null) {
  const subtotal = Math.max(0, Math.round(subtotalCents));
  let discountCents = 0;

  if (promo) {
    if (promo.discount_type === "percent") {
      discountCents = Math.round((subtotal * promo.discount_value) / 100);
    } else {
      discountCents = Math.min(subtotal, promo.discount_value);
    }
  }

  const discountedSubtotal = Math.max(0, subtotal - discountCents);
  const feeCents = Math.round(discountedSubtotal * SERVICE_FEE_RATE);
  const totalCents = discountedSubtotal + feeCents;

  return {
    subtotal_cents: subtotal,
    discount_cents: discountCents,
    fee_cents: feeCents,
    total_cents: totalCents,
    promo_code: promo ? promo.code : null,
  };
}

async function createEventWithSeats(client, ev, preBookedCount = 0) {
  const rowsCount = Math.min(15, Math.max(2, Number(ev.rows_count) || 10));
  const colsCount = Math.min(14, Math.max(4, Number(ev.cols_count) || 10));
  const totalSeats = rowsCount * colsCount;

  const eventRes = await client.query(
    `
    INSERT INTO events (
      title, slug, category, venue, city, description, event_date, rows_count, cols_count, poster_theme
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING id, title, slug, category, venue, city, description, event_date, rows_count, cols_count, poster_theme, created_at
    `,
    [
      ev.title,
      ev.slug || slugify(ev.title),
      ev.category,
      ev.venue,
      ev.city,
      ev.description,
      ev.event_date,
      rowsCount,
      colsCount,
      ev.poster_theme || ev.category.toLowerCase(),
    ]
  );

  const event = eventRes.rows[0];

  const bookedSet = new Set();
  if (preBookedCount > 0 && totalSeats > colsCount) {
    const span = totalSeats - colsCount;
    for (let k = 0; k < Math.min(preBookedCount, span); k++) {
      const candidate = ((k * 7 + 14) % span) + colsCount + 1;
      bookedSet.add(candidate);
    }
  }

  const values = [];
  const params = [];

  for (let i = 1; i <= totalSeats; i++) {
    const rowIndex = Math.floor((i - 1) / colsCount);
    const colNumber = ((i - 1) % colsCount) + 1;
    const rowLabel = ROW_ALPHABET[rowIndex];
    const seatCode = `${rowLabel}${colNumber}`;
    const { tier, priceCents } = ev.tier_prices
      ? {
          tier:
            rowIndex < Math.ceil(rowsCount * 0.2)
              ? "VIP"
              : rowIndex < Math.ceil(rowsCount * 0.6)
              ? "Premium"
              : "Standard",
          priceCents:
            rowIndex < Math.ceil(rowsCount * 0.2)
              ? ev.tier_prices.VIP
              : rowIndex < Math.ceil(rowsCount * 0.6)
              ? ev.tier_prices.Premium
              : ev.tier_prices.Standard,
        }
      : getTierForRow(rowIndex, rowsCount, ev.base_price_cents);

    const status = bookedSet.has(i) ? "booked" : "available";

    params.push(
      event.id,
      i,
      rowLabel,
      colNumber,
      seatCode,
      tier,
      priceCents,
      status
    );
    const o = params.length - 8;
    values.push(
      `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8})`
    );
  }

  await client.query(
    `
    INSERT INTO seats (
      event_id, seat_number, row_label, col_number, seat_code, tier, price_cents, status
    )
    VALUES ${values.join(", ")}
    `,
    params
  );

  return { event, seatsCreated: totalSeats };
}

module.exports = {
  SERVICE_FEE_RATE,
  slugify,
  getTierForRow,
  computePricing,
  createEventWithSeats,
};
