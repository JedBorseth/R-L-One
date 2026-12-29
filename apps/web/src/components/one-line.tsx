import { cn } from "@/lib/utils";

/**
 * Text that keeps a table row on one line: cut short to its room, with all of it in the tooltip
 * (docs/ui.md, "One record, one line"). `data-whole` keeps the table from wrapping it to fit.
 */
export function OneLine({
  children,
  className = "max-w-40",
}: {
  readonly children: string | null | undefined;
  /** How wide it may get. */
  readonly className?: string;
}) {
  if (!children?.trim()) return <>—</>;
  return (
    <span data-whole="" className={cn("block truncate", className)} title={children}>
      {children}
    </span>
  );
}

/**
 * The same for the one long column of a table (notes, a description), which takes whatever room
 * the others leave: its text doesn't count towards the width. Give the column `fillColumn`.
 */
export function FillLine({ children }: { readonly children: string | null | undefined }) {
  return <OneLine className="min-w-24 [contain:inline-size]">{children}</OneLine>;
}

/** The `className` of the column that holds a `FillLine`. */
export const fillColumn = "w-full";
