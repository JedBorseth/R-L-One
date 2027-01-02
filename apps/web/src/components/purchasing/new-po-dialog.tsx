import { useAtomValue } from "@effect/atom-react";
import {
  type FxRate,
  HOME_CURRENCY,
  IsoDate,
  type PurchaseOrderCategory,
  type SupplierAddress,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { type Dispatch, type SetStateAction, useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { date, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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
  stocked_product: "Stocked products (bought-in items, tape, wrap)",
  board: "Board (stock sheets)",
  tooling: "Tooling (steel dies and print plates)",
};

const defaultCategory: Record<EnteredPoType, PurchaseOrderCategory> = {
  sundry: "sundries",
  stocked_product: "bought_in",
  board: "raw_material",
  tooling: "sundries",
};

export const OWN_ADDRESS = "__own__";
const isIsoDate = Schema.is(IsoDate);
const ORDER_NO = /^\d{1,9}$/;

/** What is wrong with a typed exchange rate or sales order number; null when neither is. */
export const headerProblem = (rate: string, orderNo: string) =>
  rate.trim() !== "" && !(/^\s*\d+(\.\d+)?\s*$/.test(rate) && Number(rate) > 0)
    ? "Enter the exchange rate as a number, like 1.36, or leave it blank."
    : orderNo.trim() !== "" && !ORDER_NO.test(orderNo.trim())
      ? "Enter the sales order number, or leave it blank."
      : null;

/** The Bank of Canada's latest rate, for a US$ supplier: its series is US dollars only. */
export function useBankRateFor(currencyCode: string | undefined): FxRate | null {
  const fx = AsyncResult.getOrElse(useAtomValue(latestFxRateAtom), () => null);
  return currencyCode === "USD" ? fx : null;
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
  const id = useId();
  const create = useSave(createPurchaseOrderAtom, [purchasingKey]);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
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
  useSavingDialog(create.busy);
  const supplier = suppliers.find((s) => s.code === supplierCode);
  const foreign = supplier !== undefined && supplier.currencyCode !== HOME_CURRENCY;
  const bankRate = useBankRateFor(supplier?.currencyCode);
  const rate = typedRate ?? (bankRate ? String(bankRate.rate) : "");

  const submit = async () => {
    if (!supplier) return create.refuse("Choose the supplier.");
    if (!isIsoDate(orderDate)) return create.refuse("Pick the order date.");
    const orderNo = type === "sundry" ? salesOrder.trim() : "";
    const problem = headerProblem(foreign ? rate : "", orderNo);
    if (problem !== null) return create.refuse(problem);
    const raised = await create.run({
      type,
      category,
      supplierCode: supplier.code,
      orderDate,
      ...(orderNo === "" ? {} : { salesOrderNo: Number(orderNo) }),
      ...(addressId === OWN_ADDRESS ? {} : { supplierAddressId: Number(addressId) }),
      ...(foreign && rate.trim() !== "" ? { exchangeRate: Number(rate) } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    if (!raised) return;
    const { poNo } = raised.value;
    toast.success(`PO ${poNo} raised`, { description: "Add its lines next." });
    onDone();
    void navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } });
  };

  return (
    <div className="grid min-w-0 gap-6">
      <DialogHead title="New purchase order">
        Sundries, stocked products, stock board sheets, or steel dies and print plates. Board for a
        job is ordered from Board to order, back-to-back orders from the sales order, and the dies
        and plates won quotes need from Tooling to order.
      </DialogHead>

      <div className="grid gap-4">
        <FieldBox id={`${id}-type`} label="Type">
          <Choice
            value={type}
            onChange={(next) => {
              setType(next);
              setCategory(defaultCategory[next]);
            }}
            options={Object.entries(typeLabels) as ReadonlyArray<[EnteredPoType, string]>}
            id={`${id}-type`}
            className="w-full"
          />
        </FieldBox>
        <FieldBox id={`${id}-supplier`} label="Supplier">
          <SupplierSelect
            id={`${id}-supplier`}
            value={supplierCode}
            onChange={(v) => {
              setSupplierCode(v);
              setAddressId(OWN_ADDRESS);
              setRate(null);
            }}
          />
        </FieldBox>
        {supplier && (
          <OrderAddressField
            supplierCode={supplier.code}
            value={addressId}
            onChange={setAddressId}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldBox id={`${id}-category`} label="Category">
            <Choice
              value={category}
              onChange={setCategory}
              options={
                Object.entries(poCategoryLabels) as ReadonlyArray<[PurchaseOrderCategory, string]>
              }
              id={`${id}-category`}
              className="w-full"
            />
          </FieldBox>
          <InputField
            label="Order date"
            type="date"
            value={orderDate}
            aria-invalid={!isIsoDate(orderDate)}
            onValue={setOrderDate}
          />
          {type === "sundry" && <SalesOrderField value={salesOrder} onChange={setSalesOrder} />}
          {foreign && (
            <InputField
              label={
                <>
                  Exchange rate ({HOME_CURRENCY} per {supplier.currencyCode})
                </>
              }
              hint={
                <>
                  {typedRate === null && bankRate ? `${bankRateHint(bankRate)}. ` : ""}
                  Optional; lines then show their value in {HOME_CURRENCY}.
                </>
              }
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 1.36"
              value={rate}
              onValue={setRate}
            />
          )}
        </div>
        <PoNotesField rows={3} value={notes} onChange={setNotes} />
      </div>

      <Refusal message={create.error} />
      <DialogButtons onCancel={onDone} save="Raise PO" busy={create.busy} onSave={submit} />
    </div>
  );
}

/** Where the PO goes: the supplier's own address, or one of its active order addresses. */
export function OrderAddressField({
  supplierCode,
  value,
  onChange,
}: {
  readonly supplierCode: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  const addresses = AsyncResult.getOrElse(
    useAtomValue(supplierAddressesAtom(supplierCode)),
    () => [] as ReadonlyArray<SupplierAddress>,
  ).filter((a) => a.active || String(a.id) === value);
  return (
    <FieldBox id={id} label="Order address">
      <Choice
        value={value}
        onChange={onChange}
        options={[
          [OWN_ADDRESS, "The supplier's own address"],
          ...addresses.map((a) => [String(a.id), `${a.number} · ${a.name || "Unnamed"}`] as const),
        ]}
        id={id}
        className="w-full"
      />
    </FieldBox>
  );
}

/** The sales order a sundry PO is bought for. */
export function SalesOrderField({
  value,
  onChange,
  hint = "",
}: {
  readonly value: string;
  readonly onChange: (orderNo: string) => void;
  readonly hint?: string;
}) {
  return (
    <InputField
      label="Sales order"
      hint={`The order this is bought for, if any.${hint}`}
      reads="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="Optional"
      value={value}
      onValue={onChange}
    />
  );
}

/** A PO's notes, typed or from the standard ones. */
export function PoNotesField({
  rows,
  value,
  onChange,
}: {
  readonly rows: number;
  readonly value: string;
  readonly onChange: Dispatch<SetStateAction<string>>;
}) {
  const id = useId();
  return (
    <Field>
      <div className="flex items-end justify-between gap-2">
        <FieldLabel htmlFor={id}>Notes</FieldLabel>
        <StandardNotePicker onPick={(text) => onChange((n) => appendNote(n, text))} />
      </div>
      <Textarea id={id} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      <FieldDescription>Printed on the supplier's copy of the PO.</FieldDescription>
    </Field>
  );
}
