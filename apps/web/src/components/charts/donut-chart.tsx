import { defineChart } from "@tanstack/charts";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type CategoryPoint, chartColor } from "./charts";

/**
 * Parts of a whole as a ring. Its own module, because only this chart needs the library's
 * polar marks. Parts take `--chart-1..` in the order of `data`, so a part keeps its colour
 * when another is empty. Put the label, count and share of each part beside it as text: the
 * ring carries no labels.
 */
export function DonutChart({
  data,
  ariaLabel,
  height = 176,
  format = formatInteger,
  className,
}: {
  readonly data: ReadonlyArray<CategoryPoint>;
  readonly ariaLabel: string;
  readonly height?: number;
  readonly format?: (value: number) => string;
  readonly className?: string;
}) {
  const definition = useMemo(() => {
    const parts = data.map((d, i) => ({ ...d, fill: chartColor(i) })).filter((d) => d.value > 0);
    return defineChart({
      marks: [
        polar({
          inset: 2,
          marks: [
            radialArc(pie(parts, { value: "value", gapAngle: parts.length > 1 ? 0.025 : 0 }), {
              id: "donut",
              innerRadius: ({ radius }) => radius * 0.64,
              cornerRadius: 2,
              key: "label",
              z: "label",
              fill: (d) => d.fill,
            }),
          ],
          scales: { angle: null, radius: null },
        }),
      ],
      guides: false,
      scales: { x: null, y: null },
      tooltip: {
        use: tooltip,
        format: (p) => `${p.datum.label}: ${format(p.datum.value)}`,
      },
    });
  }, [data, format]);
  return (
    <Chart
      definition={definition}
      height={height}
      ariaLabel={ariaLabel}
      className={cn("rl-chart", className)}
    />
  );
}
