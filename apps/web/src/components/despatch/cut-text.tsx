import { cn } from "@/lib/utils";

/**
 * A name or description in a table cell, on one line: its own width doesn't count (`contain`),
 * so it fills what room the column gets, down to `min-w-36`, and is cut short to fit with the
 * whole text on hover. `data-whole` keeps it from wrapping when the table is too wide. On paper,
 * which has no hover, it is written out whole.
 */
export function CutText({
  children,
  className,
}: {
  readonly children: string;
  readonly className?: string;
}) {
  if (children === "") return <span className="text-muted-foreground/60">—</span>;
  return (
    <span
      data-whole=""
      title={children}
      className={cn(
        "block min-w-36 truncate [contain:inline-size] print:min-w-0 print:overflow-visible print:whitespace-normal! print:[contain:none]",
        className,
      )}
    >
      {children}
    </span>
  );
}
