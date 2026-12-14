import { cn } from "@/lib/utils";

/** Logical width of the drawing; the SVG stretches it to its box. */
const WIDTH = 100;
/** Room above the highest point so the line is not clipped. */
const TOP = 2;

/**
 * A tiny trend line for stat tiles: no axes, no grid, no interaction. Plain SVG rather than
 * TanStack Charts, so a page with a stat tile does not load the chart library. Drawn like the
 * charts: a 1.75px line over a ~10% area wash down to zero.
 */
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
  const points = values.filter(Number.isFinite);
  // The y range always takes in zero, the area's baseline.
  const low = Math.min(0, ...points);
  const high = Math.max(0, ...points);
  const span = high - low || 1;
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * WIDTH : WIDTH / 2);
  const y = (v: number) => TOP + ((high - v) / span) * (height - TOP);
  const line = points.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(v)}`).join("");
  const area = points.length > 0 ? `${line}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z` : "";

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      viewBox={`0 0 ${WIDTH} ${height}`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      className={cn("pointer-events-none block overflow-visible", className)}
    >
      {points.length > 0 && (
        <>
          <path d={area} fill={color} fillOpacity={0.1} />
          <path
            d={line}
            fill="none"
            stroke={color}
            strokeWidth={1.75}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
    </svg>
  );
}
