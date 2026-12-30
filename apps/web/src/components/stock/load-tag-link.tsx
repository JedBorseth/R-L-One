import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

/**
 * Prints the load tags of any pallets (`/stock/load-tags`). `label` is what a screen reader and
 * a list of rows call it, where the button only says "Load tag".
 */
export function LoadTagLink({
  palletIds,
  children = palletIds.length === 1 ? "Load tag" : "Print load tags",
  label,
  ...button
}: {
  readonly palletIds: ReadonlyArray<number>;
  readonly label?: string;
} & Pick<ComponentProps<typeof Button>, "children" | "size" | "variant">) {
  if (palletIds.length === 0) return null;
  return (
    <Button asChild {...button}>
      <Link to="/stock/load-tags" search={{ pallets: palletIds.join(",") }} aria-label={label}>
        <PrinterIcon />
        {children}
      </Link>
    </Button>
  );
}
