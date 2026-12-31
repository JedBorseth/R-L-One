import { SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { CreateDialog } from "@/components/app/create-dialogs";
import { NeedsRole } from "@/components/app/needs-role";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

/**
 * Says who may adjust stock, where the Adjust stock button would be for someone who may not,
 * so a person looking for it learns it exists and whom to ask (Trello card #27).
 */
export function AdjustStockNotAllowed() {
  return <NeedsRole what="Adjusting stock" permission="stock.adjust" />;
}

/**
 * The Adjust stock button for stock screens other than the stock list: opens the same
 * one-pallet adjustment as Stock → Adjust stock and the ⌘K menu. For someone without
 * `stock.adjust` it says who can instead, unless `quiet` (on reports, where the note is noise).
 */
export function AdjustStockAction({
  variant = "outline",
  quiet = false,
}: {
  readonly variant?: "outline" | "default";
  readonly quiet?: boolean;
}) {
  const { canCall } = useAccess();
  const [open, setOpen] = useState(false);
  if (!canCall("adjustStock")) return quiet ? null : <AdjustStockNotAllowed />;
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <SlidersHorizontalIcon />
        Adjust stock
      </Button>
      {open && <CreateDialog id="adjust-stock" open={open} onOpenChange={setOpen} />}
    </>
  );
}
