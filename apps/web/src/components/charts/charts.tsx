import { areaY, barX, barY, defineChart, lineY } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import { formatCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Dashboard charts on TanStack Charts. Each wrapper takes plain rows with a string
 * category and numeric value(s), and follows the dataviz mark specs: 2px lines with a
 * ~10% area wash, bars at most 24px thick with 4px rounded data-ends, hairline grids,
 * compact y ticks, and a tooltip on every chart. Series colours come from `--chart-N`
 * in a fixed order (see styles.css); text stays in the muted ink.
 */

export interface CategoryPoint {
  readonly label: string;
  readonly value: number;
}

export interface SeriesPoint {
  readonly label: string;
  readonly series: string;
  readonly value: number;
}

type ValueFormat = (value: number) => string;

const gridStyle = { stroke: "var(--chart-grid)", strokeWidth: 1 } as const;

/** One measure over ordered categories (months, weeks): line + soft area wash. */
export function TrendChart({
  data,
  ariaLabel,
  height = 260,
  format = formatCompact,
  valueLabel = "Value",
  color = "var(--chart-1)",
  className,
}: {
  readonly data: ReadonlyArray<CategoryPoint>;
  readonly ariaLabel: string;
  readonly height?: number;
  readonly format?: ValueFormat;
  readonly valueLabel?: string;
  readonly color?: string;
  readonly className?: string;
}) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          areaY(data, {
            id: "trend-area",
            x: "label",
            y: "value",
            fill: "url(#trend-fill)",
            fillOpacity: 1,
          }),
          lineY(data, {
            id: "trend-line",
            x: "label",
            y: "value",
            stroke: color,
            strokeWidth: 2,
          }),
          crosshair({ x: { label: false }, y: false }),
        ],
        scales: {
          x: {
            scale: () => scalePoint<string>().padding(0.02),
            axis: { ticks: { size: 0 }, line: false },
          },
          y: {
            scale: scaleLinear,
            nice: true,
            grid: gridStyle,
            axis: { ticks: { size: 0, format, count: 4 }, line: false },
          },
        },
        gradients: [
          {
            id: "trend-fill",
            x1: 0,
            y1: 1,
            x2: 0,
            y2: 0,
            stops: [
              { offset: 0, color, opacity: 0 },
              { offset: 1, color, opacity: 0.16 },
            ],
          },
        ],
        focus: "nearest-x",
        maxFocusDistance: Number.POSITIVE_INFINITY,
        tooltip: {
          use: tooltip,
          items: [{ channel: "y", label: valueLabel, text: (p) => format(p.yValue as number) }],
        },
      }),
    [data, format, valueLabel, color],
  );

  return (
    <Chart
      definition={definition}
      height={height}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}

const columnScales = (format: ValueFormat) => ({
  x: {
    scale: () => scaleBand<string>().padding(0.3),
    axis: { ticks: { size: 0 }, line: false as const },
  },
  y: {
    scale: scaleLinear,
    nice: true,
    grid: gridStyle,
    axis: { ticks: { size: 0, format, count: 4 }, line: false as const },
  },
});

/** One measure as columns over ordered categories. */
export function ColumnChart({
  data,
  ariaLabel,
  height = 260,
  format = formatCompact,
  valueLabel = "Value",
  color = "var(--chart-1)",
  className,
}: {
  readonly data: ReadonlyArray<CategoryPoint>;
  readonly ariaLabel: string;
  readonly height?: number;
  readonly format?: ValueFormat;
  readonly valueLabel?: string;
  readonly color?: string;
  readonly className?: string;
}) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barY(data, {
            id: "columns",
            x: "label",
            y: "value",
            fill: color,
            maxThickness: 24,
            radius: { end: 4 },
          }),
        ],
        scales: columnScales(format),
        tooltip: {
          use: tooltip,
          items: [{ channel: "y", label: valueLabel, text: (p) => format(p.yValue as number) }],
        },
      }),
    [data, format, valueLabel, color],
  );

  return (
    <Chart
      definition={definition}
      height={height}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}

/**
 * Columns stacked by series. Series take `--chart-1..` in the order of `series`, so a
 * series keeps its colour whatever the data holds.
 */
export function StackedColumnChart({
  data,
  series,
  ariaLabel,
  height = 260,
  format = formatCompact,
  className,
}: {
  readonly data: ReadonlyArray<SeriesPoint>;
  readonly series: ReadonlyArray<string>;
  readonly ariaLabel: string;
  readonly height?: number;
  readonly format?: ValueFormat;
  readonly className?: string;
}) {
  const definition = useMemo(() => {
    const colorOf = (name: string) => `var(--chart-${(series.indexOf(name) % 8) + 1})`;
    return defineChart({
      marks: [
        barY(data, {
          id: "stacked-columns",
          x: "label",
          y: "value",
          z: "series",
          fill: (d) => colorOf(d.series),
          maxThickness: 24,
          radius: { end: 4 },
          stroke: "var(--card)",
          strokeWidth: 1,
        }),
      ],
      scales: columnScales(format),
      focus: "group-x",
      tooltip: {
        use: tooltip,
        items: [{ channel: "y", text: (p) => format(p.yValue as number) }],
      },
    });
  }, [data, series, format]);

  return (
    <Chart
      definition={definition}
      height={height}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}

/** A ranking: horizontal bars, largest first, one colour. */
export function RankChart({
  data,
  ariaLabel,
  format = formatCompact,
  valueLabel = "Value",
  rowHeight = 30,
  className,
}: {
  readonly data: ReadonlyArray<CategoryPoint>;
  readonly ariaLabel: string;
  readonly format?: ValueFormat;
  readonly valueLabel?: string;
  readonly rowHeight?: number;
  readonly className?: string;
}) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barX(data, {
            id: "rank",
            x: "value",
            y: "label",
            fill: "var(--chart-1)",
            maxThickness: 16,
            radius: { end: 4 },
          }),
        ],
        scales: {
          x: {
            scale: scaleLinear,
            nice: true,
            grid: gridStyle,
            axis: { ticks: { size: 0, format, count: 4 }, line: false },
          },
          y: {
            scale: () => scaleBand<string>().padding(0.25),
            axis: { ticks: { size: 0 }, line: false },
          },
        },
        tooltip: {
          use: tooltip,
          items: [{ channel: "x", label: valueLabel, text: (p) => format(p.xValue as number) }],
        },
      }),
    [data, format, valueLabel],
  );

  return (
    <Chart
      definition={definition}
      height={Math.max(120, data.length * rowHeight + 32)}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}

/** A tiny trend line for stat tiles: no axes, no grid, no interaction. */
export function Sparkline({
  values,
  ariaLabel,
  height = 36,
  color = "var(--chart-1)",
  className,
}: {
  readonly values: ReadonlyArray<number>;
  readonly ariaLabel: string;
  readonly height?: number;
  readonly color?: string;
  readonly className?: string;
}) {
  const definition = useMemo(() => {
    const rows = values.map((value, index) => ({ index, value }));
    return defineChart({
      marks: [
        areaY(rows, { x: "index", y: "value", fill: color, fillOpacity: 0.1 }),
        lineY(rows, { x: "index", y: "value", stroke: color, strokeWidth: 1.75 }),
      ],
      scales: {
        x: { scale: scaleLinear },
        y: { scale: scaleLinear },
      },
      guides: false,
      keyboard: false,
      margin: { top: 2, bottom: 0, left: 0, right: 0 },
    });
  }, [values, color]);

  return (
    <Chart
      definition={definition}
      height={height}
      ariaLabel={ariaLabel}
      className={cn("rl-chart pointer-events-none", className)}
    />
  );
}
