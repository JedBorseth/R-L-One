import type { CustomerCode, Quote } from "@rl-one/domain";
import { useState } from "react";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { CustomerPicker } from "./quote-header";

/** Asks which other customer a copy of the quote is for; `onPick` makes it. */
export function DuplicateForOtherDialog({
  open,
  onOpenChange,
  quote,
  onPick,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly quote: Quote;
  readonly onPick: (customerCode: CustomerCode) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <CopyFor quote={quote} onPick={onPick} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CopyFor({
  quote,
  onPick,
  onCancel,
}: {
  readonly quote: Quote;
  readonly onPick: (customerCode: CustomerCode) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useSavingDialog(pending);
  const same = customerCode !== null && customerCode === quote.customerCode;
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (customerCode === null || same || pending) return;
        setPending(true);
        void onPick(customerCode as CustomerCode).finally(() => setPending(false));
      }}
    >
      <DialogHead title={<>Duplicate quote {quote.reference} for another customer</>}>
        The copy keeps the design, quantities and title, priced afresh. Their references, contact,
        ship-to, notes, special instructions, terms, pallet price and files stay with this quote.
      </DialogHead>
      <div className="grid gap-2">
        <Label htmlFor="duplicate-quote-customer">Customer</Label>
        <CustomerPicker
          id="duplicate-quote-customer"
          value={customerCode}
          allowNone={false}
          placeholder="Choose a customer"
          onChange={setCustomerCode}
          disabled={pending}
        />
        {same && (
          <p className="text-destructive text-sm">
            The quote is already for this customer. Use Duplicate to copy it for them.
          </p>
        )}
      </div>
      <DialogButtons
        onCancel={onCancel}
        locked={pending}
        save={pending ? "Copying…" : "Duplicate"}
        disabled={pending || customerCode === null || same}
      />
    </form>
  );
}
