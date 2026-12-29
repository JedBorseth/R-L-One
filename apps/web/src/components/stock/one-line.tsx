import { cn } from "@/lib/utils";

/**
 * Text that keeps its row on one line: cut short when there is no room, whole in its title, "—"
 * when there is none. By default it takes what its words need, up to `className`'s `max-w-*`.
 * With `fill` it takes the room the other columns leave: give its column `className: "w-full"`.
 */
export function OneLine({
  children,
  fill = false,
  className,
}: {
  readonly children: string | null | undefined;
  readonly fill?: boolean;
  readonly className?: string;
}) {
  const words = children?.trim() ?? "";
  if (words === "") return "—";
  return (
    // `data-whole` keeps a tight table from wrapping it (`data-table/fit.ts`).
    <span
      data-whole=""
      className={cn(
        "block truncate",
        fill ? "min-w-36 [contain:inline-size]" : "max-w-44",
        className,
      )}
      title={words}
    >
      {words}
    </span>
  );
}
