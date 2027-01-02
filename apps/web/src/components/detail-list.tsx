import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Label and value pairs of one record, in a responsive grid. */
export function DetailList({
  items,
  className,
}: {
  /** One that is not there (false or undefined) is left out. */
  items: ReadonlyArray<readonly [label: string, value: ReactNode] | false | undefined>;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid gap-x-6 gap-y-3 compact:gap-y-1 sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {items
        .filter((item) => !!item)
        .map(([term, value]) => (
          <div key={term} className="min-w-0 compact:flex compact:items-baseline compact:gap-2">
            <dt className="text-muted-foreground text-xs compact:w-28 compact:shrink-0">{term}</dt>
            <dd className="mt-0.5 text-sm break-words whitespace-pre-line compact:mt-0 compact:min-w-0 compact:text-[13px]">
              {value}
            </dd>
          </div>
        ))}
    </dl>
  );
}
