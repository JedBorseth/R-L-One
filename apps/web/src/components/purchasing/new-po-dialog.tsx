import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type FxRate,
  HOME_CURRENCY,
  IsoDate,
  type PriceCurrency,
  type PurchaseOrderCategory,
  type Supplier,
  type SupplierAddress,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { addDays, date, todayIso } from "@/lib/format";
import { createPurchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import { latestFxRateAtom } from "@/rpc/quoting-setup";
import { supplierAddressesAtom, suppliersAtom } from "@/rpc/suppliers";
import { poCategoryLabels } from "./po-meta";
import { appendNote, StandardNotePicker } from "./standard-note-picker";

/**
 * The PO types raised from this dialog. Job board comes from Board to order and back-to-back
 * POs from the sales order; a board PO raised here is for stock sheets.
 */
export type EnteredPoType = "sundry" | "stocked_product" | "board" | "tooling";

const typeLabels: Record<EnteredPoType, string> = {
  sundry: "Sundries (non-stocked items)",
  stocked_product: "Stocked products (bought-in items)",
  board: "Board (stock sheets)",
  tooling: "Tooling (steel dies and print plates)",
};

const defaultCategory: Record<EnteredPoType, PurchaseOrderCategory> = {
  sundry: "sundries",
  stocked_product: "bought_in",
  board: "raw_material",
  tooling: "sundries",
};

const OWN_ADDRESS = "__own__";
const RATE = /^\s*\d+(\.\d+)?\s*$/;
const isIsoDate = Schema.is(IsoDate);
/** A sales order number as typed: digits only, short enough to be one. */
export const ORDER_NO = /^\d{1,9}$/;
export const ORDER_NO_PROBLEM = "Enter the sales order number, or leave it blank.";

/** The Bank of Canada's latest rate, for a US$ supplier: its series is US dollars only. */
export function useBankRateFor(currencyCode: string | undefined): FxRate | null {
  const fx = AsyncResult.getOrElse(useAtomValue(latestFxRateAtom), () => null);
  return currencyCode === "USD" ? fx : null;
}

/**
 * The currency a PO to a supplier is in, with the rate its filled-in prices are converted at. No
 * rate (null) when the bank's is over a week old: the server then converts at Setup's rate.
 */
export function useBuyingRates(): (currencyCode: string | undefined) => PriceCurrency {
  const fx = useBankRateFor("USD");
  const usd = fx && fx.rateDate >= addDays(todayIso(), -7) ? fx.rate : null;
  return (currencyCode = HOME_CURRENCY) => ({
    currencyCode,
    exchangeRate: currencyCode === HOME_CURRENCY ? 1 : currencyCode === "USD" ? usd : null,
  });
}

/** Where a filled-in exchange rate came from. */
export const bankRateHint = (fx: FxRate) => `Bank of Canada, ${date(fx.rateDate)}`;

/**
 * Raises a sundry, stocked-product or stock-board purchase order: the header only. Lines are
 * added on the order's page, which opens once it is raised.
 */
export function NewPurchaseOrderDialog({
  open,
  onOpenChange,
  initialType = "sundry",
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The type picked when it opens, e.g. tooling from Tooling to order. */
  readonly initialType?: EnteredPoType;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <NewPurchaseOrderBody initialType={initialType} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewPurchaseOrderBody({
  initialType,
  onDone,
}: {
  readonly initialType: EnteredPoType;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const ids = {
    type: useId(),
    supplier: useId(),
    address: useId(),
    category: useId(),
    orderDate: useId(),
    salesOrder: useId(),
    rate: useId(),
    notes: useId(),
  };
  const create = useAtomSet(createPurchaseOrderAtom, { mode: "promiseExit" });
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(suppliersAtom),
    () => [] as ReadonlyArray<Supplier>,
  )
    .filter((s) => !s.inactive)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const [type, setType] = useState<EnteredPoType>(initialType);
  const [category, setCategory] = useState<PurchaseOrderCategory>(defaultCategory[initialType]);
  const [supplierCode, setSupplierCode] = useState("");
  const [addressId, setAddressId] = useState(OWN_ADDRESS);
  // The day the order was placed: today, unless it is keyed after the event.
  const [orderDate, setOrderDate] = useState(todayIso());
  // Null until typed in: a US$ supplier's rate then shows the bank's latest.
  const [typedRate, setRate] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  // The sales order a sundry PO is bought for (OrderlineBOX's Manual Order box).
  const [salesOrder, setSalesOrder] = useState("");
  useDirtyDialog(
    supplierCode !== "" || typedRate !== null || notes.trim() !== "" || salesOrder.trim() !== "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supplier = suppliers.find((s) => s.code === supplierCode);
  const foreign = supplier !== undefined && supplier.currencyCode !== HOME_CURRENCY;
  const bankRate = useBankRateFor(supplier?.currencyCode);
  const rate = typedRate ?? (bankRate ? String(bankRate.rate) : "");

  const submit = async () => {
    setError(null);
    if (!supplier) return setError("Choose the supplier.");
    if (!isIsoDate(orderDate)) return setError("Pick the order date.");
    if (foreign && rate.trim() !== "" && !(RATE.test(rate) && Number(rate) > 0)) {
      return setError("Enter the exchange rate as a number, like 1.36, or leave it blank.");
    }
    const orderNo = type === "sundry" ? salesOrder.trim() : "";
    if (orderNo !== "" && !ORDER_NO.test(orderNo)) return setError(ORDER_NO_PROBLEM);
    setBusy(true);
    const exit = await create({
      payload: {
        type,
        category,
        supplierCode: supplier.code,
        orderDate,
        ...(orderNo === "" ? {} : { salesOrderNo: Number(orderNo) }),
        ...(addressId === OWN_ADDRESS ? {} : { supplierAddressId: Number(addressId) }),
        ...(foreign && rate.trim() !== "" ? { exchangeRate: Number(rate) } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (exit._tag === "Success") {
      toast.success(`PO ${exit.value.poNo} raised`, { description: "Add its lines next." });
      onDone();
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <div className="grid min-w-0 gap-6">
      <DialogHeader>
        <DialogTitle>New purchase order</DialogTitle>
        <DialogDescription>
          Sundries, stocked products, stock board sheets, or steel dies and print plates. Board for
          a job is ordered from Board to order, back-to-back orders from the sales order, and the
          dies and plates won quotes need from Tooling to order.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <Field>
          <FieldLabel htmlFor={ids.type}>Type</FieldLabel>
          <Select
            value={type}
            onValueChange={(v) => {
              const next = v as EnteredPoType;
              setType(next);
              setCategory(defaultCategory[next]);
            }}
          >
            <SelectTrigger id={ids.type} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(typeLabels) as Array<EnteredPoType>).map((t) => (
                <SelectItem key={t} value={t}>
                  {typeLabels[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
          <Select
            value={supplierCode}
            onValueChange={(v) => {
              setSupplierCode(v);
              setAddressId(OWN_ADDRESS);
              setRate(null);
            }}
          >
            <SelectTrigger id={ids.supplier} className="w-full">
              <SelectValue placeholder="Choose a supplier" />
            </SelectTrigger>
            <SelectContent>
              {suppliers.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {supplier && (
          <OrderAddressField
            id={ids.address}
            supplierCode={supplier.code}
            value={addressId}
            onChange={setAddressId}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={ids.category}>Category</FieldLabel>
            <Select value={category} onValueChange={(v) => setCategory(v as PurchaseOrderCategory)}>
              <SelectTrigger id={ids.category} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(poCategoryLabels) as Array<PurchaseOrderCategory>).map((c) => (
                  <SelectItem key={c} value={c}>
                    {poCategoryLabels[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.orderDate}>Order date</FieldLabel>
            <Input
              id={ids.orderDate}
              type="date"
              value={orderDate}
              aria-invalid={!isIsoDate(orderDate)}
              onChange={(e) => setOrderDate(e.target.value)}
            />
          </Field>
          {type === "sundry" && (
            <Field>
              <FieldLabel htmlFor={ids.salesOrder}>Sales order</FieldLabel>
              <Input
                id={ids.salesOrder}
                inputMode="numeric"
                autoComplete="off"
                placeholder="Optional"
                value={salesOrder}
                onChange={(e) => setSalesOrder(e.target.value)}
              />
              <FieldDescription>The order this is bought for, if any.</FieldDescription>
            </Field>
          )}
          {foreign && (
            <Field>
              <FieldLabel htmlFor={ids.rate}>
                Exchange rate ({HOME_CURRENCY} per {supplier.currencyCode})
              </FieldLabel>
              <Input
                id={ids.rate}
                inputMode="decimal"
                autoComplete="off"
                placeholder="e.g. 1.36"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
              <FieldDescription>
                {typedRate === null && bankRate ? `${bankRateHint(bankRate)}. ` : ""}
                Optional; lines then show their value in {HOME_CURRENCY}.
              </FieldDescription>
            </Field>
          )}
        </div>
        <Field>
          <div className="flex items-end justify-between gap-2">
            <FieldLabel htmlFor={ids.notes}>Notes</FieldLabel>
            <StandardNotePicker onPick={(text) => setNotes((n) => appendNote(n, text))} />
          </div>
          <Textarea
            id={ids.notes}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          Raise PO
        </Button>
      </DialogFooter>
    </div>
  );
}

/** Where the PO goes: the supplier's own address, or one of its active order addresses. */
export function OrderAddressField({
  id,
  supplierCode,
  value,
  onChange,
}: {
  readonly id: string;
  readonly supplierCode: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const addresses = AsyncResult.getOrElse(
    useAtomValue(supplierAddressesAtom(supplierCode)),
    () => [] as ReadonlyArray<SupplierAddress>,
  ).filter((a) => a.active || String(a.id) === value);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Order address</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={OWN_ADDRESS}>The supplier's own address</SelectItem>
          {addresses.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>
              {a.number} · {a.name || "Unnamed"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export { OWN_ADDRESS };
