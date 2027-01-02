import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageOpenIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { purchaseOrderAtom } from "@/rpc/purchasing";

const ReceiveGoodsDialog = openedLater(() =>
  import("@/components/purchasing/receive-goods-dialog").then((m) => m.ReceiveGoodsDialog),
);

/**
 * Receive: books goods in against the line's purchase order, in the same dialog as the
 * purchase order's own Receive goods. Show it only to staff with `goods.receive`, or, on a PO that
 * delivers to the customer, who may call `receiveGoods`.
 */
export function ReceiveButton({
  poNo,
  className,
  size = "default",
  label = "Receive",
}: {
  readonly poNo: number;
  readonly className?: string;
  readonly size?: "default" | "sm" | "lg";
  readonly label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} className={cn(className)} onClick={() => setOpen(true)}>
        <PackageOpenIcon />
        {label}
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
