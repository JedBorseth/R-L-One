import { useAtomSet } from "@effect/atom-react";
import type { SalesOrderLine } from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { CountedInput } from "@/components/counted-input";
import { LineShipToSelect } from "@/components/orders/delivery-address-select";
import { PriceInput } from "@/components/price-input";
import { useWarnOfOldAddress } from "@/components/purchasing/sent-to-old-address";
import { useSharedEdit } from "@/components/shared-edit";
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
import { moneyUnit } from "@/lib/format";
import { readPalletPrice } from "@/lib/pallet-charge";
import { cadTwin } from "@/lib/price-twin";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey, updateOrderLineAtom } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { tripsKey } from "@/rpc/trips";

/**
 * Change what an open line says on documents (its PO, delivery reference and description), its
 * price per pallet, its ship-to and its flags: rush, exact quantity, disposable pallets, V on
 * flats.
 */
export function LineDetailsDialog({
  line,
  orderAddressId,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  /** Where the line's order goes; null for the account's own address. */
  readonly orderAddressId: number | null;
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
        {open && (
          <DetailsForm
            line={line}
            orderAddressId={orderAddressId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailsForm({
  line,
  orderAddressId,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly orderAddressId: number | null;
  readonly onDone: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updateOrderLineAtom, { mode: "promiseExit" });
  const warnOfOldAddress = useWarnOfOldAddress();
  const [customerPo, setCustomerPo] = useState(line.customerPo);
  const [deliveryRef, setDeliveryRef] = useState(line.deliveryRef);
  const [shipTo, setShipTo] = useState(
    line.shipTo === null ? undefined : line.shipTo.deliveryAddressId,
  );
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
  const edit = useSharedEdit({
    record: line,
    valuesOf: (l) => ({
      customerPo: l.customerPo,
      deliveryRef: l.deliveryRef,
      // undefined follows the order's address; null is the account's own.
      shipTo: l.shipTo === null ? undefined : l.shipTo.deliveryAddressId,
      description: l.description,
      exactQty: l.exactQty,
      disposablePallets: l.disposablePallets,
      vOnFlats: l.vOnFlats,
      rush: l.rush ?? false,
      pallet: l.palletPrice === null ? "" : String(l.palletPrice),
    }),
    values: {
      customerPo,
      deliveryRef,
      shipTo,
      description,
      exactQty,
      disposablePallets,
      vOnFlats,
      rush,
      pallet: palletText,
    },
    onValues: (theirs) => {
      if (theirs.customerPo !== undefined) setCustomerPo(theirs.customerPo);
      if (theirs.deliveryRef !== undefined) setDeliveryRef(theirs.deliveryRef);
      if ("shipTo" in theirs) setShipTo(theirs.shipTo);
      if (theirs.description !== undefined) setDescription(theirs.description);
      if (theirs.exactQty !== undefined) setExactQty(theirs.exactQty);
      if (theirs.disposablePallets !== undefined) setDisposablePallets(theirs.disposablePallets);
      if (theirs.vOnFlats !== undefined) setVOnFlats(theirs.vOnFlats);
      if (theirs.rush !== undefined) setRush(theirs.rush);
      if (theirs.pallet !== undefined) setPalletText(theirs.pallet);
    },
    fields: {
      customerPo: { name: "Line PO", show: (text) => text },
      deliveryRef: { name: "Delivery reference", show: (text) => text },
      shipTo: { name: "Ship to" },
      description: { name: "Description on documents", show: (text) => text },
      exactQty: { name: LINE_INSTRUCTION_LABELS.exactQty },
      disposablePallets: { name: LINE_INSTRUCTION_LABELS.disposablePallets },
      vOnFlats: { name: LINE_INSTRUCTION_LABELS.vOnFlats },
      rush: { name: "Rush" },
      pallet: { name: "Price per pallet", show: (text) => text },
    },
  });

  useDirtyDialog(edit.dirty);

  const save = async () => {
    setPending(true);
    const exit = await update({
      payload: {
        lineId: line.id,
        // Only what was changed, so a colleague's change made meanwhile stays.
        ...edit.changes(
          (v) => ({
            customerPo: v.customerPo.trim(),
            deliveryRef: v.deliveryRef.trim(),
            description: v.description.trim(),
            // The order's own address puts the line back to following its order.
            deliveryAddressId: v.shipTo === undefined ? orderAddressId : v.shipTo,
            exactQty: v.exactQty,
            disposablePallets: v.disposablePallets,
            vOnFlats: v.vOnFlats,
            rush: v.rush,
            ...(canPrice ? { palletPrice: readPalletPrice(v.pallet) ?? null } : {}),
          }),
          { deliveryAddressId: "shipTo" },
        ),
      },
      reactivityKeys: [salesOrdersKey, despatchKey, productionKey, tripsKey, purchasingKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} saved`);
      const addressOf = (l: SalesOrderLine) =>
        l.shipTo === null ? undefined : l.shipTo.deliveryAddressId;
      if (addressOf(exit.value) !== addressOf(line)) {
        await warnOfOldAddress({ orderNos: [line.orderNo] });
      }
      onDone();
    } else {
      edit.refused();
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
        <Label htmlFor={`${id}-ship-to`}>Ship to</Label>
        <LineShipToSelect
          id={`${id}-ship-to`}
          customerCode={line.customerCode}
          value={shipTo}
          onChange={setShipTo}
        />
        <p className="text-muted-foreground text-xs">
          Lines for different addresses ship on separate BOLs. The price doesn't change.
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-description`}>Description on documents</Label>
        <CountedInput
          id={`${id}-description`}
          value={description}
          maxLength={200}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {canPrice && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-pallet`}>Price per pallet ({moneyUnit(line.currencyCode)})</Label>
          <PriceInput
            twin={cadTwin(line)}
            decimals={2}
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
          label={LINE_INSTRUCTION_LABELS.exactQty}
          hint="Ship no more than ordered: no over/under allowance."
          checked={exactQty}
          onChange={setExactQty}
        />
        <FlagField
          id={`${id}-disposable`}
          label={LINE_INSTRUCTION_LABELS.disposablePallets}
          checked={disposablePallets}
          onChange={setDisposablePallets}
        />
        <FlagField
          id={`${id}-flats`}
          label={LINE_INSTRUCTION_LABELS.vOnFlats}
          checked={vOnFlats}
          onChange={setVOnFlats}
        />
      </fieldset>
      {edit.notice}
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
