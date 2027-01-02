import { Text, View } from "@react-pdf/renderer";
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
import { Caption, FoldedLabel, frame, heavy, LABEL, LabelPage } from "./label-fold";
import { timesSign, truncateTo } from "./metrics";
import { FOREGROUND, LABEL_PRINT_SCALE, MONO, type Scale, scaleOf } from "./theme";

/**
 * Pallet labels (load tags) as a PDF, one a letter page. A job's labels carry no barcode: nothing
 * on the floor scans pallets yet. A load tag prints one when it is ticked (docs/departures.md).
 *
 * Read from across the floor and through shrink wrap: the quantity is always 60 px, and the
 * customer's PO as big. A label whose words would run over its 4 × 6 is fitted (fit.tsx,
 * `fitPalletLabel`).
 */

const PAD_X = 0.18 * 96;

export interface PalletLabelOptions {
  /** Without RL Packaging's logo and its own references (part, job and order numbers). */
  readonly blind?: boolean;
  readonly address?: LabelAddress | null;
  readonly companyAddress?: AddressLike | null;
  readonly blankAddress?: boolean;
  /** The supplier's label, with RL Packaging's purchase order for goods in to match. */
  readonly supplier?: Pick<JobSheetSupplierOrder, "poNo" | "supplierName"> | null;
}

/** How a label is fitted: the most the PO may be (CSS px) and the smaller writing's scale. */
export interface LabelFit {
  readonly po?: number;
  readonly zoom?: number;
}

export interface LabelPrint {
  readonly pallet: LabelPallet;
  readonly index: number;
  readonly count: number;
  readonly fit?: LabelFit | undefined;
}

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

export interface LabelGroup {
  readonly sheet: LabelSheet;
  readonly labels: ReadonlyArray<LabelPrint>;
}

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
          <LabelPage key={`${group}-${i}`}>
            <PalletLabelPdf sheet={sheet} label={label} {...options} />
          </LabelPage>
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
/** The quantity's size, CSS pixels (`text-6xl`): the quantity always, the PO at most. */
const QUANTITY_SIZE = 60;
const PO_LINES = 4;

/** Broken after a dash or slash, or at a space: react-pdf breaks only at spaces. */
const poPieces = (po: string): ReadonlyArray<string> =>
  po.replace(/ +/g, " ").match(/(?:[^ /-]*[/-]|[^ /-]+) ?/g) ?? [];

const splits = (pieces: ReadonlyArray<string>, n: number): ReadonlyArray<ReadonlyArray<string>> => {
  const line = (upTo: number) => pieces.slice(0, upTo).join("").replace(/ $/, "");
  if (n === 1) return [[line(pieces.length)]];
  return pieces
    .slice(0, pieces.length - n + 1)
    .flatMap((_, i) => splits(pieces.slice(i + 1), n - 1).map((rest) => [line(i + 1), ...rest]));
};

/**
 * The PO in `n` lines, broken where its widest line is narrowest, and that line's width at 1 px.
 * Between equals the narrower next-widest wins: "ZZ-PO- / 2027- / 000418- / REV-B" beats
 * "ZZ- / PO-2027- / 000418- / REV-B".
 */
const balanced = (po: string, n: number) => {
  let lines: ReadonlyArray<string> = [po];
  let widths = [heavy(po)];
  const pieces = poPieces(po);
  for (const split of n > 1 && pieces.length >= n ? splits(pieces, n) : []) {
    const next = split.map(heavy).sort((a, b) => b - a);
    const gain = widths.map((w, i) => w - (next[i] ?? w)).find((d) => Math.abs(d) > 1e-9) ?? 0;
    if (gain > 0) [lines, widths] = [split, next];
  }
  return { lines, width: widths[0] ?? 0.1 };
};

/** On as few lines as reach `max` px, or as large as the most lines allow. */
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

interface LabelField {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly span?: number;
}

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
  readonly probe?: boolean;
} & PalletLabelOptions) {
  const { pallet, index, count } = label;
  const zoom = label.fit?.zoom ?? 1;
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
  const order =
    sheet.orderNo !== null
      ? [sheet.orderNo, sheet.lineNo].filter((no) => no !== null).join("/")
      : (sampleText(sheet.sample) ?? "Stock");
  const known: ReadonlyArray<LabelField | false | null> = [
    !blind && sheet.woNo !== null && { label: "Job", value: String(sheet.woNo), mono: true },
    !blind && { label: "Item", value: pallet.partNo, mono: true },
    // Goods no job made have an order only when they were bought for one.
    !blind &&
      (sheet.woNo !== null || sheet.orderNo !== null) && {
        label: "Order",
        value: order,
        mono: true,
      },
    supplier && { label: blind ? "PO" : "R&L PO", value: String(supplier.poNo), mono: true },
    supplier && { label: "Supplier", value: supplier.supplierName, span: 2 },
    { label: "Customer ref", value: sheet.customerRef || "—" },
    // Neither made by a job nor received, its date would be a guess.
    (sheet.received || sheet.woNo !== null) && {
      label: sheet.received ? "Received" : "Made",
      value: pallet.createdAt ? formatDate(pallet.createdAt) : " ",
    },
  ];
  const fields = known.filter((f) => !!f);
  const columns = supplier ? 4 : 3;
  // A hair under a third (or quarter) of the row, so rounding never wraps the last one.
  const colWidth = ((LABEL.width - 2 * PAD_X) / zoom - (columns - 1) * 8) / columns - 0.5;
  /** As many columns as it needs to print in full. */
  const fieldWidth = ({ value, mono, span = 1 }: LabelField) => {
    const across = (n: number) => n * colWidth + (n - 1) * 8;
    while (span < columns && truncateTo(value, across(span), 14, 700, mono) !== value) span++;
    return across(span);
  };
  return (
    <FoldedLabel s={s} color={FOREGROUND} probe={probe}>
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
          <Text
            style={{
              ...stepped(
                s,
                customer,
                [
                  [22, 26],
                  [30, 21],
                ],
                18,
              ),
              lineHeight: 1.15,
              fontWeight: 800,
            }}
          >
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
                ...stepped(
                  s,
                  product,
                  [
                    [20, 26],
                    [28, 20],
                  ],
                  16,
                ),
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
                  fontSize: frame(po.size),
                  lineHeight: 1,
                  fontWeight: 800,
                  textAlign: "center",
                }}
              >
                {line}
              </Text>
            ))}
            {/* Clear of the divider: a slash or a small letter dips under the line by more the
                bigger it is. */}
            <View style={{ height: frame(Math.max(3, po.size * 0.15)) }} />
          </BigRow>
          <BigRow s={s} divider>
            <Caption s={s} center>
              {sheet.sheets ? "Sheets in this stack" : "Quantity on pallet"}
            </Caption>
            <Text
              style={{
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
    </FoldedLabel>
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

/** Smaller the longer the text: each step's most letters and size, then two lines at the last. */
const stepped = (
  s: Scale,
  text: string,
  steps: ReadonlyArray<readonly [letters: number, size: number]>,
  last: number,
) => {
  const step = steps.find(([letters]) => text.length <= letters);
  return step
    ? { fontSize: s(step[1]) }
    : { fontSize: s(last), maxLines: 2, textOverflow: "ellipsis" as const };
};
