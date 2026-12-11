import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Label and value pairs of one record, in a responsive grid. */
export function DetailList({
  items,
  className,
}: {
  items: ReadonlyArray<readonly [label: string, value: ReactNode]>;
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {items.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{term}</dt>
          <dd className="mt-0.5 text-sm break-words whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
