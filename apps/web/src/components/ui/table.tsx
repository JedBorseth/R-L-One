import type * as React from "react";
import { useRef } from "react";
import { useFitText } from "@/components/data-table/fit";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export function Table({ className, ...props }: React.ComponentProps<"table">) {
  // Too wide for the page: long text and headings wrap rather than scroll sideways.
  const scroller = useRef<HTMLDivElement>(null);
  useFitText(scroller);
  return (
    <div ref={scroller} data-slot="table-container" className="relative w-full overflow-x-auto">
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm compact:text-[13px]", className)}
        {...props}
      />
    </div>
  );
}

export const TableHeader = slotted("thead", "table-header", "[&_tr]:border-b");

export const TableBody = slotted("tbody", "table-body", "[&_tr:last-child]:border-0");

export const TableFooter = slotted(
  "tfoot",
  "table-footer",
  "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
);

export const TableRow = slotted(
  "tr",
  "table-row",
  "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted compact:border-foreground/15",
);

export const TableHead = slotted(
  "th",
  "table-head",
  "h-10 compact:h-7 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px] compact:border-r compact:border-foreground/15 compact:bg-muted compact:text-xs compact:last:border-r-0",
);

export const TableCell = slotted(
  "td",
  "table-cell",
  "p-2 compact:py-1 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px] compact:border-r compact:border-foreground/15 compact:last:border-r-0",
);
