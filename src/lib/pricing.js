// How a package is priced, shared by the new-package form (preview) and the server (the charge
// it saves), so the two can't disagree.
//
// Each route keeps per-kg prices and a list of fixed-price items:
//   rates[routeCode] = { normal, express, items: [{ id, name, price, maxPrice? }] }
// An item line either names a fixed-price item (priceId) and costs its price × qty, whatever it
// weighs, or is "Other" (priceId null) and is charged by weight at the route's per-kg price.
// A fixed item with a maxPrice is a range (e.g. laptops 120–250): staff enter the price.

export const MAX_PRICE_ITEMS = 50;

// Extra charges for special handling, by flag and currency. Routes in other currencies don't pay them.
export const HANDLING_FEES = {
  urgent: { label: "Urgent handling", amounts: { CAD: 30 } },
};

// The handling fees that apply to a package: [{ key, label, amount }].
export function handlingFees(flags, currency) {
  return (Array.isArray(flags) ? flags : [])
    .filter((key) => HANDLING_FEES[key]?.amounts[currency] > 0)
    .map((key) => ({ key, label: HANDLING_FEES[key].label, amount: HANDLING_FEES[key].amounts[currency] }));
}

function round(value) {
  return Math.round(value * 100) / 100;
}

// The route's per-kg price for this speed, or null while none is set.
export function kgRate(routeRates, shipping) {
  const rate = Number.parseFloat(routeRates?.[shipping]);
  return rate > 0 ? rate : null;
}

export function priceList(routeRates) {
  return Array.isArray(routeRates?.items) ? routeRates.items : [];
}

export function isRange(item) {
  return Number(item?.maxPrice) > Number(item?.price);
}

export class PricingError extends Error {
  constructor(message, index = null) {
    super(message);
    this.index = index;
  }
}

// items: [{ qty, kg, priceId?, unitPrice? }]. Returns each line with its unit price and amount,
// the handling fees for `handling` flags, and the totals. With `strict`, problems throw a
// PricingError (server); otherwise lines that can't be priced yet just count as 0 (form preview
// while staff are still typing).
export function priceItems(items, routeRates, shipping, { strict = false, handling = [], currency = "" } = {}) {
  const rate = kgRate(routeRates, shipping);
  const list = priceList(routeRates);
  let fixedTotal = 0;
  let kgCharged = 0;
  let missing = false;

  const lines = items.map((item, index) => {
    const qty = Number.parseInt(item.qty, 10) || 0;
    const kg = Number.parseFloat(item.kg) || 0;
    const priceId = item.priceId || null;
    if (!priceId) {
      if (rate === null) {
        if (strict) throw new PricingError("This route has no price per kg yet, so every item must be a fixed-price item.", index);
        missing = true;
      }
      kgCharged += kg;
      return { ...item, priceId: null, unitPrice: null, amount: rate === null ? null : round(kg * rate) };
    }
    const fixed = list.find((entry) => entry.id === priceId);
    if (!fixed) {
      if (strict) throw new PricingError(`Item ${index + 1}: that price is no longer on this route's list.`, index);
      missing = true;
      return { ...item, priceId: null, unitPrice: null, amount: null };
    }
    let unitPrice = Number(fixed.price);
    if (isRange(fixed)) {
      const typed = Number.parseFloat(item.unitPrice);
      const valid = typed >= Number(fixed.price) && typed <= Number(fixed.maxPrice);
      if (!valid) {
        if (strict) {
          throw new PricingError(`Item ${index + 1}: ${fixed.name} must be priced between ${fixed.price} and ${fixed.maxPrice}.`, index);
        }
        missing = true;
        return { ...item, priceId, unitPrice: null, amount: null };
      }
      unitPrice = round(typed);
    }
    const amount = round(unitPrice * qty);
    fixedTotal += amount;
    return { ...item, priceId, unitPrice, amount };
  });

  kgCharged = round(kgCharged);
  const kgTotal = rate === null ? 0 : round(kgCharged * rate);
  const fees = handlingFees(handling, currency);
  const feesTotal = round(fees.reduce((sum, fee) => sum + fee.amount, 0));
  return {
    lines,
    rate,
    kgCharged,
    kgTotal,
    fixedTotal: round(fixedTotal),
    fees,
    feesTotal,
    total: round(fixedTotal + kgTotal + feesTotal),
    // Some line can't be priced yet (no per-kg price, or a range price not entered).
    incomplete: missing,
  };
}

// The price shown next to a fixed-price item, e.g. "200.00" or "120.00–250.00".
export function priceLabel(item, format) {
  return isRange(item) ? `${format(item.price)}–${format(item.maxPrice)}` : format(item.price);
}
