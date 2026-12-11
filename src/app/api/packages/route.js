import { parseHandling } from "@/lib/handling";
import { PricingError, priceItems } from "@/lib/pricing";
import { requestScope, requireAccess } from "@/lib/server/auth";
import { getConfig } from "@/lib/server/config";
import { emailConfigured, sendPackageConfirmation } from "@/lib/server/email";
import { getDb, nextSequence } from "@/lib/server/mongodb";
import { getExchangeRates } from "@/lib/server/exchange";
import { isStoredPhoto } from "@/lib/server/r2";
import { announcePackage } from "@/lib/server/telegram";

const FIRST_RECEIPT = 1000;
const PICKUP = "Pay at pickup";
const PAYMENT_METHODS = { cash: "Cash", transfer: "Transfer", pickup: PICKUP };

class InvalidRequest extends Error {}

function text(value, label, { required = true, max = 300 } = {}) {
  const result = typeof value === "string" ? value.trim().slice(0, max) : "";
  if (required && !result) throw new InvalidRequest(`${label} is required`);
  return result;
}

function amount(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result) || result < 0) throw new InvalidRequest(`${label} is invalid`);
  return Math.round(result * 100) / 100;
}

function contact(value = {}, who) {
  const email = text(value.email, `${who} email`, { required: false, max: 200 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InvalidRequest(`${who} email doesn't look right`);
  }
  return {
    name: text(value.name, `${who} name`),
    email,
    phone: text(value.phone, `${who} phone`),
    address: text(value.address, `${who} address`),
  };
}

// An optional discount: money off in the route's currency. POST checks it against the priced total.
function discountFields(value) {
  if (!value) return {};
  const discountValue = amount(value.value, "Discount");
  if (!discountValue) return {};
  return { discount: { value: discountValue } };
}

function handlingFields(value) {
  const handling = parseHandling(value);
  if (value?.flags?.includes?.("rush") && !handling?.rushBy) throw new InvalidRequest("Choose the date a rush package must arrive by");
  return handling ? { handling } : {};
}

function parsePackage(body) {
  const route = text(body.route, "Route", { max: 12 });
  if (!/^[A-Z0-9]{2,12}$/.test(route)) throw new InvalidRequest("Route is invalid");

  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!items.length) throw new InvalidRequest("Add at least one item");
  const parsedItems = items.map((item, index) => {
    const qty = Number.parseInt(item?.qty, 10);
    // Which fixed price the line uses (null: charged by weight), and the price typed for a range.
    const priceId = typeof item?.priceId === "string" && item.priceId ? item.priceId.slice(0, 30) : null;
    // Fixed-price items are priced by quantity alone, so they carry no weight.
    const kg = priceId ? 0 : Number.parseFloat(item?.kg);
    if (!(qty >= 1)) throw new InvalidRequest(`Item ${index + 1} needs a quantity`);
    if (!priceId && !(kg > 0)) throw new InvalidRequest(`Item ${index + 1} needs a weight`);
    const unitPrice = priceId && item?.unitPrice !== undefined && item.unitPrice !== "" ? Number(item.unitPrice) : null;
    return { description: text(item.description, `Item ${index + 1} description`), qty, kg, priceId, unitPrice };
  });

  const photos = Array.isArray(body.photos) ? body.photos.slice(0, 20) : [];
  // Only photos this app stored in R2 as package photos.
  if (!photos.every((photo) => isStoredPhoto(photo, "package"))) throw new InvalidRequest("A photo wasn't uploaded correctly");

  // The charge itself is worked out in POST from the route's prices, not taken from the browser.
  const method = PAYMENT_METHODS[body.payment?.method];
  if (!method) throw new InvalidRequest("Payment method is invalid");
  // Paying at pickup means nothing is taken at drop-off.
  const paid = method === PICKUP ? 0 : amount(body.payment?.paid ?? 0, "Amount paid");

  return {
    route,
    from: text(body.from, "From country", { max: 80 }),
    to: text(body.to, "To country", { max: 80 }),
    shipping: body.shipping === "express" ? "express" : "normal",
    branch: {
      code: text(body.branch?.code, "Branch", { max: 20 }),
      name: text(body.branch?.name, "Branch name"),
      address: text(body.branch?.address, "Branch address"),
    },
    senderContact: contact(body.sender, "Sender"),
    receiverContact: contact(body.receiver, "Receiver"),
    items: parsedItems,
    weight: Math.round(parsedItems.reduce((sum, item) => sum + item.kg, 0) * 100) / 100,
    notes: text(body.notes, "Notes", { required: false, max: 2000 }),
    ...handlingFields(body.handling),
    ...discountFields(body.discount),
    photos: photos.map(({ url, key, width, height }) => ({
      url,
      key,
      width: Number(width) || null,
      height: Number(height) || null,
    })),
    currency: text(body.currency, "Currency", { max: 3 }).toUpperCase(),
    // Filled in by POST from the route's prices; amountPaid is capped at the charge there.
    charge: 0,
    amountPaid: paid,
    method,
    // Filled in from the session by POST.
    cashier: "",
  };
}

// Public address for links in emails; falls back to whatever host served this request.
function siteUrl(request) {
  return (process.env.PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, "");
}

async function emailSender(pkg, trackUrl, { showPrices = true } = {}) {
  if (!pkg.senderContact.email) return { status: "no-address" };
  if (!emailConfigured()) return { status: "not-configured" };
  try {
    await sendPackageConfirmation(pkg, trackUrl, { showPrices });
    return { status: "sent", to: pkg.senderContact.email, at: new Date(), ...(!showPrices && { prices: false }) };
  } catch (error) {
    console.error("Confirmation email failed", error);
    return { status: "failed", to: pkg.senderContact.email };
  }
}

// List fields for the admin Packages page; contact details stay out of the list, and photos come as links only.
const LIST_FIELDS = {
  _id: 0,
  tracking: 1,
  receiptNo: 1,
  sender: 1,
  receiver: 1,
  route: 1,
  from: 1,
  to: 1,
  currency: 1,
  branch: 1,
  status: 1,
  events: 1,
  payment: 1,
  paymentMethod: 1,
  charge: 1,
  amountPaid: 1,
  weight: 1,
  shipping: 1,
  cashier: 1,
  notes: 1,
  handling: 1,
  // A discount given at registration (already off the charge).
  discount: 1,
  date: 1,
  // What's inside, shown as the package name.
  "items.description": 1,
  "items.qty": 1,
  "photos.url": 1,
  // Which status emails went to the customer.
  notifications: 1,
  // Money paid back when a package was closed as lost.
  refund: 1,
  // The active bag a package is in, its bag history, and any open missing/damaged flag.
  bag: 1,
  history: 1,
  exception: 1,
};

// GET /api/packages: every package the user's branch can see, newest first.
export async function GET(request) {
  const access = await requireAccess("packages.view");
  if (access.denied) return access.denied;
  try {
    const db = await getDb();
    // ?recent=1: the latest registrations only, for the notifications menu.
    if (new URL(request.url).searchParams.has("recent")) {
      const packages = await db
        .collection("packages")
        .find(access.scope, { projection: { _id: 0, tracking: 1, sender: 1, receiver: 1, route: 1, from: 1, to: 1, shipping: 1, cashier: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray();
      return Response.json({ success: true, packages });
    }
    const packages = await db
      .collection("packages")
      .find(access.scope, { projection: LIST_FIELDS })
      .sort({ createdAt: -1 })
      .toArray();
    return Response.json({ success: true, packages });
  } catch (error) {
    console.error("Loading packages failed", error);
    return Response.json({ success: false, error: "Couldn't load packages" }, { status: 500 });
  }
}

// POST /api/packages: registers a package at the branch and records its payment.
export async function POST(request) {
  const access = await requireAccess("packages.create");
  if (access.denied) return access.denied;

  let input;
  let body;
  try {
    body = await request.json();
    input = parsePackage(body);
  } catch (error) {
    const message = error instanceof InvalidRequest ? error.message : "Request body isn't valid JSON";
    return Response.json({ success: false, error: message }, { status: 400 });
  }
  // Staff tied to a branch register packages there only. Owners can register at any branch.
  const ownBranch = access.user.role === "owner" ? null : access.user.branch?.code;
  if (ownBranch && input.branch.code !== ownBranch) {
    return Response.json(
      { success: false, error: `You can only register packages at ${access.user.branch.name}` },
      { status: 403 },
    );
  }
  // The receipt names whoever is signed in, whatever the browser sent.
  input.cashier = access.user.name;

  const requestCode = typeof body?.requestCode === "string" ? body.requestCode : "";
  let claimed = false;
  try {
    const db = await getDb();
    // Price every line from the route's saved prices; the browser's own total is only a preview.
    const config = await getConfig(db);
    let priced;
    try {
      priced = priceItems(input.items, config.rates[input.route], input.shipping, {
        strict: true,
        handling: input.handling?.flags,
        currency: input.currency,
        discount: input.discount,
      });
    } catch (error) {
      if (error instanceof PricingError) return Response.json({ success: false, error: error.message }, { status: 400 });
      throw error;
    }
    input.items = priced.lines.map(({ description, qty, kg, priceId, unitPrice, amount }) => ({
      description,
      qty,
      kg,
      priceId,
      unitPrice,
      amount,
      // The fixed price's name when the line used one, so receipts read well after a rename.
      ...(priceId && { priceName: config.rates[input.route].items.find((entry) => entry.id === priceId)?.name ?? "" }),
    }));
    input.charge = priced.total;
    // Extra charges for special handling (e.g. urgent), included in the charge.
    if (priced.fees.length) input.fees = priced.fees;
    // The discount with the total before it and who gave it; already off the charge.
    if (input.discount) {
      input.discount = { ...input.discount, amount: priced.discount, subtotal: priced.subtotal, by: access.user.name };
    }
    // Never record more than was charged.
    input.amountPaid = Math.min(input.charge, input.amountPaid);
    // Registering a public request: claim it first so two staff can't register it twice.
    if (requestCode) {
      const claim = await db
        .collection("requests")
        .updateOne(
          { code: requestCode, status: "pending", ...requestScope(access.user) },
          { $set: { status: "registering" } },
        );
      if (!claim.matchedCount) {
        return Response.json({ success: false, error: "That request was already handled" }, { status: 409 });
      }
      claimed = true;
    }
    const now = new Date();
    const [packageSeq, receiptSeq] = await Promise.all([
      nextSequence(db, "package"),
      nextSequence(db, "receipt"),
    ]);
    const tracking = `H2H-${input.route}-${String(packageSeq).padStart(6, "0")}`;
    const receiptNo = `RCP-${String(FIRST_RECEIPT + receiptSeq).padStart(5, "0")}`;
    const { method, cashier, ...details } = input;

    const pkg = {
      ...details,
      tracking,
      receiptNo,
      // List fields use the names; full contact details are kept alongside.
      sender: input.senderContact.name,
      receiver: input.receiverContact.name,
      // Registered at the branch, so the package is already received there.
      events: [{ step: "received", date: now }],
      status: "Received",
      payment: input.amountPaid >= input.charge ? "Paid" : "Pending",
      // How the customer chose to pay at drop-off, and who registered the package.
      paymentMethod: method,
      cashier,
      date: now,
      createdAt: now,
    };
    await db.collection("packages").insertOne(pkg);
    if (claimed) {
      await db
        .collection("requests")
        .updateOne({ code: requestCode }, { $set: { status: "approved", tracking, reviewedAt: now } });
    }

    // The receipt is always issued; the payments ledger only lists money actually taken.
    if (input.amountPaid > 0) await db.collection("payments").insertOne({
      receiptNo,
      tracking,
      payer: pkg.sender,
      route: input.route,
      currency: input.currency,
      charge: input.charge,
      amount: input.amountPaid,
      method,
      // Money taken while registering the package, as opposed to later at pickup.
      stage: "drop-off",
      branch: { code: input.branch.code, name: input.branch.name },
      receivedBy: cashier,
      date: now,
    });

    // The package is saved either way; email trouble is reported, not fatal.
    const trackUrl = `${siteUrl(request)}/track/${encodeURIComponent(tracking)}`;
    const [email, telegram] = await Promise.all([emailSender(pkg, trackUrl, { showPrices: body?.emailPrices !== false }), announcePackage(pkg, await getExchangeRates(db).catch(() => null))]);
    await db
      .collection("packages")
      .updateOne(
        { tracking },
        { $set: { confirmationEmail: email, ...(telegram.status === "sent" && { telegram }) } },
      );

    return Response.json(
      {
        success: true,
        tracking,
        receiptNo,
        date: now.toISOString(),
        trackUrl,
        email,
        telegram: telegram.status,
        // What was actually charged and taken, priced here from the route's prices.
        charge: input.charge,
        paid: input.amountPaid,
        fees: priced.fees,
        discount: input.discount ?? null,
        items: input.items,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Saving package failed", error);
    if (claimed) {
      await (await getDb()).collection("requests").updateOne({ code: requestCode, status: "registering" }, { $set: { status: "pending" } }).catch(() => {});
    }
    return Response.json(
      { success: false, error: "Couldn't save the package. Please try again." },
      { status: 500 },
    );
  }
}
