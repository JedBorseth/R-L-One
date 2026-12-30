import { ClipPath, Defs, G, Page, Polygon, Rect, Svg, Text, View } from "@react-pdf/renderer";
import type { ItemFlag, JobSheet } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import type { ReactNode } from "react";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import { fromPlace, nextPlace } from "@/components/production/production-tag-run";
import { formatDate, formatInteger } from "@/lib/format";
import { PdfBarcode } from "./barcode";
import { Flags } from "./flags";
import { LABEL, LabelFold } from "./label-fold";
import { measure, timesSign, truncateTo } from "./metrics";
import {
  INK,
  LABEL_MARGIN,
  LABEL_PRINT_SCALE,
  MONO,
  PAPER,
  SANS,
  type Scale,
  scaleOf,
} from "./theme";

/**
 * Production tags (work in process) as a PDF: one tag a letter page, 4 × 6 inches enlarged
 * 1.7 times like components/production/production-tag.tsx. The tag folds over the product
 * as a pallet label folds over its pallet: the same blank flap at the top and the same dashed
 * fold line (label-fold.tsx), and the tag below it inside its heavy black border: the striped
 * band saying it is not for shipping, the job and pallet, where the work goes next in white on
 * black, the item's facts, and the quantity beside the job's barcode.
 *
 * Read from a forklift: the next machine is as big as the room below the fold allows (fitted,
 * fit.ts `fitProductionTags`), the quantity and job number as big as their width allows. The
 * barcode is never scaled down.
 */

const BORDER = 6;
/** Inside the border and the side padding, CSS pixels. */
const INSIDE = LABEL.width - 2 * BORDER - 2 * 0.16 * 96;
/** The barcode, CSS pixels: as wide as the web tag's (1.6 × 0.6 in), never narrower. */
const BARCODE = { width: 1.6 * 96, height: 0.6 * 96 };
const GAP = 12;

/** The most the next machine, the quantity and the job number are set, CSS pixels. */
export const TAG_MAX = { next: 96, quantity: 80, job: 52 } as const;
/** The smallest the next machine comes down to before the rest of the tag is scaled. */
export const NEXT_MIN = 40;

/** How a tag is fitted: the next machine's size (CSS px) and the scale of the smaller writing. */
export interface TagFit {
  readonly next?: number;
  readonly zoom?: number;
}

const mono = (text: string) => Math.max(text.length * 0.6, 0.6);
const heavy = (text: string) => Math.max(measure(text, 1, 800), 0.1);

/** The largest the next machine's code goes across the black block, up to `TAG_MAX.next`. */
export const nextWidest = (code: string) =>
  Math.floor(Math.min(TAG_MAX.next, (INSIDE - 16) / mono(code)));

/**
 * The big three's sizes on a tag, CSS pixels: the next machine as fitted (never wider than
 * the block), the job number as wide as the pallet count beside it leaves, and the quantity as
 * wide as the barcode beside it leaves (0 when it is written in).
 */
export const tagSizes = ({
  sheet,
  seq,
  index,
  count,
  quantity,
  widest: widestQuantity = quantity,
  fit,
}: {
  readonly sheet: JobSheet;
  readonly seq: number | null;
  readonly index: number;
  readonly count: number;
  readonly quantity: number | null;
  /** The run's largest quantity: every tag of a run sets its quantity the same size. */
  readonly widest?: number | null | undefined;
  readonly fit?: TagFit | undefined;
}) => {
  const zoom = fit?.zoom ?? 1;
  const widest = nextWidest(nextPlace(sheet, seq).code);
  const pallet =
    (measure(String(index), 36, 800) + measure(" of ", 20, 700) + measure(String(count), 36, 800)) *
    zoom;
  const job = String(sheet.woNo);
  return {
    next: Math.min(fit?.next ?? widest, widest),
    job: Math.floor(Math.min(TAG_MAX.job, (INSIDE - pallet - GAP) / mono(job))),
    quantity:
      quantity === null
        ? 0
        : Math.floor(
            Math.min(
              TAG_MAX.quantity,
              (INSIDE - BARCODE.width - GAP) / heavy(formatInteger(widestQuantity ?? quantity)),
            ),
          ),
  };
};

/** A run's largest quantity, null when every one is written in. */
export const widestOf = (quantities: ReadonlyArray<number | null>) =>
  quantities.reduce<number | null>((m, q) => (q === null ? m : Math.max(m ?? 0, q)), null);

/** One tag a page; `quantities` holds each pallet's quantity, null to write it in. */
export function ProductionTagsPdf({
  sheet,
  flags = [],
  quantities,
  seq,
  fits = [],
  onLayout,
}: {
  readonly sheet: JobSheet;
  readonly flags?: ReadonlyArray<ItemFlag>;
  readonly quantities: ReadonlyArray<number | null>;
  readonly seq: number | null;
  /** Each tag's fit (fit.ts, `fitProductionTags`). */
  readonly fits?: ReadonlyArray<TagFit>;
  readonly onLayout?: OnLayout | undefined;
}) {
  return (
    <PdfDocument title={`Production tags ${sheet.woNo}`} onLayout={onLayout}>
      {quantities.map((quantity, i) => (
        <Page
          // Tags have no identity of their own; the index is their place in the run.
          key={i}
          size="LETTER"
          style={{ padding: LABEL_MARGIN, alignItems: "center", backgroundColor: PAPER }}
        >
          <ProductionTagPdf
            sheet={sheet}
            flags={flags}
            index={i + 1}
            count={quantities.length}
            quantity={quantity}
            widest={widestOf(quantities)}
            seq={seq}
            fit={fits[i]}
          />
        </Page>
      ))}
    </PdfDocument>
  );
}

export function ProductionTagPdf({
  sheet,
  flags,
  index,
  count,
  quantity,
  widest,
  seq,
  fit,
  probe = false,
}: {
  readonly sheet: JobSheet;
  readonly flags: ReadonlyArray<ItemFlag>;
  readonly index: number;
  readonly count: number;
  readonly quantity: number | null;
  /** The run's largest quantity, so every tag's is the same size. */
  readonly widest?: number | null | undefined;
  readonly seq: number | null;
  readonly fit?: TagFit | undefined;
  /** Fitting only: as tall as its words, so running over shows as a second page. */
  readonly probe?: boolean;
}) {
  const zoom = fit?.zoom ?? 1;
  // The 4 × 6, its fold, border, stripes and barcode stay their size; the smaller writing is
  // scaled to fit, and the big three are set in `frame` sizes of their own.
  const frame = scaleOf(LABEL_PRINT_SCALE);
  const s = scaleOf(LABEL_PRINT_SCALE * zoom);
  const next = nextPlace(sheet, seq);
  const from = fromPlace(sheet, seq);
  const item = sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : sheet.partNo;
  const job = String(sheet.woNo);

  const quantityText = quantity === null ? null : formatInteger(quantity);
  const besideBarcode = INSIDE - BARCODE.width - GAP;
  const sizes = tagSizes({ sheet, seq, index, count, quantity, widest, fit });
  const nextSize = sizes.next;
  const jobSize = sizes.job;
  const quantitySize = sizes.quantity;

  return (
    <View
      // One tag a page, always: never spill onto another. (Not on the Page: there, react-pdf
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
        color: INK,
      }}
    >
      <LabelFold frame={frame} s={s} />
      <View style={{ flexGrow: 1, borderWidth: frame(BORDER), borderColor: INK }}>
        <Stripes s={frame} />
        <View
          style={{
            flexGrow: 1,
            gap: s(5),
            paddingHorizontal: frame(0.16 * 96),
            paddingTop: s(4),
            paddingBottom: s(6),
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: frame(GAP),
              borderBottomWidth: s(2),
              borderBottomColor: INK,
              paddingBottom: s(3),
            }}
          >
            <View>
              <Caption s={s}>Production tag · Job</Caption>
              <Text
                style={{
                  fontFamily: MONO,
                  fontSize: frame(jobSize),
                  lineHeight: 1.05,
                  fontWeight: 800,
                  letterSpacing: frame(-jobSize * 0.02),
                }}
              >
                {job}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Caption s={s}>Pallet</Caption>
              <Text style={{ fontSize: s(36), lineHeight: 1, fontWeight: 800 }}>
                {index} <Text style={{ fontSize: s(20), fontWeight: 700 }}>of</Text> {count}
              </Text>
            </View>
          </View>

          {/* Where it goes: read from the seat of a forklift. */}
          <View
            style={{
              borderRadius: s(2),
              backgroundColor: INK,
              paddingHorizontal: frame(8),
              paddingTop: s(3),
              paddingBottom: s(4),
              color: PAPER,
            }}
          >
            <Text
              style={{
                fontSize: s(11),
                fontWeight: 700,
                letterSpacing: s(11 * 0.06),
                textTransform: "uppercase",
              }}
            >
              Next
              {from && <Text style={{ fontWeight: 600, color: "#cccccc" }}> · from {from}</Text>}
            </Text>
            <Text
              style={{
                fontFamily: MONO,
                fontSize: frame(nextSize),
                lineHeight: 1.1,
                fontWeight: 800,
                maxLines: 1,
              }}
            >
              {next.code}
            </Text>
            {next.description ? (
              <Text
                style={{
                  fontSize: s(14),
                  lineHeight: 1.25,
                  fontWeight: 600,
                  maxLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {timesSign(next.description)}
              </Text>
            ) : null}
          </View>

          <View style={{ gap: s(2) }}>
            <View style={{ flexDirection: "row", gap: s(8) }}>
              <Field s={s} zoom={zoom} label="Item" mono width={(INSIDE - 8) / 2}>
                {item}
              </Field>
              <Field s={s} zoom={zoom} label="Due" width={(INSIDE - 8) / 2}>
                {formatDate(sheet.dueOn)}
              </Field>
            </View>
            <Field s={s} zoom={zoom} label="Customer" width={INSIDE}>
              {sheet.customerName ?? "Stock job"}
            </Field>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: s(8) }}>
              <Field s={s} zoom={zoom} label="Customer PO" width={(INSIDE - 8) / 2}>
                {sheet.customerPo || "—"}
              </Field>
              <View style={{ flexGrow: 1, alignItems: "flex-end", paddingBottom: s(2) }}>
                <Flags s={s} flags={flags} size={13} />
              </View>
            </View>
          </View>

          <View
            style={{
              marginTop: "auto",
              flexDirection: "row",
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: frame(GAP),
              borderTopWidth: s(2),
              borderTopColor: INK,
              paddingTop: s(3),
            }}
          >
            <View style={{ width: frame(besideBarcode) }}>
              <Caption s={s}>Quantity on pallet</Caption>
              {quantityText === null ? (
                // The last pallet's count, written in by hand.
                <View
                  style={{
                    height: frame(BARCODE.height) - s(14),
                    borderBottomWidth: s(2),
                    borderBottomColor: INK,
                  }}
                />
              ) : (
                <Text style={{ fontSize: frame(quantitySize), lineHeight: 1.1, fontWeight: 800 }}>
                  {quantityText}
                </Text>
              )}
            </View>
            {/* The job sheet's code: a tablet's scanner opens the job from it. */}
            <PdfBarcode value={job} width={frame(BARCODE.width)} height={frame(BARCODE.height)} />
          </View>
        </View>
      </View>
    </View>
  );
}

/** The band of black and white stripes at 135°, 14 px each, with its words on white. */
function Stripes({ s }: { readonly s: Scale }) {
  const w = LABEL.width - 2 * BORDER;
  // Slimmer than the web tag's 0.55 in: the room below the fold goes to the next machine.
  const h = 0.36 * 96;
  const period = 28;
  // A 135° gradient's stripes run from bottom left to top right, 14 px wide across them.
  const along = period * Math.SQRT2;
  const n = Math.ceil((w + h) / along) + 2;
  return (
    <View style={{ height: s(h), alignItems: "center", justifyContent: "center" }}>
      <Svg
        width={s(w)}
        height={s(h)}
        viewBox={`0 0 ${w} ${h}`}
        style={{ position: "absolute", top: 0, left: 0 }}
      >
        <Defs>
          <ClipPath id="stripes">
            <Rect x={0} y={0} width={w} height={h} />
          </ClipPath>
        </Defs>
        <Rect x={0} y={0} width={w} height={h} fill={PAPER} />
        <G clipPath="url(#stripes)">
          {Array.from({ length: n }, (_, i) => {
            const x = -h + i * along;
            const half = along / 2;
            return (
              <Polygon
                key={i}
                points={`${x},${h} ${x + half},${h} ${x + half + h},0 ${x + h},0`}
                fill={INK}
              />
            );
          })}
        </G>
      </Svg>
      <Text
        style={{
          backgroundColor: PAPER,
          paddingHorizontal: s(8),
          paddingVertical: s(2),
          fontSize: s(13),
          fontWeight: 800,
          letterSpacing: s(13 * 0.08),
          textTransform: "uppercase",
        }}
      >
        Work in process · not for shipping
      </Text>
    </View>
  );
}

function Caption({ s, children }: { readonly s: Scale; readonly children: ReactNode }) {
  return (
    <Text
      style={{
        fontSize: s(11),
        fontWeight: 700,
        letterSpacing: s(11 * 0.06),
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  );
}

function Field({
  s,
  zoom,
  label,
  mono = false,
  width,
  children,
}: {
  readonly s: Scale;
  readonly zoom: number;
  readonly label: string;
  readonly mono?: boolean;
  /** Its width, CSS pixels before scaling. */
  readonly width: number;
  readonly children: string | number | null | undefined;
}) {
  return (
    <View style={{ width: s(width / zoom) }}>
      <Text
        style={{
          fontSize: s(10),
          fontWeight: 700,
          letterSpacing: s(10 * 0.06),
          textTransform: "uppercase",
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          fontSize: s(16),
          lineHeight: 1.15,
          fontWeight: 800,
          maxLines: 1,
          ...(mono ? { fontFamily: MONO } : {}),
        }}
      >
        {truncateTo(children, width / zoom, 16, 800, mono)}
      </Text>
    </View>
  );
}
