// Airline bookings: one booking puts several closed boxes on a flight with a cargo agent (e.g. ASI).
// Shared by the Airline bookings pages and the server.

// Printed as-is on every booking request, as in the email H2H has been sending by hand. Change
// them here.
export const SHIPPER = { name: "Hand to Hand Express" };
export const CONSIGNEE = { name: "Hand to Hand Express", address: "2017 Danforth Ave", phone: "4379977533" };
export const RECEIVER = { name: "Hand to Hand Express", address: "Addis Ababa", phone: "+251 91 909 9601" };

// The number cargo agents see in the booking email and its PDF, instead of the business phone in
// Settings (that one is for customers, e.g. on the tracking page).
export const BOOKING_PHONE = "+1 437 997 7533";

export const DEFAULT_COMMODITY = "Personal Effects";
export const DEFAULT_SERVICE_LEVEL = "General cargo";

// Requested (email sent to the agent) → Departed (boxes dispatched). Cancelled frees the boxes.
export const BOOKING_STATUS = {
  REQUESTED: "requested",
  DEPARTED: "departed",
  CANCELLED: "cancelled",
};

const STATUS_INFO = {
  requested: { label: "Requested", dot: "bg-status-received" },
  departed: { label: "Departed", dot: "bg-status-good" },
  cancelled: { label: "Cancelled", dot: "bg-muted-foreground" },
};

export function bookingStatusInfo(status) {
  return STATUS_INFO[status] ?? { label: status, dot: "bg-muted-foreground" };
}

// "Tuesday, September 29, 2026" from "2026-09-29" (a calendar day, so no time zone shifts it).
export function departureText(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) return "";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
}

export function dimensionsText(box) {
  return `${box.length} x ${box.width} x ${box.height} cm`;
}

export function routeText(booking) {
  const from = booking.depart || booking.origin?.country || "";
  const to = booking.arrive || booking.destination?.country || "";
  return `${from} to ${to}`;
}
