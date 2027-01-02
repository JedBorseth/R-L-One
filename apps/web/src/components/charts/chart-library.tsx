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
import {
  type CategoryPoint,
  chartColor,
  DEFAULT_HEIGHT,
  rankChartHeight,
  type SeriesPoint,
} from "./charts";

/**
 * The charts of `./charts`, which loads this module, and the chart library with it, only when one
 * first renders. Bars are at most 24px thick, with 4px rounded ends.
 */

type ValueFormat = (value: number) => string;

interface ChartProps {
  readonly ariaLabel: string;
  readonly height?: number;
  readonly format?: ValueFormat;
  readonly className?: string;
}

interface PointsProps extends ChartProps {
  readonly data: ReadonlyArray<CategoryPoint>;
  readonly valueLabel?: string;
  readonly color?: string;
}

const categoryAxis = { ticks: { size: 0 }, line: false } as const;
const bands = (padding: number) => ({
  scale: () => scaleBand<string>().padding(padding),
  axis: categoryAxis,
});
const valueScale = (format: ValueFormat) => ({
  scale: scaleLinear,
  nice: true,
  grid: { stroke: "var(--chart-grid)", strokeWidth: 1 },
  axis: { ticks: { size: 0, format, count: 4 }, line: false as const },
});

export function TrendChart({
  data,
  ariaLabel,
  height = DEFAULT_HEIGHT,
  format = formatCompact,
  valueLabel = "Value",
  color = "var(--chart-1)",
  className,
}: PointsProps) {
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
          lineY(data, { id: "trend-line", x: "label", y: "value", stroke: color, strokeWidth: 2 }),
          crosshair({ x: { label: false }, y: false }),
        ],
        scales: {
          x: { scale: () => scalePoint<string>().padding(0.02), axis: categoryAxis },
          y: valueScale(format),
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

export function ColumnChart({
  data,
  ariaLabel,
  height = DEFAULT_HEIGHT,
  format = formatCompact,
  valueLabel = "Value",
  color = "var(--chart-1)",
  className,
}: PointsProps) {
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
        scales: { x: bands(0.3), y: valueScale(format) },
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

export function StackedColumnChart({
  data,
  series,
  ariaLabel,
  height = DEFAULT_HEIGHT,
  format = formatCompact,
  className,
}: ChartProps & {
  readonly data: ReadonlyArray<SeriesPoint>;
  readonly series: ReadonlyArray<string>;
}) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barY(data, {
            id: "stacked-columns",
            x: "label",
            y: "value",
            z: "series",
            fill: (d) => chartColor(series.indexOf(d.series)),
            maxThickness: 24,
            radius: { end: 4 },
            stroke: "var(--card)",
            strokeWidth: 1,
          }),
        ],
        scales: { x: bands(0.3), y: valueScale(format) },
        focus: "group-x",
        tooltip: {
          use: tooltip,
          items: [{ channel: "y", text: (p) => format(p.yValue as number) }],
        },
      }),
    [data, series, format],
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

export function RankChart({
  data,
  ariaLabel,
  format = formatCompact,
  valueLabel = "Value",
  rowHeight = 30,
  className,
}: Omit<PointsProps, "height" | "color"> & { readonly rowHeight?: number }) {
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
        scales: { x: valueScale(format), y: bands(0.25) },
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
      height={rankChartHeight(data.length, rowHeight)}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}
