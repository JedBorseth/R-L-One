import { useAtomSet } from "@effect/atom-react";
import { DEFAULT_INK_UNIT, defaultPailSize, type Ink, type InkType } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { CustomerPicker } from "@/components/quotes/quote-header";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { cadTwin } from "@/lib/price-twin";
import { inkKeys, upsertInkAtom } from "@/rpc/ink";
import { inkUnitOptions } from "./ink-model";

/** A number as typed; undefined when blank, NaN when unreadable. */
const numberOf = (text: string): number | undefined => {
  const t = text.replace(/[$,]/g, "").trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};

const shown = (n: number | null | undefined) =>
  n === null || n === undefined || n === 0 ? "" : String(n);

function Field({
  id,
  label,
  hint,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

/**
 * Add an ink (`ink` null) or change one: its colour, whether it is stock or customer ink, the
 * supplier and price on file, the unit it is stocked in and its pail, its minimum and what a job
 * usually takes. A new ink starts as customer ink in litres, bought in 20 litre pails.
 */
export function InkDialog({
  open,
  ink,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly ink: Ink | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[620px]">
        {open && <InkForm ink={ink} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function InkForm({ ink, onDone }: { readonly ink: Ink | null; readonly onDone: () => void }) {
  const id = useId();
  const seesCosts = useAccess().can("costs.view");
  const upsert = useAtomSet(upsertInkAtom, { mode: "promiseExit" });
  const [colour, setColour] = useState(ink?.colour ?? "");
  const [partNo, setPartNo] = useState("");
  const [inkType, setInkType] = useState<InkType>(ink?.inkType ?? "customer");
  const [customerCode, setCustomerCode] = useState<string | null>(ink?.customerCode ?? null);
  const [supplierCode, setSupplierCode] = useState(ink?.supplierCode ?? "");
  const priceIn = useSupplierCurrency(supplierCode);
  const [price, setPrice] = useState(ink?.price === null || !ink ? "" : String(ink.price));
  const [supplierRef, setSupplierRef] = useState(ink?.supplierRef ?? "");
  const [unitCode, setUnitCode] = useState(ink?.unitCode ?? DEFAULT_INK_UNIT);
  const [pailSize, setPailSize] = useState(
    shown(ink ? ink.pailSize : defaultPailSize(DEFAULT_INK_UNIT)),
  );
  const [minStock, setMinStock] = useState(shown(ink?.minStock));
  const [reorderLevel, setReorderLevel] = useState(shown(ink?.reorderLevel));
  const [jobQty, setJobQty] = useState(shown(ink?.jobQty));
  const [orderQty, setOrderQty] = useState(shown(ink?.orderQty));
  const [active, setActive] = useState(ink?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isStock = inkType === "stock";
  // A pail size still at the old unit's default follows the unit: 20 for litres, else none.
  const changeUnit = (next: string) => {
    if (pailSize === shown(defaultPailSize(unitCode))) setPailSize(shown(defaultPailSize(next)));
    setUnitCode(next);
  };

  const save = async () => {
    setError(null);
    if (colour.trim() === "") return setError("Enter the ink's colour, e.g. GCMI 90 Black");
    const amounts = {
      price: numberOf(price),
      minStock: numberOf(minStock),
      reorderLevel: numberOf(reorderLevel),
      jobQty: numberOf(jobQty),
      orderQty: numberOf(orderQty),
      pailSize: numberOf(pailSize),
    };
    if (Object.values(amounts).some((v) => v !== undefined && Number.isNaN(v))) {
      return setError("Amounts are numbers of 0 or more, or blank");
    }
    if (amounts.price !== undefined && supplierCode === "") {
      return setError("Choose the supplier the price is from");
    }
    setBusy(true);
    const exit = await upsert({
      payload: {
        ...(ink ? { partId: ink.partId } : partNo.trim() ? { partNo: partNo.trim() } : {}),
        colour: colour.trim(),
        inkType,
        customerCode: isStock ? null : customerCode,
        supplierCode: supplierCode === "" ? null : supplierCode,
        ...(seesCosts ? { price: amounts.price ?? null } : {}),
        ...(supplierCode === "" ? {} : { supplierRef: supplierRef.trim() }),
        unitCode,
        ...(isStock ? { minStock: amounts.minStock ?? 0 } : {}),
        reorderLevel: isStock ? (amounts.reorderLevel ?? 0) : 0,
        jobQty: amounts.jobQty ?? 0,
        orderQty: amounts.orderQty ?? 0,
        pailSize: amounts.pailSize ?? 0,
        active,
      },
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(ink ? `${exit.value.colour} saved` : `${exit.value.colour} added`);
      onDone();
    } else {
      setError(describeExit(exit));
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
      <DialogHeader>
        <DialogTitle>{ink ? ink.colour : "New ink"}</DialogTitle>
        <DialogDescription>
          {ink
            ? `Part ${ink.partNo}. Stock is received in goods in and booked against jobs.`
            : "An ink colour you buy. Link plate colours to it on Tooling, Printing plates."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-colour`} label="Colour" hint="As staff and suppliers name it.">
            <Input
              id={`${id}-colour`}
              value={colour}
              autoComplete="off"
              autoFocus={ink === null}
              placeholder="e.g. GCMI 90 Black"
              onChange={(e) => setColour(e.target.value)}
            />
          </Field>
          <Field id={`${id}-type`} label="Type">
            <Select value={inkType} onValueChange={(v) => setInkType(v as InkType)}>
              <SelectTrigger id={`${id}-type`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="stock">Stock ink: always kept, with a minimum</SelectItem>
                <SelectItem value="customer">Customer ink: ordered as jobs need it</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
        {!ink && (
          <Field
            id={`${id}-part`}
            label="Part number"
            hint="Leave blank for INK and the colour, e.g. INK GCMI 90 BLACK."
          >
            <Input
              id={`${id}-part`}
              value={partNo}
              autoComplete="off"
              onChange={(e) => setPartNo(e.target.value)}
            />
          </Field>
        )}
        {!isStock && (
          <Field id={`${id}-customer`} label="Customer" hint="Whose items print with it.">
            <CustomerPicker
              id={`${id}-customer`}
              value={customerCode}
              onChange={setCustomerCode}
              customersOnly
              noneLabel="Not one customer's"
              placeholder="Choose a customer"
            />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id={`${id}-supplier`} label="Supplier">
            <SupplierSelect
              id={`${id}-supplier`}
              value={supplierCode}
              onChange={setSupplierCode}
              anyLabel="No supplier yet"
            />
          </Field>
          {seesCosts && (
            <Field
              id={`${id}-price`}
              label={`Price per ${unitCode}`}
              hint="On file for the supplier."
            >
              <PriceInput
                twin={cadTwin(priceIn)}
                stacked
                id={`${id}-price`}
                value={price}
                inputMode="decimal"
                autoComplete="off"
                onChange={(e) => setPrice(e.target.value)}
              />
            </Field>
          )}
          <Field id={`${id}-ref`} label="Supplier's code">
            <Input
              id={`${id}-ref`}
              value={supplierRef}
              autoComplete="off"
              disabled={supplierCode === ""}
              onChange={(e) => setSupplierRef(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id={`${id}-unit`} label="Stocked in">
            <Select value={unitCode} onValueChange={changeUnit}>
              <SelectTrigger id={`${id}-unit`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {inkUnitOptions.map((u) => (
                  <SelectItem key={u.value} value={u.value}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            id={`${id}-pail`}
            label={`Pail size (${unitCode})`}
            hint="Ordered in whole pails; blank if not bought in pails."
          >
            <Input
              id={`${id}-pail`}
              value={pailSize}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setPailSize(e.target.value)}
            />
          </Field>
          <Field
            id={`${id}-job`}
            label={`Used per job (${unitCode})`}
            hint="What a job usually takes; blank if not known."
          >
            <Input
              id={`${id}-job`}
              value={jobQty}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setJobQty(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            id={`${id}-order`}
            label={`Order at least (${unitCode})`}
            hint="The least to buy at once; blank for no least."
          >
            <Input
              id={`${id}-order`}
              value={orderQty}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setOrderQty(e.target.value)}
            />
          </Field>
          {isStock && (
            <>
              <Field
                id={`${id}-min`}
                label={`Minimum (${unitCode})`}
                hint="The least to keep, counting what is on order."
              >
                <Input
                  id={`${id}-min`}
                  value={minStock}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(e) => setMinStock(e.target.value)}
                />
              </Field>
              <Field
                id={`${id}-reorder`}
                label={`Re-order at (${unitCode})`}
                hint="Optional: re-order at or below this."
              >
                <Input
                  id={`${id}-reorder`}
                  value={reorderLevel}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(e) => setReorderLevel(e.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox checked={active} onCheckedChange={(v) => setActive(v === true)} />
          In use
        </Label>
      </div>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {ink ? "Save" : "Add ink"}
        </Button>
      </DialogFooter>
    </form>
  );
}
