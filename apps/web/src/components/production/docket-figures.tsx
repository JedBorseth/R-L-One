import type { DocketType, InnerSleeveGeometry, JobSheet } from "@rl-one/domain";
import { type ComponentType, Fragment, type JSXElementConstructor, type ReactNode } from "react";
import {
  type Box,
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
  trimOf,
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
import { inchText } from "@/lib/units";

/**
 * The job sheet's drawings, made from the spec's sizes and scores and kept to scale. Flat ones
 * are hatched along the flutes: they run across the corrugator, along the deckle, where a blank's
 * width (flap, depth, flap) lies, so a box's flutes run up its sides.
 *
 * Each is described once (`Figure`) and drawn with a `Pen`: the page's SVG (docket-drawings.tsx)
 * or the PDF's (pdf/drawings.tsx).
 */

interface Paint {
  readonly fill?: string;
  readonly fillOpacity?: number;
  readonly fillRule?: "evenodd";
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly strokeDasharray?: string;
  readonly strokeLinejoin?: "round";
}

export interface LabelProps {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly weight?: 400 | 500 | 600 | 700 | 800;
  readonly letterSpacing?: number;
  readonly anchor?: "start" | "middle";
  /** What of the text `y` is at: "middle" is half its small letters' height. */
  readonly baseline?: "alphabetic" | "central" | "middle";
  /** Paper behind it, over the hatched board. */
  readonly halo?: boolean;
  readonly rotate?: boolean;
  readonly muted?: boolean;
  readonly fillOpacity?: number;
  readonly children: string;
}

export interface DimProps {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly anchor?: "start" | "middle" | "end";
  readonly rotate?: boolean;
  readonly small?: boolean;
  readonly inchesOnly?: boolean | undefined;
  /** The millimetres, when the size was given in them. */
  readonly mm?: number | undefined;
}

export interface BoardProps {
  readonly id: string;
  readonly direction: FluteDirection;
  readonly tint: BoardTint;
  /** How far the drawing reaches, to run the flutes across. */
  readonly extent: { readonly width: number; readonly height: number };
  /** Rectangles, or a polygon's points. */
  readonly shapes: ReadonlyArray<Box | string>;
  readonly strokeWidth: number;
}

type Shape<P> = JSXElementConstructor<Paint & P>;

export interface Pen {
  readonly ink: string;
  readonly Rect:
    | "rect"
    | Shape<{ x: number; y: number; width: number; height: number; rx?: number }>;
  readonly Line: "line" | Shape<{ x1: number; x2: number; y1: number; y2: number }>;
  readonly Path: "path" | Shape<{ d: string }>;
  readonly Circle: "circle" | Shape<{ cx: number; cy: number; r: number }>;
  readonly Polygon: "polygon" | Shape<{ points: string }>;
  readonly Label: ComponentType<LabelProps>;
  readonly Dim: ComponentType<DimProps>;
  readonly Board: ComponentType<BoardProps>;
  /** The board fill alone, as `Board` with this `id` has it. */
  readonly boardFill: (id: string, tint: BoardTint) => string;
  /** Diagonal lines over a rectangle, where the inner sleeve sits on the back of the outer. */
  readonly SleeveHatch: ComponentType<{ readonly id: string; readonly box: Box }>;
}

/** One drawing: its size in drawing units, what it is called, and what to draw. */
export interface Figure {
  readonly key: string;
  readonly caption: string;
  readonly width: number;
  readonly height: number;
  /** A flat drawing says only which way its flutes run, not its caption. */
  readonly flute?: FluteDirection | undefined;
  readonly legend?: "sleeve" | "mirrored" | undefined;
  /** `id` is the drawing's own on its page, for the fills and clips in it. */
  readonly draw: (pen: Pen, id: string) => ReactNode;
}

/** What can't be drawn, said in its place: a partition with no pieces, a box with no blank. */
export interface MissingFigure {
  readonly key: "missing";
  readonly missing: (typeof MISSING)[keyof typeof MISSING];
}

const KRAFT = {
  top: "#f2e6d2",
  left: "#e2caa4",
  right: "#cfae80",
  inside: "#d9bd92",
  blank: "#f6eddf",
  fluteLine: "#dcc7a6",
};
export type BoardTint = typeof KRAFT;
const WHITE: BoardTint = {
  top: "#ffffff",
  left: "#ececec",
  right: "#d6d6d6",
  inside: KRAFT.inside,
  blank: "#ffffff",
  fluteLine: "#d4d4d4",
};
export const KRAFT_BLANK = KRAFT.blank;
const SHEET_FILL = "#ebe6df";
export const PAPER = "#ffffff";

const tintOf = (board: JobSheet["board"]): BoardTint => {
  const liner = boardLiner(board);
  return liner === null || liner === "kraft" ? KRAFT : WHITE;
};

/** Large enough to read on a poor printer once the drawing is scaled into the docket. */
export const DIM_TEXT = 14;
export const DIM_SMALL = 12;

const cutStyle = (pen: Pen) => ({ stroke: pen.ink, strokeWidth: 1.4 });
const rectOf = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h });
const pointsOf = (points: ReadonlyArray<readonly [number, number]>) =>
  points.map(([x, y]) => `${x},${y}`).join(" ");

/** Where a flat shape sits in its drawing, and its sixteenths as drawing units. */
interface Plan {
  readonly width: number;
  readonly height: number;
  /** Drawing units to a sixteenth. */
  readonly k: number;
  readonly x0: number;
  readonly y0: number;
  readonly X: (along: number) => number;
  readonly Y: (down: number) => number;
}

const planAt = (k: number, x0: number, y0: number, width: number, height: number): Plan => ({
  width,
  height,
  k,
  x0,
  y0,
  X: (v) => x0 + v * k,
  Y: (v) => y0 + v * k,
});

const plan = (
  w: number,
  h: number,
  { right = 12, top = 10 }: { readonly right?: number; readonly top?: number } = {},
  maxW = 360,
  maxH = 170,
): Plan => {
  const k = Math.min(maxW / Math.max(w, 1), maxH / Math.max(h, 1));
  // A very narrow shape still gets room for the rotated size label beside it.
  const extra = Math.max(0, 70 - h * k) / 2;
  return planAt(k, 32, top + extra, w * k + 32 + right, h * k + top + 28 + 2 * extra);
};

function OverallDims({
  pen,
  p,
  w,
  h,
  inchesOnly,
  mm,
}: {
  readonly pen: Pen;
  readonly p: Plan;
  readonly w: number;
  readonly h: number;
  readonly inchesOnly?: boolean;
  readonly mm?: { readonly w: number; readonly h: number } | undefined;
}) {
  return (
    <>
      <pen.Dim
        x={p.x0 + (w * p.k) / 2}
        y={p.y0 + h * p.k + 16}
        size={w}
        inchesOnly={inchesOnly}
        mm={mm?.w}
      />
      <pen.Dim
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

function PartLabels({
  pen,
  p,
  parts,
  along,
  mm,
}: {
  readonly pen: Pen;
  readonly p: Plan;
  readonly parts: ReadonlyArray<number>;
  readonly along?: number;
  /** Each part's millimetres, when they are equal parts of a size given in them. */
  readonly mm?: number;
}) {
  let at = 0;
  return parts.map((part, i) => {
    const mid = at + part / 2;
    at += part;
    const room = part * p.k;
    if (along !== undefined) {
      if (room < 14) return null;
      return <pen.Dim key={i} x={p.X(along) + 6} y={p.Y(mid)} size={part} anchor="start" small />;
    }
    if (room < 48) return null;
    return (
      <pen.Dim
        key={i}
        x={p.X(mid)}
        y={p.y0 - 11}
        size={part}
        small={room < 84}
        mm={mm}
        inchesOnly={mm !== undefined && spaceLabelWidth(part, mm) > room}
      />
    );
  });
}

function Scores({
  pen,
  x = [],
  y = [],
  from,
  to,
}: {
  readonly pen: Pen;
  readonly x?: ReadonlyArray<number>;
  readonly y?: ReadonlyArray<number>;
  readonly from: number;
  readonly to: number;
}) {
  const style = scoreStyle(pen);
  return (
    <>
      {x.map((at) => (
        <pen.Line key={`x${at}`} x1={at} x2={at} y1={from} y2={to} {...style} />
      ))}
      {y.map((at) => (
        <pen.Line key={`y${at}`} x1={from} x2={to} y1={at} y2={at} {...style} />
      ))}
    </>
  );
}
const scoreStyle = (pen: Pen) => ({
  stroke: pen.ink,
  strokeWidth: 0.9,
  strokeDasharray: "4 3",
});

function Slots({
  pen,
  x,
  y,
  width,
  height,
}: {
  readonly pen: Pen;
  readonly x: ReadonlyArray<number>;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}) {
  return x.map((at) => (
    <pen.Rect
      key={at}
      x={at - width / 2}
      y={y}
      width={width}
      height={height}
      fill={PAPER}
      stroke={pen.ink}
      strokeWidth={1}
    />
  ));
}

/** PRINTED over the board but under the scores and labels, so they stay readable. */
function PrintedMark({
  pen,
  sheet,
  box: { x, y, w, h },
}: {
  readonly pen: Pen;
  readonly sheet: JobSheet;
  readonly box: Box;
}) {
  if (!sheet.printed) return null;
  const size = Math.min(h * 0.62, w / 4.8);
  return (
    <pen.Label
      x={x + w / 2}
      y={y + h / 2}
      size={size}
      weight={800}
      baseline="central"
      letterSpacing={size * 0.12}
      fillOpacity={0.5}
    >
      PRINTED
    </pen.Label>
  );
}

/** A flat piece of board to scale, `w` × `h` sixteenths: what is drawn `on` it, then its size. */
const flatFigure = ({
  key,
  caption,
  p,
  w,
  h,
  tint,
  direction = "vertical",
  outline,
  legend,
  mm,
  on,
}: Pick<Figure, "key" | "caption" | "legend"> & {
  readonly p: Plan;
  readonly w: number;
  readonly h: number;
  readonly tint: BoardTint;
  readonly direction?: FluteDirection;
  /** A polygon's points; a plain rectangle without them. */
  readonly outline?: string;
  /** Its size in millimetres, when it was given in them. */
  readonly mm?: { readonly w: number; readonly h: number };
  readonly on: (pen: Pen, box: Box, id: string) => ReactNode;
}): Figure => {
  const box = { x: p.x0, y: p.y0, w: w * p.k, h: h * p.k };
  return {
    key,
    caption,
    width: p.width,
    height: p.height,
    flute: direction,
    legend,
    draw: (pen, id) => (
      <>
        <pen.Board
          id={id}
          direction={direction}
          tint={tint}
          extent={p}
          shapes={[outline ?? box]}
          strokeWidth={1.4}
        />
        {on(pen, box, id)}
        <OverallDims pen={pen} p={p} w={w} h={h} mm={mm} />
      </>
    ),
  };
};

const COS30 = Math.cos(Math.PI / 6);

/**
 * The finished box or tray in isometric view, to scale, but a very shallow or narrow side is
 * drawn at least a fifth of the longest so it stays readable.
 */
const productSketch = (sheet: JobSheet, tray: boolean, tint: BoardTint): Figure => {
  // An open top: a tray, or a half-slotted box with no top flaps.
  const open = tray || isHalfSlotted(sheet);
  const sizes = [sheet.length16ths, sheet.width16ths, sheet.depth16ths] as const;
  const least = Math.max(...sizes, 1) * 0.2;
  const [L, W, D] = [
    Math.max(sizes[0], least),
    Math.max(sizes[1], least),
    Math.max(sizes[2], least),
  ];
  const drawW = 150;
  const pad = { left: 96, right: 64, top: 8, bottom: 30 };
  // Its left corner is (0, W) and its highest (0, 0, D).
  const scale = drawW / (L * COS30 + W * COS30);
  const at = (x: number, y: number, z: number) =>
    [
      ((x - y) * COS30 + W * COS30) * scale + pad.left,
      ((x + y) * 0.5 - z + D) * scale + pad.top,
    ] as const;
  const left = at(0, W, 0);
  const front = at(L, W, 0);
  const right = at(L, 0, 0);
  const product = tray ? "Finished tray" : open ? "Finished box, open top" : "Finished box";
  return {
    key: "product",
    caption: sheet.printed ? `${product} · printed` : product,
    width: drawW + pad.left + pad.right,
    height: ((L + W) * 0.5 + D) * scale + pad.top + pad.bottom,
    draw: (pen) => {
      const face = (fill: string, ...corners: ReadonlyArray<readonly [number, number, number]>) => (
        <pen.Polygon
          points={pointsOf(corners.map((c) => at(...c)))}
          fill={fill}
          stroke={pen.ink}
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
      const [x1, y1] = at(0, W / 2, D);
      const [x2, y2] = at(L, W / 2, D);
      return (
        <>
          {open ? (
            <>
              {face(tint.inside, [0, 0, 0], [0, W, 0], [0, W, D], [0, 0, D])}
              {face(tint.left, [0, 0, 0], [L, 0, 0], [L, 0, D], [0, 0, D])}
              {face(tint.top, [0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0])}
            </>
          ) : (
            <>
              {face(tint.top, [0, 0, D], [L, 0, D], [L, W, D], [0, W, D])}
              <pen.Line x1={x1} y1={y1} x2={x2} y2={y2} stroke={pen.ink} strokeWidth={1} />
            </>
          )}
          {face(tint.left, [0, W, 0], [L, W, 0], [L, W, D], [0, W, D])}
          {face(tint.right, [L, 0, 0], [L, W, 0], [L, W, D], [L, 0, D])}
          <pen.Dim
            x={(left[0] + front[0]) / 2 - 14}
            y={(left[1] + front[1]) / 2 + 18}
            size={sheet.length16ths}
          />
          <pen.Dim
            x={(front[0] + right[0]) / 2 + 14}
            y={(front[1] + right[1]) / 2 + 18}
            size={sheet.width16ths}
          />
          <pen.Dim
            x={left[0] - 6}
            y={(left[1] + at(0, W, D)[1]) / 2}
            size={sheet.depth16ths}
            anchor="end"
          />
        </>
      );
    },
  };
};

/** In place of the finished box when the CAD is the drawing to work from ("SEE CAD" is ticked). */
const seeCadFigure = (open: boolean): Figure => ({
  key: "product",
  caption: open ? "Finished tray: see the CAD" : "Finished box: see the CAD",
  width: 240,
  height: 150,
  draw: (pen) => (
    <>
      <pen.Rect
        x={6}
        y={6}
        width={228}
        height={138}
        rx={8}
        fill="none"
        stroke={pen.ink}
        strokeWidth={3}
      />
      <pen.Label x={120} y={75} size={44} weight={800} letterSpacing={2} baseline="central">
        SEE CAD
      </pen.Label>
    </>
  ),
});

/**
 * A slotted box's blank: glue flap and four panels along its length, flap, depth and flap across
 * its width. It is drawn turned half a turn, printed side still up, so the glue flap is on the
 * right and the panels and flaps read in reverse.
 */
const slottedBlank = (sheet: JobSheet, sleeve: boolean, tint: BoardTint): Figure => {
  const geo = slottedGeometry(sheet);
  if (!geo) return plainBlank(sheet, tint);
  const { blankLength: bl, blankWidth: bw, glue: g, bodyFrom, bodyTo } = geo;
  const p = plan(bl, bw, { right: 92, top: 24 }, 460);
  const X = (v: number) => p.X(bl - v);
  const Y = (v: number) => p.Y(bw - v);
  const body = { x: X(bl), y: Y(bodyTo), w: (bl - g) * p.k, h: (bodyTo - bodyFrom) * p.k };
  const panels = geo.panelLines.map(X);
  return flatFigure({
    key: "blank",
    caption: slottedCaption(sheet, geo, sleeve),
    p,
    w: bl,
    h: bw,
    tint,
    outline: pointsOf(slottedOutline(geo).map(([x, y]) => [X(x), Y(y)] as const)),
    legend: sleeve ? "sleeve" : undefined,
    on: (pen, _, id) => (
      <>
        {sleeve && <pen.SleeveHatch id={`${id}-sleeve`} box={body} />}
        <PrintedMark pen={pen} sheet={sheet} box={body} />
        <Scores pen={pen} y={geo.millLines.map(Y)} from={X(g)} to={X(bl)} />
        <Scores
          pen={pen}
          x={g > 0 ? [X(g), ...panels] : panels}
          from={Y(bodyFrom)}
          to={Y(bodyTo)}
        />
        {flapsOf(geo).map((flap) => (
          <Slots
            key={flap.from}
            pen={pen}
            x={panels}
            y={Y(flap.to)}
            width={Math.max(3, 4 / p.k) * p.k}
            height={(flap.to - flap.from) * p.k}
          />
        ))}
        <PartLabels pen={pen} p={p} parts={geo.cross.toReversed()} />
        <PartLabels pen={pen} p={p} parts={geo.mill.toReversed()} along={bl} />
      </>
    ),
  });
};

/**
 * A laminated box's inner sleeve, flat, scored exactly where the outer's cross scores are so the
 * laminated blank folds as a box. Drawn mirrored, as it lies on the back of the outer: its glue
 * tab on the left, under the outer's.
 */
const sleeveBlank = (sleeve: InnerSleeveGeometry, tint: BoardTint): Figure => {
  const bl = sleeve.blankLength16ths;
  const bw = sleeve.blankWidth16ths;
  const cross = usableParts(sleeve.crossScores16ths, bl);
  const p = plan(bl, bw, { top: 24 }, 460, 120);
  const first = cross[0] ?? 0;
  const g = cross.length === 5 && first < Math.min(...cross.slice(1)) ? first : 0;
  const taper = Math.min(g * 0.7, bw * 0.15);
  const outline: ReadonlyArray<readonly [number, number]> = [
    [g, 0],
    [bl, 0],
    [bl, bw],
    [g, bw],
    ...(g > 0 ? ([[0, bw - taper] as const, [0, taper] as const] as const) : []),
  ];
  return flatFigure({
    key: "sleeve",
    caption: "Inner sleeve, flat, mirrored: as it lies on the outer's back",
    p,
    w: bl,
    h: bw,
    tint,
    outline: pointsOf(outline.map(([x, y]) => [p.X(x), p.Y(y)] as const)),
    legend: "mirrored",
    on: (pen) => (
      <>
        <Scores pen={pen} x={scoreLines(cross, bl).map(p.X)} from={p.Y(0)} to={p.Y(bw)} />
        <pen.Label
          x={p.X((bl + g) / 2)}
          y={p.Y(bw / 2)}
          size={DIM_TEXT}
          weight={700}
          letterSpacing={1}
          baseline="central"
          halo
        >
          INNER SLEEVE · MIRRORED
        </pen.Label>
        <PartLabels pen={pen} p={p} parts={cross} />
      </>
    ),
  });
};

const trayBlank = (sheet: JobSheet, tint: BoardTint): Figure | null => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const { along: dx, across: dy } = trayFolds(sheet);
  if (sheet.length16ths <= 0 || sheet.width16ths <= 0 || dx <= 0 || dy <= 0) {
    return dieCutBlank(sheet, tint);
  }
  const p = plan(bl, bw);
  const { X, Y } = p;
  return flatFigure({
    key: "blank",
    caption: `Blank: floor, walls and corners${sheet.dieRef ? ` · die ${sheet.dieRef}` : ""}`,
    p,
    w: bl,
    h: bw,
    tint,
    on: (pen) => (
      <>
        <PrintedMark
          pen={pen}
          sheet={sheet}
          box={{ x: X(dx), y: Y(bw - dy), w: (bl - 2 * dx) * p.k, h: dy * p.k }}
        />
        <Scores pen={pen} x={[X(dx), X(bl - dx)]} from={Y(0)} to={Y(bw)} />
        <Scores pen={pen} y={[Y(dy), Y(bw - dy)]} from={X(0)} to={X(bl)} />
        {/* Each corner folds in on its diagonal. */}
        {[0, bl].map((x) =>
          [0, bw].map((y) => (
            <pen.Line
              key={`${x}-${y}`}
              x1={X(x)}
              y1={Y(y)}
              x2={X(x === 0 ? dx : bl - dx)}
              y2={Y(y === 0 ? dy : bw - dy)}
              {...scoreStyle(pen)}
            />
          )),
        )}
        <pen.Label
          x={X(bl / 2)}
          y={Y(bw / 2) - 9}
          size={DIM_SMALL}
          baseline="alphabetic"
          halo
          muted
        >
          Floor
        </pen.Label>
        <pen.Label
          x={X(bl / 2)}
          y={Y(bw / 2) + 9}
          size={DIM_TEXT}
          weight={600}
          baseline="alphabetic"
          halo
        >
          {`${inchText(bl - 2 * dx)} × ${inchText(bw - 2 * dy)}`}
        </pen.Label>
        <pen.Dim x={X(bl / 2)} y={Y(dy / 2)} size={Math.round(dy)} small />
      </>
    ),
  });
};

/** The board a die-cut blank keeps all round, outside the die: half an inch, in sixteenths. */
const DIE_PERIMETER = 8;
const hasPerimeterRoom = (l: number, w: number) => l > 4 * DIE_PERIMETER && w > 4 * DIE_PERIMETER;
const PERIMETER_CAPTION = "Die-cut blank, 0.5″ perimeter all round";

/**
 * A die-cut blank's 0.5″ perimeter, to scale but never thinner than 5 units so it shows on a
 * small drawing. Nothing when the blank is too small to have one.
 */
function DiePerimeter({
  pen,
  p,
  l,
  w,
  callout = true,
}: {
  readonly pen: Pen;
  readonly p: Plan;
  readonly l: number;
  readonly w: number;
  readonly callout?: boolean;
}) {
  if (!hasPerimeterRoom(l, w)) return null;
  const { X, Y, k } = p;
  const m = Math.max(DIE_PERIMETER, 5 / k);
  const die = { x: X(m), y: Y(m), w: (l - 2 * m) * k, h: (w - 2 * m) * k };
  return (
    <>
      <pen.Path
        d={trimOf({ x: X(0), y: Y(0), w: l * k, h: w * k }, die)}
        fill={pen.ink}
        fillOpacity={0.28}
        fillRule="evenodd"
      />
      <pen.Rect
        {...rectOf(die)}
        fill="none"
        stroke={pen.ink}
        strokeWidth={1}
        strokeDasharray="5 3"
      />
      {callout && (
        <>
          <pen.Line
            x1={X(l / 2)}
            x2={X(l / 2)}
            y1={Y(0) - 7}
            y2={Y(m / 2)}
            stroke={pen.ink}
            strokeWidth={1.2}
          />
          <pen.Circle cx={X(l / 2)} cy={Y(m / 2)} r={1.8} fill={pen.ink} />
          <pen.Label x={X(l / 2)} y={Y(0) - 12} size={DIM_TEXT} weight={700} baseline="alphabetic">
            0.5″ perimeter all round
          </pen.Label>
        </>
      )}
    </>
  );
}

/**
 * Any other die-cut blank, the die in the middle. One with no die size that comes one off its
 * sheet includes its trim, so the 0.5″ perimeter is drawn. Nothing when the die is drawn on its
 * sheet instead.
 */
const dieCutBlank = (sheet: JobSheet, tint: BoardTint): Figure | null => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  if (bl <= 0 || bw <= 0 || dieOnSheet(sheet)) return null;
  const perimeter = !hasDieSheet(sheet);
  const inside = perimeter && hasPerimeterRoom(bl, bw);
  const p = plan(bl, bw, { top: perimeter ? 30 : 10 });
  const cx = p.x0 + (bl * p.k) / 2;
  const cy = p.y0 + (bw * p.k) / 2;
  return flatFigure({
    key: "blank",
    caption: perimeter ? PERIMETER_CAPTION : "One die-cut piece",
    p,
    w: bl,
    h: bw,
    tint,
    on: (pen, box) => (
      <>
        {perimeter && <DiePerimeter pen={pen} p={p} l={bl} w={bw} />}
        <PrintedMark pen={pen} sheet={sheet} box={box} />
        <pen.Label
          x={cx}
          y={inside ? cy - 9 : perimeter ? cy : p.y0 + 16}
          size={DIM_TEXT}
          weight={600}
          halo
        >
          {pieceLabel(sheet)}
        </pen.Label>
        {inside && (
          <pen.Label x={cx} y={cy + 9} size={DIM_SMALL} halo>
            {`inside the perimeter ${inchText(bw - 2 * DIE_PERIMETER)} × ${inchText(bl - 2 * DIE_PERIMETER)}`}
          </pen.Label>
        )}
      </>
    ),
  });
};

const plainBlank = (sheet: JobSheet, tint: BoardTint): Figure => {
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const p = plan(bl, bw);
  const note = plainBlankNote(sheet);
  return flatFigure({
    key: "blank",
    caption: `Blank. ${note}`,
    p,
    w: bl,
    h: bw,
    tint,
    on: (pen, box) => (
      <>
        <PrintedMark pen={pen} sheet={sheet} box={box} />
        <pen.Label
          x={p.x0 + (bl * p.k) / 2}
          y={p.y0 + 16}
          size={DIM_SMALL}
          weight={600}
          baseline="central"
          halo
        >
          {note}
        </pen.Label>
      </>
    ),
  });
};

/** A pad or layer sheet and any scores across it; a die-cut one is drawn as its blank. */
const padDrawing = (sheet: JobSheet, tint: BoardTint): Figure | null => {
  const size = [sheet.length16ths, sheet.width16ths] as const;
  const blank = [sheet.blankLength16ths, sheet.blankWidth16ths] as const;
  const [first, second] = sheet.dieCut ? [blank, size] : [size, blank];
  const l = first[0] || second[0];
  const w = first[1] || second[1];
  if (l <= 0 || w <= 0) return null;
  const cross = usableParts(sheet.crossScores16ths, l);
  const mill = usableParts(sheet.millScores16ths, w);
  // Nothing to add to the die on its sheet but scores.
  if (cross.length === 0 && mill.length === 0 && dieOnSheet(sheet)) return null;
  const perimeter = sheet.dieCut && !hasDieSheet(sheet);
  const p = plan(
    l,
    w,
    { right: mill.length ? 84 : 12, top: cross.length ? 24 : perimeter ? 30 : 10 },
    300,
    160,
  );
  return flatFigure({
    key: "pad",
    caption: perimeter ? PERIMETER_CAPTION : sheet.dieCut ? "One die-cut piece" : "One pad",
    p,
    w: l,
    h: w,
    tint,
    on: (pen, box) => (
      <>
        {perimeter && <DiePerimeter pen={pen} p={p} l={l} w={w} callout={cross.length === 0} />}
        <PrintedMark pen={pen} sheet={sheet} box={box} />
        <Scores pen={pen} x={scoreLines(cross, l).map(p.X)} from={p.Y(0)} to={p.Y(w)} />
        <Scores pen={pen} y={scoreLines(mill, w).map(p.Y)} from={p.X(0)} to={p.X(l)} />
        <PartLabels pen={pen} p={p} parts={cross} />
        <PartLabels pen={pen} p={p} parts={mill} along={l} />
      </>
    ),
  });
};

/**
 * One kind of partition piece, slotted halfway at each crossing, from the top on a long piece and
 * from the bottom on a short one. `k` is shared so both draw to one scale.
 */
const partitionPiece = (
  piece: PartitionPiece,
  k: number,
  tint: BoardTint,
  direction: FluteDirection,
): Figure => {
  const l = piece.length16ths;
  const h = piece.height16ths;
  // Room under the piece for its size, then its name and slots, however narrow it is.
  const least = l * k + 32 + 12;
  const width = Math.max(least, 230);
  const p = planAt(k, 32 + (width - least) / 2, 24, width, h * k + 24 + 64);
  const slots = scoreLines(piece.spaces16ths, l);
  const name = piece.kind === "long" ? "Long piece" : "Short piece";
  const slotText = `${slots.length} slot${slots.length === 1 ? "" : "s"} from the ${piece.slotFrom}`;
  const labelY = p.Y(h) + 36;
  return flatFigure({
    key: piece.kind,
    caption: `${name} × ${piece.count}: ${slotText}, cut halfway`,
    p,
    w: l,
    h,
    tint,
    direction,
    mm: { w: piece.lengthMm, h: piece.heightMm },
    on: (pen) => (
      <>
        <Slots
          pen={pen}
          x={slots.map(p.X)}
          y={piece.slotFrom === "top" ? p.Y(0) - 0.7 : p.Y(h / 2)}
          width={Math.max(2.5, 3 * k)}
          height={(h / 2) * k + 0.7}
        />
        <pen.Label
          x={p.X(l / 2)}
          y={labelY}
          size={DIM_TEXT + 2}
          weight={800}
          letterSpacing={1}
          baseline="central"
          halo
        >
          {`${name.toUpperCase()} × ${piece.count}`}
        </pen.Label>
        <pen.Label x={p.X(l / 2)} y={labelY + 17} size={DIM_SMALL} baseline="central" halo>
          {slotText}
        </pen.Label>
        <PartLabels pen={pen} p={p} parts={piece.spaces16ths} mm={spaceMm(piece)} />
      </>
    ),
  });
};

/** A partition strip, slotted halfway down so the crossing strips slide together. */
const partitionStrip = (sheet: JobSheet, tint: BoardTint): Figure | null => {
  const l = sheet.length16ths || sheet.blankLength16ths;
  const h = sheet.width16ths || sheet.blankWidth16ths;
  if (l <= 0 || h <= 0) return null;
  const slots = usableParts(sheet.millScores16ths, l);
  const p = plan(l, h, { top: slots.length ? 24 : 10 }, 460, 110);
  return flatFigure({
    key: "strip",
    caption:
      slots.length > 0
        ? `Partition strip: ${slots.length - 1} slot${slots.length === 2 ? "" : "s"}, cut halfway down`
        : "Partition strip (no slot positions on the item)",
    p,
    w: l,
    h,
    tint,
    on: (pen) => (
      <>
        <Slots
          pen={pen}
          x={scoreLines(slots, l).map(p.X)}
          y={p.Y(0) - 0.7}
          width={Math.max(2.5, 3 * p.k)}
          height={(h / 2) * p.k + 0.7}
        />
        <PartLabels pen={pen} p={p} parts={slots} />
      </>
    ),
  });
};

/** Sheets and what is cut from each, one above the other. */
const cutSheets = (
  sheet: JobSheet,
  drawings: ReadonlyArray<DieSheetDrawing>,
  tint: BoardTint,
): Figure => {
  const all = stackDrawings(drawings);
  return {
    key: "sheet",
    caption: all.caption,
    width: all.width,
    height: all.height,
    flute: "vertical",
    draw: (pen, id) =>
      all.drawings.map((d, i) => (
        <CutSheet key={d.sheet.y} pen={pen} sheet={sheet} d={d} tint={tint} id={`${id}-${i}`} />
      )),
  };
};

/** A sheet and what is cut from it, the trim shaded round the die. */
function CutSheet({
  pen,
  sheet,
  d,
  tint,
  id,
}: {
  readonly pen: Pen;
  readonly sheet: JobSheet;
  readonly d: DieSheetDrawing;
  readonly tint: BoardTint;
  readonly id: string;
}) {
  return (
    <>
      <pen.Rect {...rectOf(d.sheet)} fill={SHEET_FILL} {...cutStyle(pen)} />
      {d.die && (
        <pen.Path d={trimOf(d.sheet, d.die)} fill={pen.ink} fillOpacity={0.28} fillRule="evenodd" />
      )}
      <pen.Board
        id={id}
        direction="vertical"
        tint={tint}
        extent={{ width: d.sheet.x + d.sheet.w, height: d.sheet.y + d.sheet.h }}
        shapes={d.pieces}
        strokeWidth={1.1}
      />
      {d.shaded.map((b) => (
        <pen.Rect key={`${b.x},${b.y}`} {...rectOf(b)} fill={pen.ink} fillOpacity={LONG_SHADE} />
      ))}
      {d.names.map((n) => (
        <pen.Label key={n.text} x={n.x} y={n.y} size={DIM_TEXT} weight={600} halo>
          {n.text}
        </pen.Label>
      ))}
      {d.key.map(({ x, y, text, swatch }) => (
        <Fragment key={text}>
          {swatch && (
            <>
              <pen.Rect {...rectOf(swatch)} fill={pen.boardFill(id, tint)} />
              {swatch.shaded && (
                <pen.Rect {...rectOf(swatch)} fill={pen.ink} fillOpacity={LONG_SHADE} />
              )}
              <pen.Rect {...rectOf(swatch)} fill="none" stroke={pen.ink} strokeWidth={1.1} />
            </>
          )}
          <pen.Label x={x} y={y} size={KEY_TEXT} weight={700}>
            {text}
          </pen.Label>
        </Fragment>
      ))}
      {d.die && (
        <>
          <pen.Rect
            {...rectOf(d.die)}
            fill="none"
            stroke={pen.ink}
            strokeWidth={1.4}
            strokeDasharray="5 3"
          />
          <PrintedMark pen={pen} sheet={sheet} box={d.die} />
        </>
      )}
      {d.lines.map((line) => (
        <pen.Line key={Object.values(line).join()} {...line} stroke={pen.ink} strokeWidth={0.9} />
      ))}
      {d.labels.map((l) => (
        <pen.Label
          key={`${l.x},${l.y}`}
          x={l.x}
          y={l.y}
          size={DIE_SHEET_TEXT}
          weight={l.bold ? 700 : 500}
          rotate={l.rotate}
          halo
        >
          {l.text}
        </pen.Label>
      ))}
      {d.pieceNote && (
        <>
          <pen.Label x={d.pieceNote.x} y={d.pieceNote.y} size={DIM_SMALL} halo>
            {d.pieceNote.text}
          </pen.Label>
          <pen.Label x={d.pieceNote.x} y={d.pieceNote.y + 16} size={DIM_TEXT} weight={600} halo>
            {d.pieceNote.size}
          </pen.Label>
        </>
      )}
    </>
  );
}

const sheetLayout = (sheet: JobSheet, tint: BoardTint): Figure | null => {
  const split = sheetSplit(sheet);
  if (!split || !sheet.board) return null;
  const { across, down, w: bw, l: bl } = split;
  const deckle = sheet.board.sheetDeckle16ths;
  const chop = sheet.board.sheetChop16ths;
  const p = plan(deckle, chop, {}, 260);
  const ox = (deckle - bw * across) / 2;
  const oy = (chop - bl * down) / 2;
  const blanks = Array.from({ length: across * down }, (_, i) => ({
    x: p.X(ox + (i % across) * bw),
    y: p.Y(oy + Math.floor(i / across) * bl),
    w: bw * p.k,
    h: bl * p.k,
  }));
  return {
    key: "sheet",
    caption: `Board sheet: ${across} × ${down} = ${across * down} out`,
    width: p.width,
    height: p.height,
    flute: "horizontal",
    draw: (pen, id) => (
      <>
        <pen.Rect
          x={p.x0}
          y={p.y0}
          width={deckle * p.k}
          height={chop * p.k}
          fill={SHEET_FILL}
          stroke={pen.ink}
          strokeWidth={1}
        />
        <pen.Board
          id={id}
          direction="horizontal"
          tint={tint}
          extent={p}
          shapes={blanks}
          strokeWidth={1.1}
        />
        <OverallDims pen={pen} p={p} w={deckle} h={chop} inchesOnly />
      </>
    ),
  };
};

/** A laminated box side on: the outer board (printed side out), the glue, the inner board. */
const laminateLayers = (sheet: JobSheet, inner: LaminatedInner | null): Figure => {
  const named = (name: string, flute: string | null | undefined) =>
    flute ? `${name} · ${flute} flute` : name;
  const glue = { label: "Glue", sub: "", h: 5, fill: "#cfc6b8" };
  const parts = isKit(sheet) ? (sheet.kitComponents ?? []) : [];
  const layers =
    parts.length > 1
      ? parts.flatMap((part, i) => [
          ...(i > 0 ? [glue] : []),
          {
            label: `Layer ${i + 1}`,
            sub: part.partNo,
            h: 26,
            fill: i % 2 === 0 ? KRAFT.blank : KRAFT.top,
          },
        ])
      : [
          {
            label: named("Outer", sheet.board?.fluteCode ?? sheet.fluteCode),
            sub: sheet.printed ? "printed side out" : "",
            h: 26,
            fill: KRAFT.blank,
          },
          glue,
          {
            label: inner
              ? named("Inner sleeve", inner.board?.fluteCode)
              : "Inner (not on the item)",
            sub: "",
            h: 20,
            fill: KRAFT.top,
          },
        ];
  let bottom = 12;
  const placed = layers.map((layer) => {
    const top = bottom;
    bottom += layer.h + 14;
    return { ...layer, top };
  });
  const step = 52 / 6;
  return {
    key: "layers",
    caption: "Laminate, side on",
    width: 250,
    height: Math.max(150, bottom + 12),
    draw: (pen) =>
      placed.map(({ label, sub, h, fill, top }) => (
        <Fragment key={top}>
          <pen.Rect
            x={6}
            y={top}
            width={52}
            height={h}
            fill={fill}
            stroke={pen.ink}
            strokeWidth={1.2}
          />
          {label !== glue.label && (
            <pen.Path
              // Up to each crest and down again, in two curves: react-pdf has no smooth `T`.
              d={Array.from({ length: 6 }, (_, i) => {
                const x = 6 + i * step;
                const crest = top + 2.5;
                const foot = top + h - 2.5;
                return `${i === 0 ? "M" : "L"}${x},${foot} Q${x + step / 4},${crest} ${x + step / 2},${crest} Q${x + (3 * step) / 4},${crest} ${x + step},${foot}`;
              }).join(" ")}
              fill="none"
              stroke={pen.ink}
              strokeWidth={1}
            />
          )}
          <pen.Label
            x={66}
            y={top + h / 2 - (sub ? 6 : 0)}
            size={DIM_TEXT + 1}
            weight={600}
            anchor="start"
          >
            {label}
          </pen.Label>
          {sub && (
            <pen.Label x={66} y={top + h / 2 + 9} size={DIM_SMALL} anchor="start" muted>
              {sub}
            </pen.Label>
          )}
        </Fragment>
      )),
  };
};

/** The drawings for one docket, side by side. */
export const docketFigures = (
  sheet: JobSheet,
  docket: DocketType,
  seeCad: boolean,
  inner: LaminatedInner | null,
): ReadonlyArray<Figure | MissingFigure> => {
  const chipboard = isChipboard(sheet);
  const boardTint = tintOf(sheet.board);
  // Chipboard has no flutes to hatch or to point along.
  const tint = chipboard ? { ...boardTint, fluteLine: boardTint.blank } : boardTint;
  const shape = productShape(sheet, docket);
  const missing = missingDrawing(sheet, docket, shape);
  const dieSheet = hasDieSheet(sheet);
  const manyUp = dieSheet || (sheet.board?.numberUp ?? 1) > 1;
  const die = dieSheetDrawing(sheet);
  const layout = dieSheet ? die && cutSheets(sheet, [die], tint) : sheetLayout(sheet, tint);
  const layers = docket === "laminated" && !sheet.kitOf ? laminateLayers(sheet, inner) : null;
  const figures = (): ReadonlyArray<Figure | MissingFigure | null> => {
    if (missing === "pieces") return [{ key: "missing", missing: MISSING.pieces }];
    const noBlank = missing && ({ key: "missing", missing: MISSING.blank } as const);
    if (shape === "partition") {
      const pieces = partitionPieces(sheet);
      // One scale for both pieces, as large as the row and the figure height allow.
      const k =
        pieces &&
        Math.min(
          600 / (pieces.long.length16ths + pieces.short.length16ths),
          130 / pieces.long.height16ths,
        );
      // Its pieces are of two sizes, so each is drawn where it lies, not as so many of one blank.
      const sheets = partitionSheetDrawings(sheet);
      return [
        ...(pieces && k !== null
          ? [
              partitionPiece(pieces.long, k, tint, partitionFlute(sheet, "long")),
              partitionPiece(pieces.short, k, tint, partitionFlute(sheet, "short")),
            ]
          : [partitionStrip(sheet, tint)]),
        sheets.length > 0 ? cutSheets(sheet, sheets, tint) : null,
        manyUp && !sheet.partition ? layout : null,
      ];
    }
    if (shape === "flat") return [noBlank ?? padDrawing(sheet, tint), layers, layout];
    const tray = shape === "tray";
    const product = seeCad ? seeCadFigure(tray) : productSketch(sheet, tray, tint);
    // With its sleeve known, a laminated box shows the layers on the sleeve's page.
    const above = [product, inner ? null : layers];
    if (docket === "labour") return above;
    const sleeve = docket === "laminated" && !!inner?.sleeve;
    const blank = tray
      ? trayBlank(sheet, tint)
      : sheet.dieCut
        ? dieCutBlank(sheet, tint)
        : slottedBlank(sheet, sleeve, tint);
    return [...above, noBlank ?? blank, manyUp ? layout : null];
  };
  return figures()
    .filter((f) => f !== null)
    .map((f) => (chipboard && "flute" in f ? { ...f, flute: undefined } : f));
};

/** The inner sleeve's page: the laminate side on, and the sleeve flat when it has a size. */
export const innerSleeveFigures = (
  sheet: JobSheet,
  inner: LaminatedInner,
): ReadonlyArray<Figure> => [
  laminateLayers(sheet, inner),
  ...(inner.sleeve ? [sleeveBlank(inner.sleeve, tintOf(inner.board))] : []),
];

export const NO_SLEEVE_TEXT =
  "No sleeve drawing: the outer box has no flap, depth and flap mill scores, or its cross scores do not add up to its blank length. Fix the item's scores before making the sleeve.";
