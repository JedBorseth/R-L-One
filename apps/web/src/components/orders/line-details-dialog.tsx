import { useAtomSet } from "@effect/atom-react";
import type { SalesOrderLine } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { readPalletPrice } from "@/lib/pallet-charge";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey, updateOrderLineAtom } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";

/**
 * Change what an open line says on documents (its PO, delivery reference and description), its
 * price per pallet and its flags: rush, exact quantity, disposable pallets, V on flats.
 */
export function LineDetailsDialog({
  line,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Details of line {line.lineNo}</DialogTitle>
          <DialogDescription>
            <Code>{line.partNo}</Code> Printed on the documents raised from now on.
          </DialogDescription>
        </DialogHeader>
        {open && <DetailsForm line={line} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function DetailsForm({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updateOrderLineAtom, { mode: "promiseExit" });
  const [customerPo, setCustomerPo] = useState(line.customerPo);
  const [deliveryRef, setDeliveryRef] = useState(line.deliveryRef);
  const [description, setDescription] = useState(line.description);
  const [exactQty, setExactQty] = useState(line.exactQty);
  const [disposablePallets, setDisposablePallets] = useState(line.disposablePallets);
  const [vOnFlats, setVOnFlats] = useState(line.vOnFlats);
  const [rush, setRush] = useState(line.rush ?? false);
  const { can } = useAccess();
  const canPrice = can("prices.view") && can("prices.edit");
  const [palletText, setPalletText] = useState(
    line.palletPrice === null ? "" : String(line.palletPrice),
  );
  const palletPrice = readPalletPrice(palletText);
  const [pending, setPending] = useState(false);

  const save = async () => {
    setPending(true);
    const exit = await update({
      payload: {
        lineId: line.id,
        customerPo: customerPo.trim(),
        deliveryRef: deliveryRef.trim(),
        description: description.trim(),
        exactQty,
        disposablePallets,
        vOnFlats,
        rush,
        ...(canPrice && palletPrice !== undefined && palletPrice !== line.palletPrice
          ? { palletPrice }
          : {}),
      },
      reactivityKeys: [salesOrdersKey, despatchKey, productionKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} saved`);
      onDone();
    } else {
      toast.error(`Couldn't save line ${line.lineNo}`, { description: describeExit(exit) });
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={`${id}-po`}>Line PO</Label>
        <Input
          id={`${id}-po`}
          value={customerPo}
          maxLength={60}
          autoComplete="off"
          onChange={(e) => setCustomerPo(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-ref`}>Delivery reference</Label>
        <Input
          id={`${id}-ref`}
          value={deliveryRef}
          maxLength={60}
          autoComplete="off"
          onChange={(e) => setDeliveryRef(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-description`}>Description on documents</Label>
        <Input
          id={`${id}-description`}
          value={description}
          maxLength={200}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {canPrice && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-pallet`}>Price per pallet ($)</Label>
          <Input
            id={`${id}-pallet`}
            value={palletText}
            inputMode="decimal"
            autoComplete="off"
            className="w-36 text-right"
            aria-invalid={palletPrice === undefined || undefined}
            onChange={(e) => setPalletText(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Billed for the pallets each shipment uses. 0 for free, blank for no pallet charge.
          </p>
        </div>
      )}
      <fieldset className="grid gap-2.5">
        <legend className="mb-2 text-sm font-medium">Flags</legend>
        <FlagField
          id={`${id}-rush`}
          label="Rush"
          hint="Shown on its job, the plan, the tablets, the job sheet and the delivery board."
          checked={rush}
          onChange={setRush}
        />
        <FlagField
          id={`${id}-exact`}
          label="Exact quantity"
          hint="Ship no more than ordered: no over/under allowance."
          checked={exactQty}
          onChange={setExactQty}
        />
        <FlagField
          id={`${id}-disposable`}
          label="Disposable pallets"
          checked={disposablePallets}
          onChange={setDisposablePallets}
        />
        <FlagField
          id={`${id}-flats`}
          label="V on flats"
          checked={vOnFlats}
          onChange={setVOnFlats}
        />
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || (canPrice && palletPrice === undefined)}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function FlagField({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      </div>
    </div>
  );
}
