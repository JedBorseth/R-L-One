import type { DocketType, InnerSleeveGeometry, JobSheet } from "@rl-one/domain";
import { createContext, type ReactNode, useContext, useId, useMemo } from "react";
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

/**
 * Drawings on the job sheet, made from the spec's sizes and scores and kept to scale: the
 * product as the customer sees it (a closed box, an open tray), the flat blank the machines
 * make with its scores and slots, a partition strip with its slots, and how blanks sit on
 * the board sheet. Flat drawings are hatched along the flutes, with the direction in the
 * caption: flutes run across the corrugator, along the deckle, and a blank's width (the
 * flap–depth–flap side) lies along the deckle, so a box's flutes run up its sides. Each drawing sizes itself to the room it gets; labels show inches with
 * millimetres beside them.
 */

export { boardLiner, type ProductShape, productShape } from "@/components/production/docket-facts";

/**
 * Kraft board on white with dark ink, the same on screen in either theme and on paper: the
 * drawings sit on their own white panel.
 */
const FACE_TOP = "#f2e6d2";
const FACE_LEFT = "#e2caa4";
const FACE_RIGHT = "#cfae80";
const FACE_INSIDE = "#d9bd92";
const BLANK_FILL = "#f6eddf";
const FLUTE_LINE = "#dcc7a6";
const PAPER = "#ffffff";
const INK = "#2b2621";
const MUTED = "#6f665c";

/**
 * The board's colours in the drawings: kraft brown, or white (white or coated top liner) so a
 * white job looks white on the docket. A white-top box is kraft inside.
 */
interface BoardTint {
  readonly top: string;
  readonly left: string;
  readonly right: string;
  readonly inside: string;
  readonly blank: string;
  readonly fluteLine: string;
  /** Chipboard: no flutes to hatch or to point along. */
  readonly noFlutes?: boolean;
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
const TintContext = createContext<BoardTint>(KRAFT_TINT);

/** Kraft or white, from the board's grade; null when the job has no board on its item. */

function BoardTinted({
  board,
  chipboard = false,
  children,
}: {
  readonly board: { readonly grade: string } | null;
  readonly chipboard?: boolean;
  readonly children: ReactNode;
}) {
  const liner = boardLiner(board);
  const tint = liner === null || liner === "kraft" ? KRAFT_TINT : WHITE_TINT;
  const value = useMemo(
    () => (chipboard ? { ...tint, fluteLine: tint.blank, noFlutes: true } : tint),
    [chipboard, tint],
  );
  return <TintContext.Provider value={value}>{children}</TintContext.Provider>;
}

/**
 * How tall a drawing may be: 170 units, plus half the room a one-page docket has to spare
 * (`--page-spare`, from `PrintSheet`), up to 260.
 */
const FIGURE_MAX_HEIGHT = "min(calc(170px + var(--page-spare, 0px) * 0.5), 260px)";

/** A figure that takes width in proportion to its drawing's aspect ratio. */
function Figure({
  caption,
  width,
  height,
  flute,
  legend,
  children,
}: {
  readonly caption: string;
  /** A key to something drawn, beside the flute direction. */
  readonly legend?: ReactNode;
  readonly width: number;
  readonly height: number;
  /**
   * Which way the flutes run in the drawing. A flat drawing shows only this under it; its
   * caption stays as the drawing's accessible name.
   */
  readonly flute?: FluteDirection;
  readonly children: ReactNode;
}) {
  const fluted = !useContext(TintContext).noFlutes;
  return (
    <figure
      className="flex min-w-0 flex-col items-center"
      style={{ flex: `${width / height} 1 0` }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={caption}
        className="h-auto w-full"
        style={{ maxHeight: FIGURE_MAX_HEIGHT }}
        preserveAspectRatio="xMidYMid meet"
      >
        {children}
      </svg>
      <figcaption className="mt-0.5 flex text-[#6f665c] flex-wrap items-center justify-center gap-x-1.5 text-[10px]">
        {(!flute || !fluted) && caption}
        {legend}
        {flute && fluted && (
          <span className="inline-flex items-center gap-0.5 rounded-sm border border-[#d6cfc4] px-1 whitespace-nowrap text-[#2b2621]">
            <svg
              viewBox="0 0 10 10"
              aria-hidden="true"
              className="size-2.5"
              style={flute === "horizontal" ? { transform: "rotate(90deg)" } : undefined}
            >
              <path
                d="M5 0.3 L8.6 4 H6.2 V6 H8.6 L5 9.7 L1.4 6 H3.8 V4 H1.4 Z"
                fill="currentColor"
              />
            </svg>
            Flute direction
          </span>
        )}
      </figcaption>
    </figure>
  );
}

/**
 * A board fill hatched along the flutes, for the flat drawings: `defs` goes inside the
 * figure's svg and `fill` on the shapes.
 */
function useFluteFill(direction: FluteDirection) {
  const tint = useContext(TintContext);
  const id = `flute-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const vertical = direction === "vertical";
  const gap = 4.5;
  const defs = (
    <defs>
      <pattern
        id={id}
        patternUnits="userSpaceOnUse"
        width={vertical ? gap : 10}
        height={vertical ? 10 : gap}
      >
        <rect width={vertical ? gap : 10} height={vertical ? 10 : gap} fill={tint.blank} />
        <line
          x1={vertical ? gap / 2 : 0}
          x2={vertical ? gap / 2 : 10}
          y1={vertical ? 0 : gap / 2}
          y2={vertical ? 10 : gap / 2}
          stroke={tint.fluteLine}
          strokeWidth={0.6}
        />
      </pattern>
    </defs>
  );
  return { fill: `url(#${id})`, defs, direction };
}

/**
 * Size labels on the drawings, in drawing units: large enough to read on a poor printer once
 * the drawing is scaled into the docket.
 */
const DIM_TEXT = 14;
const DIM_SMALL = 12;

/**
 * "19.125" with " 486" (mm) after it, centred on (x, y); `inchesOnly` leaves the millimetres
 * off (board sheets are bought and stocked in inches). The drawings leave off the inch mark
 * to keep the labels short; the docket's sizes below keep it.
 */
function Dim({
  x,
  y,
  size,
  anchor = "middle",
  rotate,
  small,
  inchesOnly,
  mm,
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
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      dominantBaseline="middle"
      fontSize={small ? DIM_SMALL : DIM_TEXT}
      // The tablet makes these bigger and leaves off the millimetres (`floorDrawing`).
      data-dim={small ? "small" : "size"}
      transform={rotate ? `rotate(-90 ${x} ${y})` : undefined}
      fill={INK}
      {...halo}
    >
      <tspan fontWeight={600}>{inchText(size)}</tspan>
      {!inchesOnly && (
        <tspan data-mm="" fill={MUTED} fontSize={(small ? DIM_SMALL : DIM_TEXT) * 0.85}>
          {" "}
          {mm ?? toMm(size)}
        </tspan>
      )}
    </text>
  );
}

// ---------------------------------------------------------------------------------------
// The product in three dimensions

const COS30 = Math.cos(Math.PI / 6);

/**
 * The finished box or tray in isometric view, L × W × D to scale (a very shallow or narrow
 * side is drawn at least a fifth of the longest so it stays readable). A printed job says so
 * in the caption only: PRINTED is stamped across the flat blank beside it.
 */
export function ProductSketch({
  sheet,
  tray,
}: {
  readonly sheet: JobSheet;
  readonly tray: boolean;
}) {
  // An open top: a tray, or a half-slotted box with no top flaps.
  const open = tray || isHalfSlotted(sheet);
  const tint = useContext(TintContext);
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
  const poly = (points: ReadonlyArray<readonly [number, number, number]>) =>
    points.map(([x, y, z]) => pt(x, y, z).join(",")).join(" ");
  const face = (
    points: ReadonlyArray<readonly [number, number, number]>,
    fill: string,
    key: string,
  ) => (
    <polygon
      key={key}
      points={poly(points)}
      fill={fill}
      stroke={INK}
      strokeWidth={1.2}
      strokeLinejoin="round"
    />
  );
  const frontLeft = pt(0, W, 0);
  const front = pt(L, W, 0);
  const frontRight = pt(L, 0, 0);
  const topLeft = pt(0, W, D);
  const product = tray ? "Finished tray" : open ? "Finished box, open top" : "Finished box";
  return (
    <Figure
      caption={sheet.printed ? `${product} · printed` : product}
      width={width}
      height={height}
    >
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
            "back-left",
          )}
          {face(
            [
              [0, 0, 0],
              [L, 0, 0],
              [L, 0, D],
              [0, 0, D],
            ],
            tint.left,
            "back-right",
          )}
          {face(
            [
              [0, 0, 0],
              [L, 0, 0],
              [L, W, 0],
              [0, W, 0],
            ],
            tint.top,
            "floor",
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
            "top",
          )}
          {/* The outer flaps meet along the middle of the top. */}
          <polyline
            points={poly([
              [0, W / 2, D],
              [L, W / 2, D],
            ])}
            stroke={INK}
            strokeWidth={1}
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
        "front-left",
      )}
      {face(
        [
          [L, 0, 0],
          [L, W, 0],
          [L, W, D],
          [L, 0, D],
        ],
        tint.right,
        "front-right",
      )}
      {/* Length along the front-left bottom edge, width along the front-right, depth up the left. */}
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
    </Figure>
  );
}

/**
 * In place of the finished box when the print page's "SEE CAD" option is on: the CAD is the
 * drawing to work from, so the docket says so instead of drawing the box.
 */
export function SeeCad({ open }: { readonly open: boolean }) {
  const width = 240;
  const height = 150;
  return (
    <Figure
      caption={open ? "Finished tray: see the CAD" : "Finished box: see the CAD"}
      width={width}
      height={height}
    >
      <rect
        x={6}
        y={6}
        width={width - 12}
        height={height - 12}
        rx={8}
        fill="none"
        stroke={INK}
        strokeWidth={3}
      />
      <text
        x={width / 2}
        y={height / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={44}
        fontWeight={800}
        letterSpacing={2}
        fill={INK}
      >
        SEE CAD
      </text>
    </Figure>
  );
}

/**
 * PRINTED across a printed job's flat drawing, drawn over the board but under the scores and
 * labels so they stay readable: as big as fits the rectangle at (x, y), w × h.
 */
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
    <text
      x={x + w / 2}
      y={y + h / 2}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={size}
      fontWeight={800}
      letterSpacing={size * 0.12}
      fill={INK}
      fillOpacity={0.5}
      data-watermark=""
    >
      PRINTED
    </text>
  );
}

// ---------------------------------------------------------------------------------------
// Flat drawings

interface Plan {
  readonly width: number;
  readonly height: number;
  /** Sixteenths → drawing units. */
  readonly k: number;
  readonly x0: number;
  readonly y0: number;
}

/** Room for a `w` × `h` (sixteenths) flat shape, at most `maxW` × `maxH` drawing units. */
const plan = (
  w: number,
  h: number,
  pad: { left: number; right: number; top: number; bottom: number },
  maxW = 460,
  maxH = 170,
): Plan => {
  const k = Math.min(maxW / Math.max(w, 1), maxH / Math.max(h, 1));
  // A very narrow shape still gets room for the rotated size label beside it.
  const extra = Math.max(0, 70 - h * k) / 2;
  return {
    width: w * k + pad.left + pad.right,
    height: h * k + pad.top + pad.bottom + 2 * extra,
    k,
    x0: pad.left,
    y0: pad.top + extra,
  };
};

/** A paper-coloured outline behind text drawn over the hatched board. */
const halo = { stroke: PAPER, strokeWidth: 3, paintOrder: "stroke" } as const;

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
  /** The size of the other side (sixteenths), to place right-hand labels. */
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

/**
 * A slotted box's blank as it leaves the flexo folder-gluer: the glue flap and four panels
 * along its length (cross scores), flap, depth and flap across its width (mill scores),
 * with a slot down each flap between panels. It is drawn turned half a turn, printed side
 * still up, so the glue flap is on the right and the panels and flaps read in reverse.
 */
export function SlottedBlank({
  sheet,
  sleeve = false,
}: {
  readonly sheet: JobSheet;
  /** A laminated outer: hatch where the inner sleeve is glued to the back of the body. */
  readonly sleeve?: boolean;
}) {
  const flute = useFluteFill("vertical");
  const hatchId = `sleeve-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const geo = slottedGeometry(sheet);
  if (!geo) return <PlainBlank sheet={sheet} />;
  const { blankLength: bl, blankWidth: bw, glue: g, bodyFrom: m1, bodyTo: m2 } = geo;
  const p = plan(bl, bw, { left: 32, right: 92, top: 24, bottom: 28 });
  // Drawn turned half a turn, printed side still up, so the glue flap is on the right.
  const X = (v: number) => p.x0 + (bl - v) * p.k;
  const Y = (v: number) => p.y0 + (bw - v) * p.k;
  const slot = Math.max(3, 4 / p.k) * p.k;
  return (
    <Figure
      caption={slottedCaption(sheet, geo, sleeve)}
      width={p.width}
      height={p.height}
      flute={flute.direction}
      legend={sleeve && <SleeveKey />}
    >
      {flute.defs}
      {sleeve && <SleeveHatch id={hatchId} />}
      <polygon
        points={slottedOutline(geo)
          .map(([x, y]) => `${X(x)},${Y(y)}`)
          .join(" ")}
        fill={flute.fill}
        {...cutStyle}
      />
      {sleeve && (
        <rect
          x={X(bl)}
          y={Y(m2)}
          width={(bl - g) * p.k}
          height={(m2 - m1) * p.k}
          fill={`url(#${hatchId})`}
        />
      )}
      <PrintedMark sheet={sheet} x={X(bl)} y={Y(m2)} w={(bl - g) * p.k} h={(m2 - m1) * p.k} />
      {/* Mill scores across the panels; cross scores down the body. */}
      {geo.millLines.map((y) => (
        <line key={`m${y}`} x1={X(g)} x2={X(bl)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
      ))}
      {g > 0 && <line x1={X(g)} x2={X(g)} y1={Y(m1)} y2={Y(m2)} {...scoreStyle} />}
      {geo.panelLines.map((x) => (
        <g key={`c${x}`}>
          <line x1={X(x)} x2={X(x)} y1={Y(m1)} y2={Y(m2)} {...scoreStyle} />
          {flapsOf(geo).map((flap) => (
            <rect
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
        </g>
      ))}
      {/* Labelled as drawn: left to right, top to bottom. */}
      <PartLabels p={p} parts={[...geo.cross].reverse()} side="top" along={bl} />
      <PartLabels p={p} parts={[...geo.mill].reverse()} side="right" along={bl} />
      <OverallDims p={p} w={bl} h={bw} />
    </Figure>
  );
}

/** Diagonal hatching for where the inner sleeve sits on the back of the outer. */
function SleeveHatch({ id }: { readonly id: string }) {
  return (
    <defs>
      <pattern
        id={id}
        patternUnits="userSpaceOnUse"
        width={7}
        height={7}
        patternTransform="rotate(45)"
      >
        <line x1={0} x2={0} y1={0} y2={7} stroke={INK} strokeWidth={1.4} strokeOpacity={0.75} />
      </pattern>
    </defs>
  );
}

/** The legend for the sleeve hatching, in a drawing's caption. */
function SleeveKey() {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#2b2621]">
      <svg viewBox="0 0 14 10" aria-hidden="true" className="h-2.5 w-3.5">
        <rect
          x={0.5}
          y={0.5}
          width={13}
          height={9}
          fill={BLANK_FILL}
          stroke={INK}
          strokeWidth={0.8}
        />
        {[-4, 1, 6, 11].map((x) => (
          <line key={x} x1={x} y1={9.5} x2={x + 9} y2={0.5} stroke={INK} strokeWidth={1} />
        ))}
      </svg>
      Inner sleeve on the back
    </span>
  );
}

/**
 * A laminated box's inner sleeve, flat: the outer's glue tab and panels, scored exactly where
 * the outer's cross scores are so the laminated blank folds as a box, as tall as the outer's
 * depth and with no flaps. Drawn mirrored, as it lies on the back of the outer (the outer
 * printed side down): its glue tab on the left, under the outer's.
 */
export function SleeveBlank({ sleeve }: { readonly sleeve: InnerSleeveGeometry }) {
  const flute = useFluteFill("vertical");
  const bl = sleeve.blankLength16ths;
  const bw = sleeve.blankWidth16ths;
  if (bl <= 0 || bw <= 0) return null;
  const cross = usableParts(sleeve.crossScores16ths, bl);
  const p = plan(bl, bw, { left: 32, right: 12, top: 24, bottom: 28 }, 460, 120);
  // Mirrored from the outer's drawing: the glue tab on the left.
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const glue = cross.length === 5 && (cross[0] ?? 0) < Math.min(...cross.slice(1));
  const g = glue ? (cross[0] ?? 0) : 0;
  const taper = Math.min(g * 0.7, bw * 0.15);
  const outline = glue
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
  return (
    <Figure
      caption="Inner sleeve, flat, mirrored: as it lies on the outer's back"
      width={p.width}
      height={p.height}
      flute={flute.direction}
      legend={<span className="font-semibold whitespace-nowrap text-[#2b2621]">Mirrored</span>}
    >
      {flute.defs}
      <polygon
        points={outline.map(([x = 0, y = 0]) => `${X(x)},${Y(y)}`).join(" ")}
        fill={flute.fill}
        {...cutStyle}
      />
      {scoreLines(cross, bl).map((x) => (
        <line key={x} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(bw)} {...scoreStyle} />
      ))}
      <text
        x={X((bl + g) / 2)}
        y={Y(bw / 2)}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={DIM_TEXT}
        fontWeight={700}
        letterSpacing={1}
        fill={INK}
        {...halo}
      >
        INNER SLEEVE · MIRRORED
      </text>
      {cross.length > 0 && <PartLabels p={p} parts={cross} side="top" along={bl} />}
      <OverallDims p={p} w={bl} h={bw} />
    </Figure>
  );
}

/** A die-cut tray's blank: the floor in the middle, a wall each side, corners folded in. */
export function TrayBlank({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("vertical");
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const { along: dx, across: dy } = trayFolds(sheet);
  if (sheet.length16ths <= 0 || sheet.width16ths <= 0 || dx <= 0 || dy <= 0) {
    return <DieCutBlank sheet={sheet} />;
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
  return (
    <Figure
      caption={`Blank: floor, walls and corners${sheet.dieRef ? ` · die ${sheet.dieRef}` : ""}`}
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect x={X(0)} y={Y(0)} width={bl * p.k} height={bw * p.k} fill={flute.fill} {...cutStyle} />
      {/* PRINTED along the near wall, clear of the floor's labels. */}
      <PrintedMark sheet={sheet} x={X(dx)} y={Y(bw - dy)} w={(bl - 2 * dx) * p.k} h={dy * p.k} />
      {[dx, bl - dx].map((x) => (
        <line key={`x${x}`} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(bw)} {...scoreStyle} />
      ))}
      {[dy, bw - dy].map((y) => (
        <line key={`y${y}`} x1={X(0)} x2={X(bl)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
      ))}
      {/* Each corner folds in on its diagonal. */}
      {corners.map(([x, y, sx, sy]) => {
        const cx = sx > 0 ? x : x + dx;
        const cy = sy > 0 ? y : y + dy;
        return (
          <line
            key={`${x}-${y}`}
            x1={X(cx)}
            y1={Y(cy)}
            x2={X(cx + sx * dx)}
            y2={Y(cy + sy * dy)}
            {...scoreStyle}
          />
        );
      })}
      <text
        x={X(bl / 2)}
        y={Y(bw / 2) - 9}
        textAnchor="middle"
        fontSize={DIM_SMALL}
        fill={MUTED}
        {...halo}
      >
        Floor
      </text>
      <text
        x={X(bl / 2)}
        y={Y(bw / 2) + 9}
        textAnchor="middle"
        fontSize={DIM_TEXT}
        fill={INK}
        {...halo}
      >
        <tspan fontWeight={600}>
          {inchText(bl - 2 * dx)} × {inchText(bw - 2 * dy)}
        </tspan>
      </text>
      <Dim x={X(bl / 2)} y={Y(dy / 2)} size={Math.round(dy)} small />
      <OverallDims p={p} w={bl} h={bw} />
    </Figure>
  );
}

/** The board a die-cut blank keeps all round, outside the die: half an inch, in sixteenths. */
const DIE_PERIMETER_16THS = 8;

/**
 * A die-cut blank's 0.5″ perimeter: the band shaded between the blank's edge and the dashed
 * line where the die's area starts, to scale but never thinner than 5 units so it shows on a
 * small drawing, and (with `callout`) "0.5″ perimeter all round" above the blank, pointing at
 * it. Nothing when the blank is too small to have one.
 */
function DiePerimeter({
  p,
  l,
  w,
  callout = true,
}: {
  readonly p: Plan;
  /** The blank's length (drawn across) and width (drawn down), sixteenths. */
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
    <g data-die-perimeter="">
      <path d={band} fill={INK} fillOpacity={0.28} fillRule="evenodd" />
      <rect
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
          <line
            x1={X(l / 2)}
            x2={X(l / 2)}
            y1={Y(0) - 7}
            y2={Y(m / 2)}
            stroke={INK}
            strokeWidth={1.2}
          />
          <circle cx={X(l / 2)} cy={Y(m / 2)} r={1.8} fill={INK} />
          <text
            x={X(l / 2)}
            y={Y(0) - 12}
            textAnchor="middle"
            fontSize={DIM_TEXT}
            fontWeight={700}
            fill={INK}
          >
            0.5″ perimeter all round
          </text>
        </>
      )}
    </g>
  );
}

/**
 * Any other die-cut blank: its outline and size with the die in the middle. A blank with no die
 * size that comes one off its sheet includes its trim, so the 0.5″ perimeter all round it is
 * drawn, with the size inside. Nothing when the die is drawn on its sheet instead.
 */
export function DieCutBlank({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("vertical");
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  if (bl <= 0 || bw <= 0 || dieOnSheet(sheet)) return null;
  const top = hasDieSheet(sheet) ? 10 : 30;
  const p = plan(bl, bw, { left: 32, right: 12, top, bottom: 28 }, 360, 170);
  const m = DIE_PERIMETER_16THS;
  const perimeter = !hasDieSheet(sheet);
  const inside = perimeter && bl > 4 * m && bw > 4 * m;
  const cx = p.x0 + (bl * p.k) / 2;
  const cy = p.y0 + (bw * p.k) / 2;
  return (
    <Figure
      caption={perimeter ? "Die-cut blank, 0.5″ perimeter all round" : "One die-cut piece"}
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} fill={flute.fill} {...cutStyle} />
      {perimeter && <DiePerimeter p={p} l={bl} w={bw} />}
      <PrintedMark sheet={sheet} x={p.x0} y={p.y0} w={bl * p.k} h={bw * p.k} />
      <text
        x={cx}
        y={inside ? cy - 9 : perimeter ? cy : p.y0 + 16}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize={DIM_TEXT}
        fontWeight={600}
        fill={INK}
        {...halo}
      >
        {pieceLabel(sheet)}
      </text>
      {inside && (
        <text
          x={cx}
          y={cy + 9}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={DIM_SMALL}
          fill={INK}
          {...halo}
        >
          inside the perimeter {inchText(bw - 2 * m)} × {inchText(bl - 2 * m)}
        </text>
      )}
      <OverallDims p={p} w={bl} h={bw} />
    </Figure>
  );
}

/** A blank with no scores to draw: its outline and size. */
export function PlainBlank({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("vertical");
  const bl = sheet.blankLength16ths;
  const bw = sheet.blankWidth16ths;
  const p = plan(bl, bw, { left: 32, right: 12, top: 10, bottom: 28 }, 360, 170);
  const note = plainBlankNote(sheet);
  return (
    <Figure caption={`Blank. ${note}`} width={p.width} height={p.height} flute={flute.direction}>
      {flute.defs}
      <rect x={p.x0} y={p.y0} width={bl * p.k} height={bw * p.k} fill={flute.fill} {...cutStyle} />
      <PrintedMark sheet={sheet} x={p.x0} y={p.y0} w={bl * p.k} h={bw * p.k} />
      <text
        x={p.x0 + (bl * p.k) / 2}
        y={p.y0 + 16}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={DIM_SMALL}
        fontWeight={600}
        fill={INK}
        {...halo}
      >
        {note}
      </text>
      <OverallDims p={p} w={bl} h={bw} />
    </Figure>
  );
}

/** What cannot be drawn, said in its place: a partition with no pieces, a box with no blank. */
function MissingFigure({
  missing,
}: {
  readonly missing: { readonly text: string; readonly note: string };
}) {
  return (
    <div className="flex min-h-[130px] flex-1 flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-black p-4 text-center text-black">
      <p className="text-[19px] leading-tight font-bold">{missing.text}</p>
      <p className="text-[14px] font-medium">{missing.note}</p>
    </div>
  );
}

/**
 * A pad or layer sheet: its size, and any scores across it. A die-cut one is drawn as its
 * blank, with the 0.5″ perimeter all round when the blank includes its trim (`DieCutBlank`).
 */
export function PadDrawing({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("vertical");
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
  return (
    <Figure
      caption={
        perimeter
          ? "Die-cut blank, 0.5″ perimeter all round"
          : sheet.dieCut
            ? "One die-cut piece"
            : "One pad"
      }
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect x={X(0)} y={Y(0)} width={l * p.k} height={w * p.k} fill={flute.fill} {...cutStyle} />
      {perimeter && <DiePerimeter p={p} l={l} w={w} callout={cross.length === 0} />}
      <PrintedMark sheet={sheet} x={X(0)} y={Y(0)} w={l * p.k} h={w * p.k} />
      {scoreLines(cross, l).map((x) => (
        <line key={`x${x}`} x1={X(x)} x2={X(x)} y1={Y(0)} y2={Y(w)} {...scoreStyle} />
      ))}
      {scoreLines(mill, w).map((y) => (
        <line key={`y${y}`} x1={X(0)} x2={X(l)} y1={Y(y)} y2={Y(y)} {...scoreStyle} />
      ))}
      {cross.length > 0 && <PartLabels p={p} parts={cross} side="top" along={l} />}
      {mill.length > 0 && <PartLabels p={p} parts={mill} side="right" along={l} />}
      <OverallDims p={p} w={l} h={w} />
    </Figure>
  );
}

/**
 * One kind of partition piece, flat: its length and height, with a slot cut halfway at each
 * crossing, from the top on a long piece and from the bottom on a short one. `k` (drawing
 * units per sixteenth) is shared by the long and short pieces so they draw to one scale.
 */
export function PartitionPieceDrawing({
  piece,
  k,
  direction,
}: {
  readonly piece: PartitionPiece;
  readonly k: number;
  /** The way its sheet lays it (`partitionFlute`). */
  readonly direction: FluteDirection;
}) {
  const flute = useFluteFill(direction);
  const l = piece.length16ths;
  const h = piece.height16ths;
  // Room under the piece for its size, then its name and slots, however narrow it is.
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
  return (
    <Figure
      caption={`${name} × ${piece.count}: ${slotText}, cut halfway`}
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect x={X(0)} y={Y(0)} width={l * k} height={h * k} fill={flute.fill} {...cutStyle} />
      {slots.map((x) => (
        <rect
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
      <text
        x={X(l / 2)}
        y={labelY}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={DIM_TEXT + 2}
        fontWeight={800}
        letterSpacing={1}
        fill={INK}
        {...halo}
      >
        {name.toUpperCase()} × {piece.count}
      </text>
      <text
        x={X(l / 2)}
        y={labelY + 17}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={DIM_SMALL}
        fill={INK}
        {...halo}
      >
        {slotText}
      </text>
      <PartLabels p={p} parts={piece.spaces16ths} side="top" along={l} mm={spaceMm(piece)} />
      <OverallDims p={p} w={l} h={h} mm={{ w: piece.lengthMm, h: piece.heightMm }} />
    </Figure>
  );
}

/**
 * A partition strip: its length and height, with a slot cut halfway down at each slot
 * position so the crossing strips slide together.
 */
export function PartitionStrip({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("vertical");
  const l = sheet.length16ths || sheet.blankLength16ths;
  const h = sheet.width16ths || sheet.blankWidth16ths;
  if (l <= 0 || h <= 0) return null;
  const slots = usableParts(sheet.millScores16ths, l);
  const p = plan(l, h, { left: 32, right: 12, top: slots.length ? 24 : 10, bottom: 28 }, 460, 110);
  const X = (v: number) => p.x0 + v * p.k;
  const Y = (v: number) => p.y0 + v * p.k;
  const slotW = Math.max(2.5, 3 * p.k);
  return (
    <Figure
      caption={
        slots.length > 0
          ? `Partition strip: ${slots.length - 1} slot${slots.length === 2 ? "" : "s"}, cut halfway down`
          : "Partition strip (no slot positions on the item)"
      }
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect x={X(0)} y={Y(0)} width={l * p.k} height={h * p.k} fill={flute.fill} {...cutStyle} />
      {scoreLines(slots, l).map((x) => (
        <rect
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
    </Figure>
  );
}

/**
 * A die on its sheet: the pieces inside the dashed finished size, the trim shaded round them,
 * and both sizes marked (`dieSheetDrawing`).
 */
export function DieSheetLayout({ sheet }: { readonly sheet: JobSheet }) {
  const d = dieSheetDrawing(sheet);
  return d && <CutSheets sheet={sheet} drawings={[d]} />;
}

/** Sheets and what is cut from each, one above the other. */
function CutSheets({
  sheet,
  drawings,
}: {
  readonly sheet: JobSheet;
  readonly drawings: ReadonlyArray<DieSheetDrawing>;
}) {
  const flute = useFluteFill("vertical");
  const all = stackDrawings(drawings);
  return (
    <Figure caption={all.caption} width={all.width} height={all.height} flute={flute.direction}>
      {flute.defs}
      {all.drawings.map((d) => (
        <CutSheet key={d.sheet.y} sheet={sheet} d={d} fill={flute.fill} />
      ))}
    </Figure>
  );
}

/** A sheet and what is cut from it, drawn from its worked-out measurements. */
function CutSheet({
  sheet,
  d,
  fill,
}: {
  readonly sheet: JobSheet;
  readonly d: DieSheetDrawing;
  readonly fill: string;
}) {
  return (
    <>
      <rect
        x={d.sheet.x}
        y={d.sheet.y}
        width={d.sheet.w}
        height={d.sheet.h}
        fill="#ebe6df"
        {...cutStyle}
      />
      {d.trim && <path d={d.trim} fill={INK} fillOpacity={0.28} fillRule="evenodd" />}
      {d.pieces.map((b) => (
        <rect
          key={`${b.x},${b.y}`}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          fill={fill}
          stroke={INK}
          strokeWidth={1.1}
        />
      ))}
      {d.shaded.map((b) => (
        <rect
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
        <text
          key={n.text}
          x={n.x}
          y={n.y}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={DIM_TEXT}
          fontWeight={600}
          fill={INK}
          {...halo}
        >
          {n.text}
        </text>
      ))}
      {d.key.map(({ x, y, text, swatch: s }) => (
        <g key={text}>
          {s && (
            <>
              <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={fill} />
              <rect
                x={s.x}
                y={s.y}
                width={s.w}
                height={s.h}
                fill={INK}
                fillOpacity={s.shaded ? LONG_SHADE : 0}
                stroke={INK}
                strokeWidth={1.1}
              />
            </>
          )}
          <text
            x={x}
            y={y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={KEY_TEXT}
            fontWeight={700}
            fill={INK}
          >
            {text}
          </text>
        </g>
      ))}
      {d.die && (
        <>
          <rect
            x={d.die.x}
            y={d.die.y}
            width={d.die.w}
            height={d.die.h}
            fill="none"
            stroke={INK}
            strokeWidth={1.4}
            strokeDasharray="5 3"
          />
          <PrintedMark sheet={sheet} x={d.die.x} y={d.die.y} w={d.die.w} h={d.die.h} />
        </>
      )}
      {d.lines.map((line) => (
        <line key={Object.values(line).join()} {...line} stroke={INK} strokeWidth={0.9} />
      ))}
      {d.labels.map((l) => (
        <text
          key={`${l.x},${l.y}`}
          x={l.x}
          y={l.y}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={DIE_SHEET_TEXT}
          fontWeight={l.bold ? 700 : 500}
          transform={l.rotate ? `rotate(-90 ${l.x} ${l.y})` : undefined}
          fill={INK}
          {...halo}
        >
          {l.text}
        </text>
      ))}
      {d.pieceNote && (
        <>
          <text
            x={d.pieceNote.x}
            y={d.pieceNote.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={DIM_SMALL}
            fill={INK}
            {...halo}
          >
            {d.pieceNote.text}
          </text>
          <text
            x={d.pieceNote.x}
            y={d.pieceNote.y + 16}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={DIM_TEXT}
            fontWeight={600}
            fill={INK}
            {...halo}
          >
            {d.pieceNote.size}
          </text>
        </>
      )}
    </>
  );
}

/**
 * How the blanks sit on the board sheet, number out width × length, with the trim; inches only.
 * A die cut with a finished size or several out has `DieSheetLayout` instead.
 */
export function SheetLayout({ sheet }: { readonly sheet: JobSheet }) {
  const flute = useFluteFill("horizontal");
  const split = sheetSplit(sheet);
  if (!split || !sheet.board) return null;
  const { across, down, w: bw, l: bl } = split;
  const deckle = sheet.board.sheetDeckle16ths;
  const chop = sheet.board.sheetChop16ths;
  const p = plan(deckle, chop, { left: 32, right: 12, top: 10, bottom: 28 }, 260, 170);
  const ox = (deckle - bw * across) / 2;
  const oy = (chop - bl * down) / 2;
  return (
    <Figure
      caption={`Board sheet: ${across} × ${down} = ${across * down} out`}
      width={p.width}
      height={p.height}
      flute={flute.direction}
    >
      {flute.defs}
      <rect
        x={p.x0}
        y={p.y0}
        width={deckle * p.k}
        height={chop * p.k}
        fill="#ebe6df"
        stroke={INK}
        strokeWidth={1}
      />
      {Array.from({ length: across * down }, (_, i) => {
        const col = i % across;
        const row = Math.floor(i / across);
        return (
          <rect
            key={i}
            x={p.x0 + (ox + col * bw) * p.k}
            y={p.y0 + (oy + row * bl) * p.k}
            width={bw * p.k}
            height={bl * p.k}
            fill={flute.fill}
            stroke={INK}
            strokeWidth={1.1}
          />
        );
      })}
      <OverallDims p={p} w={deckle} h={chop} inchesOnly />
    </Figure>
  );
}

/**
 * A laminated box side on: the outer board (printed side out), the glue, then the inner
 * sleeve's board, each named by its flute.
 */
export function LaminateLayers({
  sheet,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner | null | undefined;
}) {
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
  return (
    <Figure caption="Laminate, side on" width={width} height={height}>
      {layers.map((layer) => {
        const top = y;
        y += layer.h + 14;
        const waves = 6;
        const step = 52 / waves;
        return (
          <g key={layer.key}>
            <rect
              x={6}
              y={top}
              width={52}
              height={layer.h}
              fill={layer.fill}
              stroke={INK}
              strokeWidth={1.2}
            />
            {layer.corrugated && (
              <path
                d={Array.from({ length: waves }, (_, i) => {
                  const x = 6 + i * step;
                  return `${i === 0 ? "M" : "L"}${x},${top + layer.h - 2.5} Q${x + step / 4},${top + 2.5} ${x + step / 2},${top + 2.5} T${x + step},${top + layer.h - 2.5}`;
                }).join(" ")}
                fill="none"
                stroke={INK}
                strokeWidth={1}
              />
            )}
            <text
              x={66}
              y={top + layer.h / 2 - (layer.sub ? 6 : 0)}
              dominantBaseline="middle"
              fontSize={DIM_TEXT + 1}
              fontWeight={600}
              fill={INK}
            >
              {layer.label}
            </text>
            {layer.sub && (
              <text
                x={66}
                y={top + layer.h / 2 + 9}
                dominantBaseline="middle"
                fontSize={DIM_SMALL}
                fill={MUTED}
              >
                {layer.sub}
              </text>
            )}
          </g>
        );
      })}
    </Figure>
  );
}

/** The inner sleeve's page: the laminate side on, and the sleeve flat. */
export function InnerSleeveDrawings({
  sheet,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner;
}) {
  return (
    <BoardTinted board={inner.board}>
      <div className="flex items-end gap-5 rounded-md bg-white p-1">
        <LaminateLayers sheet={sheet} inner={inner} />
        {inner.sleeve ? (
          <SleeveBlank sleeve={inner.sleeve} />
        ) : (
          <div className="flex h-[150px] max-w-[420px] items-center rounded-md border-2 border-dashed border-black p-3 text-[13px] font-semibold">
            No sleeve drawing: the outer box has no flap, depth and flap mill scores, or its cross
            scores do not add up to its blank length. Fix the item's scores before making the
            sleeve.
          </div>
        )}
      </div>
    </BoardTinted>
  );
}

/**
 * The drawings for one docket, side by side: what the product looks like, the blank or
 * piece the machines make, and the board sheet when several come off one sheet.
 */
export function DocketDrawings({
  sheet,
  docket,
  seeCad = false,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  /** SEE CAD in place of the finished box or tray. */
  readonly seeCad?: boolean;
  /** A laminated box's inner sleeve, drawn on the back of the outer's blank. */
  readonly inner?: LaminatedInner | null;
}) {
  const shape = productShape(sheet, docket);
  const dieSheet = hasDieSheet(sheet);
  const manyUp = dieSheet || (sheet.board?.numberUp ?? 1) > 1;
  const layout = dieSheet ? (
    <DieSheetLayout key="sheet" sheet={sheet} />
  ) : (
    <SheetLayout key="sheet" sheet={sheet} />
  );
  const figures: Array<ReactNode> = [];
  const missing = missingDrawing(sheet, docket, shape);
  if (missing === "pieces") {
    figures.push(<MissingFigure key="missing" missing={MISSING.pieces} />);
  } else if (shape === "partition") {
    const pieces = partitionPieces(sheet);
    if (pieces) {
      // One scale for both pieces, as large as the row and the figure height allow.
      const k = Math.min(
        600 / (pieces.long.length16ths + pieces.short.length16ths),
        130 / pieces.long.height16ths,
      );
      figures.push(
        <PartitionPieceDrawing
          key="long"
          piece={pieces.long}
          k={k}
          direction={partitionFlute(sheet, "long")}
        />,
      );
      figures.push(
        <PartitionPieceDrawing
          key="short"
          piece={pieces.short}
          k={k}
          direction={partitionFlute(sheet, "short")}
        />,
      );
    } else {
      figures.push(<PartitionStrip key="strip" sheet={sheet} />);
    }
    // Its pieces are of two sizes, so each is drawn where it lies, not as so many of one blank.
    const sheets = partitionSheetDrawings(sheet);
    if (sheets.length > 0) figures.push(<CutSheets key="sheets" sheet={sheet} drawings={sheets} />);
    if (manyUp && !sheet.partition) figures.push(layout);
  } else if (shape === "flat") {
    figures.push(
      missing ? (
        <MissingFigure key="missing" missing={MISSING.blank} />
      ) : (
        <PadDrawing key="pad" sheet={sheet} />
      ),
    );
    if (docket === "laminated" && !sheet.kitOf) {
      figures.push(<LaminateLayers key="layers" sheet={sheet} inner={inner} />);
    }
    figures.push(layout);
  } else {
    figures.push(
      seeCad ? (
        <SeeCad key="product" open={shape === "tray"} />
      ) : (
        <ProductSketch key="product" sheet={sheet} tray={shape === "tray"} />
      ),
    );
    // A laminated box with its sleeve known shows the layers on the sleeve's page.
    if (docket === "laminated" && !inner && !sheet.kitOf) {
      figures.push(<LaminateLayers key="layers" sheet={sheet} inner={inner} />);
    }
    if (docket !== "labour") {
      figures.push(
        missing ? (
          <MissingFigure key="missing" missing={MISSING.blank} />
        ) : shape === "tray" ? (
          <TrayBlank key="blank" sheet={sheet} />
        ) : sheet.dieCut ? (
          <DieCutBlank key="blank" sheet={sheet} />
        ) : (
          <SlottedBlank
            key="blank"
            sheet={sheet}
            sleeve={docket === "laminated" && !!inner?.sleeve}
          />
        ),
      );
      if (manyUp) figures.push(layout);
    }
  }
  return (
    <BoardTinted board={sheet.board} chipboard={isChipboard(sheet)}>
      <div className="flex items-end gap-5 rounded-md bg-white p-1">{figures}</div>
    </BoardTinted>
  );
}
