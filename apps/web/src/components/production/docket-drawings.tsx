import type { DocketType, JobSheet } from "@rl-one/domain";
import { type ReactNode, useId } from "react";
import {
  DIM_SMALL,
  DIM_TEXT,
  docketFigures,
  type Figure,
  innerSleeveFigures,
  KRAFT_BLANK,
  type MissingFigure,
  NO_SLEEVE_TEXT,
  PAPER,
  type Pen,
} from "@/components/production/docket-figures";
import type { LaminatedInner } from "@/components/production/laminate-inner";
import { inchText, toMm } from "@/lib/units";

/**
 * The job sheet's drawings (docket-figures.tsx) in the page. They sit on a white panel of their
 * own, so kraft board and dark ink look the same in either theme and on paper.
 */

const INK = "#2b2621";
const MUTED = "#6f665c";
/** A paper-coloured outline behind text drawn over the hatched board. */
const halo = { stroke: PAPER, strokeWidth: 3, paintOrder: "stroke" } as const;
const turned = (x: number, y: number) => `rotate(-90 ${x} ${y})`;

const PAGE_PEN: Pen = {
  ink: INK,
  Rect: "rect",
  Line: "line",
  Path: "path",
  Circle: "circle",
  Polygon: "polygon",
  Label: ({
    x,
    y,
    size,
    weight,
    letterSpacing,
    anchor = "middle",
    baseline = "middle",
    halo: haloed,
    rotate,
    muted,
    fillOpacity,
    children,
  }) => (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      dominantBaseline={baseline === "alphabetic" ? undefined : baseline}
      fontSize={size}
      fontWeight={weight}
      letterSpacing={letterSpacing}
      transform={rotate ? turned(x, y) : undefined}
      fill={muted ? MUTED : INK}
      fillOpacity={fillOpacity}
      {...(haloed && halo)}
    >
      {children}
    </text>
  ),
  Dim: ({ x, y, size, anchor = "middle", rotate, small, inchesOnly, mm = toMm(size) }) => {
    const fontSize = small ? DIM_SMALL : DIM_TEXT;
    return (
      <text
        x={x}
        y={y}
        textAnchor={anchor}
        dominantBaseline="middle"
        fontSize={fontSize}
        // The tablet makes these bigger and leaves off the millimetres (`floorDrawing`).
        data-dim={small ? "small" : "size"}
        transform={rotate ? turned(x, y) : undefined}
        fill={INK}
        {...halo}
      >
        <tspan fontWeight={600}>{inchText(size)}</tspan>
        {!inchesOnly && (
          <tspan data-mm="" fill={MUTED} fontSize={fontSize * 0.85}>
            {" "}
            {mm}
          </tspan>
        )}
      </text>
    );
  },
  Board: ({ id, direction, tint, shapes, strokeWidth }) => {
    const vertical = direction === "vertical";
    const gap = 4.5;
    const width = vertical ? gap : 10;
    const height = vertical ? 10 : gap;
    const paint = { fill: `url(#${id})`, stroke: INK, strokeWidth };
    return (
      <>
        <defs>
          <pattern id={id} patternUnits="userSpaceOnUse" width={width} height={height}>
            <rect width={width} height={height} fill={tint.blank} />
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
        {shapes.map((s) =>
          typeof s === "string" ? (
            <polygon key={s} points={s} {...paint} />
          ) : (
            <rect key={`${s.x},${s.y}`} x={s.x} y={s.y} width={s.w} height={s.h} {...paint} />
          ),
        )}
      </>
    );
  },
  boardFill: (id) => `url(#${id})`,
  SleeveHatch: ({ id, box }) => (
    <>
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
      <rect x={box.x} y={box.y} width={box.w} height={box.h} fill={`url(#${id})`} />
    </>
  ),
};

/**
 * How tall a drawing may be: 170 units, plus half the room a one-page docket has to spare
 * (`--page-spare`, from `PrintSheet`), up to 260.
 */
const FIGURE_MAX_HEIGHT = "min(calc(170px + var(--page-spare, 0px) * 0.5), 260px)";

function DrawnFigure({ figure }: { readonly figure: Figure }) {
  const id = `drawing-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { caption, width, height, flute, legend } = figure;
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
        {figure.draw(PAGE_PEN, id)}
      </svg>
      <figcaption className="mt-0.5 flex text-[#6f665c] flex-wrap items-center justify-center gap-x-1.5 text-[10px]">
        {!flute && caption}
        {legend === "sleeve" && <SleeveKey />}
        {legend === "mirrored" && (
          <span className="font-semibold whitespace-nowrap text-[#2b2621]">Mirrored</span>
        )}
        {flute && (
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

function SleeveKey() {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#2b2621]">
      <svg viewBox="0 0 14 10" aria-hidden="true" className="h-2.5 w-3.5">
        <rect
          x={0.5}
          y={0.5}
          width={13}
          height={9}
          fill={KRAFT_BLANK}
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

function DrawingsRow({
  figures,
  children,
}: {
  readonly figures: ReadonlyArray<Figure | MissingFigure>;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex items-end gap-5 rounded-md bg-white p-1">
      {figures.map((f) =>
        "missing" in f ? (
          <div
            key={f.key}
            className="flex min-h-[130px] flex-1 flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-black p-4 text-center text-black"
          >
            <p className="text-[19px] leading-tight font-bold">{f.missing.text}</p>
            <p className="text-[14px] font-medium">{f.missing.note}</p>
          </div>
        ) : (
          <DrawnFigure key={f.key} figure={f} />
        ),
      )}
      {children}
    </div>
  );
}

export function InnerSleeveDrawings({
  sheet,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner;
}) {
  return (
    <DrawingsRow figures={innerSleeveFigures(sheet, inner)}>
      {!inner.sleeve && (
        <div className="flex h-[150px] max-w-[420px] items-center rounded-md border-2 border-dashed border-black p-3 text-[13px] font-semibold">
          {NO_SLEEVE_TEXT}
        </div>
      )}
    </DrawingsRow>
  );
}

export function DocketDrawings({
  sheet,
  docket,
  seeCad = false,
  inner = null,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  readonly seeCad?: boolean;
  readonly inner?: LaminatedInner | null;
}) {
  return <DrawingsRow figures={docketFigures(sheet, docket, seeCad, inner)} />;
}
