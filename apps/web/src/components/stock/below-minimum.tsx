import type { MinimumStockLine } from "@rl-one/domain";
import { CircleCheckIcon } from "lucide-react";
import { Code, EmptyMessage } from "@/components/app/page";
import { formatInteger, formatNumber } from "@/lib/format";
import { describePartNo } from "@/lib/units";
import { categoryLabels } from "./model";

/**
 * Whether a part of the re-order list is short of its minimum: the list also has parts at their
 * re-order level that are still above it.
 */
export const isBelowMinimum = (line: { readonly shortfall: number }) => line.shortfall > 0;

/**
 * Parts short of their minimum, worst first: a bar of how much of the minimum is covered
 * by free stock (solid) and stock on order (light), and the shortfall.
 */
export function BelowMinimumList({
  lines,
  limit = 6,
  onSelect,
}: {
  readonly lines: ReadonlyArray<MinimumStockLine>;
  readonly limit?: number;
  readonly onSelect: (partId: number) => void;
}) {
  if (lines.length === 0) {
    return (
      <EmptyMessage
        icon={CircleCheckIcon}
        title="Every part is at or above its minimum"
        description="Parts show here when free stock plus stock on order drops below the minimum."
      />
    );
  }
  const worst = [...lines]
    .sort((a, b) => coverage(a) - coverage(b) || b.shortfall - a.shortfall)
    .slice(0, limit);
  return (
    <ul className="-mx-2">
      {worst.map((line) => {
        const free = Math.max(0, line.free) / line.minStock;
        const onOrder = Math.max(0, line.onOrder) / line.minStock;
        return (
          <li key={line.partId}>
            <button
              type="button"
              onClick={() => onSelect(line.partId)}
              className="hover:bg-muted/60 focus-visible:ring-ring/50 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-lg px-2 py-2.5 text-left transition-colors outline-none focus-visible:ring-[3px]"
            >
              <div className="flex min-w-0 items-baseline gap-2">
                <Code>{describePartNo(line.partNo)}</Code>
                <span className="text-muted-foreground truncate text-sm">
                  {describePartNo(line.description) || categoryLabels[line.category]}
                </span>
              </div>
              <div className="text-right text-sm">
                <span className="text-warning-ink font-medium tabular">
                  −{formatInteger(line.shortfall)}
                </span>
              </div>
              <div
                className="bg-muted flex h-1.5 overflow-hidden rounded-full"
                role="img"
                aria-label={`${Math.round((free + onOrder) * 100)}% of minimum covered`}
              >
                <div className="bg-warning h-full" style={{ width: pct(free) }} />
                <div className="bg-warning/35 h-full" style={{ width: pct(onOrder) }} />
              </div>
              <div className="text-muted-foreground text-right text-xs whitespace-nowrap tabular">
                {formatNumber(Math.max(0, line.free))}
                {line.onOrder > 0 && <> + {formatNumber(line.onOrder)} on order</>} of{" "}
                {formatNumber(line.minStock)}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const coverage = (line: MinimumStockLine) =>
  line.minStock > 0 ? (Math.max(0, line.free) + line.onOrder) / line.minStock : 1;

const pct = (fraction: number) => `${Math.min(100, Math.max(0, fraction * 100))}%`;
