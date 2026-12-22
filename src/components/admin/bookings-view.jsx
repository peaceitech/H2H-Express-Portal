"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { LoaderCircle, Plane } from "lucide-react";
import { DEFAULT_COMMODITY, DEFAULT_SERVICE_LEVEL, departureText } from "@/lib/airline-booking";
import { ConfirmDialog } from "@/components/admin/bag-detail";
import { bagRequest, bagUrl, kg, when } from "@/components/admin/bag-ui";
import { BookingStatusBadge, EmailStatus, bookingUrl, lastEmail } from "@/components/admin/booking-ui";
import { useProfile } from "@/components/admin/profile-store";
import { can } from "@/lib/permissions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const CURRENCIES = ["CAD", "USD", "ETB", "UGX"];

function routeLabel(group) {
  const airports = group.depart && group.arrive ? ` · ${group.depart} → ${group.arrive}` : "";
  return `${group.origin.country} → ${group.destination.country}${airports}`;
}

function Field({ label, htmlFor, children, className = "" }) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// New booking

function NewBookingDialog({ group, boxes, agents, canManageAgents, onOpenChange, onCreated }) {
  const suggested = agents.find((agent) => agent.airports.includes(group.depart)) ?? agents[0];
  const [form, setForm] = useState({
    agentId: suggested?.id ?? "",
    departureDate: "",
    grossWeight: String(Math.round(boxes.reduce((sum, box) => sum + (box.totalWeight || 0), 0) * 10) / 10),
    value: "",
    currency: "CAD",
    commodity: DEFAULT_COMMODITY,
    serviceLevel: DEFAULT_SERVICE_LEVEL,
    send: true,
    sizes: Object.fromEntries(boxes.map((box) => [box.code, { length: "", width: "", height: "" }])),
  });
  const agent = agents.find((item) => item.id === form.agentId);
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const setSize = (code, field, value) =>
    setForm((current) => ({ ...current, sizes: { ...current.sizes, [code]: { ...current.sizes[code], [field]: value } } }));

  async function create() {
    const result = await bagRequest("/api/bookings", {
      method: "POST",
      body: {
        agentId: form.agentId,
        departureDate: form.departureDate,
        grossWeight: form.grossWeight,
        value: form.value,
        currency: form.currency,
        commodity: form.commodity,
        serviceLevel: form.serviceLevel,
        send: form.send,
        boxes: boxes.map((box) => ({ code: box.code, ...form.sizes[box.code] })),
      },
    });
    onCreated(result.code);
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Book ${boxes.length} ${boxes.length === 1 ? "box" : "boxes"} · ${group.depart || group.origin.country} → ${group.arrive || group.destination.country}`}
      description="The booking request goes to the cargo agent in the same format as before."
      confirmLabel={form.send ? "Book and send request" : "Book without emailing"}
      disabled={!agent || !form.departureDate}
      onConfirm={create}
    >
      {!agents.length && (
        <Alert variant="destructive">
          <AlertTitle>No cargo agent yet</AlertTitle>
          <AlertDescription>
            {canManageAgents ? (
              <>
                Add one in{" "}
                <Link href="/admin/settings#cargo-agents" className="underline">
                  Settings → Cargo agents
                </Link>{" "}
                first.
              </>
            ) : (
              "Ask the owner to add one in Settings → Cargo agents."
            )}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cargo agent" htmlFor="booking-agent">
          <Select value={form.agentId} onValueChange={(value) => set("agentId", value)}>
            <SelectTrigger id="booking-agent" className="w-full">
              <SelectValue placeholder="Choose an agent" />
            </SelectTrigger>
            <SelectContent>
              {agents.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Target departure / flight date" htmlFor="booking-date">
          <Input
            id="booking-date"
            type="date"
            required
            min={format(new Date(), "yyyy-MM-dd")}
            value={form.departureDate}
            onChange={(event) => set("departureDate", event.target.value)}
          />
        </Field>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-medium">Dimensions per piece (cm)</p>
        {boxes.map((box) => (
          <div key={box.code} className="grid grid-cols-[minmax(0,1fr)_repeat(3,4.5rem)] items-end gap-2">
            <div className="grid min-w-0 text-sm">
              <span className="truncate font-mono">{box.code}</span>
              <span className="text-xs text-muted-foreground">
                {box.totalPackages} packages · {kg(box.totalWeight)}
              </span>
            </div>
            {["length", "width", "height"].map((field) => (
              <Field key={field} label={field[0].toUpperCase() + field.slice(1)} htmlFor={`${box.code}-${field}`}>
                <Input
                  id={`${box.code}-${field}`}
                  type="number"
                  min="1"
                  step="0.1"
                  required
                  className="font-mono"
                  value={form.sizes[box.code][field]}
                  onChange={(event) => setSize(box.code, field, event.target.value)}
                />
              </Field>
            ))}
          </div>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Gross weight (kg)" htmlFor="booking-weight">
          <Input
            id="booking-weight"
            type="number"
            min="0.1"
            step="0.1"
            required
            className="font-mono"
            value={form.grossWeight}
            onChange={(event) => set("grossWeight", event.target.value)}
          />
        </Field>
        <Field label="Declared value" htmlFor="booking-value">
          <Input
            id="booking-value"
            type="number"
            min="1"
            step="0.01"
            required
            className="font-mono"
            value={form.value}
            onChange={(event) => set("value", event.target.value)}
          />
        </Field>
        <Field label="Currency" htmlFor="booking-currency">
          <Select value={form.currency} onValueChange={(value) => set("currency", value)}>
            <SelectTrigger id="booking-currency" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Commodity" htmlFor="booking-commodity" className="sm:col-span-2">
          <Input id="booking-commodity" value={form.commodity} onChange={(event) => set("commodity", event.target.value)} />
        </Field>
        <Field label="Service level" htmlFor="booking-service">
          <Input id="booking-service" value={form.serviceLevel} onChange={(event) => set("serviceLevel", event.target.value)} />
        </Field>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <Checkbox className="mt-0.5" checked={form.send} onCheckedChange={(checked) => set("send", checked === true)} />
        <span className="grid gap-0.5">
          Email the booking request to {agent?.name ?? "the agent"} now
          {agent && (
            <span className="text-xs break-all text-muted-foreground">
              To {agent.to.join(", ")}
              {agent.cc.length > 0 && ` · CC ${agent.cc.join(", ")}`}
            </span>
          )}
          {form.departureDate && (
            <span className="text-xs text-muted-foreground">Flight date: {departureText(form.departureDate)}</span>
          )}
        </span>
      </label>
    </ConfirmDialog>
  );
}

function WaitingTab({ groups, agents, canManageAgents, onCreated }) {
  const [selected, setSelected] = useState({});
  const [booking, setBooking] = useState(null);

  if (!groups.length) {
    return (
      <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
        No closed boxes are waiting. Boxes appear here once they&apos;re closed on the Boxes page.
      </p>
    );
  }

  return (
    <div className="grid gap-4">
      {groups.map((group) => {
        const picked = group.boxes.filter((box) => selected[box.code]);
        const all = picked.length === group.boxes.length;
        return (
          <Card key={group.key}>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div className="grid gap-1">
                <CardTitle>{routeLabel(group)}</CardTitle>
                <CardDescription>
                  {group.boxes.length} closed {group.boxes.length === 1 ? "box" : "boxes"} ·{" "}
                  {kg(group.boxes.reduce((sum, box) => sum + (box.totalWeight || 0), 0))}
                </CardDescription>
              </div>
              <Button disabled={!picked.length} onClick={() => setBooking({ group, boxes: picked })}>
                <Plane aria-hidden="true" />
                Book {picked.length || ""} {picked.length === 1 ? "box" : "boxes"}
              </Button>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select every box"
                        checked={all ? true : picked.length ? "indeterminate" : false}
                        onCheckedChange={(checked) =>
                          setSelected((current) => ({
                            ...current,
                            ...Object.fromEntries(group.boxes.map((box) => [box.code, checked === true])),
                          }))
                        }
                      />
                    </TableHead>
                    <TableHead>Box</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead className="text-right">Packages</TableHead>
                    <TableHead className="text-right">Weight</TableHead>
                    <TableHead>Closed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {group.boxes.map((box) => (
                    <TableRow key={box.code}>
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${box.code}`}
                          checked={Boolean(selected[box.code])}
                          onCheckedChange={(checked) => setSelected((current) => ({ ...current, [box.code]: checked === true }))}
                        />
                      </TableCell>
                      <TableCell className="font-mono">
                        <Link href={bagUrl(box.code)} className="hover:underline">
                          {box.code}
                        </Link>
                      </TableCell>
                      <TableCell>{box.origin.name}</TableCell>
                      <TableCell>{box.destination.name}</TableCell>
                      <TableCell className="text-right font-mono">{box.totalPackages}</TableCell>
                      <TableCell className="text-right font-mono">{kg(box.totalWeight)}</TableCell>
                      <TableCell className="text-muted-foreground">{when(box.closedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}
      {booking && (
        <NewBookingDialog
          group={booking.group}
          boxes={booking.boxes}
          agents={agents}
          canManageAgents={canManageAgents}
          onOpenChange={(open) => !open && setBooking(null)}
          onCreated={onCreated}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Bookings list

function BookingsTab({ bookings }) {
  const router = useRouter();
  if (!bookings.length) {
    return (
      <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
        No bookings yet. Book closed boxes from the Waiting tab.
      </p>
    );
  }
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Booking</TableHead>
            <TableHead>Route</TableHead>
            <TableHead>Flight date</TableHead>
            <TableHead className="text-right">Boxes</TableHead>
            <TableHead className="text-right">Weight</TableHead>
            <TableHead>Agent</TableHead>
            <TableHead>Request</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {bookings.map((booking) => (
            <TableRow key={booking.code} className="cursor-pointer" onClick={() => router.push(bookingUrl(booking.code))}>
              <TableCell className="font-mono">
                <Link href={bookingUrl(booking.code)} className="hover:underline" onClick={(event) => event.stopPropagation()}>
                  {booking.code}
                </Link>
              </TableCell>
              <TableCell>
                {booking.depart || booking.origin.country} → {booking.arrive || booking.destination.country}
              </TableCell>
              <TableCell>{when(`${booking.departureDate}T12:00:00`, "EEE, MMM d, yyyy")}</TableCell>
              <TableCell className="text-right font-mono">{booking.pieces}</TableCell>
              <TableCell className="text-right font-mono">{kg(booking.grossWeight)}</TableCell>
              <TableCell>{booking.agent.name}</TableCell>
              <TableCell>
                <EmailStatus email={lastEmail(booking, "request")} />
              </TableCell>
              <TableCell>
                <BookingStatusBadge status={booking.status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------

export function BookingsView() {
  const router = useRouter();
  const profile = useProfile();
  const [tab, setTab] = useState("waiting");
  const [data, setData] = useState(null);
  const [load, setLoad] = useState({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    bagRequest("/api/bookings")
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoad({ state: "ready" });
      })
      .catch((error) => !cancelled && setLoad({ state: "error", message: error.message }));
    return () => {
      cancelled = true;
    };
  }, []);


  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Airline bookings</h1>
      {load.state === "error" && (
        <p role="alert" className="text-sm text-status-bad">
          Couldn&apos;t load airline bookings: {load.message}
        </p>
      )}
      {!data ? (
        load.state !== "error" && (
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Loading…
          </span>
        )
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="gap-4">
          <TabsList>
            <TabsTrigger value="waiting">Waiting</TabsTrigger>
            <TabsTrigger value="bookings">Bookings</TabsTrigger>
          </TabsList>
          <TabsContent value="bookings">
            <BookingsTab bookings={data.bookings} />
          </TabsContent>
          <TabsContent value="waiting">
            <WaitingTab
              groups={data.waiting}
              agents={data.agents}
              canManageAgents={can(profile, "settings.view")}
              onCreated={(code) => router.push(bookingUrl(code))}
            />
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
