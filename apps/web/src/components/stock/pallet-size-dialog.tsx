import { useAtomSet } from "@effect/atom-react";
import { type EmptyPalletSize, kgToLb, lbToKg } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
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
import { useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { cadTwin } from "@/lib/price-twin";
import { emptyPalletKeys, upsertPalletSizeAtom } from "@/rpc/empty-pallets";

/** A number as typed; undefined when blank, NaN when unreadable. */
const numberOf = (text: string): number | undefined => {
  const t = text.replace(/[$,]/g, "").trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};

const shown = (n: number | null | undefined) =>
  n === null || n === undefined || n === 0 ? "" : String(n);

/** A code made from a size as typed: "40 x 48" stays "40 x 48". */
const codeFrom = (description: string) =>
  description
    .trim()
    .replace(/×/g, "x")
    .replace(/[^A-Za-z0-9 _./-]+/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 20)
    .trim();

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
 * Add a pallet size (`size` null) or change one: its size, whether RL stocks it, the supplier
 * and price on file, the minimum and the usual order quantity. Unticking In use retires it.
 */
export function PalletSizeDialog({
  open,
  size,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly size: EmptyPalletSize | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {open && <PalletSizeForm size={size} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PalletSizeForm({
  size,
  onDone,
}: {
  readonly size: EmptyPalletSize | null;
  readonly onDone: () => void;
}) {
  const id = useId();
  const seesCosts = useAccess().can("costs.view");
  const upsert = useAtomSet(upsertPalletSizeAtom, { mode: "promiseExit" });
  const [description, setDescription] = useState(size?.description ?? "");
  const [code, setCode] = useState(size?.code ?? "");
  const [codeTyped, setCodeTyped] = useState(false);
  const [stocked, setStocked] = useState(size?.stocked ?? true);
  const [supplierCode, setSupplierCode] = useState(size?.supplierCode ?? "");
  const currency = useSupplierCurrency(supplierCode);
  const [price, setPrice] = useState(size?.price == null ? "" : String(size.price));
  const [minStock, setMinStock] = useState(shown(size?.minStock));
  const [orderQty, setOrderQty] = useState(shown(size?.orderQty));
  const [weightLb, setWeightLb] = useState(
    shown(size?.weightKg == null ? null : kgToLb(size.weightKg)),
  );
  const [active, setActive] = useState(size?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shownCode = size ? size.code : codeTyped ? code : codeFrom(description);

  const save = async () => {
    setError(null);
    if (description.trim() === "") return setError("Enter the size, e.g. 40 x 48");
    if (shownCode === "") return setError("Enter a code for the size");
    const amounts = {
      price: numberOf(price),
      minStock: numberOf(minStock),
      orderQty: numberOf(orderQty),
      weightLb: numberOf(weightLb),
    };
    if (Object.values(amounts).some((v) => v !== undefined && Number.isNaN(v))) {
      return setError("Amounts are numbers of 0 or more, or blank");
    }
    if ([amounts.minStock, amounts.orderQty].some((v) => v !== undefined && !Number.isInteger(v))) {
      return setError("The minimum and order quantity are whole pallets");
    }
    if (amounts.price !== undefined && supplierCode === "") {
      return setError("Choose the supplier the price is from");
    }
    setBusy(true);
    const exit = await upsert({
      payload: {
        code: shownCode,
        ...(size === null ? { create: true } : {}),
        description: description.trim(),
        stocked,
        active,
        weightKg: amounts.weightLb === undefined ? null : lbToKg(amounts.weightLb),
        ...(stocked
          ? {
              supplierCode: supplierCode === "" ? null : supplierCode,
              ...(seesCosts ? { price: amounts.price ?? null } : {}),
              minStock: amounts.minStock ?? 0,
              orderQty: amounts.orderQty ?? 0,
            }
          : {}),
      },
      reactivityKeys: emptyPalletKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(size ? `${exit.value.description} saved` : `${exit.value.description} added`);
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
        <DialogTitle>{size ? `Pallet size ${size.description}` : "New pallet size"}</DialogTitle>
        <DialogDescription>
          {size
            ? `Code ${size.code}${size.partNo ? `, stock part ${size.partNo}` : ""}. Items pick it as their pallet.`
            : "A pallet size items can be packed on. Stocked sizes are counted, used up and ordered."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id={`${id}-size`} label="Size" hint="Width x length in inches, e.g. 40 x 48.">
            <Input
              id={`${id}-size`}
              value={description}
              autoComplete="off"
              autoFocus={size === null}
              placeholder="e.g. 40 x 48"
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field
            id={`${id}-code`}
            label="Code"
            hint={size ? "Set when the size was added." : "Items show this code."}
          >
            <Input
              id={`${id}-code`}
              value={shownCode}
              disabled={size !== null}
              autoComplete="off"
              onChange={(e) => {
                setCodeTyped(true);
                setCode(e.target.value);
              }}
            />
          </Field>
          <Field id={`${id}-weight`} label="Weight (lb)" hint="Of one empty pallet.">
            <Input
              id={`${id}-weight`}
              value={weightLb}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setWeightLb(e.target.value)}
            />
          </Field>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${id}-stocked`}
            checked={stocked}
            onCheckedChange={(v) => setStocked(v === true)}
          />
          <div className="grid gap-0.5">
            <Label htmlFor={`${id}-stocked`}>Stocked</Label>
            <p className="text-muted-foreground text-xs">
              RL keeps its own stock of it. Leave unticked for Any, Own, CHEP and custom sizes.
            </p>
          </div>
        </div>
        {stocked && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={`${id}-supplier`} label="Supplier">
                <SupplierSelect
                  id={`${id}-supplier`}
                  value={supplierCode}
                  onChange={setSupplierCode}
                  anyLabel="No supplier yet"
                />
              </Field>
              {seesCosts && (
                <Field id={`${id}-price`} label="Cost per pallet" hint="On file for the supplier.">
                  <PriceInput
                    twin={cadTwin(currency)}
                    id={`${id}-price`}
                    value={price}
                    inputMode="decimal"
                    autoComplete="off"
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </Field>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={`${id}-min`} label="Minimum" hint="On hand plus on order.">
                <Input
                  id={`${id}-min`}
                  value={minStock}
                  inputMode="numeric"
                  autoComplete="off"
                  onChange={(e) => setMinStock(e.target.value)}
                />
              </Field>
              <Field id={`${id}-order`} label="Usual order" hint="Pallets bought at once.">
                <Input
                  id={`${id}-order`}
                  value={orderQty}
                  inputMode="numeric"
                  autoComplete="off"
                  onChange={(e) => setOrderQty(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}
        {size && (
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${id}-active`}
              checked={active}
              onCheckedChange={(v) => setActive(v === true)}
            />
            <div className="grid gap-0.5">
              <Label htmlFor={`${id}-active`}>In use</Label>
              <p className="text-muted-foreground text-xs">
                Untick to retire the size: items can no longer pick it. Items that have it keep it.
              </p>
            </div>
          </div>
        )}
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
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {size ? "Save" : "Add size"}
        </Button>
      </DialogFooter>
    </form>
  );
}
