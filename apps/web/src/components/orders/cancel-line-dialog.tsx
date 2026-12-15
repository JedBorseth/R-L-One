import { useAtomSet } from "@effect/atom-react";
import type { SalesOrderLine } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useBoardPoFollowOn } from "@/components/purchasing/board-po-follow-on";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
import { kitsKey } from "@/rpc/kits";
import { cancelOrderLineAtom, salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";

/** Confirm, then cancel one order line (and its unstarted works order). */
export function CancelLineDialog({
  line,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelOrderLineAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const board = useBoardPoFollowOn(line.worksOrderNo, { kind: "cancel" });

  const confirm = async () => {
    setPending(true);
    const exit = await cancel({
      payload: { lineId: line.id },
      reactivityKeys: [salesOrdersKey, specsKey, kitsKey, purchasingKey],
    });
    if (Exit.isSuccess(exit)) await board.apply();
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} cancelled`);
      onOpenChange(false);
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (error?._tag === "InvalidState") {
      toast.error(`Line ${line.lineNo} can't be cancelled`, {
        description: `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`,
      });
    } else if (error?._tag === "NotFound") {
      toast.error("That line no longer exists", { description: "Reload the order and try again." });
    } else {
      toast.error("Couldn't cancel the line", { description: "The server did not answer." });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel line {line.lineNo}?</DialogTitle>
          <DialogDescription>
            {formatInteger(line.quantity)} × <Code>{line.partNo}</Code>{" "}
            {line.description && <>({line.description}) </>}
            will no longer be made or shipped.
            {line.worksOrderNo !== null && (
              <> Works order {line.worksOrderNo} is cancelled with it.</>
            )}{" "}
            This can't be undone.
          </DialogDescription>
        </DialogHeader>
        {open && board.element}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep line
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            {pending ? "Cancelling…" : "Cancel line"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
