"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Script from "next/script";
import { Check, ImagePlus, MapPin, Plus, Scale, Tag, X } from "lucide-react";
import { DIRECTIONS, RouteLabel } from "@/components/admin/shipping-routes";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

const RECAPTCHA_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;

const SHIPPING = [
  { value: "normal", label: "Normal", detail: "About 8 days" },
  { value: "express", label: "🚨 Express", detail: "About 4 days" },
];


const CONSENT_POINTS = [
  "The information I provided is accurate.",
  "Prohibited, illegal, dangerous or restricted items are not accepted.",
  "Hand to Hand Express may contact me by email, phone, SMS or WhatsApp about this shipment.",
  "Delivery times may vary because of customs, airline, courier or operational delays.",
];

// A blank item. It opens on the "Fixed price" tab; routes without fixed-price items only show "Other".
function newItem(id) {
  return { id, mode: "fixed", desc: "", qty: "1", kg: "", priceId: null };
}

// 16px text stops phones zooming into fields; 44px rows are easy to tap.
const FIELD = "h-11 rounded-md text-base md:text-sm";

// Same limits as the current site: keeps uploads small enough for the proxy and Apps Script.
function compressImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round(height * (maxDim / width));
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.round(width * (maxDim / height));
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = event.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function submitOrder(data) {
  const response = await fetch("/api/submit-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(`Server returned HTTP ${response.status} (not JSON)`);
  }
  if (!result.success) throw new Error(result.error || "Submission failed");
  return result;
}

function Section({ number, title, description, children }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-row items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand font-mono text-xs font-bold text-black">
          {number}
        </span>
        <div className="grid gap-0.5">
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">{children}</CardContent>
    </Card>
  );
}

function Field({ id, label, className = "", children }) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label htmlFor={id} className="text-sm text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

function ChoiceCards({ name, value, onChange, options, columns = "grid-cols-2" }) {
  return (
    <RadioGroup value={value} onValueChange={onChange} name={name} className={`grid gap-2 ${columns}`}>
      {options.map(({ value: option, label, detail, icon: Icon }) => (
        <label
          key={option}
          className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2.5 text-sm transition-colors has-data-[state=checked]:border-brand-dark has-data-[state=checked]:bg-brand/10 dark:has-data-[state=checked]:border-brand"
        >
          <RadioGroupItem value={option} />
          {Icon && <Icon className="size-4 text-brand-dark dark:text-brand" aria-hidden="true" />}
          <span className="grid min-w-0 leading-tight">
            <span className="font-medium">{label}</span>
            {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function ContactFields({ prefix, emailOptional }) {
  const fields = [
    { key: "Name", label: "Full Name", autoComplete: "name" },
    {
      key: "Email",
      label: emailOptional ? "Email (optional)" : "Email",
      type: "email",
      autoComplete: "email",
      required: !emailOptional,
    },
    { key: "Phone", label: "Phone Number", type: "tel", autoComplete: "tel" },
    { key: "Address", label: "Address", autoComplete: "street-address" },
  ];
  // The current site lists the receiver's phone before their email.
  const ordered = emailOptional ? [fields[0], fields[2], fields[1], fields[3]] : fields;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {ordered.map(({ key, label, wide, required = true, ...props }) => (
        <Field key={key} id={`${prefix}${key}`} label={label} className={wide ? "sm:col-span-2" : ""}>
          <Input
            id={`${prefix}${key}`}
            name={`${prefix}${key}`}
            required={required}
            className={FIELD}
            {...props}
          />
        </Field>
      ))}
    </div>
  );
}

// The form stays hidden until the visitor ticks "I'm not a robot".
function CaptchaGate({ onPass, notice }) {
  const box = useRef(null);
  const widget = useRef(null);
  const [error, setError] = useState("");

  function mount() {
    if (!box.current || widget.current !== null) return;
    widget.current = window.grecaptcha.render(box.current, {
      sitekey: RECAPTCHA_KEY,
      callback: async (token) => {
        setError("");
        try {
          const response = await fetch("/api/captcha", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          });
          const result = await response.json();
          if (!result.success) throw new Error(result.error);
          onPass(result.pass);
        } catch (e) {
          setError(e.message || "The check failed. Please try again.");
          window.grecaptcha.reset(widget.current);
        }
      },
    });
  }

  return (
    <div className="grid gap-4 rounded-lg border-[0.5px] bg-card p-5 sm:p-6">
      <Script
        src="https://www.google.com/recaptcha/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={() => window.grecaptcha.ready(mount)}
      />
      <div>
        <p className="text-base font-semibold">Before you start</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Please confirm you&apos;re not a robot to open the request form.
        </p>
      </div>
      <div ref={box} />
      {(error || notice) && (
        <p className="text-sm text-status-bad" role="alert">
          {error || notice}
        </p>
      )}
    </div>
  );
}

// Until the box is ticked, the page shows only the check; the form appears after.
export function ShipExperience({ intro }) {
  const [pass, setPass] = useState(null);
  const [notice, setNotice] = useState("");
  // Once the request is sent, the confirmation stands on its own without the page heading.
  const [sent, setSent] = useState(false);

  if (RECAPTCHA_KEY && !pass) {
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-md items-center sm:min-h-[calc(100dvh-5rem)]">
        <div className="w-full">
        <CaptchaGate onPass={setPass} notice={notice} />
        </div>
      </div>
    );
  }
  return (
    <>
      {!sent && intro}
      <ShipForm
        pass={pass}
        onSent={() => setSent(true)}
        onExpire={(message) => {
          setNotice(message);
          setPass(null);
        }}
      />
    </>
  );
}

function ShipForm({ pass, onExpire, onSent }) {
  const [direction, setDirection] = useState("CAET");
  const [shipping, setShipping] = useState("normal");
  const [branchCode, setBranchCode] = useState(DIRECTIONS.CAET.defaultBranch);
  const [items, setItems] = useState([newItem(1)]);
  // Each route's fixed-price items, by name only (prices are confirmed at the office).
  const [fixedItems, setFixedItems] = useState({});
  useEffect(() => {
    fetch("/api/ship-items")
      .then((response) => response.json())
      .then((result) => result.success && setFixedItems(result.items))
      // Without the list, every item is simply described and weighed ("Other").
      .catch(() => {});
  }, []);
  const [photo, setPhoto] = useState(null);
  const [photoUrl, setPhotoUrl] = useState(null);

  const photoUrlRef = useRef(null);

  // Shows a preview of the chosen photo and frees its browser memory when it changes or is removed.
  function choosePhoto(file) {
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = file ? URL.createObjectURL(file) : null;
    setPhoto(file);
    setPhotoUrl(photoUrlRef.current);
  }
  useEffect(() => () => photoUrlRef.current && URL.revokeObjectURL(photoUrlRef.current), []);
  const [agreed, setAgreed] = useState(false);
  const [status, setStatus] = useState({ state: "idle" });
  const nextItemId = useRef(2);
  // When the page opened: forms submitted within seconds are bots.
  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = Date.now();
  }, []);

  const route = DIRECTIONS[direction];
  const branches = Object.entries(route.branches);
  const branch = route.branches[branchCode] ?? route.branches[route.defaultBranch];
  const fixedList = fixedItems[direction] ?? [];
  // Each item is on the "Fixed price" tab (pick from the route's list, no weight) or the "Other"
  // tab (describe and weigh it). Routes without fixed-price items only have "Other".
  const showTabs = fixedList.length > 0;
  const lines = items.map((item) => {
    const fixedMode = showTabs && item.mode === "fixed";
    const fixed = fixedMode ? (fixedList.find((entry) => entry.id === item.priceId) ?? null) : null;
    return { ...item, fixedMode, fixed };
  });
  const totalKg = lines.reduce((sum, line) => sum + (line.fixedMode ? 0 : Number.parseFloat(line.kg) || 0), 0);
  const busy = status.state === "processing" || status.state === "submitting";

  function changeDirection(next) {
    setDirection(next);
    setBranchCode(DIRECTIONS[next].defaultBranch);
    // Each route has its own fixed-price items, so a chosen one is cleared on a new route.
    if (next !== direction) setItems((current) => current.map((item) => ({ ...item, priceId: null })));
  }

  function updateItem(id, field, value) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  }

  function addItem() {
    const id = nextItemId.current;
    nextItemId.current += 1;
    setItems((current) => [...current, newItem(id)]);
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const value = (name) => form.elements[name].value;
    const unchosen = lines.findIndex((line) => line.fixedMode && !line.fixed);
    if (unchosen !== -1) {
      setStatus({ state: "error", message: `Item ${unchosen + 1}: choose the item, or switch it to Other item.` });
      return;
    }
    const data = {
      direction,
      branchCode: branches.length > 1 ? branchCode : branches[0][0],
      submissionMethod: "remote",
      shippingMethod: shipping,
      senderName: value("senderName"),
      senderEmail: value("senderEmail"),
      senderPhone: value("senderPhone"),
      senderAddress: value("senderAddress"),
      receiverName: value("receiverName"),
      receiverPhone: value("receiverPhone"),
      receiverAddress: value("receiverAddress"),
      receiverEmail: value("receiverEmail"),
      notes: value("notes"),
      items: lines.map((line) =>
        line.fixedMode
          ? { priceId: line.fixed.id, desc: line.fixed.name, qty: line.qty, kg: 0 }
          : { desc: line.desc, qty: line.qty, kg: line.kg },
      ),
      photoBase64: null,
      photoMimeType: null,
      startedAt: openedAt.current,
      // Hidden from people; bots fill it in.
      hp_contact_extra: value("hp_contact_extra"),
      captchaToken: pass,
    };

    if (photo) {
      setStatus({ state: "processing" });
      try {
        data.photoBase64 = (await compressImage(photo, 1280, 0.7)).split(",")[1];
        data.photoMimeType = "image/jpeg";
      } catch {
        setStatus({
          state: "error",
          message: "Could not process the photo — try a different image or leave it blank.",
        });
        return;
      }
    }

    setStatus({ state: "submitting" });
    try {
      const result = await submitOrder(data);
      setStatus({ state: "done", result });
      onSent?.();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      // The pass lapsed: send them back to the checkbox.
      if (/security check/i.test(error.message)) return onExpire(error.message);
      setStatus({ state: "error", message: `Something went wrong: ${error.message || error}` });
    }
  }

  if (status.state === "done") {
    const { trackingId, office } = status.result;
    return (
      <div className="grid gap-4 rounded-lg border bg-card p-5 shadow-xs sm:p-6" role="status">
        <span className="grid size-10 place-items-center rounded-full bg-status-good/12 text-status-good">
          <Check className="size-5" strokeWidth={3} aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm text-muted-foreground">Request received · Reference</p>
          <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-brand-dark dark:text-brand">
            {trackingId}
          </p>
          <p className="mt-3 text-sm">
            Thanks! Our team will check your details when you bring the package in. The weight and
            price are confirmed at the office, and you&apos;ll get your tracking number by email once
            it&apos;s registered.
          </p>
          {office && (
            <p className="mt-2 text-sm">
              Drop off at {office.name} — {office.address}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="grid min-w-0 scroll-mt-20 gap-4 sm:gap-5" id="send">
      {/* Honeypot: invisible to people, tempting to bots. Its name means nothing to browser
          autofill, and the data-* flags tell password managers to leave it alone. */}
      <input
        type="text"
        name="hp_contact_extra"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        data-1p-ignore=""
        data-lpignore="true"
        data-bwignore=""
        data-form-type="other"
        className="absolute -left-[9999px] h-0 w-0 opacity-0"
        defaultValue=""
      />
      <Section number="01" title="Package details" description="Choose the route, speed and drop-off point.">
        <Field id="direction" label="Direction">
          <Select value={direction} onValueChange={changeDirection}>
            <SelectTrigger id="direction" className="h-11! w-full min-w-0 rounded-md text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(DIRECTIONS).map(([code, { from, to }]) => (
                <SelectItem key={code} value={code}>
                  <RouteLabel from={from} to={to} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <div className="grid gap-1.5">
          <p className="text-sm text-muted-foreground">Shipping option</p>
          <ChoiceCards name="shippingMethod" value={shipping} onChange={setShipping} options={SHIPPING} />
        </div>

        {branches.length > 1 ? (
          <Field id="branchCode" label="Drop-off branch">
            <Select value={branchCode} onValueChange={setBranchCode}>
              <SelectTrigger
                id="branchCode"
                className="h-11! w-full min-w-0 rounded-md text-left *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {branches.map(([code, option]) => (
                  <SelectItem key={code} value={code}>
                    {option.name} — {option.address}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : (
          <div className="grid gap-1.5">
            <p className="text-sm text-muted-foreground">Office location</p>
            <p className="rounded-md border px-3 py-2.5 text-sm">
              <span className="block font-medium">{branch.name}</span>
              <span className="text-muted-foreground">{branch.address}</span>
            </p>
          </div>
        )}

        <div className="flex gap-3 rounded-md bg-brand/10 p-3 text-sm">
          <MapPin className="mt-0.5 size-4 shrink-0 text-brand-dark dark:text-brand" aria-hidden="true" />
          <p>
            <strong className="block font-semibold">
              Drop-off: {branch.name}
            </strong>
            <span className="text-muted-foreground">{branch.address}.</span>{" "}
            Bring your item to our branch. Our team will inspect and register it.
          </p>
        </div>
      </Section>

      <Section number="02" title="Sender" description="Who is sending this package?">
        <ContactFields prefix="sender" />
      </Section>

      <Section number="03" title="Items to send" description="List everything in this package.">
        <div className="grid gap-3">
          {lines.map((line, index) => {
            const key = `item-${line.id}`;
            const remove = (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove item ${index + 1}`}
                disabled={items.length === 1}
                onClick={() => setItems((current) => current.filter((row) => row.id !== line.id))}
              >
                <X />
              </Button>
            );
            const qty = (
              <div className="grid gap-1.5">
                <Label htmlFor={`${key}-qty`} className="text-xs text-muted-foreground">
                  Qty
                </Label>
                <Input
                  id={`${key}-qty`}
                  required
                  type="number"
                  inputMode="numeric"
                  min="1"
                  className="font-mono"
                  value={line.qty}
                  onChange={(event) => updateItem(line.id, "qty", event.target.value)}
                />
              </div>
            );
            const otherFields = (
              <div className="grid grid-cols-[minmax(0,1fr)_4rem_4.5rem] gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`${key}-desc`} className="text-xs text-muted-foreground">
                    Description
                  </Label>
                  <Input
                    id={`${key}-desc`}
                    required
                    placeholder="e.g. Clothes"
                    autoComplete="off"
                    value={line.desc}
                    onChange={(event) => updateItem(line.id, "desc", event.target.value)}
                  />
                </div>
                {qty}
                <div className="grid gap-1.5">
                  <Label htmlFor={`${key}-kg`} className="text-xs text-muted-foreground">
                    KG
                  </Label>
                  <Input
                    id={`${key}-kg`}
                    required
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0.1"
                    className="font-mono"
                    value={line.kg}
                    onChange={(event) => updateItem(line.id, "kg", event.target.value)}
                  />
                </div>
              </div>
            );

            if (!showTabs) {
              return (
                <div key={line.id} className="grid gap-2 rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">Item {index + 1}</span>
                    {remove}
                  </div>
                  {otherFields}
                </div>
              );
            }

            return (
              <Tabs
                key={line.id}
                value={line.fixedMode ? "fixed" : "other"}
                onValueChange={(mode) => updateItem(line.id, "mode", mode)}
                className="gap-3 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <TabsList aria-label={`Item ${index + 1} type`}>
                    <TabsTrigger value="fixed">
                      <Tag aria-hidden="true" />
                      Fixed price
                    </TabsTrigger>
                    <TabsTrigger value="other">
                      <Scale aria-hidden="true" />
                      Other item
                    </TabsTrigger>
                  </TabsList>
                  {remove}
                </div>

                <TabsContent value="fixed">
                  <div className="grid grid-cols-[minmax(0,1fr)_4rem] gap-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor={`${key}-fixed`} className="text-xs text-muted-foreground">
                        Item
                      </Label>
                      <Select value={line.fixed?.id ?? ""} onValueChange={(priceId) => updateItem(line.id, "priceId", priceId)}>
                        <SelectTrigger id={`${key}-fixed`} className="w-full min-w-0">
                          <SelectValue placeholder="Choose an item" />
                        </SelectTrigger>
                        <SelectContent>
                          {fixedList.map((entry) => (
                            <SelectItem key={entry.id} value={entry.id}>
                              {entry.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {qty}
                  </div>
                </TabsContent>

                <TabsContent value="other">{otherFields}</TabsContent>
              </Tabs>
            );
          })}
        </div>

        <Button type="button" variant="outline" className="border-dashed" onClick={addItem}>
          <Plus /> Add another item
        </Button>

        <p className="text-right text-sm text-muted-foreground" role="status">
          Total: <span className="font-mono font-semibold text-foreground">{totalKg.toFixed(1)}</span> kg
        </p>

        <Separator />

        <div className="grid gap-1.5">
          <p className="text-sm text-muted-foreground">Photo of item (optional)</p>
          <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-dashed px-3 py-3 text-sm transition-colors hover:bg-muted/50 focus-within:ring-3 focus-within:ring-ring/50">
            <ImagePlus className="size-5 shrink-0 text-brand-dark dark:text-brand" aria-hidden="true" />
            <span className="min-w-0 truncate">
              {photo ? `Selected: ${photo.name}` : "Choose a photo"}
            </span>
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => choosePhoto(event.target.files[0] ?? null)}
            />
          </label>
          {photoUrl && (
            <div className="relative mt-1 size-24 overflow-hidden rounded-md border">
              <Image src={photoUrl} alt="Preview of the chosen photo" fill unoptimized className="object-cover" />
              <Button
                type="button"
                size="icon"
                aria-label="Remove photo"
                className="absolute top-1 right-1 size-5 bg-black/70 text-white hover:bg-black"
                onClick={() => choosePhoto(null)}
              >
                <X />
              </Button>
            </div>
          )}
        </div>
      </Section>

      <Section number="04" title="Receiver" description="Who will collect this package?">
        <ContactFields prefix="receiver" emailOptional />
      </Section>

      <Section number="05" title="Notes" description="Optional details for the team.">
        <Textarea
          name="notes"
          rows={2}
          aria-label="Notes"
          placeholder="e.g. Urgent, Fragile item"
          className="min-h-20 rounded-md text-base md:text-sm"
        />
        <div className="grid gap-3 rounded-md border bg-muted/30 p-4">
          <p className="text-sm font-semibold">Before you submit</p>
          <ul className="grid gap-1.5 text-sm text-muted-foreground">
            {CONSENT_POINTS.map((point) => (
              <li key={point} className="flex gap-2.5 leading-5">
                {/* Same height as one line of text, so the tick sits level with the first line. */}
                <span className="grid h-5 w-4 shrink-0 place-items-center">
                  <Check className="size-3.5 text-brand-dark" strokeWidth={3} aria-hidden="true" />
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 border-t pt-3 text-sm font-medium">
            <Checkbox required checked={agreed} onCheckedChange={(checked) => setAgreed(checked === true)} />
            I understand and agree to the above
          </label>
        </div>
        {status.state === "error" && (
          <p role="alert" className="rounded-md bg-status-bad/10 px-3 py-2.5 text-sm text-status-bad">
            {status.message}
          </p>
        )}
        <Button type="submit" disabled={busy || !agreed} className="h-12 w-full rounded-md bg-brand text-base font-semibold text-black hover:bg-brand/90 sm:w-auto sm:justify-self-end sm:px-6">
          {status.state === "processing"
            ? "Processing photo..."
            : status.state === "submitting"
              ? "Submitting..."
              : "Submit delivery request"}
        </Button>
      </Section>
    </form>
  );
}
