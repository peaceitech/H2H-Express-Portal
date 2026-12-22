"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, LoaderCircle, Mail, Send, X } from "lucide-react";
import { BOOKING_STATUS, CONSIGNEE, RECEIVER, SHIPPER, departureText, dimensionsText } from "@/lib/airline-booking";
import { BAG_STATUS } from "@/lib/bags";
import { can } from "@/lib/permissions";
import { ConfirmDialog } from "@/components/admin/bag-detail";
import { BagStatusBadge, StatusLine, bagRequest, bagUrl, kg, when } from "@/components/admin/bag-ui";
import { BookingStatusBadge, EmailStatus, lastEmail } from "@/components/admin/booking-ui";
import { formatMoney } from "@/components/admin/pricing-store";
import { useProfile } from "@/components/admin/profile-store";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const OPEN = [BOOKING_STATUS.REQUESTED];

const EVENT_LABELS = {
  created: "Booking created",
  departed: "All boxes dispatched",
  cancelled: "Booking cancelled",
};

function Field({ label, children }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function money(amount, currency) {
  return formatMoney(amount, currency);
}

// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------

export function BookingDetail({ code }) {
  const profile = useProfile();
  const [data, setData] = useState(null);
  const [load, setLoad] = useState({ state: "loading" });
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);

  const url = `/api/bookings/${encodeURIComponent(code)}`;
  const reload = useCallback(async () => {
    try {
      setData(await bagRequest(url));
      setLoad({ state: "ready" });
    } catch (error) {
      setLoad({ state: "error", message: error.message, status: error.status });
    }
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    bagRequest(url)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoad({ state: "ready" });
      })
      .catch((error) => !cancelled && setLoad({ state: "error", message: error.message, status: error.status }));
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!data) {
    return (
      <div className="grid flex-1 place-items-center p-10 text-center">
        {load.state === "error" ? (
          <div className="flex flex-col items-center gap-3">
            <p className={load.status === 404 ? "text-muted-foreground" : "text-status-bad"}>
              {load.status === 404 ? `Booking ${code} wasn't found.` : `Couldn't load the booking: ${load.message}`}
            </p>
            <Button asChild variant="outline">
              <Link href="/admin/bookings">Back to airline bookings</Link>
            </Button>
          </div>
        ) : (
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Loading booking…
          </span>
        )}
      </div>
    );
  }

  const { booking, boxes } = data;
  const statusOf = new Map(boxes.map((box) => [box.code, box]));
  const open = OPEN.includes(booking.status);
  const waiting = boxes.filter((box) => box.status === BAG_STATUS.READY_FOR_DISPATCH).length;
  const request = lastEmail(booking, "request");

  // Every action reloads the booking and says how its email went.
  async function act(action, body = {}) {
    const result = await bagRequest(url, { method: "POST", body: { action, ...body } });
    await reload();
    const email = result.email;
    if (email) {
      setNotice(
        email.status === "sent"
          ? { text: `Booking request emailed to ${booking.agent.name}.`, tone: "good" }
          : { text: `Booking request not sent: ${email.status === "not-configured" ? "email isn't set up on the server" : email.error || "sending failed"}. Try again.`, tone: "bad" },
      );
    } else if (action === "dispatch") {
      setNotice(
        result.failed?.length
          ? { text: `${result.dispatched} dispatched. Not dispatched: ${result.failed.join("; ")}`, tone: "warn" }
          : { text: `${result.dispatched} ${result.dispatched === 1 ? "box" : "boxes"} dispatched. Packages are now in transit.`, tone: "good" },
      );
    } else {
      setNotice(null);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <Link href="/admin/bookings" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Airline bookings
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-2xl font-semibold tracking-tight">{booking.code}</h1>
          <BookingStatusBadge status={booking.status} />
          <span className="text-sm text-muted-foreground">
            {booking.depart || booking.origin.country} → {booking.arrive || booking.destination.country} · {booking.agent.name}
          </span>
        </div>
        {booking.status !== BOOKING_STATUS.CANCELLED && (
          <div className="flex flex-wrap gap-2">
            {open && waiting > 0 && can(profile, "bags.dispatch") && (
              <Button variant="outline" onClick={() => setDialog("dispatch")}>
                <Send aria-hidden="true" />
                Dispatch all boxes
              </Button>
            )}
            {/* Only until the request has gone out: once sent, it isn't sent again. */}
            {open && request?.status !== "sent" && (
              <Button variant={request ? "default" : "outline"} onClick={() => setDialog("resend")}>
                <Mail aria-hidden="true" />
                {request ? "Try sending again" : "Send request"}
              </Button>
            )}
            {open && waiting === boxes.length && (
              <Button variant="ghost" className="text-status-bad" onClick={() => setDialog("cancel")}>
                <X aria-hidden="true" />
                Cancel booking
              </Button>
            )}
          </div>
        )}
        <StatusLine result={notice} onDismiss={() => setNotice(null)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Shipment</CardTitle>
          <CardDescription>What the booking request tells the agent.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Target departure / flight date">{departureText(booking.departureDate)}</Field>
            <Field label="Pieces">{booking.pieces}</Field>
            <Field label="Gross weight">{kg(booking.grossWeight)}</Field>
            <Field label="Value">{money(booking.value, booking.currency)}</Field>
            <Field label="Commodity">{booking.commodity}</Field>
            <Field label="Service level">{booking.serviceLevel}</Field>
            <Field label="Shipper">{SHIPPER.name}</Field>
            <Field label="Created">
              {when(booking.createdAt)} · {booking.createdBy.name}
            </Field>
            <Field label="Consignee">
              {CONSIGNEE.name}
              <br />
              <span className="text-muted-foreground">{CONSIGNEE.address} · {CONSIGNEE.phone}</span>
            </Field>
            <Field label="Receiver">
              {RECEIVER.name}
              <br />
              <span className="text-muted-foreground">{RECEIVER.address} · {RECEIVER.phone}</span>
            </Field>
            <Field label="Agent">
              {booking.agent.name}
              <br />
              <span className="text-xs break-all text-muted-foreground">
                To {booking.agent.to.join(", ")}
                {booking.agent.cc.length > 0 && ` · CC ${booking.agent.cc.join(", ")}`}
              </span>
            </Field>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Boxes</CardTitle>
          <CardDescription>
            {waiting ? `${waiting} of ${boxes.length} still waiting for dispatch.` : "Every box has been dispatched."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Box</TableHead>
                <TableHead>Dimensions</TableHead>
                <TableHead className="text-right">Packages</TableHead>
                <TableHead className="text-right">Weight</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {booking.boxes.map((box) => (
                <TableRow key={box.code}>
                  <TableCell className="font-mono">
                    <Link href={bagUrl(box.code)} className="hover:underline">
                      {box.code}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono">{dimensionsText(box)}</TableCell>
                  <TableCell className="text-right font-mono">{box.packages}</TableCell>
                  <TableCell className="text-right font-mono">{kg(box.weight)}</TableCell>
                  <TableCell>{statusOf.get(box.code) ? <BagStatusBadge status={statusOf.get(box.code).status} /> : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Emails and history</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>What</TableHead>
                <TableHead>By</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[
                ...(booking.emails ?? []).map((email) => ({
                  at: email.at,
                  what: `Booking request email to ${email.to.join(", ")}${email.cc?.length ? ` (CC ${email.cc.join(", ")})` : ""}`,
                  by: email.by?.name,
                  result: <EmailStatus email={email} />,
                })),
                ...(booking.events ?? []).map((event) => ({
                  at: event.at,
                  what: `${EVENT_LABELS[event.type] ?? event.type}${event.notes ? `: ${event.notes}` : ""}`,
                  by: event.by?.name,
                  result: null,
                })),
              ]
                .sort((a, b) => new Date(b.at) - new Date(a.at))
                .map((row, index) => (
                  <TableRow key={index}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{when(row.at)}</TableCell>
                    <TableCell className="max-w-md text-sm break-words whitespace-normal">{row.what}</TableCell>
                    <TableCell>{row.by}</TableCell>
                    <TableCell>{row.result}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={dialog === "resend"}
        onOpenChange={(value) => !value && setDialog(null)}
        title={`Email the booking request to ${booking.agent.name}?`}
        description={`To ${booking.agent.to.join(", ")}${booking.agent.cc.length ? `, CC ${booking.agent.cc.join(", ")}` : ""}.`}
        confirmLabel="Send request"
        onConfirm={() => act("resend-request")}
      />
      <ConfirmDialog
        open={dialog === "dispatch"}
        onOpenChange={(value) => !value && setDialog(null)}
        title={`Dispatch ${waiting} ${waiting === 1 ? "box" : "boxes"}?`}
        description="Every box still waiting leaves now and its packages move to In transit, recorded under your name."
        confirmLabel="Dispatch all"
        onConfirm={() => act("dispatch")}
      />
      <ConfirmDialog
        open={dialog === "cancel"}
        onOpenChange={(value) => !value && setDialog(null)}
        title="Cancel this booking?"
        description="Its boxes go back to Waiting and can be booked again. This doesn't email the agent."
        confirmLabel="Cancel booking"
        destructive
        onConfirm={() => act("cancel")}
      />
    </>
  );
}
