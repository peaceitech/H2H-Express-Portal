// The airline booking request as an A4 PDF, attached to the email to the cargo agent. Built on the
// server, which passes the logo in as a PNG data URL. Plain white page: thin rules, one gold accent.
import { jsPDF } from "jspdf";

const LOGO_RATIO = 259 / 463;
const INK = [17, 24, 39];
const BODY = [75, 85, 99];
const MUTED = [107, 114, 128];
const LINE = [229, 231, 235];
const BRAND = [249, 192, 60];

const LEADING = 4.3;
const kg = (value) => `${(Number(value) || 0).toFixed(1)} kg`;

// booking: as saved (lib/server/bookings); boxes: packageList(); parties: { shipper, consignee,
// receiver }; departure: "Friday, December 18, 2026"; issued: Date; company: { email, phone,
// website, address } for the header.
export function buildBookingPdf(booking, { boxes, parties, departure, issued = new Date(), logo = null, company = {} }) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 18;
  const right = width - margin;
  const inner = right - margin;
  const top = 20;
  const bottom = height - 20;
  let y = top;

  const style = (size, color = INK, weight = "normal") => {
    doc.setFont("helvetica", weight).setFontSize(size).setTextColor(...color);
  };
  const rule = (at, color = LINE, thickness = 0.25) => {
    doc.setDrawColor(...color).setLineWidth(thickness).line(margin, at, right, at);
  };
  const newPageIfNeeded = (space) => {
    if (y + space <= bottom) return false;
    doc.addPage();
    y = top;
    return true;
  };
  const LINE_STYLES = { strong: [9, INK, "bold"], body: [8.5, BODY, "normal"] };
  // [[kind, text], …] → one entry per printed line, wrapped to `max`; empty texts are skipped.
  const wrap = (parts, max) =>
    parts.flatMap(([kind, value]) => {
      const words = String(value ?? "").trim();
      if (!words) return [];
      style(...LINE_STYLES[kind]);
      return doc.splitTextToSize(words, max).map((line) => ({ kind, line }));
    });
  // Equal columns, each a small label over its lines. The block is kept on one page.
  const columns = (list) => {
    const gap = 6;
    const columnWidth = (inner - gap * (list.length - 1)) / list.length;
    const cells = list.map(([, parts]) => wrap(parts, columnWidth));
    const blockHeight = 5 + Math.max(...cells.map((cell) => cell.length)) * LEADING;
    newPageIfNeeded(blockHeight);
    cells.forEach((cell, index) => {
      const x = margin + index * (columnWidth + gap);
      style(8, MUTED);
      doc.text(list[index][0], x, y);
      cell.forEach(({ kind, line }, at) => {
        style(...LINE_STYLES[kind]);
        doc.text(line, x, y + 5 + at * LEADING);
      });
    });
    y += blockHeight;
  };

  // Header: logo and company on the left, reference and date on the right.
  const logoWidth = 18;
  if (logo) doc.addImage(logo, "PNG", margin, y - 4, logoWidth, logoWidth * LOGO_RATIO);
  const textX = logo ? margin + logoWidth + 5 : margin;
  style(11, INK, "bold");
  doc.text("Hand to Hand Express", textX, y);
  style(8, MUTED);
  const contacts = [company.phone, company.email, company.website?.replace(/^https?:\/\//, "").replace(/\/.*$/, "")].filter(Boolean);
  doc.text(company.address || "Express delivery", textX, y + 4.4);
  if (contacts.length) doc.text(contacts.join("  ·  "), textX, y + 8.4);
  style(11, INK, "bold");
  doc.text(booking.code, right, y, { align: "right" });
  style(8, MUTED);
  doc.text(new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(issued), right, y + 4.4, { align: "right" });
  y += 26;

  // Title and greeting
  style(22, INK, "bold");
  doc.text("Booking request", margin, y);
  doc.setFillColor(...BRAND).rect(margin, y + 4, 12, 1, "F");
  y += 14;
  style(9.5, INK);
  doc.text(`Dear ${booking.agent.name} Team,`, margin, y);
  y += 5.5;
  style(9.5, BODY);
  const intro = doc.splitTextToSize(
    "Please accept this booking request for an upcoming shipment. The shipment details are below for your review and confirmation.",
    inner,
  );
  doc.text(intro, margin, y);
  y += intro.length * 4.6 + 5;

  // Shipment: route and key figures, then the cargo, then the parties, split by thin rules.
  const place = (code, country) => (code ? [["strong", code], ["body", country]] : [["strong", country]]);
  const value = `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(booking.value)} ${booking.currency}`;
  const dimensions = booking.boxes.map((box) => `${box.length} x ${box.width} x ${box.height} cm`).join("\n");
  const section = (...rows) => {
    rule(y);
    y += 7;
    rows.forEach((row, index) => {
      if (index) y += 4;
      columns(row);
    });
    y += 2;
  };
  section(
    [
      ["From", place(booking.depart, booking.origin.country)],
      ["To", place(booking.arrive, booking.destination.country)],
      ["Departure", [["strong", departure]]],
    ],
    [
      ["Pieces", [["strong", String(booking.pieces)]]],
      ["Gross weight", [["strong", kg(booking.grossWeight)]]],
      ["Declared value", [["strong", value]]],
    ],
  );
  section([
    ["Commodity", [["strong", booking.commodity]]],
    ["Service level", [["strong", booking.serviceLevel]]],
    ["Dimensions (L x W x H per piece)", [["strong", dimensions || "-"]]],
  ]);
  const party = ({ name, address, phone }) => [["strong", name], ["body", address], ["body", phone]];
  section([
    ["Shipper", party(parties.shipper)],
    ["Consignee", party(parties.consignee)],
    ["Receiver", party(parties.receiver)],
  ]);
  y += 8;

  // Packages, grouped by the box they travel in: the box code heads each group (and is repeated
  // when a group runs onto a new page), packages within a box are split by a rule that leaves the
  // box column open, and boxes by a full-width one.
  const packages = boxes.flatMap((box) => box.packages);
  const rows = boxes.flatMap((box) =>
    box.packages.length ? box.packages.map((pkg) => ({ box, pkg })) : [{ box, pkg: null }],
  );
  // Each column is as wide as its widest value (header included), and the space left over is
  // split equally between the four columns, so the gaps between them match. Box codes and
  // tracking numbers never break; long package contents wrap once the gaps reach their minimum.
  const widest = (values, styleArgs) => {
    style(...styleArgs);
    // +1 mm so text exactly as wide as its column isn't wrapped by rounding.
    return Math.max(...values.map((value) => doc.getTextWidth(String(value)))) + 1;
  };
  const labelStyle = [8, MUTED];
  const boxWidth = Math.max(widest(["Box"], labelStyle), widest(boxes.map((box) => box.code), LINE_STYLES.strong));
  const trackingWidth = Math.max(widest(["Tracking number"], labelStyle), widest(packages.map((pkg) => pkg.tracking), LINE_STYLES.strong));
  const weightWidth = Math.max(widest(["Weight"], labelStyle), widest(packages.map((pkg) => kg(pkg.weight)), [9, INK]));
  const minGap = 6;
  const packageRoom = inner - boxWidth - trackingWidth - weightWidth - minGap * 3;
  const packageWidth = Math.min(
    packageRoom,
    Math.max(widest(["Package"], labelStyle), widest(packages.map((pkg) => pkg.name), LINE_STYLES.body)),
  );
  const gap = (inner - boxWidth - trackingWidth - packageWidth - weightWidth) / 3;
  const cols = [
    { label: "Box", x: margin, w: boxWidth },
    { label: "Tracking number", x: margin + boxWidth + gap, w: trackingWidth },
  ];
  cols.push({ label: "Package", x: cols[1].x + trackingWidth + gap, w: packageWidth });
  const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
  const boxLines = (box) =>
    wrap([
      ["strong", box.code],
      ...(box.packages.length
        ? [["body", plural(box.packages.length, "package")], ["body", kg(box.packages.reduce((sum, pkg) => sum + pkg.weight, 0))]]
        : []),
    ], cols[0].w);
  let boxShown = null; // the box whose code is already printed on this page
  const tableHeader = () => {
    style(8, MUTED);
    cols.forEach((col) => doc.text(col.label, col.x, y));
    doc.text("Weight", right, y, { align: "right" });
    y += 3;
    rule(y, INK, 0.3);
    y += 6;
    boxShown = null;
  };
  newPageIfNeeded(45);
  style(12, INK, "bold");
  doc.text("Packages", margin, y);
  y += 8;
  tableHeader();
  if (!rows.length) {
    style(9, MUTED);
    doc.text("No packages", margin, y);
    y += 7;
  }
  // The box's summary runs down its column beside the box's packages, so a row is only as tall
  // as its own package; the group ends below whichever is longer.
  let boxEnd = 0;
  rows.forEach(({ box, pkg }, index) => {
    const cells = [
      pkg ? wrap([["strong", pkg.tracking]], cols[1].w) : wrap([["body", "No packages"]], cols[1].w),
      pkg ? wrap([["body", pkg.name]], cols[2].w) : [],
    ];
    const summary = boxLines(box);
    const lineCount = Math.max(1, ...cells.map((cell) => cell.length));
    const showBox = () => boxShown !== box.code;
    if (index && newPageIfNeeded((showBox() ? Math.max(lineCount, summary.length) : lineCount) * LEADING)) tableHeader();
    if (showBox()) {
      summary.forEach(({ kind, line }, at) => {
        style(...LINE_STYLES[kind]);
        doc.text(line, cols[0].x, y + at * LEADING);
      });
      boxEnd = y + summary.length * LEADING;
      boxShown = box.code;
    }
    cells.forEach((cell, column) =>
      cell.forEach(({ kind, line }, at) => {
        style(...LINE_STYLES[kind]);
        doc.text(line, cols[column + 1].x, y + at * LEADING);
      }),
    );
    if (pkg) {
      style(9, INK);
      doc.text(kg(pkg.weight), right, y, { align: "right" });
    }
    y += lineCount * LEADING;
    const next = rows[index + 1];
    if (next && next.box === box) {
      doc.setDrawColor(...LINE).setLineWidth(0.25).line(cols[1].x, y - 1, right, y - 1);
      y += 4;
      return;
    }
    y = Math.max(y, boxEnd);
    if (next) rule(y, MUTED, 0.3);
    y += 6;
  });
  newPageIfNeeded(8);
  y -= 6;
  rule(y, INK, 0.3);
  y += 6;
  style(9, INK, "bold");
  doc.text(`Total, ${plural(boxes.length, "box", "boxes")}, ${plural(packages.length, "package")}`, margin, y);
  doc.text(kg(packages.reduce((sum, pkg) => sum + pkg.weight, 0)), right, y, { align: "right" });
  y += 16;

  // Sign-off
  newPageIfNeeded(8);
  style(9.5, BODY);
  doc.text("Best regards,", margin, y);
  style(9.5, INK, "bold");
  doc.text(parties.shipper.name, margin, y + 5.5);

  // Footer on every page.
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    style(7.5, MUTED);
    doc.text(`Booking request ${booking.code}`, margin, height - 10);
    doc.text(`Page ${page} of ${pages}`, right, height - 10, { align: "right" });
  }

  doc.setProperties({ title: `Shipment booking request ${booking.code}`, author: "Hand to Hand Express" });
  return Buffer.from(doc.output("arraybuffer"));
}
