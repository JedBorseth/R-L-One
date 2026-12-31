import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

/** To where a supplier's price book is linked, beside board it has no price for. */
export function BoardPricesButton() {
  if (!useAccess().canCall("listPriceBooks")) return null;
  return (
    <Button variant="outline" size="sm" className="h-7 shrink-0" asChild>
      <Link to="/setup/board-prices">Board prices</Link>
    </Button>
  );
}
