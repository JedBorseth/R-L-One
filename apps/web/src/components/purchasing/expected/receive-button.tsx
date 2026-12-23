import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageOpenIcon } from "lucide-react";
import { useState } from "react";
import { ReceiveGoodsDialog } from "@/components/purchasing/receive-goods-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { purchaseOrderAtom } from "@/rpc/purchasing";

/**
 * Receive: books goods in against the line's purchase order, in the same dialog as the
 * purchase order's own Receive goods. Show it only to staff who may call `receiveGoods`.
 */
export function ReceiveButton({
  poNo,
  className,
  size = "default",
}: {
  readonly poNo: number;
  readonly className?: string;
  readonly size?: "default" | "sm" | "lg";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} className={cn(className)} onClick={() => setOpen(true)}>
        <PackageOpenIcon />
        Receive
      </Button>
      {open && <ReceiveFor poNo={poNo} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReceiveFor({ poNo, onClose }: { readonly poNo: number; readonly onClose: () => void }) {
  const result = useAtomValue(purchaseOrderAtom(poNo));
  if (!AsyncResult.isSuccess(result)) return null;
  return (
    <ReceiveGoodsDialog
      order={result.value}
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    />
  );
}
