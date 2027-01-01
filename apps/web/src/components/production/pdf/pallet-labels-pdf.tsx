import { Page, Text, View } from "@react-pdf/renderer";
import type { JobSheetSupplierOrder } from "@rl-one/domain";
import type { ReactNode } from "react";
import { PdfBarcode } from "@/components/pdf/kit/barcode";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument, PdfLogo } from "@/components/pdf/kit/page";
import type { AddressLike } from "@/components/print/print-page";
import { sampleText } from "@/components/production/job-sample";
import type {
  LabelAddress,
  LabelPallet,
  LabelSheet,
} from "@/components/production/pallet-label-run";
import { formatDate, formatInteger } from "@/lib/format";
import { sizeInches, sizeMm } from "@/lib/units";
import { LABEL, LabelFold } from "./label-fold";
import { measure, timesSign, truncateTo } from "./metrics";
import {
  FOREGROUND,
  LABEL_MARGIN,
  LABEL_PRINT_SCALE,
  MONO,
  PAPER,
  SANS,
  type Scale,
  scaleOf,
} from "./theme";

/**
 * Pallet labels (load tags) as a PDF, one label a letter page: one label for each pallet of
 * finished stock, with RL Packaging's logo, the customer and its PO, the job and order, the
 * product and its size, the quantity on the pallet and the date it was made. The label is
 * drawn at 4 × 6 inches and enlarged 1.7 times (`LABEL_PRINT_SCALE`) to fill the page, its top
 * left blank to fold into the stack, so the printed part hangs down the side of the pallet. A
 * pallet in stock has its number in large figures, to type into Move a pallet; one printed ahead
 * of production has no number yet. A job's labels carry no barcode: nothing on the floor scans
 * pallets yet. A load tag prints one when it is ticked (docs/departures.md).
 *
 * Read from across the floor and through shrink wrap: the quantity is never smaller than the
 * old label's (`text-6xl`, 60 px), and the customer's PO sits in the centred box at that same
 * size, on up to four lines broken at a dash, slash or space (docs/departures.md).
 *
 * A blind label leaves off RL Packaging's logo and its own references (part, job and order
 * numbers). `address` prints RL Packaging's address under the logo (never on a blind label) or
 * the customer's under its name; `blankAddress` (OrderlineBOX's `blankadd`) leaves a ruled line
 * to write the delivery address in by hand; a supplier label (`supplierlabel`) names the
 * supplier and RL Packaging's purchase order, so goods in can match it.
 *
 * Every label is one page and never runs over its 4 × 6: a label whose words would is fitted
 * (fit.ts, `fitPalletLabel`). The smaller writing (logo row, customer, the job and order rows,
 * the size) is scaled down first; only when that is not enough does the PO come down in size.
 * The quantity never does.
 */

const PAD_X = 0.18 * 96;

export interface PalletLabelOptions {
  readonly blind?: boolean;
  readonly address?: LabelAddress | null;
  readonly companyAddress?: AddressLike | null;
  readonly blankAddress?: boolean;
  readonly supplier?: Pick<JobSheetSupplierOrder, "poNo" | "supplierName"> | null;
}

/**
 * How a label is fitted to its page: the most the PO may be (CSS px, never over the quantity's
 * 60), and the scale of the smaller writing. The quantity is not part of it: it stays 60 px.
 */
export interface LabelFit {
  readonly po?: number;
  readonly zoom?: number;
}

/** One label to print and its place among the job's pallets. */
export interface LabelPrint {
  readonly pallet: LabelPallet;
  readonly index: number;
  readonly count: number;
  readonly fit?: LabelFit | undefined;
}

/** The labels a run prints: `copies` of each of `pallets`, numbered among `all`. */
export const labelRun = (
  pallets: ReadonlyArray<LabelPallet>,
  all: ReadonlyArray<LabelPallet>,
  copies: number,
): ReadonlyArray<LabelPrint> =>
  pallets.flatMap((pallet) =>
    Array.from({ length: copies }, () => ({
      pallet,
      index: all.indexOf(pallet) + 1,
      count: all.length,
    })),
  );

/** The labels of one job, or of one line of goods received. */
export interface LabelGroup {
  readonly sheet: LabelSheet;
  readonly labels: ReadonlyArray<LabelPrint>;
}

/** One label a page, as given (fitted or not). */
export function PalletLabelsPdf({
  title,
  groups,
  onLayout,
  ...options
}: {
  readonly title: string;
  readonly groups: ReadonlyArray<LabelGroup>;
  readonly onLayout?: OnLayout | undefined;
} & PalletLabelOptions) {
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {groups.flatMap(({ sheet, labels }, group) =>
        labels.map((label, i) => (
          <Page
            key={`${group}-${label.pallet.palletId ?? "ahead"}-${i}`}
            size="LETTER"
            // One label a page, always: never spill onto another.
            style={{ padding: LABEL_MARGIN, alignItems: "center", backgroundColor: PAPER }}
          >
            <PalletLabelPdf sheet={sheet} label={label} {...options} />
          </Page>
        )),
      )}
    </PdfDocument>
  );
}

const oneLine = (address: AddressLike) =>
  [
    ...address.lines.filter(Boolean),
    [[address.city, address.region].filter(Boolean).join(" "), address.postcode]
      .filter(Boolean)
      .join("  "),
  ]
    .filter(Boolean)
    .join(", ");

/** The big box's inside width, CSS pixels: the label less its padding, border and `px-1`. */
const BIG_WIDTH = LABEL.width - 2 * PAD_X - 2 * 3 - 2 * 4;
/** The quantity's size on the web label (`text-6xl`): the quantity always, the PO at most. */
export const QUANTITY_SIZE = 60;
/** The most lines the PO takes. */
const PO_LINES = 4;

const heavy = (text: string) => Math.max(measure(text, 1, 800), 0.1);

/**
 * The PO's pieces: broken after a dash or slash, or at a space (react-pdf breaks only at
 * spaces, so the lines are laid out here).
 */
const poPieces = (po: string): ReadonlyArray<string> => {
  const out: Array<string> = [];
  let cur = "";
  for (const ch of po) {
    if (ch === " ") {
      if (cur) out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
    if (ch === "-" || ch === "/") {
      out.push(cur);
      cur = "";
    }
  }
  if (cur) out.push(cur);
  return out;
};

const joinPieces = (pieces: ReadonlyArray<string>, words: ReadonlyArray<boolean>) =>
  pieces.map((p, i) => (i > 0 && words[i - 1] ? ` ${p}` : p)).join("");

/**
 * The PO in `n` lines, broken where its widest line is narrowest (pieces kept whole), and that
 * line's width at 1 px.
 */
const balanced = (po: string, n: number) => {
  const pieces = poPieces(po);
  // A piece that ended at a space is followed by one when joined on the same line.
  const spaced: Array<boolean> = [];
  {
    let at = 0;
    for (const piece of pieces) {
      at = po.indexOf(piece, at) + piece.length;
      spaced.push(po[at] === " ");
    }
  }
  const line = (a: number, b: number) => joinPieces(pieces.slice(a, b), spaced.slice(a, b));
  let best: { lines: ReadonlyArray<string>; widths: ReadonlyArray<number> } = {
    lines: [po],
    widths: [heavy(po)],
  };
  // Narrowest widest line first; between equals, the narrower next-widest, and so on, so
  // "ZZ-PO- / 2027- / 000418- / REV-B" beats "ZZ- / PO-2027- / 000418- / REV-B".
  const narrower = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const d = (a[i] ?? 0) - (b[i] ?? 0);
      if (Math.abs(d) > 1e-9) return d < 0;
    }
    return false;
  };
  const walk = (start: number, left: number, acc: ReadonlyArray<string>) => {
    if (left === 1) {
      const lines = [...acc, line(start, pieces.length)];
      const widths = lines.map(heavy).sort((a, b) => b - a);
      if (narrower(widths, best.widths)) best = { lines, widths };
      return;
    }
    for (let end = start + 1; end <= pieces.length - left + 1; end++) {
      walk(end, left - 1, [...acc, line(start, end)]);
    }
  };
  if (n > 1 && pieces.length >= n) walk(0, n, []);
  return { lines: best.lines, width: best.widths[0] ?? 0.1 };
};

/**
 * The customer's PO at up to `max` px (60, the quantity's size, unless the fit has brought it
 * down): on as few lines as reach that size, four at most, or as large as four allow.
 */
export const poLayout = (po: string, max = QUANTITY_SIZE) => {
  let pick = { size: 0, lines: [po] as ReadonlyArray<string> };
  for (let n = 1; n <= PO_LINES; n++) {
    const b = balanced(po, n);
    const size = Math.min(max, Math.floor(BIG_WIDTH / b.width));
    if (size > pick.size) pick = { size, lines: b.lines };
    if (size >= max) break;
  }
  return pick;
};

export function PalletLabelPdf({
  sheet,
  label,
  probe = false,
  blind = false,
  address = null,
  companyAddress = null,
  blankAddress = false,
  supplier = null,
}: {
  readonly sheet: LabelSheet;
  readonly label: LabelPrint;
  /** Fitting only: as tall as its words, so running over shows as a second page. */
  readonly probe?: boolean;
} & PalletLabelOptions) {
  const { pallet, index, count } = label;
  const zoom = label.fit?.zoom ?? 1;
  // The 4 × 6 and its fold stay their size; the words in it are scaled to fit.
  const frame = scaleOf(LABEL_PRINT_SCALE);
  const s = scaleOf(LABEL_PRINT_SCALE * zoom);
  const customerAddress = sheet.deliveryAddress ?? sheet.invoiceAddress;
  const dims = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const hasSize = dims.some((d) => d > 0);
  const bundles =
    sheet.bundled && sheet.bundleQty > 0 && pallet.quantity % sheet.bundleQty === 0
      ? pallet.quantity / sheet.bundleQty
      : null;
  const customer = sheet.customerName ?? "Stock";
  const product = timesSign(sheet.description || sheet.partNo);
  const quantity = formatInteger(pallet.quantity);
  const po = poLayout(sheet.customerPo || "—", label.fit?.po ?? QUANTITY_SIZE);
  const fields: Array<{ label: string; value: string; mono?: boolean; wide?: boolean }> = [];
  if (!blind) {
    if (sheet.woNo !== null) {
      fields.push({ label: "Job", value: String(sheet.woNo), mono: true });
    }
    fields.push({ label: "Item", value: pallet.partNo, mono: true });
    // A tag for goods no job made has an order only when they were bought for one.
    if (sheet.woNo !== null || sheet.orderNo !== null) {
      fields.push({
        label: "Order",
        value:
          sheet.orderNo !== null
            ? [sheet.orderNo, sheet.lineNo].filter((no) => no !== null).join("/")
            : (sampleText(sheet.sample) ?? "Stock"),
        mono: true,
      });
    }
  }
  if (supplier) {
    fields.push({ label: blind ? "PO" : "R&L PO", value: String(supplier.poNo), mono: true });
    fields.push({ label: "Supplier", value: supplier.supplierName, wide: true });
  }
  fields.push({ label: "Customer ref", value: sheet.customerRef || "—" });
  // A job's goods were made, and a receipt's came in; any other tag's date would be a guess.
  if (sheet.received || sheet.woNo !== null) {
    fields.push({
      label: sheet.received ? "Received" : "Made",
      value: pallet.createdAt ? formatDate(pallet.createdAt) : " ",
    });
  }
  const columns = supplier ? 4 : 3;
  // A hair under a third (or quarter) of the row, so rounding never wraps the last one.
  const colWidth = ((LABEL.width - 2 * PAD_X) / zoom - (columns - 1) * 8) / columns - 0.5;
  /** Its columns: two for a supplier, and as many as a long customer ref needs to print in full. */
  const fieldWidth = (f: (typeof fields)[number]) => {
    const across = (n: number) => n * colWidth + (n - 1) * 8;
    let span = f.wide ? 2 : 1;
    while (span < columns && truncateTo(f.value, across(span), 14, 700, f.mono) !== f.value) span++;
    return across(span);
  };
  return (
    <View
      // One label a page, always: never spill onto another. (Not on the Page: there, react-pdf
      // makes the page only as tall as what is on it, not letter.) A probe may wrap, so that
      // running over shows as a second page.
      wrap={probe}
      style={{
        width: frame(LABEL.width),
        ...(probe ? { minHeight: frame(LABEL.height) } : { height: frame(LABEL.height) }),
        ...(probe ? {} : { overflow: "hidden" as const }),
        fontFamily: SANS,
        fontSize: s(11),
        lineHeight: 1.25,
        color: FOREGROUND,
      }}
    >
      <LabelFold frame={frame} s={s} />
      <View
        style={{
          flexGrow: 1,
          gap: s(4),
          paddingHorizontal: frame(PAD_X),
          paddingTop: s(0.12 * 96),
          paddingBottom: s(0.1 * 96),
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-end",
            justifyContent: "space-between",
            borderBottomWidth: s(2),
            borderBottomColor: FOREGROUND,
            paddingBottom: s(4),
          }}
        >
          {!blind && <PdfLogo height={s(0.4 * 96)} />}
          {pallet.palletId !== null ? (
            <View>
              <Caption s={s}>Pallet no.</Caption>
              <Text style={{ fontSize: s(30), lineHeight: 1.05, fontWeight: 800 }}>
                {pallet.palletId}
              </Text>
            </View>
          ) : (
            <View />
          )}
          <View style={{ alignItems: "flex-end" }}>
            <Caption s={s}>Pallet</Caption>
            <Text style={{ fontSize: s(36), lineHeight: 1.05, fontWeight: 800 }}>
              {index} <Text style={{ fontSize: s(20), fontWeight: 700 }}>of</Text> {count}
            </Text>
          </View>
        </View>
        {address === "company" && !blind && companyAddress && (
          <Text style={{ fontSize: s(10), fontWeight: 600, maxLines: 1, textOverflow: "ellipsis" }}>
            {[companyAddress.name, oneLine(companyAddress)].filter(Boolean).join(" · ")}
          </Text>
        )}

        <View>
          {!blind && <Caption s={s}>Customer</Caption>}
          <Text style={{ ...customerText(s, customer), lineHeight: 1.15, fontWeight: 800 }}>
            {customer}
          </Text>
          {blankAddress ? (
            <View
              style={{
                height: s(0.22 * 96),
                justifyContent: "flex-end",
                borderBottomWidth: s(1),
                borderBottomColor: FOREGROUND,
              }}
            >
              <Text style={{ fontSize: s(10), fontWeight: 600, textTransform: "uppercase" }}>
                Deliver to
              </Text>
            </View>
          ) : address === "customer" && customerAddress ? (
            <Text style={{ fontSize: s(14), lineHeight: 1.3, fontWeight: 600, maxLines: 2 }}>
              {customerAddress.name !== sheet.customerName ? `${customerAddress.name}, ` : ""}
              {oneLine(customerAddress)}
            </Text>
          ) : (
            sheet.deliveryAddress &&
            sheet.deliveryAddress.name !== sheet.customerName && (
              <Text
                style={{
                  fontSize: s(14),
                  lineHeight: 1.3,
                  fontWeight: 600,
                  maxLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                Deliver to {sheet.deliveryAddress.name}
              </Text>
            )
          )}
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s(8), rowGap: s(3) }}>
          {fields.map((f) => {
            const width = fieldWidth(f);
            return (
              <View key={f.label} style={{ width: s(width) }}>
                <Text style={{ fontSize: s(10), fontWeight: 600, textTransform: "uppercase" }}>
                  {f.label}
                </Text>
                <Text
                  style={{
                    fontSize: s(14),
                    lineHeight: 1.15,
                    fontWeight: 700,
                    maxLines: 1,
                    textOverflow: "ellipsis",
                    ...(f.mono ? { fontFamily: MONO } : {}),
                  }}
                >
                  {truncateTo(f.value, width, 14, 700, f.mono)}
                </Text>
              </View>
            );
          })}
        </View>

        {pallet.barcode !== undefined && (
          <View style={{ alignItems: "center" }}>
            <PdfBarcode
              value={pallet.barcode}
              width={frame(Math.min(BIG_WIDTH, 60 + 22 * pallet.barcode.length))}
              height={s(0.35 * 96)}
            />
            <Text style={{ fontSize: s(11), fontWeight: 700, fontFamily: MONO }}>
              {pallet.barcode}
            </Text>
          </View>
        )}

        {/* What is on the pallet, whose order it is and how many, centred. */}
        <View
          style={{
            marginTop: "auto",
            borderWidth: s(3),
            borderColor: FOREGROUND,
            borderRadius: s(2),
          }}
        >
          <BigRow s={s}>
            <Text
              style={{
                ...productText(s, product),
                lineHeight: 1.15,
                fontWeight: 800,
                textAlign: "center",
              }}
            >
              {product}
            </Text>
            {hasSize && (
              <Text
                style={{ fontSize: s(24), lineHeight: 1.2, fontWeight: 800, textAlign: "center" }}
              >
                {sizeInches(dims)}
              </Text>
            )}
            {hasSize && (
              // On a line of its own: broken between the two sizes, react-pdf prints a dash.
              <Text
                style={{ fontSize: s(14), lineHeight: 1.2, fontWeight: 600, textAlign: "center" }}
              >
                {sizeMm(dims)}
              </Text>
            )}
          </BigRow>
          <BigRow s={s} divider>
            <Caption s={s} center>
              Customer PO
            </Caption>
            {po.lines.map((line) => (
              <Text
                key={line}
                style={{
                  // Not scaled with the smaller writing: as big as the quantity.
                  fontSize: frame(po.size),
                  // Capitals and figures: no room needed below the line.
                  lineHeight: 1,
                  fontWeight: 800,
                  textAlign: "center",
                }}
              >
                {line}
              </Text>
            ))}
            {/* Clear of the divider and the next heading: a slash or a small letter dips under the
                line by more the bigger it is, and the PO is not scaled down with the rest. */}
            <View style={{ height: frame(Math.max(3, po.size * 0.15)) }} />
          </BigRow>
          <BigRow s={s} divider>
            <Caption s={s} center>
              {sheet.sheets ? "Sheets in this stack" : "Quantity on pallet"}
            </Caption>
            <Text
              style={{
                // Always the web label's size (`text-6xl leading-none`), however the rest fits.
                fontSize: frame(QUANTITY_SIZE),
                lineHeight: 1,
                fontWeight: 800,
                textAlign: "center",
              }}
            >
              {quantity}
            </Text>
            {bundles !== null && (
              <Text
                style={{
                  marginTop: s(2),
                  fontSize: s(15),
                  lineHeight: 1.25,
                  fontWeight: 700,
                  textAlign: "center",
                }}
              >
                {formatInteger(bundles)} {bundles === 1 ? "bundle" : "bundles"} of{" "}
                {formatInteger(sheet.bundleQty)}
              </Text>
            )}
          </BigRow>
        </View>
      </View>
    </View>
  );
}

function BigRow({
  s,
  divider = false,
  children,
}: {
  readonly s: Scale;
  readonly divider?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      style={{
        paddingHorizontal: s(4),
        paddingTop: s(2),
        paddingBottom: s(4),
        ...(divider ? { borderTopWidth: s(2), borderTopColor: FOREGROUND } : {}),
      }}
    >
      {children}
    </View>
  );
}

const customerText = (s: Scale, name: string) =>
  name.length <= 22
    ? { fontSize: s(26) }
    : name.length <= 30
      ? { fontSize: s(21) }
      : { fontSize: s(18), maxLines: 2, textOverflow: "ellipsis" as const };

const productText = (s: Scale, name: string) =>
  name.length <= 20
    ? { fontSize: s(26) }
    : name.length <= 28
      ? { fontSize: s(20) }
      : { fontSize: s(16), maxLines: 2, textOverflow: "ellipsis" as const };

function Caption({
  s,
  center = false,
  children,
}: {
  readonly s: Scale;
  readonly center?: boolean;
  readonly children: string;
}) {
  return (
    <Text
      style={{
        fontSize: s(11),
        lineHeight: 1.25,
        fontWeight: 700,
        letterSpacing: s(11 * 0.06),
        textTransform: "uppercase",
        ...(center ? { textAlign: "center" } : {}),
      }}
    >
      {children}
    </Text>
  );
}
