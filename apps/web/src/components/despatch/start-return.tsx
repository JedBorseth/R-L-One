import { useAtomValue } from "@effect/atom-react";
import type { CustomerReturn } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageOpenIcon } from "lucide-react";
import { useId, useState } from "react";
import { RecordReturnDialog } from "@/components/despatch/customer-returns";
import { BolPicker } from "@/components/orders/number-pickers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { useAccess } from "@/lib/access";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { despatchAtom } from "@/rpc/despatch";

/**
 * "Record return" away from a BOL's own page: picks the BOL the goods went out on, by its number,
 * the order's or the customer's PO, then records the return against it as that page does.
 */
export function StartReturnButton({
  customerCode,
  orderNo,
  despatchNo,
  size,
  variant = "outline",
  onRecorded,
}: {
  readonly customerCode?: string | undefined;
  /** Its BOLs are listed first. */
  readonly orderNo?: number | undefined;
  /** The BOL, when it is known: the return is recorded at once. */
  readonly despatchNo?: number | undefined;
  readonly size?: "sm" | undefined;
  readonly variant?: "outline" | "default" | undefined;
  /** Runs once the return is saved, before its page opens. */
  readonly onRecorded?: ((ret: CustomerReturn) => Promise<void>) | undefined;
}) {
  const { canCall } = useAccess();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  if (
    !canCall("recordCustomerReturn") ||
    !canCall("listCustomerReturns") ||
    !canCall("pageDespatches")
  ) {
    return null;
  }
  const bol = picked ?? despatchNo ?? null;
  const close = () => {
    setOpen(false);
    setPicked(null);
  };
  return (
    <>
      <Button variant={variant} {...(size ? { size } : {})} onClick={() => setOpen(true)}>
        <PackageOpenIcon />
        Record return
      </Button>
      <Dialog open={open && bol === null} onOpenChange={(next) => !next && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record a return</DialogTitle>
            <DialogDescription>
              A return is recorded against the BOL the goods shipped on.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={id}>BOL</FieldLabel>
            <BolPicker
              id={id}
              customerCode={customerCode}
              orderNo={orderNo}
              value={null}
              onChange={setPicked}
            />
          </Field>
        </DialogContent>
      </Dialog>
      {open && bol !== null && (
        <ReturnOnBol despatchNo={bol} onClose={close} onRecorded={onRecorded} />
      )}
    </>
  );
}

function ReturnOnBol({
  despatchNo,
  onClose,
  onRecorded,
}: {
  readonly despatchNo: number;
  readonly onClose: () => void;
  readonly onRecorded: ((ret: CustomerReturn) => Promise<void>) | undefined;
}) {
  const despatch = useAtomValue(despatchAtom(despatchNo));
  const returns = useAtomValue(customerReturnsAtom({ despatchNo }));
  // What is left to return is counted from the returns already made, so wait for both.
  if (AsyncResult.isSuccess(despatch) && AsyncResult.isSuccess(returns)) {
    return (
      <RecordReturnDialog
        despatch={despatch.value}
        returns={returns.value}
        open
        onOpenChange={(next) => !next && onClose()}
        onRecorded={onRecorded}
      />
    );
  }
  const failed = AsyncResult.isFailure(despatch) || AsyncResult.isFailure(returns);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record a return on BOL {despatchNo}</DialogTitle>
          <DialogDescription>
            {failed ? "The BOL couldn't be loaded. Close this and try again." : "Loading the BOL…"}
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
