import { FactoryIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A small lettered tile (a factory for outworkers) so a long list scans by shape. */
export function SupplierMark({
  name,
  outworker,
  size = "sm",
}: {
  readonly name: string;
  readonly outworker: boolean;
  readonly size?: "sm" | "lg";
}) {
  const letters =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "bg-muted text-muted-foreground ring-border flex shrink-0 items-center justify-center font-semibold ring-1 ring-inset",
        size === "lg" ? "size-11 rounded-lg text-sm" : "size-6 rounded-md text-[10px]",
      )}
    >
      {outworker ? <FactoryIcon className={size === "lg" ? "size-5" : "size-3.5"} /> : letters}
    </span>
  );
}
