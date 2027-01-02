import { ClipPath, Defs, G, Polygon, Rect, Svg, Text, View } from "@react-pdf/renderer";
import type { ItemFlag, JobSheet } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { PdfBarcode } from "@/components/pdf/kit/barcode";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import { fromPlace, nextPlace } from "@/components/production/production-tag-run";
import { formatDate, formatInteger } from "@/lib/format";
import { Flags } from "./flags";
import { Caption, FoldedLabel, frame, heavy, LABEL, LabelPage } from "./label-fold";
import { measure, timesSign, truncateTo } from "./metrics";
import { INK, LABEL_PRINT_SCALE, MONO, PAPER, type Scale, scaleOf } from "./theme";

/**
 * Production tags (work in process) as a PDF, one a letter page. Read from a forklift: the next
 * machine is as big as the room below the fold allows (fit.tsx, `fitProductionTags`), the
 * quantity and job number as big as their width allows. The barcode is never scaled down.
 */

const BORDER = 6;
const PAD_X = 0.16 * 96;
const INSIDE = LABEL.width - 2 * BORDER - 2 * PAD_X;
const BARCODE = { width: 1.6 * 96, height: 0.6 * 96 };
const GAP = 12;
const BESIDE_BARCODE = INSIDE - BARCODE.width - GAP;

/** The most the next machine, the quantity and the job number are set, CSS pixels. */
const TAG_MAX = { next: 96, quantity: 80, job: 52 } as const;
export const NEXT_MIN = 40;

/** How a tag is fitted: the next machine's size (CSS px) and the scale of the smaller writing. */
export interface TagFit {
  readonly next?: number;
  readonly zoom?: number;
}

const mono = (text: string) => Math.max(text.length * 0.6, 0.6);

export const nextWidest = (code: string) =>
  Math.floor(Math.min(TAG_MAX.next, (INSIDE - 16) / mono(code)));

export const widestOf = (quantities: ReadonlyArray<number | null>) =>
  quantities.reduce<number | null>((m, q) => (q === null ? m : Math.max(m ?? 0, q)), null);

export function ProductionTagsPdf({
  sheet,
  flags,
  quantities,
  seq,
  fits,
  onLayout,
}: {
  readonly sheet: JobSheet;
  readonly flags: ReadonlyArray<ItemFlag>;
  readonly quantities: ReadonlyArray<number | null>;
  readonly seq: number | null;
  readonly fits: ReadonlyArray<TagFit>;
  readonly onLayout?: OnLayout | undefined;
}) {
  return (
    <PdfDocument title={`Production tags ${sheet.woNo}`} onLayout={onLayout}>
      {quantities.map((quantity, i) => (
        <LabelPage key={i}>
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
        </LabelPage>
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
  readonly widest: number | null;
  readonly seq: number | null;
  readonly fit?: TagFit | undefined;
  readonly probe?: boolean;
}) {
  const zoom = fit?.zoom ?? 1;
  const s = scaleOf(LABEL_PRINT_SCALE * zoom);
  const next = nextPlace(sheet, seq);
  const from = fromPlace(sheet, seq);
  const item = sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : sheet.partNo;
  const job = String(sheet.woNo);

  // The big three are not scaled with the rest. The next machine is never wider than its block,
  // the job number as wide as the pallet count leaves, the quantity as the barcode does.
  const widestNext = nextWidest(next.code);
  const nextSize = Math.min(fit?.next ?? widestNext, widestNext);
  const pallet =
    (measure(String(index), 36, 800) + measure(" of ", 20, 700) + measure(String(count), 36, 800)) *
    zoom;
  const jobSize = Math.floor(Math.min(TAG_MAX.job, (INSIDE - pallet - GAP) / mono(job)));

  const quantitySize = Math.floor(
    Math.min(TAG_MAX.quantity, BESIDE_BARCODE / heavy(formatInteger(widest ?? 0))),
  );

  return (
    <FoldedLabel s={s} color={INK} probe={probe}>
      <View style={{ flexGrow: 1, borderWidth: frame(BORDER), borderColor: INK }}>
        <Stripes />
        <View
          style={{
            flexGrow: 1,
            gap: s(5),
            paddingHorizontal: frame(PAD_X),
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
            <Caption s={s}>
              Next
              {from && <Text style={{ fontWeight: 600, color: "#cccccc" }}> · from {from}</Text>}
            </Caption>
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
            <View style={{ width: frame(BESIDE_BARCODE) }}>
              <Caption s={s}>Quantity on pallet</Caption>
              {quantity === null ? (
                <View
                  style={{
                    height: frame(BARCODE.height) - s(14),
                    borderBottomWidth: s(2),
                    borderBottomColor: INK,
                  }}
                />
              ) : (
                <Text style={{ fontSize: frame(quantitySize), lineHeight: 1.1, fontWeight: 800 }}>
                  {formatInteger(quantity)}
                </Text>
              )}
            </View>
            {/* The job sheet's code: a tablet's scanner opens the job from it. */}
            <PdfBarcode value={job} width={frame(BARCODE.width)} height={frame(BARCODE.height)} />
          </View>
        </View>
      </View>
    </FoldedLabel>
  );
}

/** The band of black and white stripes at 135°, 14 px each, with its words on white. */
function Stripes() {
  const w = LABEL.width - 2 * BORDER;
  // Slimmer than the web tag's 0.55 in: the room below the fold goes to the next machine.
  const h = 0.36 * 96;
  // From bottom left to top right, 14 px wide across them.
  const along = 28 * Math.SQRT2;
  const n = Math.ceil((w + h) / along) + 2;
  return (
    <View style={{ height: frame(h), alignItems: "center", justifyContent: "center" }}>
      <Svg
        width={frame(w)}
        height={frame(h)}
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
          paddingHorizontal: frame(8),
          paddingVertical: frame(2),
          fontSize: frame(13),
          fontWeight: 800,
          letterSpacing: frame(13 * 0.08),
          textTransform: "uppercase",
        }}
      >
        Work in process · not for shipping
      </Text>
    </View>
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
