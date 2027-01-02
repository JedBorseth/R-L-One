import type { ComponentProps, ComponentType } from "react";
import { preloadable } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import type * as Library from "./chart-library";
import type * as Donut from "./donut-chart";

export { Sparkline } from "./sparkline";

/**
 * The dashboard charts, loaded on demand: the chart library is about 44 kB gzipped. Until it
 * arrives each holds its place with an empty box of its own height, so nothing below it moves.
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

/** The colour of the series or part at `index`: the chart tokens, in their fixed order. */
export const chartColor = (index: number) => `var(--chart-${(index % 8) + 1})`;

export const rankChartHeight = (rows: number, rowHeight: number) =>
  Math.max(120, rows * rowHeight + 32);

export const DEFAULT_HEIGHT = 260;

const library = (): Promise<typeof Library> => import("./chart-library");

function lazyChart<P extends { readonly className?: string; readonly height?: number }>(
  load: () => Promise<ComponentType<P>>,
  heightOf = (props: P) => props.height ?? DEFAULT_HEIGHT,
) {
  // Not React.lazy: that suspends each chart type the first time it renders, and React then
  // holds the chart back 300 ms after its placeholder showed, even with the library loaded.
  return preloadable(load, (props: P) => (
    <div
      aria-hidden="true"
      className={cn("rl-chart", props.className)}
      style={{ width: "100%", height: heightOf(props) }}
    />
  ));
}

type Props<K extends keyof typeof Library> = ComponentProps<(typeof Library)[K]>;

/** One measure over ordered categories (months, weeks): line + soft area wash. */
export const TrendChart = lazyChart<Props<"TrendChart">>(() => library().then((m) => m.TrendChart));

/** One measure as columns over ordered categories. */
export const ColumnChart = lazyChart<Props<"ColumnChart">>(() =>
  library().then((m) => m.ColumnChart),
);

/**
 * Columns stacked by series. Series take `--chart-1..` in the order of `series`, so a
 * series keeps its colour whatever the data holds.
 */
export const StackedColumnChart = lazyChart<Props<"StackedColumnChart">>(() =>
  library().then((m) => m.StackedColumnChart),
);

/** A ranking: horizontal bars, largest first, one colour. */
export const RankChart = lazyChart<Props<"RankChart">>(
  () => library().then((m) => m.RankChart),
  (p) => rankChartHeight(p.data.length, p.rowHeight ?? 30),
);

export const DonutChart = lazyChart<ComponentProps<(typeof Donut)["DonutChart"]>>(
  () => import("./donut-chart").then((m) => m.DonutChart),
  (p) => p.height ?? 176,
);
