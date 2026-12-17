import { type ComponentProps, type ComponentType, lazy, Suspense } from "react";
import { cn } from "@/lib/utils";
import type * as Library from "./chart-library";
import type * as Donut from "./donut-chart";

/** Plain SVG, without the chart library; re-exported for the pages that import it from here. */
export { Sparkline } from "./sparkline";

/**
 * The dashboard charts (see `chart-library.tsx`), loaded on demand: the chart library is
 * about 44 kB gzipped, so pages that show a chart don't wait for it before they render.
 * Until it arrives, each chart holds its place with an empty box of its own height, so
 * nothing below it moves.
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

/** A rank chart's height: one row per bar plus the axis. */
export const rankChartHeight = (rows: number, rowHeight: number) =>
  Math.max(120, rows * rowHeight + 32);

const DEFAULT_HEIGHT = 260;

const library = (): Promise<typeof Library> => import("./chart-library");

function lazyChart<P extends { readonly className?: string }>(
  load: () => Promise<ComponentType<P>>,
  heightOf: (props: P) => number,
) {
  const Loaded = lazy(() => load().then((Chart) => ({ default: Chart })));
  return function LazyChart(props: P) {
    return (
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className={cn("rl-chart", props.className)}
            style={{ width: "100%", height: heightOf(props) }}
          />
        }
      >
        {/* biome-ignore lint/suspicious/noExplicitAny: React.lazy loses the generic props. */}
        <Loaded {...(props as any)} />
      </Suspense>
    );
  };
}

type Props<K extends keyof typeof Library> = ComponentProps<(typeof Library)[K]>;

/** One measure over ordered categories (months, weeks): line + soft area wash. */
export const TrendChart = lazyChart<Props<"TrendChart">>(
  () => library().then((m) => m.TrendChart),
  (p) => p.height ?? DEFAULT_HEIGHT,
);

/** One measure as columns over ordered categories. */
export const ColumnChart = lazyChart<Props<"ColumnChart">>(
  () => library().then((m) => m.ColumnChart),
  (p) => p.height ?? DEFAULT_HEIGHT,
);

/**
 * Columns stacked by series. Series take `--chart-1..` in the order of `series`, so a
 * series keeps its colour whatever the data holds.
 */
export const StackedColumnChart = lazyChart<Props<"StackedColumnChart">>(
  () => library().then((m) => m.StackedColumnChart),
  (p) => p.height ?? DEFAULT_HEIGHT,
);

/** A ranking: horizontal bars, largest first, one colour. */
export const RankChart = lazyChart<Props<"RankChart">>(
  () => library().then((m) => m.RankChart),
  (p) => rankChartHeight(p.data.length, p.rowHeight ?? 30),
);

/** Parts of a whole (five or fewer), with each part's name, count and share written beside it. */
export const DonutChart = lazyChart<ComponentProps<(typeof Donut)["DonutChart"]>>(
  () => import("./donut-chart").then((m) => m.DonutChart),
  (p) => p.height ?? 176,
);
