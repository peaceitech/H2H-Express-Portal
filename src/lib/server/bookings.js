import { ObjectId } from "mongodb";
import { COUNTRIES } from "@/components/admin/countries";
import { packageName, routeAirports } from "@/components/admin/package-tracking";
import { DIRECTIONS } from "@/components/admin/shipping-routes";
import {
  BOOKING_PHONE,
  BOOKING_STATUS,
  CONSIGNEE,
  DEFAULT_COMMODITY,
  DEFAULT_SERVICE_LEVEL,
  RECEIVER,
  SHIPPER,
  departureText,
} from "@/lib/airline-booking";
import { BAG_STATUS } from "@/lib/bags";
import { can } from "@/lib/permissions";
import { BagError, dispatchBag, inTransaction } from "@/lib/server/bags";
import { getBusiness, getConfig } from "@/lib/server/config";
import { emailConfigured, sendBookingRequest } from "@/lib/server/email";
import { nextSequence } from "@/lib/server/mongodb";

// Airline bookings put closed boxes on a flight with a cargo agent (e.g. ASI):
//   create   → the booking request email goes to the agent  (Requested)
//   dispatch → every box leaves; also when the last box is dispatched from its own page (Departed)
//   cancel   → the boxes are free again                       (Cancelled)
// A box is in a booking while its `booking` field is set; it can't be reopened or cancelled then.

export class BookingError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function bookingErrorResponse(error, fallback) {
  if (error instanceof BookingError || error instanceof BagError) {
    return Response.json({ success: false, error: error.message }, { status: error.status });
  }
  console.error(fallback, error);
  return Response.json({ success: false, error: fallback }, { status: 500 });
}

const OPEN_STATUSES = [BOOKING_STATUS.REQUESTED];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value, max) {
  return typeof value === "string" ? value.trim().replace(/[\r\t]+/g, " ").slice(0, max) : "";
}

function actor(user) {
  return { id: String(user._id), name: user.name };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function number(value, label, { min = 0, max = 1_000_000, required = true } = {}) {
  if (!required && (value === "" || value === null || value === undefined)) return null;
  const result = Number(value);
  if (!Number.isFinite(result) || result <= min || result > max) throw new BookingError(`${label} is invalid`);
  return round(result);
}

function day(value, label) {
  const result = text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(Date.parse(`${result}T00:00:00Z`))) {
    throw new BookingError(`Choose the ${label}`);
  }
  return result;
}

function currency(value) {
  const result = text(value, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(result)) throw new BookingError("Currency is invalid");
  return result;
}

// "a@x.com, b@y.com" or a list → unique, checked addresses.
function emailList(value, label, { required = false } = {}) {
  const list = (Array.isArray(value) ? value : String(value ?? "").split(/[\s,;]+/))
    .map((item) => String(item).trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(list)].slice(0, 15);
  const bad = unique.find((item) => !EMAIL.test(item) || item.length > 200);
  if (bad) throw new BookingError(`${label}: "${bad}" isn't an email address`);
  if (required && !unique.length) throw new BookingError(`${label}: add at least one email address`);
  return unique;
}

function event(type, user, extra = {}) {
  return { type, by: actor(user), at: new Date(), ...extra };
}

// ---------------------------------------------------------------------------------------------
// Cargo agents

function parseAgent(body) {
  const name = text(body?.name, 80);
  if (!name) throw new BookingError("Name the agent");
  const airports = (Array.isArray(body?.airports) ? body.airports : String(body?.airports ?? "").split(/[\s,;]+/))
    .map((code) => String(code).trim().toUpperCase())
    .filter(Boolean);
  const badAirport = airports.find((code) => !/^[A-Z]{3}$/.test(code));
  if (badAirport) throw new BookingError(`"${badAirport}" isn't a 3-letter airport code`);
  return {
    name,
    to: emailList(body?.to, "To", { required: true }),
    cc: emailList(body?.cc, "CC"),
    airports: [...new Set(airports)].slice(0, 20),
  };
}

function agentOut({ _id, ...agent }) {
  return { id: String(_id), ...agent };
}

export async function listAgents(db) {
  const agents = await db.collection("cargo_agents").find().sort({ name: 1 }).toArray();
  return agents.map(agentOut);
}

export async function createAgent(db, user, body) {
  const now = new Date();
  const agent = { ...parseAgent(body), createdBy: actor(user), createdAt: now, updatedAt: now };
  const { insertedId } = await db.collection("cargo_agents").insertOne(agent);
  return agentOut({ _id: insertedId, ...agent });
}

function agentId(id) {
  if (!ObjectId.isValid(id)) throw new BookingError("Agent not found", 404);
  return new ObjectId(id);
}

export async function updateAgent(db, user, id, body) {
  const agent = await db
    .collection("cargo_agents")
    .findOneAndUpdate(
      { _id: agentId(id) },
      { $set: { ...parseAgent(body), updatedAt: new Date(), updatedBy: actor(user) } },
      { returnDocument: "after" },
    );
  if (!agent) throw new BookingError("Agent not found", 404);
  return agentOut(agent);
}

// Past bookings keep their own copy of the agent, so removing one changes no booking.
export async function deleteAgent(db, id) {
  const { deletedCount } = await db.collection("cargo_agents").deleteOne({ _id: agentId(id) });
  if (!deletedCount) throw new BookingError("Agent not found", 404);
}

// ---------------------------------------------------------------------------------------------
// Boxes waiting for a booking

// Departure and arrival airports for boxes going between these two countries (by name).
async function airportsBetween(db, originCountry, destinationCountry) {
  for (const [code, route] of Object.entries(DIRECTIONS)) {
    if (route.from.name === originCountry && route.to.name === destinationCountry) return routeAirports(code);
  }
  const { routes } = await getConfig(db);
  for (const route of Object.values(routes.custom)) {
    if (COUNTRIES[route.from]?.name === originCountry && COUNTRIES[route.to]?.name === destinationCountry) {
      return { depart: route.depart || "", arrive: route.arrive || "" };
    }
  }
  return { depart: "", arrive: "" };
}

const BOX_FIELDS = { _id: 0, code: 1, origin: 1, destination: 1, status: 1, totalPackages: 1, totalWeight: 1, closedAt: 1, booking: 1 };

// Closed boxes not booked yet, grouped by where they're going.
export async function waitingBoxes(db) {
  const boxes = await db
    .collection("bags")
    .find({ status: BAG_STATUS.READY_FOR_DISPATCH, "booking.code": { $exists: false } }, { projection: BOX_FIELDS })
    .sort({ closedAt: 1 })
    .toArray();
  const groups = new Map();
  for (const box of boxes) {
    const key = `${box.origin.country}→${box.destination.country}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        origin: { country: box.origin.country },
        destination: { country: box.destination.country },
        ...(await airportsBetween(db, box.origin.country, box.destination.country)),
        boxes: [],
      });
    }
    groups.get(key).boxes.push(box);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------------------------------------
// Bookings

const LIST_FIELDS = { _id: 0, events: 0 };

export async function listBookings(db) {
  return db.collection("bookings").find({}, { projection: LIST_FIELDS }).sort({ createdAt: -1 }).limit(500).toArray();
}

async function loadBooking(db, code, session) {
  const booking = await db.collection("bookings").findOne({ code }, { session });
  if (!booking) throw new BookingError("Booking not found", 404);
  return booking;
}

export async function bookingDetails(db, code) {
  const booking = await loadBooking(db, code);
  const boxes = await db
    .collection("bags")
    .find({ code: { $in: booking.boxes.map((box) => box.code) } }, { projection: { _id: 0, code: 1, status: 1, dispatchedAt: 1, booking: 1 } })
    .toArray();
  const { _id, ...rest } = booking;
  return { booking: rest, boxes };
}

function parseBoxes(value) {
  const boxes = Array.isArray(value) ? value.slice(0, 50) : [];
  if (!boxes.length) throw new BookingError("Choose at least one box");
  const codes = new Set();
  return boxes.map((box, index) => {
    const code = text(box?.code, 30).toUpperCase();
    if (!code || codes.has(code)) throw new BookingError(`Box ${index + 1} is invalid`);
    codes.add(code);
    return {
      code,
      length: number(box.length, `${code}: length`, { max: 1000 }),
      width: number(box.width, `${code}: width`, { max: 1000 }),
      height: number(box.height, `${code}: height`, { max: 1000 }),
    };
  });
}

// A package's sender or receiver; `name` covers packages saved without contact details.
function contactOf(contact, name) {
  return { name: contact?.name || name || "—", address: contact?.address ?? "", phone: contact?.phone ?? "" };
}

// The packages in each box, for the package list in the booking request PDF:
// [{ code, packages: [{ tracking, name, weight, sender, receiver }] }], sender and receiver being
// { name, address, phone }.
export async function packageList(db, booking) {
  const codes = booking.boxes.map((box) => box.code);
  const bags = await db.collection("bags").find({ code: { $in: codes } }, { projection: { _id: 0, code: 1, items: 1 } }).toArray();
  const trackings = bags.flatMap((bag) => (bag.items ?? []).map((item) => item.tracking));
  const packages = await db
    .collection("packages")
    .find({ tracking: { $in: trackings } }, {
      projection: {
        _id: 0, tracking: 1, weight: 1, "items.description": 1, "items.qty": 1, sender: 1, receiver: 1,
        "senderContact.name": 1, "senderContact.address": 1, "senderContact.phone": 1,
        "receiverContact.name": 1, "receiverContact.address": 1, "receiverContact.phone": 1,
      },
    })
    .toArray();
  const byTracking = new Map(packages.map((pkg) => [pkg.tracking, pkg]));
  const bagOf = new Map(bags.map((bag) => [bag.code, bag]));
  return codes.map((code) => ({
    code,
    packages: (bagOf.get(code)?.items ?? []).map((item) => {
      const pkg = byTracking.get(item.tracking) ?? {};
      return {
        tracking: item.tracking,
        name: packageName(pkg) || "—",
        weight: Number(item.weight ?? pkg.weight ?? 0),
        sender: contactOf(pkg.senderContact, pkg.sender ?? item.sender),
        receiver: contactOf(pkg.receiverContact, pkg.receiver ?? item.receiver),
      };
    }),
  }));
}

async function sendRequest(db, booking, user) {
  const record = { type: "request", to: booking.agent.to, cc: booking.agent.cc, by: actor(user), at: new Date() };
  if (!emailConfigured()) {
    record.status = "not-configured";
  } else {
    try {
      const [business, boxes] = await Promise.all([getBusiness(db), packageList(db, booking)]);
      const sent = await sendBookingRequest(booking, {
        business: { ...business, phone: BOOKING_PHONE },
        sender: user.name,
        boxes,
        parties: { shipper: SHIPPER, consignee: CONSIGNEE, receiver: RECEIVER },
        text: { departure: departureText(booking.departureDate) },
      });
      Object.assign(record, { status: "sent", messageId: sent.messageId, subject: sent.subject });
    } catch (error) {
      console.error("Booking request email failed", error);
      Object.assign(record, { status: "failed", error: String(error.message ?? error).slice(0, 200) });
    }
  }
  await db.collection("bookings").updateOne({ code: booking.code }, { $push: { emails: record } });
  return record;
}

export async function createBooking(db, user, body) {
  const boxes = parseBoxes(body?.boxes);
  const agent = await db.collection("cargo_agents").findOne({ _id: agentId(body?.agentId) });
  if (!agent) throw new BookingError("Choose the cargo agent");
  const details = {
    departureDate: day(body?.departureDate, "target departure date"),
    grossWeight: number(body?.grossWeight, "Gross weight", { max: 100000 }),
    value: number(body?.value, "Declared value", { max: 10_000_000 }),
    currency: currency(body?.currency),
    commodity: text(body?.commodity, 120) || DEFAULT_COMMODITY,
    serviceLevel: text(body?.serviceLevel, 120) || DEFAULT_SERVICE_LEVEL,
    notes: text(body?.notes, 1000),
  };
  const seq = await nextSequence(db, "booking");
  const code = `BKG-${String(seq).padStart(5, "0")}`;

  const booking = await inTransaction(db, async (session) => {
    const bags = await db
      .collection("bags")
      .find({ code: { $in: boxes.map((box) => box.code) } }, { session, projection: BOX_FIELDS })
      .toArray();
    const byCode = new Map(bags.map((bag) => [bag.code, bag]));
    for (const box of boxes) {
      const bag = byCode.get(box.code);
      if (!bag) throw new BookingError(`${box.code} wasn't found`, 404);
      if (bag.status !== BAG_STATUS.READY_FOR_DISPATCH) throw new BookingError(`${box.code} isn't closed and waiting for dispatch`, 409);
      if (bag.booking?.code) throw new BookingError(`${box.code} is already in booking ${bag.booking.code}`, 409);
    }
    const first = byCode.get(boxes[0].code);
    const sameRoute = bags.every(
      (bag) => bag.origin.country === first.origin.country && bag.destination.country === first.destination.country,
    );
    if (!sameRoute) throw new BookingError("All boxes in a booking must go between the same two countries");

    // Claim every box for this booking; a box another booking took meanwhile stops it all.
    const { modifiedCount } = await db.collection("bags").updateMany(
      { code: { $in: boxes.map((box) => box.code) }, status: BAG_STATUS.READY_FOR_DISPATCH, "booking.code": { $exists: false } },
      { $set: { booking: { code } } },
      { session },
    );
    if (modifiedCount !== boxes.length) throw new BookingError("Someone else changed these boxes. Reload and try again.", 409);

    const now = new Date();
    const record = {
      code,
      status: BOOKING_STATUS.REQUESTED,
      origin: { country: first.origin.country },
      destination: { country: first.destination.country },
      ...(await airportsBetween(db, first.origin.country, first.destination.country)),
      boxes: boxes.map((box) => ({
        ...box,
        packages: byCode.get(box.code).totalPackages ?? 0,
        weight: byCode.get(box.code).totalWeight ?? 0,
      })),
      pieces: boxes.length,
      ...details,
      agent: { id: String(agent._id), name: agent.name, to: agent.to, cc: agent.cc },
      emails: [],
      events: [event("created", user, { at: now })],
      createdBy: actor(user),
      createdAt: now,
      updatedAt: now,
    };
    await db.collection("bookings").insertOne(record, { session });
    return record;
  });

  // Sent once the boxes are safely booked, so an email problem never undoes the booking.
  const email = body?.send === false ? null : await sendRequest(db, booking, user);
  return { code, email };
}

// Sends the request when it hasn't gone out yet (not sent, or sending failed). Once sent, never again.
export async function resendRequest(db, user, code) {
  const booking = await loadBooking(db, code);
  if (booking.status === BOOKING_STATUS.CANCELLED) throw new BookingError("This booking was cancelled", 409);
  if (booking.emails?.some((email) => email.type === "request" && email.status === "sent")) {
    throw new BookingError("The booking request was already sent", 409);
  }
  return { email: await sendRequest(db, booking, user) };
}

// Dispatches every box still waiting; the last one marks the booking Departed (lib/server/bags).
export async function dispatchBooking(db, user, code) {
  if (!can(user, "bags.dispatch")) throw new BookingError("Your role doesn't allow dispatching boxes", 403);
  const booking = await loadBooking(db, code);
  if (!OPEN_STATUSES.includes(booking.status)) throw new BookingError("This booking can't be dispatched now", 409);
  const waiting = await db
    .collection("bags")
    .find({ "booking.code": code, status: BAG_STATUS.READY_FOR_DISPATCH }, { projection: { code: 1 } })
    .toArray();
  if (!waiting.length) throw new BookingError("Every box in this booking has already left", 409);
  const failed = [];
  for (const { code: boxCode } of waiting) {
    try {
      await dispatchBag(db, user, boxCode, { notes: `Airline booking ${code}` });
    } catch (error) {
      failed.push(`${boxCode}: ${error.message}`);
    }
  }
  return { dispatched: waiting.length - failed.length, failed };
}

export async function cancelBooking(db, user, code, reason) {
  const notes = text(reason, 500);
  return inTransaction(db, async (session) => {
    const booking = await loadBooking(db, code, session);
    if (!OPEN_STATUSES.includes(booking.status)) throw new BookingError("Only a booking that hasn't departed can be cancelled", 409);
    const left = await db
      .collection("bags")
      .countDocuments({ "booking.code": code, status: { $ne: BAG_STATUS.READY_FOR_DISPATCH } }, { session });
    if (left) throw new BookingError("Some boxes in this booking have already been dispatched", 409);
    const now = new Date();
    const { matchedCount } = await db.collection("bookings").updateOne(
      { code, status: booking.status },
      { $set: { status: BOOKING_STATUS.CANCELLED, cancelledAt: now, updatedAt: now }, $push: { events: event("cancelled", user, { at: now, ...(notes && { notes }) }) } },
      { session },
    );
    if (!matchedCount) throw new BookingError("Someone else changed this booking. Reload and try again.", 409);
    await db.collection("bags").updateMany({ "booking.code": code }, { $unset: { booking: "" } }, { session });
    return { status: BOOKING_STATUS.CANCELLED };
  });
}
