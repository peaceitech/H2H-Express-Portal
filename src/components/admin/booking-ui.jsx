"use client";

import { bookingStatusInfo } from "@/lib/airline-booking";
import { Badge } from "@/components/ui/badge";

// Shared pieces for the Airline bookings pages.

export function bookingUrl(code) {
  return `/admin/bookings/${encodeURIComponent(code)}`;
}

export function BookingStatusBadge({ status, className }) {
  const info = bookingStatusInfo(status);
  return (
    <Badge variant="outline" className={className}>
      <span className={`size-1.5 rounded-full ${info.dot}`} aria-hidden="true" />
      {info.label}
    </Badge>
  );
}

const EMAIL_STATUS = {
  sent: { label: "Sent", className: "text-status-good" },
  failed: { label: "Failed", className: "text-status-bad" },
  "not-configured": { label: "Email isn't set up", className: "text-status-bad" },
};

export function EmailStatus({ email }) {
  if (!email) return <span className="text-muted-foreground">Not sent</span>;
  const info = EMAIL_STATUS[email.status] ?? { label: email.status, className: "" };
  return <span className={`font-medium ${info.className}`}>{info.label}</span>;
}

// The latest email of a type ("request") on a booking.
export function lastEmail(booking, type) {
  return [...(booking.emails ?? [])].reverse().find((email) => email.type === type) ?? null;
}
