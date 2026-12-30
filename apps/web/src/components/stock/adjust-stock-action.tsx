import { type Permission, roleLabelsWith } from "@rl-one/domain";
import { LockIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { CreateDialog } from "@/components/app/create-dialogs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

/** "Purchasing, Warehouse / Shipping, Manager or Admin": the roles that hold `permission`. */
export const whoCan = (permission: Permission): string => {
  const labels = roleLabelsWith(permission);
  return labels.length <= 1
    ? (labels[0] ?? "an admin")
    : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
};

/**
 * Says who may adjust stock, where the Adjust stock button would be for someone who may not,
 * so a person looking for it learns it exists and whom to ask (Trello card #27).
 */
export function AdjustStockNotAllowed() {
  return (
    <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
      <LockIcon className="size-3.5 shrink-0" aria-hidden />
      Adjusting stock needs {whoCan("stock.adjust")}.
    </p>
  );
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
