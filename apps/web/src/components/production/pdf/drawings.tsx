import {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  Path,
  Text as PdfText,
  Polygon,
  Rect,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import type { DocketType, JobSheet } from "@rl-one/domain";
import type { ReactNode } from "react";
import type { FluteDirection } from "@/components/production/die-on-sheet";
import {
  DIM_SMALL,
  DIM_TEXT,
  type Figure,
  docketFigures as figuresOf,
  KRAFT_BLANK,
  type LabelProps,
  type MissingFigure,
  type Pen,
} from "@/components/production/docket-figures";
import type { LaminatedInner } from "@/components/production/laminate-inner";
import { inchText, toMm } from "@/lib/units";
import { measure } from "./metrics";
import { INK, PAPER, SANS, type Scale } from "./theme";

/**
 * The job sheet's drawings (docket-figures.tsx) as PDF vectors. A PDF cannot size an SVG to the
 * room it is given, so `DrawingsRow` works it out.
 *
 * What react-pdf's SVG lacks, done another way:
 * - `<pattern>` (the flute hatching): lines drawn inside a clip path of the shape.
 * - `paint-order: stroke` (the halo behind labels): a paper rectangle as wide as the text.
 * - `dominant-baseline`: the baseline moved down by a third of the type size.
 */

const middle = (y: number, size: number) => y + size * 0.35;

/** Something drawn about (x, y), reading up the drawing when it is `turned`. */
const upright = (drawn: ReactNode, x: number, y: number, turned = false) =>
  turned ? <G transform={`rotate(-90 ${x} ${y})`}>{drawn}</G> : drawn;

const leftOf = (x: number, width: number, anchor: "start" | "middle" | "end") =>
  anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;

/** A paper rectangle behind a label, the halo the browser draws with a paper stroke. */
function Halo({
  left,
  y,
  width,
  size,
}: {
  readonly left: number;
  readonly y: number;
  readonly width: number;
  readonly size: number;
}) {
  return (
    <Rect x={left - 1.5} y={y - size * 0.62} width={width + 3} height={size * 1.24} fill={PAPER} />
  );
}

function Label({
  x,
  y,
  size,
  weight = 400,
  letterSpacing = 0,
  anchor = "middle",
  baseline,
  halo = false,
  rotate,
  fillOpacity,
  children,
}: LabelProps) {
  const at = baseline === "alphabetic" ? y : middle(y, size);
  const width = halo ? measure(children, size, weight, letterSpacing) : 0;
  return upright(
    <>
      {halo && (
        <Halo left={leftOf(x, width, anchor)} y={at - size * 0.35} width={width} size={size} />
      )}
      <Text
        x={x}
        y={at}
        textAnchor={anchor}
        fill={INK}
        {...(fillOpacity === undefined ? {} : { fillOpacity })}
        style={{ fontFamily: SANS, fontSize: size, fontWeight: weight, letterSpacing }}
      >
        {children}
      </Text>
    </>,
    x,
    y,
    rotate,
  );
}

const PDF_PEN: Pen = {
  ink: INK,
  Rect,
  Line,
  Path,
  Circle,
  Polygon,
  Label,
  Dim: ({ x, y, size, anchor = "middle", rotate, small, inchesOnly, mm: given }) => {
    const fontSize = small ? DIM_SMALL : DIM_TEXT;
    const inches = inchText(size);
    const mm = inchesOnly ? "" : String(given ?? toMm(size));
    // Laid out by hand: react-pdf drops the space that starts a second tspan and anchors the
    // pair as if it were the first alone.
    const mmSize = fontSize * 0.85;
    const mmAt = measure(inches, fontSize, 600) + (mm ? measure(" ", mmSize) : 0);
    const width = mmAt + (mm ? measure(mm, mmSize) : 0);
    const left = leftOf(x, width, anchor);
    return upright(
      <>
        <Halo left={left} y={y} width={width} size={fontSize} />
        <Label x={left} y={y} size={fontSize} weight={600} anchor="start">
          {inches}
        </Label>
        {mm && (
          <Text
            x={left + mmAt}
            y={middle(y, fontSize)}
            textAnchor="start"
            fill={INK}
            style={{ fontFamily: SANS, fontSize: mmSize, fontWeight: 400 }}
          >
            {mm}
          </Text>
        )}
      </>,
      x,
      y,
      rotate,
    );
  },
  // Lines every 4.5 units from the drawing's origin, as the browser's pattern lays them.
  Board: ({ id, direction, tint, extent, shapes, strokeWidth }) => {
    const gap = 4.5;
    const vertical = direction === "vertical";
    const lines = Math.ceil((vertical ? extent.width : extent.height) / gap) + 1;
    const draw = (paint: { fill?: string; stroke?: string; strokeWidth?: number }) =>
      shapes.map((s) =>
        typeof s === "string" ? (
          <Polygon key={s} points={s} {...paint} />
        ) : (
          <Rect key={`${s.x},${s.y}`} x={s.x} y={s.y} width={s.w} height={s.h} {...paint} />
        ),
      );
    return (
      <>
        <Defs>
          <ClipPath id={id}>{draw({})}</ClipPath>
        </Defs>
        <G clipPath={`url(#${id})`}>
          <Rect x={0} y={0} width={extent.width} height={extent.height} fill={tint.blank} />
          {Array.from({ length: lines }, (_, i) => {
            const at = gap / 2 + i * gap;
            return (
              <Line
                key={i}
                x1={vertical ? at : 0}
                x2={vertical ? at : extent.width}
                y1={vertical ? 0 : at}
                y2={vertical ? extent.height : at}
                stroke={tint.fluteLine}
                strokeWidth={0.6}
                strokeOpacity={0.7}
              />
            );
          })}
        </G>
        {draw({ fill: "none", stroke: INK, strokeWidth })}
      </>
    );
  },
  boardFill: (_, tint) => tint.blank,
  SleeveHatch: ({ id, box: { x, y, w, h } }) => {
    const step = 7 * Math.SQRT2;
    return (
      <>
        <Defs>
          <ClipPath id={id}>
            <Rect x={x} y={y} width={w} height={h} />
          </ClipPath>
        </Defs>
        <G clipPath={`url(#${id})`}>
          {Array.from({ length: Math.ceil((w + h) / step) + 1 }, (_, i) => {
            const at = x - h + i * step;
            return (
              <Line
                key={i}
                x1={at}
                y1={y + h}
                x2={at + h}
                y2={y}
                stroke={INK}
                strokeWidth={1.4}
                strokeOpacity={0.75}
              />
            );
          })}
        </G>
      </>
    );
  },
};

const missingFigure = ({ key, missing }: MissingFigure): Figure => {
  const width = Math.max(measure(missing.text, 19, 800), measure(missing.note, DIM_TEXT, 500)) + 48;
  const height = 130;
  return {
    key,
    // It says it already.
    caption: "",
    width,
    height,
    draw: () => (
      <>
        <Rect
          x={3}
          y={3}
          width={width - 6}
          height={height - 6}
          rx={8}
          fill="none"
          stroke={INK}
          strokeWidth={2}
          strokeDasharray="8 5"
        />
        <Label x={width / 2} y={height / 2 - 13} size={19} weight={800}>
          {missing.text}
        </Label>
        <Label x={width / 2} y={height / 2 + 15} size={DIM_TEXT} weight={500}>
          {missing.note}
        </Label>
      </>
    ),
  };
};

export const docketFigures = (
  sheet: JobSheet,
  docket: DocketType,
  seeCad: boolean,
  inner: LaminatedInner | null,
): ReadonlyArray<Figure> =>
  figuresOf(sheet, docket, seeCad, inner).map((f) => ("missing" in f ? missingFigure(f) : f));

/** The arrow in the flute-direction key, pointing along the flutes. */
function FluteKey({ direction, s }: { readonly direction: FluteDirection; readonly s: Scale }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: s(2),
        borderWidth: s(1),
        borderColor: "#d6cfc4",
        borderRadius: s(2),
        paddingHorizontal: s(4),
      }}
    >
      <Svg width={s(10)} height={s(10)} viewBox="0 0 10 10">
        <Path
          d="M5 0.3 L8.6 4 H6.2 V6 H8.6 L5 9.7 L1.4 6 H3.8 V4 H1.4 Z"
          fill={INK}
          {...(direction === "horizontal" ? { transform: "rotate(90 5 5)" } : {})}
        />
      </Svg>
      <PdfText>Flute direction</PdfText>
    </View>
  );
}

function SleeveKey({ s }: { readonly s: Scale }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: s(4) }}>
      <Svg width={s(14)} height={s(10)} viewBox="0 0 14 10">
        <Defs>
          <ClipPath id="sleeve-key">
            <Rect x={0.5} y={0.5} width={13} height={9} />
          </ClipPath>
        </Defs>
        <Rect
          x={0.5}
          y={0.5}
          width={13}
          height={9}
          fill={KRAFT_BLANK}
          stroke={INK}
          strokeWidth={0.8}
        />
        <G clipPath="url(#sleeve-key)">
          {[-4, 1, 6, 11].map((x) => (
            <Line key={x} x1={x} y1={9.5} x2={x + 9} y2={0.5} stroke={INK} strokeWidth={1} />
          ))}
        </G>
      </Svg>
      <PdfText>Inner sleeve on the back</PdfText>
    </View>
  );
}

/** The gap between drawings (`gap-5`) and the white panel's padding (`p-1`), CSS pixels. */
const FIGURE_GAP = 20;
const PANEL_PAD = 4;

/** Bottoms lined up, each drawing's share of the row in proportion to its shape (`flex: w/h 1 0`). */
export function DrawingsRow({
  figures,
  width,
  maxHeight,
  idPrefix,
  s,
  children,
}: {
  readonly figures: ReadonlyArray<Figure>;
  readonly width: number;
  readonly maxHeight: number;
  readonly idPrefix: string;
  readonly s: Scale;
  readonly children?: ReactNode;
}) {
  const inner = width - 2 * PANEL_PAD;
  const room =
    inner - FIGURE_GAP * Math.max(0, figures.length - 1) - (children ? 420 + FIGURE_GAP : 0);
  const aspects = figures.map((f) => f.width / f.height);
  const total = aspects.reduce((a, b) => a + b, 0) || 1;
  const height = Math.min(maxHeight, room / total);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: s(FIGURE_GAP),
        padding: s(PANEL_PAD),
        backgroundColor: PAPER,
        borderRadius: s(6),
      }}
    >
      {figures.map((f, i) => {
        const boxWidth = (room * (aspects[i] ?? 0)) / total;
        return (
          <View key={f.key} style={{ width: s(boxWidth), alignItems: "center" }}>
            <Svg
              width={s(height * (aspects[i] ?? 1))}
              height={s(height)}
              viewBox={`0 0 ${f.width} ${f.height}`}
            >
              {f.draw(PDF_PEN, `${idPrefix}-${f.key}`)}
            </Svg>
            <View
              style={{
                marginTop: s(2),
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "center",
                alignItems: "center",
                columnGap: s(6),
                fontSize: s(10),
                lineHeight: 1.5,
                color: INK,
              }}
            >
              {!f.flute && <PdfText>{f.caption}</PdfText>}
              {f.legend === "sleeve" && <SleeveKey s={s} />}
              {f.legend === "mirrored" && <PdfText style={{ fontWeight: 600 }}>Mirrored</PdfText>}
              {f.flute && <FluteKey direction={f.flute} s={s} />}
            </View>
          </View>
        );
      })}
      {children}
    </View>
  );
}
