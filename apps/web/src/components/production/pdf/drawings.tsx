import {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  Path,
  Text as PdfText,
  Polygon,
  Polyline,
  Rect,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import type { DocketType, InnerSleeveGeometry, JobSheet } from "@rl-one/domain";
import { Fragment, type ReactNode } from "react";
import {
  DIE_SHEET_TEXT,
  type DieSheetDrawing,
  dieOnSheet,
  dieSheetDrawing,
  type FluteDirection,
  hasDieSheet,
  KEY_TEXT,
  LONG_SHADE,
  partitionFlute,
  partitionSheetDrawings,
  pieceLabel,
  stackDrawings,
} from "@/components/production/die-on-sheet";
import { boardLiner, isChipboard, isKit, productShape } from "@/components/production/docket-facts";
import type { LaminatedInner } from "@/components/production/laminate-inner";
import {
  type PartitionPiece,
  partitionPieces,
  spaceLabelWidth,
  spaceMm,
} from "@/components/production/partition-pieces";
import {
  flapsOf,
  isHalfSlotted,
  MISSING,
  missingDrawing,
  plainBlankNote,
  scoreLines,
  sheetSplit,
  slottedCaption,
  slottedGeometry,
  slottedOutline,
  usableParts,
} from "@/components/production/slotted-geometry";
import { trayFolds } from "@/components/production/tray-folds";
import { inchText, toMm } from "@/lib/units";
import { measure, type Weight } from "./metrics";
import { INK, PAPER, SANS, type Scale } from "./theme";

/**
 * The job sheet's drawings as PDF vectors: the same drawings, from the same sizes and scores,
 * as components/production/docket-drawings.tsx draws in the browser, in the same drawing
 * units, so the two read alike. Each drawing is described first (`FigureSpec`: its size in
 * drawing units and what to draw) and laid out after, because a PDF cannot size an SVG to
 * the room it is given: `DrawingsRow` works out the room and draws each one to fit.
 *
 * What react-pdf's SVG lacks, done another way:
 * - `<pattern>` (the flute hatching): lines drawn inside a clip path of the shape.
 * - `paint-order: stroke` (the paper halo behind labels): a paper rectangle behind the text,
 *   sized from the text's estimated width.
 * - `dominant-baseline`: the baseline moved down by a third of the type size.
 *
 * On paper every line and word prints black (`JOB_SHEET_PRINT_CSS`), so ink and muted text
 * are both black here; the board tints stay.
 */

/** Kraft board on white; text and lines in black, as the docket prints. */
const FACE_TOP = "#f2e6d2";
const FACE_LEFT = "#e2caa4";
const FACE_RIGHT = "#cfae80";
const FACE_INSIDE = "#d9bd92";
const BLANK_FILL = "#f6eddf";
const FLUTE_LINE = "#dcc7a6";
const MUTED = INK;

export interface BoardTint {
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly inside: string;
  readonly blank: string;
  readonly fluteLine: string;
}
const KRAFT_TINT: BoardTint = {
  top: FACE_TOP,
  left: FACE_LEFT,
  right: FACE_RIGHT,
  inside: FACE_INSIDE,
  blank: BLANK_FILL,
  fluteLine: FLUTE_LINE,
};
const WHITE_TINT: BoardTint = {
  top: "#ffffff",
  left: "#ececec",
  right: "#d6d6d6",
  inside: FACE_INSIDE,
  blank: "#ffffff",
  fluteLine: "#d4d4d4",
};

const tintOf = (board: { readonly grade: string } | null): BoardTint => {
  const liner = boardLiner(board);
  return liner === null || liner === "kraft" ? KRAFT_TINT : WHITE_TINT;
};

/** One drawing: its size in drawing units, its caption, and what to draw (`id` keeps clip ids apart). */
export interface FigureSpec {
  readonly key: string;
  readonly caption: string;
  readonly width: number;
  readonly height: number;
  readonly flute?: FluteDirection | undefined;
  readonly legend?: "sleeve" | "mirrored" | undefined;
  readonly body: (id: string) => ReactNode;
}

// ---------------------------------------------------------------------------------------
// Placing a flat drawing (the same as docket-drawings.tsx's `plan`, which it does not export)

interface Plan {
  readonly width: number;
  readonly height: number;
  readonly k: number;
  readonly x0: number;
  readonly y0: number;
}

const plan = (
  w: number,
  h: number,
  pad: { left: number; right: number; top: number; bottom: number },
  maxW = 460,
  maxH = 170,
): Plan => {
  const k = Math.min(maxW / Math.max(w, 1), maxH / Math.max(h, 1));
  const extra = Math.max(0, 70 - h * k) / 2;
  return {
    width: w * k + pad.left + pad.right,
    height: h * k + pad.top + pad.bottom + 2 * extra,
    k,
    x0: pad.left,
    y0: pad.top + extra,
  };
};

// ---------------------------------------------------------------------------------------
// Text

const DIM_TEXT = 14;
const DIM_SMALL = 12;

/** dominant-baseline "middle": the baseline a third of the type size below the middle. */
const middle = (y: number, size: number) => y + size * 0.35;

/** A paper rectangle behind a label, the halo the browser draws with a paper stroke. */
function Halo({
  x,
  y,
  width,
  size,
  anchor,
}: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly size: number;
  readonly anchor: "start" | "middle" | "end";
}) {
  const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  return (
    <Rect x={left - 1.5} y={y - size * 0.62} width={width + 3} height={size * 1.24} fill={PAPER} />
  );
}

/** A plain label, centred on (x, y) unless anchored otherwise, with a halo when asked. */
function Label({
  x,
  y,
  size,
  weight = 400,
  anchor = "middle",
  halo = false,
  letterSpacing = 0,
  fillOpacity,
  children,
}: {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly weight?: Weight;
  readonly anchor?: "start" | "middle" | "end";
  readonly halo?: boolean;
  readonly letterSpacing?: number;
  readonly fillOpacity?: number;
  readonly children: string;
}) {
  return (
    <G>
      {halo && (
        <Halo
          x={x}
          y={y}
          width={measure(children, size, weight, letterSpacing)}
          size={size}
          anchor={anchor}
        />
      )}
      <Text
        x={x}
        y={middle(y, size)}
        textAnchor={anchor}
        fill={INK}
        {...(fillOpacity === undefined ? {} : { fillOpacity })}
        style={{ fontFamily: SANS, fontSize: size, fontWeight: weight, letterSpacing }}
      >
        {children}
      </Text>
    </G>
  );
}

/** "19.125" with " 486" (mm) after it, centred on (x, y); `inchesOnly` leaves the mm off. */
function Dim({
  x,
  y,
  size,
  anchor = "middle",
  rotate,
  small,
  inchesOnly,
  mm: given,
}: {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly anchor?: "start" | "middle" | "end";
  readonly rotate?: boolean;
  readonly small?: boolean;
  readonly inchesOnly?: boolean | undefined;
  /** The millimetres, when the size was given in them. */
  readonly mm?: number | undefined;
}) {
  const fs = small ? DIM_SMALL : DIM_TEXT;
  const inches = inchText(size);
  const mm = inchesOnly ? "" : String(given ?? toMm(size));
  // Laid out by hand: react-pdf drops the space that starts a second tspan and anchors the
  // pair as if it were the first alone.
  const mmSize = fs * 0.85;
  const inchW = measure(inches, fs, 600);
  const gap = mm ? measure(" ", mmSize) : 0;
  const width = inchW + gap + (mm ? measure(mm, mmSize) : 0);
  const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  const label = (
    <G>
      <Halo x={left} y={y} width={width} size={fs} anchor="start" />
      <Text
        x={left}
        y={middle(y, fs)}
        textAnchor="start"
        fill={INK}
        style={{ fontFamily: SANS, fontSize: fs, fontWeight: 600 }}
      >
        {inches}
      </Text>
      {mm && (
        <Text
          x={left + inchW + gap}
          y={middle(y, fs)}
          textAnchor="start"
          fill={MUTED}
          style={{ fontFamily: SANS, fontSize: mmSize, fontWeight: 400 }}
        >
          {mm}
        </Text>
      )}
    </G>
  );
  return rotate ? <G transform={`rotate(-90 ${x} ${y})`}>{label}</G> : label;
}

// ---------------------------------------------------------------------------------------
// Board fills

/**
 * A board fill hatched along the flutes, clipped to `shapes`: lines every 4.5 units from the
 * drawing's origin, as the browser's `userSpaceOnUse` pattern lays them.
 */
function FluteFill({
  id,
  direction,
  tint,
  box,
  shapes,
}: {
  readonly id: string;
  readonly direction: FluteDirection;
  readonly tint: BoardTint;
  /** The drawing's size, to run the lines across. */
  readonly box: { readonly width: number; readonly height: number };
  readonly shapes: ReactNode;
}) {
  const gap = 4.5;
  const vertical = direction === "vertical";
  const n = Math.ceil((vertical ? box.width : box.height) / gap) + 1;
  return (
    <>
      <Defs>
        <ClipPath id={id}>{shapes}</ClipPath>
      </Defs>
      <G clipPath={`url(#${id})`}>
        <Rect x={0} y={0} width={box.width} height={box.height} fill={tint.blank} />
        {Array.from({ length: n }, (_, i) => {
          const at = gap / 2 + i * gap;
          return vertical ? (
            <Line
              key={i}
              x1={at}
              x2={at}
              y1={0}
              y2={box.height}
              stroke={tint.fluteLine}
              strokeWidth={0.6}
              strokeOpacity={0.7}
            />
          ) : (
            <Line
              key={i}
              x1={0}
              x2={box.width}
              y1={at}
              y2={at}
              stroke={tint.fluteLine}
              strokeWidth={0.6}
              strokeOpacity={0.7}
            />
          );
        })}
      </G>
    </>
  );
}

const scoreStyle = { stroke: INK, strokeWidth: 0.9, strokeDasharray: "4 3" } as const;
const cutStyle = { stroke: INK, strokeWidth: 1.4 } as const;

/** Overall size labels under and left of a flat shape. */
function OverallDims({
  p,
  w,
  h,
  inchesOnly,
  mm,
}: {
  readonly p: Plan;
  readonly w: number;
  readonly h: number;
  readonly inchesOnly?: boolean;
  readonly mm?: { readonly w: number; readonly h: number };
}) {
  return (
    <>
      <Dim
        x={p.x0 + (w * p.k) / 2}
        y={p.y0 + h * p.k + 16}
        size={w}
        inchesOnly={inchesOnly}
        mm={mm?.w}
      />
      <Dim
        x={p.x0 - 15}
        y={p.y0 + (h * p.k) / 2}
        size={h}
        rotate
        inchesOnly={inchesOnly}
        mm={mm?.h}
      />
    </>
  );
}

/** Labels for the parts along one side, skipping parts too narrow to label. */
function PartLabels({
  p,
  parts,
  side,
  along,
  mm,
}: {
  readonly p: Plan;
  readonly parts: ReadonlyArray<number>;
  readonly side: "top" | "right";
  readonly along: number;
  /** Each part's millimetres, when they are equal parts of a size given in them. */
  readonly mm?: number;
}) {
  let at = 0;
  return (
    <>
      {parts.map((part, i) => {
        const mid = at + part / 2;
        at += part;
        const room = part * p.k;
        if (side === "top") {
          if (room < 48) return null;
          return (
            <Dim
              key={i}
              x={p.x0 + mid * p.k}
              y={p.y0 - 11}
              size={part}
              small={room < 84}
              mm={mm}
              inchesOnly={mm !== undefined && spaceLabelWidth(part, mm) > room}
            />
          );
        }
        if (room < 14) return null;
        return (
          <Dim
            key={i}
            x={p.x0 + along * p.k + 6}
            y={p.y0 + mid * p.k}
            size={part}
            anchor="start"
            small
          />
        );
      })}
    </>
  );
}

/** PRINTED across a printed job's flat drawing, as big as fits (x, y, w × h); half-tone ink. */
function PrintedMark({
  sheet,
  x,
  y,
  w,
  h,
}: {
  readonly sheet: JobSheet;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}) {
  if (!sheet.printed) return null;
  const size = Math.min(h * 0.62, w / 4.8);
  return (
    <Label
      x={x + w / 2}
      y={y + h / 2}
      size={size}
      weight={800}
      letterSpacing={size * 0.12}
      fillOpacity={0.5}
    >
      PRINTED
    </Label>
  );
}

const points = (pts: ReadonlyArray<readonly [number, number]>) =>
  pts.map(([x, y]) => `${x},${y}`).join(" ");

// ---------------------------------------------------------------------------------------
// The product in three dimensions

const COS30 = Math.cos(Math.PI / 6);

/** A closed box, or an open one: a tray, or a half-slotted box with no top flaps. */
const productSketch = (sheet: JobSheet, tray: boolean, tint: BoardTint): FigureSpec => {
  const open = tray || isHalfSlotted(sheet);
  const max = Math.max(sheet.length16ths, sheet.width16ths, sheet.depth16ths, 1);
  const L = Math.max(sheet.length16ths, max * 0.2);
  const W = Math.max(sheet.width16ths, max * 0.2);
  const D = Math.max(sheet.depth16ths, max * 0.2);
  const project = (x: number, y: number, z: number) => [(x - y) * COS30, (x + y) * 0.5 - z];
  const corners = [
    project(0, 0, 0),
    project(L, 0, 0),
    project(0, W, 0),
    project(L, W, 0),
    project(0, 0, D),
    project(L, 0, D),
    project(0, W, D),
    project(L, W, D),
  ];
  const xs = corners.map((c) => c[0] ?? 0);
  const ys = corners.map((c) => c[1] ?? 0);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const drawW = 150;
  const scale = drawW / spanX;
  const pad = { left: 96, right: 64, top: 8, bottom: 30 };
  const width = drawW + pad.left + pad.right;
  const height = spanY * scale + pad.top + pad.bottom;
  const pt = (x: number, y: number, z: number) => {
    const [px = 0, py = 0] = project(x, y, z);
    return [(px - minX) * scale + pad.left, (py - minY) * scale + pad.top] as const;
  };
  const poly = (pts: ReadonlyArray<readonly [number, number, number]>) =>
    points(pts.map(([x, y, z]) => pt(x, y, z)));
  const face = (pts: ReadonlyArray<readonly [number, number, number]>, fill: string) => (
    <Polygon points={poly(pts)} fill={fill} stroke={INK} strokeWidth={1.2} strokeLinejoin="round" />
  );
  const frontLeft = pt(0, W, 0);
  const front = pt(L, W, 0);
  const frontRight = pt(L, 0, 0);
  const topLeft = pt(0, W, D);
  const product = tray ? "Finished tray" : open ? "Finished box, open top" : "Finished box";
  return {
    key: "product",
    caption: sheet.printed ? `${product} · printed` : product,
    width,
    height,
    body: () => (
      <>
        {open ? (
          <>
            {face(
              [
                [0, 0, 0],
                [0, W, 0],
                [0, W, D],
                [0, 0, D],
              ],
              tint.inside,
            )}
            {face(
              [
                [0, 0, 0],
                [L, 0, 0],
                [L, 0, D],
                [0, 0, D],
              ],
              tint.left,
            )}
            {face(
              [
                [0, 0, 0],
                [L, 0, 0],
                [L, W, 0],
                [0, W, 0],
              ],
              tint.top,
            )}
          </>
        ) : (
          <>
            {face(
              [
                [0, 0, D],
                [L, 0, D],
                [L, W, D],
                [0, W, D],
              ],
              tint.top,
            )}
            <Polyline
              points={poly([
                [0, W / 2, D],
                [L, W / 2, D],
              ])}
              stroke={INK}
              strokeWidth={1}
              fill="none"
            />
          </>
        )}
        {face(
          [
            [0, W, 0],
            [L, W, 0],
            [L, W, D],
            [0, W, D],
          ],
          tint.left,
        )}
        {face(
          [
            [L, 0, 0],
            [L, W, 0],
            [L, W, D],
            [L, 0, D],
          ],
          tint.right,
        )}
        <Dim
          x={(frontLeft[0] + front[0]) / 2 - 14}
          y={(frontLeft[1] + front[1]) / 2 + 18}
          size={sheet.length16ths}
        />
        <Dim
          x={(front[0] + frontRight[0]) / 2 + 14}
          y={(front[1] + frontRight[1]) / 2 + 18}
          size={sheet.width16ths}
        />
        <Dim
          x={frontLeft[0] - 6}
          y={(frontLeft[1] + topLeft[1]) / 2}
          size={sheet.depth16ths}
          anchor="end"
        />
      </>
    ),
  };
};

const seeCad = (open: boolean): FigureSpec => {
  const width = 240;
  const height = 150;
  return {
    key: "product",
    caption: open ? "Finished tray: see the CAD" : "Finished box: see the CAD",
    width,
    height,
    body: () => (
      <>
        <Rect
          x={6}
          y={6}
          width={width - 12}
          height={height - 12}
          rx={8}
          fill="none"
          stroke={INK}
          strokeWidth={3}
        />
        <Label x={width / 2} y={height / 2} size={44} weight={800} letterSpacing={2}>
          SEE CAD
        </Label>
      </>
    ),
  };
};

// ---------------------------------------------------------------------------------------
// Flat drawings

const slottedBlank = (sheet: JobSheet, sleeve: boolean, tint: BoardTint): FigureSpec => {
  const geo = slottedGeometry(sheet);
  if (!geo) return plainBlank(sheet, tint);
  const { blankLength: bl, blankWidth: bw, glue: g, bodyFrom: m1, bodyTo: m2 } = geo;
  const p = plan(bl, bw, { left: 32, right: 92, top: 24, bottom: 28 });
  // Drawn turned half a turn, printed side still up, so the glue flap is on the right.
  const X = (v: number) => p.x0 + (bl - v) * p.k;
  const Y = (v: number) => p.y0 + (bw - v) * p.k;
  const outlinePts = points(slottedOutline(geo).map(([x, y]) => [X(x), Y(y)] as const));
  const slot = Math.max(3, 4 / p.k) * p.k;
  return {
    key: "blank",
    caption: slottedCaption(sheet, geo, sleeve),
    width: p.width,
    height: p.height,
    flute: "vertical",
    legend: sleeve ? "sleeve" : undefined,
    body: (id) => (
      <>
        <FluteFill
          id={`${id}-flute`}
          direction="vertical"
          tint={tint}
          box={p}
          shapes={<Polygon points={outlinePts} />}
        />
        <Polygon points={outlinePts} fill="none" {...cutStyle} />
        {sleeve && (
          <SleeveHatch
            id={`${id}-sleeve`}
            x={X(bl)}
            y={Y(m2)}
            w={(bl - g) * p.k}
            h={(m2 - m1) * p.k}
          />
        )}
        <PrintedMark sheet={sheet} x={X(bl)} y={Y(m2)} w={(bl - g) * p.k} h={(m2 - m1) * p.k} />
        {geo.millLines.map((y) => (
          <Line key={`m${y}`} x1={X(g)} x2={X(bl)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
        ))}
        {g > 0 && <Line x1={X(g)} x2={X(g)} y1={Y(m1)} y2={Y(m2)} {...scoreStyle} />}
        {geo.panelLines.map((x) => (
          <G key={`c${x}`}>
            <Line x1={X(x)} x2={X(x)} y1={Y(m1)} y2={Y(m2)} {...scoreStyle} />
            {flapsOf(geo).map((flap) => (
              <Rect
                key={flap.from}
                x={X(x) - slot / 2}
                y={Y(flap.to)}
                width={slot}
                height={(flap.to - flap.from) * p.k}
                fill={PAPER}
                stroke={INK}
                strokeWidth={1}
              />
            ))}
          </G>
        ))}
        <PartLabels p={p} parts={[...geo.cross].reverse()} side="top" along={bl} />
        <PartLabels p={p} parts={[...geo.mill].reverse()} side="right" along={bl} />
        <OverallDims p={p} w={bl} h={bw} />
      </>
    ),
  };
};

/** Diagonal hatching where the inner sleeve sits on the back of the outer: lines at 45°, every 7 units. */
function SleeveHatch({
  id,
  x,
  y,
  w,
  h,
}: {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}) {
  const step = 7 * Math.SQRT2;
  const n = Math.ceil((w + h) / step) + 1;
  return (
    <>
      <Defs>
        <ClipPath id={id}>
          <Rect x={x} y={y} width={w} height={h} />
        </ClipPath>
      </Defs>
      <G clipPath={`url(#${id})`}>
        {Array.from({ length: n }, (_, i) => {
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
}

const sleeveBlank = (sleeve: InnerSleeveGeometry, tint: BoardTint): FigureSpec | null => {
  const bl = sleeve.blankLength16ths;
  const bw = sleeve.blankWidth16ths;
  if (bl <= 0 || bw <= 0) return null;
  const cross = usableParts(sleeve.crossScores16ths, bl);
  const p = plan(bl, bw, { left: 32, right: 12, top: 24, bottom: 28 }, 460, 120);
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const glue = cross.length === 5 && (cross[0] ?? 0) < Math.min(...cross.slice(1));
  const g = glue ? (cross[0] ?? 0) : 0;
  const taper = Math.min(g * 0.7, bw * 0.15);
  const outline: ReadonlyArray<readonly [number, number]> = glue
    ? [
        [g, 0],
        [bl, 0],
        [bl, bw],
        [g, bw],
        [0, bw - taper],
        [0, taper],
      ]
    : [
        [0, 0],
        [bl, 0],
        [bl, bw],
        [0, bw],
      ];
  const outlinePts = points(outline.map(([x, y]) => [X(x), Y(y)] as const));
  return {
    key: "sleeve",
    caption: "Inner sleeve, flat, mirrored: as it lies on the outer's back",
    width: p.width,
    height: p.height,
    flute: "vertical",
    legend: "mirrored",
    body: (id) => (
      <>
        <FluteFill
          id={`${id}-flute`}
          direction="vertical"
          tint={tint}
          box={p}
          shapes={<Polygon points={outlinePts} />}
        />
        <Polygon points={outlinePts} fill="none" {...cutStyle} />
        {scoreLines(cross, bl).map((x) => (
          <Line key={x} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(bw)} {...scoreStyle} />
        ))}
        <Label
          x={X((bl + g) / 2)}
          y={Y(bw / 2)}
          size={DIM_TEXT}
          weight={700}
          letterSpacing={1}
          halo
        >
          INNER SLEEVE · MIRRORED
        </Label>
        {cross.length > 0 && <PartLabels p={p} parts={cross} side="top" along={bl} />}
        <OverallDims p={p} w={bl} h={bw} />
      </>
    ),
  };
};

const trayBlank = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const { along: dx, across: dy } = trayFolds(sheet);
  if (sheet.length16ths <= 0 || sheet.width16ths <= 0 || dx <= 0 || dy <= 0) {
    return dieCutBlank(sheet, tint);
  }
  const p = plan(bl, bw, { left: 32, right: 12, top: 10, bottom: 28 }, 360, 170);
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const corners = [
    [0, 0, 1, 1],
    [bl - dx, 0, -1, 1],
    [0, bw - dy, 1, -1],
    [bl - dx, bw - dy, -1, -1],
  ] as const;
  const rect = <Rect x={X(0)} y={Y(0)} width={bl * p.k} height={bw * p.k} />;
  return {
    key: "blank",
    caption: `Blank: floor, walls and corners${sheet.dieRef ? ` · die ${sheet.dieRef}` : ""}`,
    width: p.width,
    height: p.height,
    flute: "vertical",
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction="vertical" tint={tint} box={p} shapes={rect} />
        <Rect x={X(0)} y={Y(0)} width={bl * p.k} height={bw * p.k} fill="none" {...cutStyle} />
        <PrintedMark sheet={sheet} x={X(dx)} y={Y(bw - dy)} w={(bl - 2 * dx) * p.k} h={dy * p.k} />
        {[dx, bl - dx].map((x) => (
          <Line key={`x${x}`} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(bw)} {...scoreStyle} />
        ))}
        {[dy, bw - dy].map((y) => (
          <Line key={`y${y}`} x1={X(0)} x2={X(bl)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
        ))}
        {corners.map(([x, y, sx, sy]) => {
          const cx = sx > 0 ? x : x + dx;
          const cy = sy > 0 ? y : y + dy;
          return (
            <Line
              key={`${x}-${y}`}
              x1={X(cx)}
              y1={Y(cy)}
              x2={X(cx + sx * dx)}
              y2={Y(cy + sy * dy)}
              {...scoreStyle}
            />
          );
        })}
        <Label x={X(bl / 2)} y={Y(bw / 2) - 9 - DIM_SMALL * 0.35} size={DIM_SMALL} halo>
          Floor
        </Label>
        <Label x={X(bl / 2)} y={Y(bw / 2) + 9 - DIM_TEXT * 0.35} size={DIM_TEXT} weight={600} halo>
          {`${inchText(bl - 2 * dx)} × ${inchText(bw - 2 * dy)}`}
        </Label>
        <Dim x={X(bl / 2)} y={Y(dy / 2)} size={Math.round(dy)} small />
        <OverallDims p={p} w={bl} h={bw} />
      </>
    ),
  };
};

const DIE_PERIMETER_16THS = 8;

function DiePerimeter({
  p,
  l,
  w,
  callout = true,
}: {
  readonly p: Plan;
  readonly l: number;
  readonly w: number;
  readonly callout?: boolean;
}) {
  if (l <= 4 * DIE_PERIMETER_16THS || w <= 4 * DIE_PERIMETER_16THS) return null;
  const m = Math.max(DIE_PERIMETER_16THS, 5 / p.k);
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const band = `M${X(0)},${Y(0)} H${X(l)} V${Y(w)} H${X(0)} Z M${X(m)},${Y(m)} V${Y(w - m)} H${X(l - m)} V${Y(m)} Z`;
  return (
    <G>
      <Path d={band} fill={INK} fillOpacity={0.28} fillRule="evenodd" />
      <Rect
        x={X(m)}
        y={Y(m)}
        width={(l - 2 * m) * p.k}
        height={(w - 2 * m) * p.k}
        fill="none"
        stroke={INK}
        strokeWidth={1}
        strokeDasharray="5 3"
      />
      {callout && (
        <>
          <Line
            x1={X(l / 2)}
            x2={X(l / 2)}
            y1={Y(0) - 7}
            y2={Y(m / 2)}
            stroke={INK}
            strokeWidth={1.2}
          />
          <Circle cx={X(l / 2)} cy={Y(m / 2)} r={1.8} fill={INK} />
          <Text
            x={X(l / 2)}
            y={Y(0) - 12}
            textAnchor="middle"
            fill={INK}
            style={{ fontFamily: SANS, fontSize: DIM_TEXT, fontWeight: 700 }}
          >
            0.5″ perimeter all round
          </Text>
        </>
      )}
    </G>
  );
}

const dieCutBlank = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  if (bl <= 0 || bw <= 0 || dieOnSheet(sheet)) return null;
  const perimeter = !hasDieSheet(sheet);
  const p = plan(bl, bw, { left: 32, right: 12, top: perimeter ? 30 : 10, bottom: 28 }, 360, 170);
  const m = DIE_PERIMETER_16THS;
  const inside = perimeter && bl > 4 * m && bw > 4 * m;
  const cx = p.x0 + (bl * p.k) / 2;
  const cy = p.y0 + (bw * p.k) / 2;
  const rect = <Rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} />;
  return {
    key: "blank",
    caption: perimeter ? "Die-cut blank, 0.5″ perimeter all round" : "One die-cut piece",
    width: p.width,
    height: p.height,
    flute: "vertical",
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction="vertical" tint={tint} box={p} shapes={rect} />
        <Rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} fill="none" {...cutStyle} />
        {perimeter && <DiePerimeter p={p} l={bl} w={bw} />}
        <PrintedMark sheet={sheet} x={p.x0} y={p.y0} w={bl * p.k} h={bw * p.k} />
        <Label
          x={cx}
          y={inside ? cy - 9 : perimeter ? cy : p.y0 + 16}
          size={DIM_TEXT}
          weight={600}
          halo
        >
          {pieceLabel(sheet)}
        </Label>
        {inside && (
          <Label x={cx} y={cy + 9} size={DIM_SMALL} halo>
            {`inside the perimeter ${inchText(bw - 2 * m)} × ${inchText(bl - 2 * m)}`}
          </Label>
        )}
        <OverallDims p={p} w={bl} h={bw} />
      </>
    ),
  };
};

/** What cannot be drawn, said in its place: a partition with no pieces, a box with no blank. */
const missingFigure = (missing: { readonly text: string; readonly note: string }): FigureSpec => {
  const width = Math.max(measure(missing.text, 19, 800), measure(missing.note, DIM_TEXT, 500)) + 48;
  const height = 130;
  return {
    key: "missing",
    // It says it already.
    caption: "",
    width,
    height,
    body: () => (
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

const plainBlank = (sheet: JobSheet, tint: BoardTint): FigureSpec => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const p = plan(bl, bw, { left: 32, right: 12, top: 10, bottom: 28 }, 360, 170);
  const rect = <Rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} />;
  const note = plainBlankNote(sheet);
  return {
    key: "blank",
    caption: `Blank. ${note}`,
    width: p.width,
    height: p.height,
    flute: "vertical",
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction="vertical" tint={tint} box={p} shapes={rect} />
        <Rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} fill="none" {...cutStyle} />
        <PrintedMark sheet={sheet} x={p.x0} y={p.y0} w={bl * p.k} h={bw * p.k} />
        <Label x={p.x0 + (bl * p.k) / 2} y={p.y0 + 16} size={DIM_SMALL} weight={600} halo>
          {note}
        </Label>
        <OverallDims p={p} w={bl} h={bw} />
      </>
    ),
  };
};

const padDrawing = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const l = sheet.dieCut
    ? sheet.blankLength16ths || sheet.length16ths
    : sheet.length16ths || sheet.blankLength16ths;
  const w = sheet.dieCut
    ? sheet.blankWidth16ths || sheet.width16ths
    : sheet.width16ths || sheet.blankWidth16ths;
  if (l <= 0 || w <= 0) return null;
  const cross = usableParts(sheet.crossScores16ths, l);
  const mill = usableParts(sheet.millScores16ths, w);
  // Nothing to add to the die on its sheet but scores.
  if (cross.length === 0 && mill.length === 0 && dieOnSheet(sheet)) return null;
  const perimeter = sheet.dieCut && !hasDieSheet(sheet);
  const p = plan(
    l,
    w,
    {
      left: 32,
      right: mill.length ? 84 : 12,
      top: cross.length ? 24 : perimeter ? 30 : 10,
      bottom: 28,
    },
    300,
    160,
  );
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const rect = <Rect x={X(0)} y={Y(0)} width={l * p.k} height={w * p.k} />;
  return {
    key: "pad",
    caption: perimeter
      ? "Die-cut blank, 0.5″ perimeter all round"
      : sheet.dieCut
        ? "One die-cut piece"
        : "One pad",
    width: p.width,
    height: p.height,
    flute: "vertical",
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction="vertical" tint={tint} box={p} shapes={rect} />
        <Rect x={X(0)} y={Y(0)} width={l * p.k} height={w * p.k} fill="none" {...cutStyle} />
        {perimeter && <DiePerimeter p={p} l={l} w={w} callout={cross.length === 0} />}
        <PrintedMark sheet={sheet} x={X(0)} y={Y(0)} w={l * p.k} h={w * p.k} />
        {scoreLines(cross, l).map((x) => (
          <Line key={`x${x}`} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(w)} {...scoreStyle} />
        ))}
        {scoreLines(mill, w).map((y) => (
          <Line key={`y${y}`} x1={X(0)} x2={X(l)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
        ))}
        {cross.length > 0 && <PartLabels p={p} parts={cross} side="top" along={l} />}
        {mill.length > 0 && <PartLabels p={p} parts={mill} side="right" along={l} />}
        <OverallDims p={p} w={l} h={w} />
      </>
    ),
  };
};

const partitionPieceDrawing = (
  piece: PartitionPiece,
  k: number,
  tint: BoardTint,
  flute: FluteDirection,
): FigureSpec => {
  const l = piece.length16ths;
  const h = piece.height16ths;
  const pad = { left: 32, right: 12, top: 24, bottom: 64 };
  const width = Math.max(l * k + pad.left + pad.right, 230);
  const p: Plan = {
    width,
    height: h * k + pad.top + pad.bottom,
    k,
    x0: pad.left + (width - (l * k + pad.left + pad.right)) / 2,
    y0: pad.top,
  };
  const X = (v: number) => p.x0 + v * k;
  const Y = (v: number) => p.y0 + v * k;
  const slotW = Math.max(2.5, 3 * k);
  const slots = scoreLines(piece.spaces16ths, l);
  const fromTop = piece.slotFrom === "top";
  const name = piece.kind === "long" ? "Long piece" : "Short piece";
  const slotText = `${slots.length} slot${slots.length === 1 ? "" : "s"} from the ${piece.slotFrom}`;
  const labelY = Y(h) + 36;
  const rect = <Rect x={X(0)} y={Y(0)} width={l * k} height={h * k} />;
  return {
    key: piece.kind,
    caption: `${name} × ${piece.count}: ${slotText}, cut halfway`,
    width: p.width,
    height: p.height,
    flute,
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction={flute} tint={tint} box={p} shapes={rect} />
        <Rect x={X(0)} y={Y(0)} width={l * k} height={h * k} fill="none" {...cutStyle} />
        {slots.map((x) => (
          <Rect
            key={x}
            x={X(x) - slotW / 2}
            y={fromTop ? Y(0) - 0.7 : Y(h / 2)}
            width={slotW}
            height={(h / 2) * k + 0.7}
            fill={PAPER}
            stroke={INK}
            strokeWidth={1}
          />
        ))}
        <Label x={X(l / 2)} y={labelY} size={DIM_TEXT + 2} weight={800} letterSpacing={1} halo>
          {`${name.toUpperCase()} × ${piece.count}`}
        </Label>
        <Label x={X(l / 2)} y={labelY + 17} size={DIM_SMALL} halo>
          {slotText}
        </Label>
        <PartLabels p={p} parts={piece.spaces16ths} side="top" along={l} mm={spaceMm(piece)} />
        <OverallDims p={p} w={l} h={h} mm={{ w: piece.lengthMm, h: piece.heightMm }} />
      </>
    ),
  };
};

const partitionStrip = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const l = sheet.length16ths || sheet.blankLength16ths;
  const h = sheet.width16ths || sheet.blankWidth16ths;
  if (l <= 0 || h <= 0) return null;
  const slots = usableParts(sheet.millScores16ths, l);
  const p = plan(l, h, { left: 32, right: 12, top: slots.length ? 24 : 10, bottom: 28 }, 460, 110);
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const slotW = Math.max(2.5, 3 * p.k);
  const rect = <Rect x={X(0)} y={Y(0)} width={l * p.k} height={h * p.k} />;
  return {
    key: "strip",
    caption:
      slots.length > 0
        ? `Partition strip: ${slots.length - 1} slot${slots.length === 2 ? "" : "s"}, cut halfway down`
        : "Partition strip (no slot positions on the item)",
    width: p.width,
    height: p.height,
    flute: "vertical",
    body: (id) => (
      <>
        <FluteFill id={`${id}-flute`} direction="vertical" tint={tint} box={p} shapes={rect} />
        <Rect x={X(0)} y={Y(0)} width={l * p.k} height={h * p.k} fill="none" {...cutStyle} />
        {scoreLines(slots, l).map((x) => (
          <Rect
            key={x}
            x={X(x) - slotW / 2}
            y={Y(0) - 0.7}
            width={slotW}
            height={(h / 2) * p.k + 0.7}
            fill={PAPER}
            stroke={INK}
            strokeWidth={1}
          />
        ))}
        {slots.length > 0 && <PartLabels p={p} parts={slots} side="top" along={l} />}
        <OverallDims p={p} w={l} h={h} />
      </>
    ),
  };
};

const dieSheetLayout = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const d = dieSheetDrawing(sheet);
  return d && cutSheets(sheet, [d], tint);
};

/** Sheets and what is cut from each, one above the other. */
const cutSheets = (
  sheet: JobSheet,
  drawings: ReadonlyArray<DieSheetDrawing>,
  tint: BoardTint,
): FigureSpec => {
  const all = stackDrawings(drawings);
  return {
    key: "sheet",
    caption: all.caption,
    width: all.width,
    height: all.height,
    flute: "vertical",
    body: (id) => (
      <>
        {all.drawings.map((d, i) => (
          <Fragment key={d.sheet.y}>{cutSheet(sheet, d, tint, `${id}-${i}`)}</Fragment>
        ))}
      </>
    ),
  };
};

const cutSheet = (sheet: JobSheet, d: DieSheetDrawing, tint: BoardTint, id: string) => {
  const { die } = d;
  return (
    <>
      <Rect
        x={d.sheet.x}
        y={d.sheet.y}
        width={d.sheet.w}
        height={d.sheet.h}
        fill="#ebe6df"
        {...cutStyle}
      />
      {d.trim !== "" && <Path d={d.trim} fill={INK} fillOpacity={0.28} fillRule="evenodd" />}
      <FluteFill
        id={`${id}-flute`}
        direction="vertical"
        tint={tint}
        box={{ width: d.sheet.x + d.sheet.w, height: d.sheet.y + d.sheet.h }}
        shapes={d.pieces.map((b) => (
          <Rect key={`${b.x},${b.y}`} x={b.x} y={b.y} width={b.w} height={b.h} />
        ))}
      />
      {d.pieces.map((b) => (
        <Rect
          key={`${b.x},${b.y}`}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          fill="none"
          stroke={INK}
          strokeWidth={1.1}
        />
      ))}
      {d.shaded.map((b) => (
        <Rect
          key={`${b.x},${b.y}`}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          fill={INK}
          fillOpacity={LONG_SHADE}
        />
      ))}
      {d.names.map((n) => (
        <Label key={n.text} x={n.x} y={n.y} size={DIM_TEXT} weight={600} halo>
          {n.text}
        </Label>
      ))}
      {d.key.map(({ x, y, text, swatch: s }) => (
        <G key={text}>
          {s && (
            <>
              <Rect x={s.x} y={s.y} width={s.w} height={s.h} fill={tint.blank} />
              {s.shaded && (
                <Rect
                  x={s.x}
                  y={s.y}
                  width={s.w}
                  height={s.h}
                  fill={INK}
                  fillOpacity={LONG_SHADE}
                />
              )}
              <Rect
                x={s.x}
                y={s.y}
                width={s.w}
                height={s.h}
                fill="none"
                stroke={INK}
                strokeWidth={1.1}
              />
            </>
          )}
          <Label x={x} y={y} size={KEY_TEXT} weight={700}>
            {text}
          </Label>
        </G>
      ))}
      {die && (
        <>
          <Rect
            x={die.x}
            y={die.y}
            width={die.w}
            height={die.h}
            fill="none"
            stroke={INK}
            strokeWidth={1.4}
            strokeDasharray="5 3"
          />
          <PrintedMark sheet={sheet} x={die.x} y={die.y} w={die.w} h={die.h} />
        </>
      )}
      {d.pieceNote && (
        <>
          <Label x={d.pieceNote.x} y={d.pieceNote.y} size={DIM_SMALL} halo>
            {d.pieceNote.text}
          </Label>
          <Label x={d.pieceNote.x} y={d.pieceNote.y + 16} size={DIM_TEXT} weight={600} halo>
            {d.pieceNote.size}
          </Label>
        </>
      )}
      {d.lines.map((line) => (
        <Line key={Object.values(line).join()} {...line} stroke={INK} strokeWidth={0.9} />
      ))}
      {d.labels.map((l) => {
        const label = (
          <Label x={l.x} y={l.y} size={DIE_SHEET_TEXT} weight={l.bold ? 700 : 500} halo>
            {l.text}
          </Label>
        );
        return (
          <G
            key={`${l.x},${l.y}`}
            {...(l.rotate ? { transform: `rotate(-90 ${l.x} ${l.y})` } : {})}
          >
            {label}
          </G>
        );
      })}
    </>
  );
};

const sheetLayout = (sheet: JobSheet, tint: BoardTint): FigureSpec | null => {
  const split = sheetSplit(sheet);
  if (!split || !sheet.board) return null;
  const { across, down, w: bw, l: bl } = split;
  const deckle = sheet.board.sheetDeckle16ths;
  const chop = sheet.board.sheetChop16ths;
  const p = plan(deckle, chop, { left: 32, right: 12, top: 10, bottom: 28 }, 260, 170);
  const ox = (deckle - bw * across) / 2;
  const oy = (chop - bl * down) / 2;
  const blanks = Array.from({ length: across * down }, (_, i) => {
    const col = i % across;
    const row = Math.floor(i / across);
    return {
      x: p.x0 + (ox + col * bw) * p.k,
      y: p.y0 + (oy + row * bl) * p.k,
      w: bw * p.k,
      h: bl * p.k,
    };
  });
  return {
    key: "sheet",
    caption: `Board sheet: ${across} × ${down} = ${across * down} out`,
    width: p.width,
    height: p.height,
    flute: "horizontal",
    body: (id) => (
      <>
        <Rect
          x={p.x0}
          y={p.y0}
          width={deckle * p.k}
          height={chop * p.k}
          fill="#ebe6df"
          stroke={INK}
          strokeWidth={1}
        />
        <FluteFill
          id={`${id}-flute`}
          direction="horizontal"
          tint={tint}
          box={p}
          shapes={blanks.map((b, i) => <Rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} />)}
        />
        {blanks.map((b, i) => (
          <Rect
            key={i}
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            fill="none"
            stroke={INK}
            strokeWidth={1.1}
          />
        ))}
        <OverallDims p={p} w={deckle} h={chop} inchesOnly />
      </>
    ),
  };
};

const laminateLayers = (sheet: JobSheet, inner: LaminatedInner | null | undefined): FigureSpec => {
  const width = 250;
  const flute = (code: string | null | undefined) => (code ? `${code} flute` : "");
  // A laminated kit: one of its parts a layer, face to back, listed below the drawing.
  const parts = isKit(sheet) ? (sheet.kitComponents ?? []) : [];
  const glue = (key: string) => ({
    key,
    label: "Glue",
    sub: "",
    h: 5,
    fill: "#cfc6b8",
    corrugated: false,
  });
  const layers =
    parts.length > 1
      ? parts.flatMap((part, i) => [
          ...(i > 0 ? [glue(`glue-${i}`)] : []),
          {
            key: part.partNo,
            label: `Layer ${i + 1}`,
            sub: part.partNo,
            h: 26,
            fill: i % 2 === 0 ? BLANK_FILL : FACE_TOP,
            corrugated: true,
          },
        ])
      : [
          {
            key: "outer",
            label: ["Outer", flute(sheet.board?.fluteCode ?? sheet.fluteCode)]
              .filter(Boolean)
              .join(" · "),
            sub: sheet.printed ? "printed side out" : "",
            h: 26,
            fill: BLANK_FILL,
            corrugated: true,
          },
          glue("glue"),
          {
            key: "inner",
            label: inner
              ? ["Inner sleeve", flute(inner.board?.fluteCode)].filter(Boolean).join(" · ")
              : "Inner (not on the item)",
            sub: "",
            h: 20,
            fill: FACE_TOP,
            corrugated: true,
          },
        ];
  const height = Math.max(150, 24 + layers.reduce((n, l) => n + l.h + 14, 0));
  let y = 12;
  const placed = layers.map((layer) => {
    const top = y;
    y += layer.h + 14;
    return { ...layer, top };
  });
  return {
    key: "layers",
    caption: "Laminate, side on",
    width,
    height,
    body: () => (
      <>
        {placed.map((layer) => {
          const waves = 6;
          const step = 52 / waves;
          const top = layer.top;
          return (
            <G key={layer.key}>
              <Rect
                x={6}
                y={top}
                width={52}
                height={layer.h}
                fill={layer.fill}
                stroke={INK}
                strokeWidth={1.2}
              />
              {layer.corrugated && (
                <Path
                  d={Array.from({ length: waves }, (_, i) => {
                    const x = 6 + i * step;
                    // Quadratic up to the crest and down again (react-pdf has no smooth `T`).
                    return `${i === 0 ? "M" : "L"}${x},${top + layer.h - 2.5} Q${x + step / 4},${top + 2.5} ${x + step / 2},${top + 2.5} Q${x + (3 * step) / 4},${top + 2.5} ${x + step},${top + layer.h - 2.5}`;
                  }).join(" ")}
                  fill="none"
                  stroke={INK}
                  strokeWidth={1}
                />
              )}
              <Text
                x={66}
                y={middle(top + layer.h / 2 - (layer.sub ? 6 : 0), DIM_TEXT + 1)}
                fill={INK}
                style={{ fontFamily: SANS, fontSize: DIM_TEXT + 1, fontWeight: 600 }}
              >
                {layer.label}
              </Text>
              {layer.sub && (
                <Text
                  x={66}
                  y={middle(top + layer.h / 2 + 9, DIM_SMALL)}
                  fill={MUTED}
                  style={{ fontFamily: SANS, fontSize: DIM_SMALL }}
                >
                  {layer.sub}
                </Text>
              )}
            </G>
          );
        })}
      </>
    ),
  };
};

// ---------------------------------------------------------------------------------------
// Which drawings a docket has

/**
 * The drawings for one docket, side by side: what the product looks like, the blank or piece
 * the machines make, and the board sheet when several come off one sheet (`DocketDrawings`).
 */
export const docketFigures = (
  sheet: JobSheet,
  docket: DocketType,
  seeCadInstead: boolean,
  inner: LaminatedInner | null,
): ReadonlyArray<FigureSpec> => {
  const chip = isChipboard(sheet);
  const boardTint = tintOf(sheet.board);
  // Chipboard has no flutes to hatch or to point along.
  const tint = chip ? { ...boardTint, fluteLine: boardTint.blank } : boardTint;
  const shape = productShape(sheet, docket);
  const dieSheet = hasDieSheet(sheet);
  const manyUp = dieSheet || (sheet.board?.numberUp ?? 1) > 1;
  const layout = dieSheet ? dieSheetLayout(sheet, tint) : sheetLayout(sheet, tint);
  const figures: Array<FigureSpec | null> = [];
  const missing = missingDrawing(sheet, docket, shape);
  if (missing === "pieces") {
    figures.push(missingFigure(MISSING.pieces));
  } else if (shape === "partition") {
    const pieces = partitionPieces(sheet);
    if (pieces) {
      const k = Math.min(
        600 / (pieces.long.length16ths + pieces.short.length16ths),
        130 / pieces.long.height16ths,
      );
      figures.push(partitionPieceDrawing(pieces.long, k, tint, partitionFlute(sheet, "long")));
      figures.push(partitionPieceDrawing(pieces.short, k, tint, partitionFlute(sheet, "short")));
    } else {
      figures.push(partitionStrip(sheet, tint));
    }
    // Its pieces are of two sizes, so each is drawn where it lies, not as so many of one blank.
    const sheets = partitionSheetDrawings(sheet);
    if (sheets.length > 0) figures.push(cutSheets(sheet, sheets, tint));
    if (manyUp && !sheet.partition) figures.push(layout);
  } else if (shape === "flat") {
    figures.push(missing ? missingFigure(MISSING.blank) : padDrawing(sheet, tint));
    if (docket === "laminated" && !sheet.kitOf) figures.push(laminateLayers(sheet, inner));
    figures.push(layout);
  } else {
    figures.push(
      seeCadInstead ? seeCad(shape === "tray") : productSketch(sheet, shape === "tray", tint),
    );
    if (docket === "laminated" && !inner && !sheet.kitOf) {
      figures.push(laminateLayers(sheet, inner));
    }
    if (docket !== "labour") {
      figures.push(
        missing
          ? missingFigure(MISSING.blank)
          : shape === "tray"
            ? trayBlank(sheet, tint)
            : sheet.dieCut
              ? dieCutBlank(sheet, tint)
              : slottedBlank(sheet, docket === "laminated" && !!inner?.sleeve, tint),
      );
      if (manyUp) figures.push(layout);
    }
  }
  return figures
    .filter((f): f is FigureSpec => f !== null)
    .map((f) => (chip ? { ...f, flute: undefined } : f));
};

/** The inner sleeve's page: the laminate side on, and the sleeve flat (null when it has no size). */
export const innerSleeveFigures = (
  sheet: JobSheet,
  inner: LaminatedInner,
): { readonly figures: ReadonlyArray<FigureSpec>; readonly sleeveMissing: boolean } => {
  const tint = tintOf(inner.board);
  const sleeve = inner.sleeve ? sleeveBlank(inner.sleeve, tint) : null;
  return {
    figures: [laminateLayers(sheet, inner), ...(sleeve ? [sleeve] : [])],
    sleeveMissing: sleeve === null,
  };
};

// ---------------------------------------------------------------------------------------
// Laying the drawings out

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
          fill={BLANK_FILL}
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

/**
 * The drawings in a row on a white panel, bottoms lined up, each as wide as its share of the
 * row in proportion to its shape (`flex: w/h 1 0`) and no taller than `maxHeight` CSS pixels,
 * the most the room on the page allows (`FIGURE_MAX_HEIGHT`).
 */
export function DrawingsRow({
  figures,
  width,
  maxHeight,
  idPrefix,
  s,
  children,
}: {
  readonly figures: ReadonlyArray<FigureSpec>;
  /** The row's width, CSS pixels. */
  readonly width: number;
  readonly maxHeight: number;
  readonly idPrefix: string;
  readonly s: Scale;
  /** Something besides the drawings, at the row's end (the inner page's "no sleeve" note). */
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
              {f.body(`${idPrefix}-${f.key}`)}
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
