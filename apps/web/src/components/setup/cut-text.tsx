import { cn } from "@/lib/utils";

/**
 * Long text in a table cell, kept on one line: cut short at its `max-w-*` (12rem unless
 * `className` says otherwise), with the whole of it in the title. Empty text is a dash.
 */
export function CutText({
  children,
  className,
}: {
  readonly children: string | null | undefined;
  readonly className?: string;
}) {
  if (!children) return <span className="text-muted-foreground">—</span>;
  return (
    <span data-whole="" className={cn("block max-w-48 truncate", className)} title={children}>
      {children}
    </span>
  );
}
