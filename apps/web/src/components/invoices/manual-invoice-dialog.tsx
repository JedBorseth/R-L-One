import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  type CustomerCode,
  type DeliveryAddress,
  depositsOff,
  HOME_CURRENCY,
  HOME_PRICE_CURRENCY,
  type InvoiceableOrder,
  type IsoDate,
  isPieceUnit,
  linePriceFrom,
  NO_MEASURES,
  type PieceMeasures,
  type PriceCurrency,
  type PriceUnit,
  pieceUnitFor,
  priceUnitOf,
  type ReferenceCode,
  roundMoney,
  toCents,
  unitChoice,
  unitsOnce,
  unpriceable,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  MapPinPlusIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { CountedInput } from "@/components/counted-input";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { TaxProblemNote, useShipToTax } from "@/components/customers/tax-warning";
import { condensedTable } from "@/components/data-table/condensed";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { useAppForm, useFormDirty } from "@/components/form";
import { DepositNotIssuedNote } from "@/components/invoices/deposit-not-issued";
import { type DocumentLine, documentTotals } from "@/components/invoices/document-totals";
import {
  defaultAccountOf,
  IncomeAccountSelect,
  useIncomeAccounts,
} from "@/components/invoices/income-account";
import { TaxReasons } from "@/components/invoices/invoice-tax-reasons";
import { type LineItem, LineItemPicker } from "@/components/invoices/line-item-picker";
import type { RebilledLine } from "@/components/invoices/rebill";
import { taxCodeLabel, taxCodeRate } from "@/components/invoices/tax-codes";
import { moneyIn } from "@/components/money-in";
import { PriceInput } from "@/components/price-input";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access";
import { afterPress } from "@/lib/after-press";
import { bestFirst } from "@/lib/best-match";
import { type InCurrency, useCadRates } from "@/lib/cad-rates";
import { formatDate, formatMoneyIn, formatNumber, formatPlace, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { endOn } from "@/lib/sentence";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { deliveryAddressesAtom } from "@/rpc/customers";
import {
  chargeItemsAtom,
  createManualInvoiceMutation,
  customerPartsAtom,
  invoiceableOrdersAtom,
  invoiceCustomerAtom,
  invoicesKey,
  invoiceTaxCodesAtom,
  lineDefaultsMutation,
  orderDepositsAtom,
  priceUnitsAtom,
} from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";

/** Select values for "no override": the account address, the default tax code. */
const ACCOUNT_ADDRESS = "account";
const DEFAULT_TAX = "default";

/**
 * Where a line's price came from: the spec's break, the customer's price list, the charge
 * item's usual price, or typed.
 */
type PriceSource = "break" | "band" | "charge" | "typed" | null;

interface LineValues {
  /** 0 = a free-text line with no part. */
  partId: number;
  /** The charge item (charge type code) the line bills; "" = none. */
  chargeType: string;
  /** The income account the line is charged to; "" = the default account. */
  incomeAccount: string;
  /** The slip or release number its goods went on; "" = the order line's, if it has one. */
  deliveryRef: string;
  description: string;
  quantity: number | undefined;
  price: number | undefined;
  priceSource: PriceSource;
  priceUnitCode: string;
  taxCode: string;
  costPrice: number | undefined;
  /** What one of the part comes to, for a price typed per MSF, ft², pound or pallet. */
  measures: PieceMeasures;
  /** The part has no cost of its own, so one must be typed ('ENTER COST PRICE'). */
  costRequired: boolean;
  /**
   * Picked from the order: the order line it bills ahead of despatch, or the order's charge.
   * The part stays the order line's, and the quantity at most what it has left to invoice.
   */
  salesOrderLineId?: number;
  salesOrderChargeId?: number;
  /** Where it came from, shown under the description: "Order line 1234/1". */
  fromOrder?: string;
  /** An order line's part number, shown in place of the part picker. */
  partNo?: string;
  /** An order line's quantity left to invoice. */
  maxQuantity?: number;
  /** An order line's own price per its own unit: less is never charged when the goods ship. */
  orderPrice?: { readonly price: number; readonly priceUnitCode: string };
}

/** A line picked from the order: an order line or an order charge. */
const fromOrder = (line: LineValues) =>
  line.salesOrderLineId !== undefined || line.salesOrderChargeId !== undefined;

/** An untouched line, replaced when an order fills the invoice. */
const isBlank = (line: LineValues) =>
  !fromOrder(line) &&
  line.partId === 0 &&
  line.description.trim() === "" &&
  line.deliveryRef.trim() === "" &&
  line.quantity === undefined &&
  line.price === undefined;

/** The order's lines left to invoice and its charges not invoiced, as invoice lines. */
const linesFromOrder = (order: InvoiceableOrder): Array<LineValues> => [
  ...order.lines.map(
    (l): LineValues => ({
      ...blankLine(),
      partId: l.partId,
      description: l.description,
      quantity: l.leftToInvoice,
      price: l.price ?? undefined,
      priceSource: null,
      priceUnitCode: l.priceUnitCode,
      costPrice: l.costPrice ?? undefined,
      salesOrderLineId: l.salesOrderLineId,
      partNo: l.partNo,
      fromOrder: `Order line ${order.orderNo}/${l.lineNo}`,
      maxQuantity: l.leftToInvoice,
      ...(l.price === null
        ? {}
        : { orderPrice: { price: l.price, priceUnitCode: l.priceUnitCode } }),
    }),
  ),
  ...order.charges.map(
    (c): LineValues => ({
      ...blankLine(),
      description: c.description,
      quantity: 1,
      price: c.value ?? undefined,
      salesOrderChargeId: c.id,
      fromOrder: `Charge on order ${order.orderNo}`,
      maxQuantity: 1,
    }),
  ),
];

interface ManualInvoiceValues {
  customerCode: string;
  deliveryAddressId: string;
  invoiceDate: string;
  customerPo: string;
  salesOrderNo: number | undefined;
  haulier: string;
  noteNo: string;
  /** PCKt007 'Invoice Only?': unticked also issues the parts' stock from free pallets. */
  invoiceOnly: boolean;
  narrative: string;
  lines: Array<LineValues>;
}

const blankLine = (): LineValues => ({
  partId: 0,
  chargeType: "",
  incomeAccount: "",
  deliveryRef: "",
  description: "",
  quantity: undefined,
  price: undefined,
  priceSource: null,
  priceUnitCode: "EAC",
  taxCode: DEFAULT_TAX,
  costPrice: undefined,
  measures: NO_MEASURES,
  costRequired: false,
});

const priceSourceLabel: Record<Exclude<PriceSource, null>, string> = {
  break: "Item price",
  band: "Customer price",
  charge: "Usual price",
  typed: "Typed",
};

/** A unit by its code; one that has not loaded counts as each. */
const unitOf = (units: ReadonlyArray<ReferenceCode>, code: string): PriceUnit => {
  const row = units.find((u) => u.code === code);
  return row ? priceUnitOf(row) : { code };
};

/** The line's price as the server saves it: to 3 decimals, per a number of pieces. */
const savedPrice = (units: ReadonlyArray<ReferenceCode>, line: LineValues) =>
  line.price === undefined || Number.isNaN(line.price)
    ? null
    : linePriceFrom(line.price, unitOf(units, line.priceUnitCode), line.measures);

/** A line's goods value, priced the way the server prices it. */
const lineGoods = (units: ReadonlyArray<ReferenceCode>, line: LineValues) => {
  const saved = savedPrice(units, line);
  if (saved === null) return Number.isNaN(line.price) ? Number.NaN : 0;
  // A converted price is per 1,000, which the list has like any other unit.
  const per =
    unitOf(units, saved.priceUnitCode).perValue ?? (saved.priceUnitCode === "THO" ? 1000 : 1);
  if (per === 0) return roundMoney(saved.price);
  return roundMoney(((line.quantity ?? 0) / per) * saved.price);
};

/**
 * The units a line can be priced in: those that count pieces, and those its part has a size,
 * weight or pallet quantity for.
 */
const lineUnits = (
  options: ReadonlyArray<UnitOption>,
  units: ReadonlyArray<ReferenceCode>,
  measures: PieceMeasures,
  current: string,
) =>
  unitsOnce(options, current).filter(
    (u) => u.code === current || linePriceFrom(1, unitOf(units, u.code), measures) !== null,
  );

/** A code with no rate set adds no tax to the preview; the dialog warns about it instead. */
const taxRate = (taxCodes: ReadonlyArray<ReferenceCode>, code: string | null) =>
  taxCodeRate(taxCodes, code) ?? 0;

/** What stops the invoice being created, checked when it is submitted. */
const checkInvoice = (
  value: ManualInvoiceValues,
  units: ReadonlyArray<ReferenceCode>,
): string | null => {
  if (value.customerCode === "") return "Choose the customer to invoice.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.invoiceDate)) return "Pick the invoice date.";
  if (value.customerPo.trim().length > 60) return "The customer PO is 60 characters at most.";
  if (value.lines.length === 0) return "Add at least one line.";
  for (const [i, line] of value.lines.entries()) {
    if (line.description.trim() === "") return `Line ${i + 1} needs a description.`;
    if (line.quantity === undefined || Number.isNaN(line.quantity) || line.quantity <= 0)
      return `Line ${i + 1} needs a quantity above 0.`;
    if (line.maxQuantity !== undefined && line.quantity > line.maxQuantity)
      return `Line ${i + 1}: ${line.fromOrder} has ${formatNumber(line.maxQuantity)} left to invoice.`;
    if (line.salesOrderLineId !== undefined && !value.invoiceOnly)
      return `Line ${i + 1} is billed ahead of its shipment: tick Invoice only, and ship the goods on a BOL.`;
    // A line from the order without a price you can see takes the order's.
    const orderPriced = fromOrder(line) && line.price === undefined;
    if (!orderPriced && (line.price === undefined || Number.isNaN(line.price) || line.price < 0))
      return `Line ${i + 1} needs a price (0 or more).`;
    if (line.price !== undefined && savedPrice(units, line) === null)
      return `Line ${i + 1}: ${unpriceable(unitOf(units, line.priceUnitCode), line.partId > 0 ? "the item" : null)}.`;
    if (line.costPrice !== undefined && (Number.isNaN(line.costPrice) || line.costPrice < 0))
      return `Line ${i + 1}: the cost price must be 0 or more.`;
    if (line.costRequired && line.costPrice === undefined)
      return `Line ${i + 1}: the part has no cost price; enter one.`;
  }
  if (
    value.salesOrderNo !== undefined &&
    (!Number.isInteger(value.salesOrderNo) || value.salesOrderNo <= 0)
  )
    return "Our order number must be a whole number.";
  return null;
};

/**
 * Creates an invoice that no despatch made: tooling, a one-off charge, a price
 * correction, goods sent outside a despatch. A line can be one of the customer's parts: its
 * price then starts at the spec's break or the customer's price, and its cost at the part's.
 * Or it can be a charge item (Setup > Codes), which fills its description, price, unit and tax
 * code. Each line is charged to an income account: the charge item's, else the default.
 * It joins the register as pending, for accounting to issue like any other.
 */
export function ManualInvoiceDialog({
  open,
  onOpenChange,
  onCreated,
  rebills,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (invoiceNo: number) => void;
  /** Starts with what a credit note credited, for the customer who should have been billed. */
  readonly rebills?: Rebills;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[min(77.5rem,calc(100vw-3rem))]">
        {open && (
          <ManualInvoiceBody
            onCancel={() => onOpenChange(false)}
            onCreated={onCreated}
            rebills={rebills}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A credit note billed again to another customer: its lines and how the goods went. */
export interface Rebills {
  readonly creditNoteNo: number;
  readonly currencyCode: string;
  readonly haulier: string;
  readonly noteNo: string;
  readonly lines: ReadonlyArray<RebilledLine>;
}

function useManualInvoiceForm(
  rebills: Rebills | undefined,
  onSubmit: (value: ManualInvoiceValues) => Promise<void>,
) {
  return useAppForm({
    defaultValues: {
      customerCode: "",
      deliveryAddressId: ACCOUNT_ADDRESS,
      invoiceDate: todayIso(),
      customerPo: "",
      salesOrderNo: undefined,
      haulier: rebills?.haulier ?? "",
      noteNo: rebills?.noteNo ?? "",
      invoiceOnly: true,
      narrative: "",
      lines: rebills?.lines.map(
        (line): LineValues => ({
          ...blankLine(),
          ...line,
          priceSource: "typed",
        }),
      ) ?? [blankLine()],
    } as ManualInvoiceValues,
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type ManualInvoiceForm = ReturnType<typeof useManualInvoiceForm>;

function ManualInvoiceBody({
  onCancel,
  onCreated,
  rebills,
}: {
  readonly onCancel: () => void;
  readonly onCreated: (invoiceNo: number) => void;
  readonly rebills: Rebills | undefined;
}) {
  const create = useAtomSet(createManualInvoiceMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const units = AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);

  const form = useManualInvoiceForm(rebills, async (value) => {
    setError(null);
    const problem = checkInvoice(value, units);
    if (problem) {
      setError(problem);
      return;
    }
    const exit = await create({
      payload: {
        customerCode: value.customerCode as CustomerCode,
        invoiceDate: value.invoiceDate as IsoDate,
        ...(value.customerPo.trim() ? { customerPo: value.customerPo.trim() } : {}),
        ...(value.narrative.trim() ? { narrative: value.narrative.trim() } : {}),
        ...(value.deliveryAddressId !== ACCOUNT_ADDRESS
          ? { deliveryAddressId: Number(value.deliveryAddressId) }
          : {}),
        ...(value.salesOrderNo !== undefined ? { salesOrderNo: value.salesOrderNo } : {}),
        ...(value.haulier.trim() ? { haulier: value.haulier.trim() } : {}),
        ...(value.noteNo.trim() ? { noteNo: value.noteNo.trim() } : {}),
        ...(value.invoiceOnly ? {} : { invoiceOnly: false }),
        lines: value.lines.map((line) =>
          line.salesOrderChargeId !== undefined
            ? {
                description: line.description.trim(),
                ...(line.deliveryRef.trim() ? { deliveryRef: line.deliveryRef.trim() } : {}),
                quantity: 1,
                salesOrderChargeId: line.salesOrderChargeId,
                ...(line.price !== undefined ? { price: line.price } : {}),
                ...(line.taxCode !== DEFAULT_TAX ? { taxCode: line.taxCode } : {}),
                ...(line.incomeAccount !== "" ? { incomeAccount: line.incomeAccount } : {}),
              }
            : {
                description: line.description.trim(),
                ...(line.deliveryRef.trim() ? { deliveryRef: line.deliveryRef.trim() } : {}),
                quantity: line.quantity ?? 0,
                priceUnitCode: line.priceUnitCode,
                ...(line.price !== undefined || !fromOrder(line) ? { price: line.price ?? 0 } : {}),
                ...(line.salesOrderLineId !== undefined
                  ? { salesOrderLineId: line.salesOrderLineId }
                  : {}),
                ...(line.partId > 0 ? { partId: line.partId } : {}),
                ...(line.costPrice !== undefined ? { costPrice: line.costPrice } : {}),
                ...(line.taxCode !== DEFAULT_TAX ? { taxCode: line.taxCode } : {}),
                ...(line.incomeAccount !== "" ? { incomeAccount: line.incomeAccount } : {}),
              },
        ),
      },
      reactivityKeys: value.invoiceOnly ? [invoicesKey] : [invoicesKey, stockKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Manual invoice ${exit.value.invoiceNo} created`, {
        description: `${formatMoneyIn(exit.value.total, exit.value)} for ${endOn(exit.value.customerName)} It waits for accounting to issue.`,
      });
      onCreated(exit.value.invoiceNo);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      onChange={() => setError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{rebills ? "Bill another customer" : "New manual invoice"}</DialogTitle>
        <DialogDescription>
          {rebills
            ? `A new invoice of what credit note ${rebills.creditNoteNo} credits. Choose the customer who should have been billed: their tax and terms apply. The credit note then names it, and it waits for accounting to issue.`
            : "For anything not invoiced by a shipment, such as tooling, a one-off charge or goods sent another way. Pick a part or a charge item to fill the line. It waits for accounting to issue, like any other invoice."}
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[70vh] grid-cols-1 gap-5 overflow-y-auto px-6 py-5">
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <form.Field name="customerCode">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="manual-invoice-customer">Customer</FieldLabel>
                <CustomerPicker
                  id="manual-invoice-customer"
                  value={field.state.value || null}
                  allowNone={false}
                  placeholder="Choose a customer"
                  customersOnly
                  buyersOnly
                  onChange={(code) => {
                    field.handleChange(code ?? "");
                    form.setFieldValue("deliveryAddressId", ACCOUNT_ADDRESS);
                    // Another customer's order and its lines don't belong on this invoice.
                    form.setFieldValue("salesOrderNo", undefined);
                    const kept = form.getFieldValue("lines").filter((l) => !fromOrder(l));
                    form.setFieldValue("lines", kept.length > 0 ? kept : [blankLine()]);
                    setError(null);
                  }}
                />
              </Field>
            )}
          </form.Field>
          <form.AppField name="invoiceDate">
            {(f) => (
              <div className="grid content-start gap-1.5">
                <f.TextField label="Invoice date" type="date" />
                <form.Subscribe selector={(s) => s.values.invoiceDate}>
                  {(day) => (
                    <>
                      <ClosedDateNote date={day} />
                      <NoPeriodNote dates={[day]} />
                    </>
                  )}
                </form.Subscribe>
              </div>
            )}
          </form.AppField>
          <form.AppField name="customerPo">
            {(f) => (
              <f.TextField
                label="Customer PO"
                placeholder="Optional"
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
        </div>

        <div className="grid gap-5 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="manual-invoice-order">Our order no.</FieldLabel>
            <form.Subscribe selector={(s) => s.values.customerCode}>
              {(code) => <OrderPicker key={code} code={code} form={form} />}
            </form.Subscribe>
          </Field>
          <form.AppField name="haulier">
            {(f) => (
              <f.TextField
                label="Carrier"
                placeholder="Optional"
                autoComplete="off"
                maxLength={200}
              />
            )}
          </form.AppField>
          <form.AppField name="noteNo">
            {(f) => (
              <f.TextField
                label="Delivery note no."
                placeholder="Optional"
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
        </div>

        <form.Field name="invoiceOnly">
          {(field) => (
            <div className="flex items-start gap-3">
              <Checkbox
                id="manual-invoice-only"
                checked={field.state.value}
                onCheckedChange={(checked) => field.handleChange(checked === true)}
                className="mt-0.5"
              />
              <div className="grid gap-0.5">
                <Label htmlFor="manual-invoice-only">Invoice only</Label>
                <p className="text-muted-foreground text-xs">
                  Untick when the goods ship with this invoice: each part's quantity comes off its
                  free pallets, oldest first.
                </p>
              </div>
            </div>
          )}
        </form.Field>

        <form.Subscribe selector={(s) => s.values.customerCode}>
          {(code) =>
            code === "" ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                Choose a customer to add lines. Their tax code and currency apply.
              </p>
            ) : (
              <>
                {rebills && (
                  <OtherCurrencyNote
                    key={`currency-${code}`}
                    code={code as CustomerCode}
                    form={form}
                    rebills={rebills}
                  />
                )}
                <CustomerSection key={code} code={code as CustomerCode} form={form} />
              </>
            )
          }
        </form.Subscribe>

        <form.AppField name="narrative">
          {(f) => (
            <f.TextareaField
              label="Notes"
              description="Printed on the invoice."
              placeholder="Optional"
              rows={2}
            />
          )}
        </form.AppField>

        <Refusal message={error} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Create invoice</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** The lines keep the credit note's amounts, which mean something else in another currency. */
function OtherCurrencyNote({
  code,
  form,
  rebills,
}: {
  readonly code: CustomerCode;
  readonly form: ManualInvoiceForm;
  readonly rebills: Rebills;
}) {
  const customer = AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);
  const { currencyCode } = useInvoiceCurrency(form, code, customer);
  if (customer === null || currencyCode === rebills.currencyCode) return null;
  return (
    <div
      data-testid="rebill-currency"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      Credit note {rebills.creditNoteNo} is in {rebills.currencyCode}, and this customer is billed
      in {currencyCode}. The prices were not converted: check each one.
    </div>
  );
}

/**
 * "Our order no.": one of the customer's open orders with something left to invoice, which
 * fills the PO, the delivery address and a line per order line and charge left to bill. A
 * number typed that is not listed is kept as the order reference alone.
 */
function OrderPicker({ code, form }: { readonly code: string; readonly form: ManualInvoiceForm }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const orders = AsyncResult.getOrElse(
    useAtomValue(invoiceableOrdersAtom(code === "" ? "-" : code)),
    () => [],
  );
  const addresses = AsyncResult.getOrElse(
    useAtomValue(deliveryAddressesAtom((code === "" ? "-" : code) as CustomerCode)),
    () => [],
  );
  const listed = code === "" ? [] : orders;
  const typed = /^\d+$/.test(search.trim()) ? Number(search.trim()) : null;

  const choose = (order: InvoiceableOrder) => {
    setOpen(false);
    setSearch("");
    // Picked already: its lines may have been changed since.
    if (order.orderNo === form.getFieldValue("salesOrderNo")) return;
    form.setFieldValue("salesOrderNo", order.orderNo);
    form.setFieldValue("customerPo", order.customerPo);
    const address = addresses.find((a) => a.id === order.deliveryAddressId && a.active);
    form.setFieldValue("deliveryAddressId", address ? String(address.id) : ACCOUNT_ADDRESS);
    // Lines typed by hand stay; blank ones and another order's go.
    const kept = form.getFieldValue("lines").filter((l) => !fromOrder(l) && !isBlank(l));
    form.setFieldValue("lines", [...linesFromOrder(order), ...kept]);
    form.setFieldValue("invoiceOnly", true);
  };
  const typeIn = (orderNo: number) => {
    form.setFieldValue("salesOrderNo", orderNo);
    const kept = form.getFieldValue("lines").filter((l) => !fromOrder(l));
    form.setFieldValue("lines", kept.length > 0 ? kept : [blankLine()]);
    setOpen(false);
    setSearch("");
  };
  const clear = () => {
    setOpen(false);
    if (form.getFieldValue("salesOrderNo") === undefined) return;
    form.setFieldValue("salesOrderNo", undefined);
    const kept = form.getFieldValue("lines").filter((l) => !fromOrder(l));
    form.setFieldValue("lines", kept.length > 0 ? kept : [blankLine()]);
  };
  const found = bestFirst(listed, search, (o) => [String(o.orderNo), o.customerPo]);

  return (
    <form.Subscribe selector={(s) => s.values.salesOrderNo}>
      {(value) => {
        const selected = listed.find((o) => o.orderNo === value);
        return (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                id="manual-invoice-order"
                type="button"
                variant="outline"
                role="combobox"
                aria-expanded={open}
                disabled={code === ""}
                className="h-9 w-full justify-between px-3 font-normal"
              >
                {value !== undefined ? (
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="tabular">{value}</span>
                    {selected?.customerPo && (
                      <span className="text-muted-foreground truncate text-sm">
                        PO {selected.customerPo}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    {code === "" ? "Choose a customer first" : "Optional: pick an open order"}
                  </span>
                )}
                <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[26rem] p-0" align="start">
              <Command shouldFilter={false} picked={selected && String(selected.orderNo)}>
                <CommandInput
                  placeholder="Order no. or customer PO…"
                  value={search}
                  onValueChange={setSearch}
                />
                <CommandList>
                  <CommandEmpty>No open order matches.</CommandEmpty>
                  {/* First, so pressing Enter through the form picks no order. Once something is typed
                      it is gone: Enter would pick it over the order searched for. */}
                  {search.trim() === "" && (
                    <CommandGroup>
                      <CommandItem value="no order" onSelect={clear}>
                        <CheckIcon className={cn("size-4", value !== undefined && "opacity-0")} />
                        No order
                      </CommandItem>
                      {listed.length === 0 && (
                        <p className="text-muted-foreground px-2 py-1.5 text-sm">
                          No open orders left to invoice.
                        </p>
                      )}
                    </CommandGroup>
                  )}
                  {found.length > 0 && (
                    <CommandGroup heading="Open orders left to invoice">
                      {found.map((o) => (
                        <CommandItem
                          key={o.orderNo}
                          value={String(o.orderNo)}
                          onSelect={() => choose(o)}
                        >
                          <CheckIcon
                            className={cn(
                              "size-4",
                              o.orderNo === value ? "opacity-100" : "opacity-0",
                            )}
                          />
                          <span className="tabular font-medium">{o.orderNo}</span>
                          <span className="text-muted-foreground text-xs">
                            {formatDate(o.orderDate)}
                          </span>
                          {o.customerPo && (
                            <span className="text-muted-foreground truncate text-xs">
                              PO {o.customerPo}
                            </span>
                          )}
                          {o.outstandingValue !== null && (
                            <span className="text-muted-foreground ml-auto text-xs tabular">
                              {formatMoneyIn(o.outstandingValue, o)}
                            </span>
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {/* Last, so Enter takes an order whose number or PO was typed. */}
                  {typed !== null && !listed.some((o) => o.orderNo === typed) && (
                    <CommandGroup>
                      <CommandItem value={`use ${typed}`} onSelect={() => typeIn(typed)}>
                        Use order {typed} without filling the lines
                      </CommandItem>
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        );
      }}
    </form.Subscribe>
  );
}

/** Delivery address, lines and totals: everything that depends on the customer. */
function CustomerSection({
  code,
  form,
}: {
  readonly code: CustomerCode;
  readonly form: ManualInvoiceForm;
}) {
  const customer = AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);
  const addresses = AsyncResult.getOrElse(useAtomValue(deliveryAddressesAtom(code)), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  const shipTo = addresses.filter((a) => a.active && a.number !== 0);
  const canAddAddress = useAccess().canCall("createDeliveryAddress");
  const unitOptions: ReadonlyArray<UnitOption> = units.some((u) => u.code === "EAC")
    ? units
    : [{ code: "EAC", description: "Each" }, ...units];

  return (
    <>
      {shipTo.length > 0 && (
        <form.AppField name="deliveryAddressId">
          {(f) => (
            <f.SelectField
              label="Delivered to"
              description="Tax follows where the goods go: the address's own code, or its province's."
              options={[
                { value: ACCOUNT_ADDRESS, label: "Account address" },
                ...shipTo.map((a) => ({
                  value: String(a.id),
                  label: [a.name || `Address ${a.number}`, ...formatPlace(a)].join(" · "),
                })),
              ]}
            />
          )}
        </form.AppField>
      )}
      {/* The old screen's New beside the delivery address (PCKt007): added without leaving. */}
      {canAddAddress && (
        <div>
          <DeliveryAddressDialog
            customerCode={code}
            trigger={
              <Button type="button" variant="outline" size="sm">
                <MapPinPlusIcon />
                New address
              </Button>
            }
            onSaved={(address) => form.setFieldValue("deliveryAddressId", String(address.id))}
          />
        </div>
      )}

      <form.Subscribe selector={(s) => s.values.deliveryAddressId}>
        {(addressId) => (
          <LinesAndTotals
            form={form}
            code={code}
            customer={customer}
            address={shipTo.find((a) => String(a.id) === addressId) ?? null}
            units={units}
            unitOptions={unitOptions}
            taxCodes={taxCodes}
          />
        )}
      </form.Subscribe>
    </>
  );
}

/**
 * The lines, what to check about their tax, and the totals. Lines are taxed where the goods go,
 * as the server taxes them (`taxForShipTo`): the address's own code, its province's, or the
 * customer's.
 */
function LinesAndTotals({
  form,
  code,
  customer,
  address,
  units,
  unitOptions,
  taxCodes,
}: {
  readonly form: ManualInvoiceForm;
  readonly code: CustomerCode;
  readonly customer: Customer | null;
  readonly address: DeliveryAddress | null;
  readonly units: ReadonlyArray<ReferenceCode>;
  readonly unitOptions: ReadonlyArray<UnitOption>;
  readonly taxCodes: ReadonlyArray<ReferenceCode>;
}) {
  const shipTax = useShipToTax(code, address);
  const defaultTax =
    shipTax === null ? (address?.taxCode ?? customer?.taxCode ?? null) : shipTax.tax.taxCode;
  const orderNo = useStore(form.store, (s) => s.values.salesOrderNo);
  const currency = useInvoiceCurrency(form, code, customer);
  const deposits = useDepositsLeft(orderNo, currency.currencyCode);
  const usesDefault = useStore(form.store, (s) =>
    s.values.lines.some((l) => l.taxCode === DEFAULT_TAX || l.taxCode === defaultTax),
  );
  return (
    <>
      <Lines
        form={form}
        code={code}
        customer={customer}
        units={units}
        unitOptions={unitOptions}
        taxCodes={taxCodes}
        defaultTax={defaultTax}
      />
      <form.Subscribe selector={(s) => s.values.lines}>
        {(lines) => {
          const unrated = new Set<string>();
          for (const line of lines) {
            const code = line.taxCode === DEFAULT_TAX ? defaultTax : line.taxCode;
            if (code !== null && taxCodeRate(taxCodes, code) === null) unrated.add(code);
          }
          // A code with no rate is said once, for every line at it, whoever chose it.
          if (unrated.size === 0 && usesDefault) {
            return <TaxProblemNote customerCode={code} address={address} on="invoice" />;
          }
          return unrated.size > 0 ? (
            <div
              data-testid="manual-invoice-tax-warning"
              className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
              Tax code {[...unrated].join(", ")} has no rate set, so this invoice can't be issued
              until accounting sets the rate on Setup &gt; Codes. Pick another tax code to issue it
              now.
            </div>
          ) : null;
        }}
      </form.Subscribe>
      <form.Subscribe selector={(s) => s.values.lines}>
        {(lines) => {
          const billed = lines.map((line) => {
            const taxCode = line.taxCode === DEFAULT_TAX ? defaultTax : line.taxCode;
            return {
              goods: lineGoods(units, line),
              taxCode,
              ratePct: taxRate(taxCodes, taxCode),
            };
          });
          return (
            <>
              <TaxReasons
                customerCode={code}
                address={address}
                lineCodes={lines.map((l) => (l.taxCode === DEFAULT_TAX ? defaultTax : l.taxCode))}
                warnPst
              />
              <InvoiceTotals
                form={form}
                code={code}
                customer={customer}
                taxCodes={taxCodes}
                lines={billed}
                deposits={deposits}
              />
            </>
          );
        }}
      </form.Subscribe>
    </>
  );
}

/** The deposits an invoice of the order takes off, oldest first: the server's `applyDeposits`. */
function useDepositsLeft(orderNo: number | undefined, currencyCode: string) {
  const allowed = useAccess().canCall("orderDeposits");
  const found = useAtomValue(
    queryIf(allowed && orderNo !== undefined, () => orderDepositsAtom(orderNo ?? 0)),
  );
  const { deposits } = AsyncResult.getOrElse(found, () => null) ?? { deposits: [] };
  return deposits.flatMap((d) =>
    d.orderNo === orderNo && d.currencyCode === currencyCode && (d.left ?? 0) > 0
      ? [
          {
            invoiceNo: d.invoiceNo,
            issued: d.status !== "pending",
            goods: toCents(d.left ?? 0),
            tax: toCents(d.leftTax ?? 0),
            taxCode: d.taxCode,
            taxRatePct: d.taxRatePct,
          },
        ]
      : [],
  );
}

/** What the invoice is in: the currency of the order it names, at its rate, else the customer's. */
function useInvoiceCurrency(
  form: ManualInvoiceForm,
  code: CustomerCode,
  customer: InCurrency | null,
) {
  const orders = AsyncResult.getOrElse(useAtomValue(invoiceableOrdersAtom(code)), () => []);
  const orderNo = useStore(form.store, (s) => s.values.salesOrderNo);
  return useCadRates().selling(orders.find((o) => o.orderNo === orderNo) ?? customer);
}

function InvoiceTotals({
  form,
  code,
  customer,
  taxCodes,
  lines,
  deposits,
}: {
  readonly form: ManualInvoiceForm;
  readonly code: CustomerCode;
  readonly customer: InCurrency | null;
  readonly taxCodes: ReadonlyArray<ReferenceCode>;
  readonly lines: ReadonlyArray<DocumentLine>;
  readonly deposits: ReturnType<typeof useDepositsLeft>;
}) {
  const currency = useInvoiceCurrency(form, code, customer);
  const { goods, tax } = documentTotals(taxCodes, lines);
  const off = Number.isNaN(goods)
    ? []
    : depositsOff(deposits, { goods: toCents(goods), tax: toCents(tax) });
  // A deposit keeps the tax of its own invoice, and the tax is on what is left to pay.
  const net = documentTotals(taxCodes, [
    ...lines,
    ...off.map((d) => ({
      goods: -d.goods / 100,
      taxCode: d.deposit.taxCode,
      ratePct: d.deposit.taxRatePct,
      fixedTax: -d.tax / 100,
    })),
  ]);
  const taxOff = off.reduce((sum, d) => sum + d.tax, 0);
  const waiting = off.filter((d) => !d.deposit.issued).map((d) => d.deposit.invoiceNo);
  return (
    <>
      {waiting.length > 0 && <DepositNotIssuedNote deposits={waiting} />}
      <dl className="bg-muted/40 ml-auto grid w-full max-w-80 gap-1.5 rounded-lg border px-4 py-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Goods</dt>
          <dd className="tabular">{formatMoneyIn(goods, currency)}</dd>
        </div>
        {off.map((d) => (
          <div key={d.deposit.invoiceNo} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Less deposit, invoice {d.deposit.invoiceNo}</dt>
            <dd className="tabular">{formatMoneyIn(-d.goods / 100, currency)}</dd>
          </div>
        ))}
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Tax{taxOff > 0 && " less the deposit's"}</dt>
          <dd className="tabular">{formatMoneyIn(net.tax, currency)}</dd>
        </div>
        <div className="flex justify-between border-t pt-1.5 font-medium">
          <dt>Total</dt>
          <dd className="tabular" data-testid="manual-invoice-total">
            {formatMoneyIn(net.goods + net.tax, currency)}
            {customer && currency.currencyCode === HOME_CURRENCY && (
              <span className="text-muted-foreground ml-1 text-xs font-normal">
                {HOME_CURRENCY}
              </span>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}

interface UnitOption {
  readonly code: string;
  readonly description: string;
}

function Lines({
  form,
  customer,
  code,
  units,
  unitOptions,
  taxCodes,
  defaultTax,
}: {
  readonly form: ManualInvoiceForm;
  readonly customer: InCurrency | null;
  readonly code: CustomerCode;
  readonly units: ReadonlyArray<ReferenceCode>;
  readonly unitOptions: ReadonlyArray<UnitOption>;
  readonly taxCodes: ReadonlyArray<ReferenceCode>;
  readonly defaultTax: string | null;
}) {
  const parts = AsyncResult.getOrElse(useAtomValue(customerPartsAtom(code)), () => []);
  const charges = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  const accounts = useIncomeAccounts();
  const defaultAccount = defaultAccountOf(accounts);
  const currency = useInvoiceCurrency(form, code, customer);
  const loadDefaults = useAtomSet(lineDefaultsMutation, { mode: "promiseExit" });

  /**
   * Fill a part's line from what the server defaults: description (if blank), price (unless
   * typed), unit and cost. Every value stays editable.
   */
  const applyDefaults = async (i: number) => {
    const line = form.getFieldValue(`lines[${i}]`);
    // A line from the order keeps the order's price.
    if (!line || line.partId <= 0 || fromOrder(line)) return;
    const invoiceDate = form.getFieldValue("invoiceDate");
    const addressId = form.getFieldValue("deliveryAddressId");
    // Priced in the currency of the order the invoice names, at its rate.
    const salesOrderNo = form.getFieldValue("salesOrderNo");
    const exit = await loadDefaults({
      payload: {
        customerCode: code,
        partId: line.partId,
        quantity: line.quantity !== undefined && line.quantity > 0 ? line.quantity : 1,
        ...(/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) ? { invoiceDate: invoiceDate as IsoDate } : {}),
        ...(addressId !== ACCOUNT_ADDRESS ? { deliveryAddressId: Number(addressId) } : {}),
        ...(salesOrderNo !== undefined ? { salesOrderNo } : {}),
      },
    });
    if (!Exit.isSuccess(exit)) return;
    const d = exit.value;
    const current = form.getFieldValue(`lines[${i}]`);
    if (!current || current.partId !== d.partId) return;
    if (current.description.trim() === "")
      form.setFieldValue(`lines[${i}].description`, d.description);
    if (current.priceSource !== "typed") {
      form.setFieldValue(`lines[${i}].price`, d.price ?? undefined);
      form.setFieldValue(`lines[${i}].priceSource`, d.priceSource);
      form.setFieldValue(`lines[${i}].priceUnitCode`, d.priceUnitCode);
    }
    form.setFieldValue(`lines[${i}].measures`, d.measures);
    form.setFieldValue(`lines[${i}].costRequired`, d.costPrice === null);
    if (current.costPrice === undefined && d.costPrice !== null)
      form.setFieldValue(`lines[${i}].costPrice`, d.costPrice);
  };

  /**
   * Point a line at a part, a charge item or neither. A part's values come from the server
   * (`applyDefaults`); a charge item fills the description, usual price, unit, tax code and
   * income account from Setup > Codes. Every value stays editable.
   */
  const pickItem = (i: number, item: LineItem) => {
    const current = form.getFieldValue(`lines[${i}]`);
    if (!current) return;
    const line: LineValues = {
      ...current,
      partId: 0,
      chargeType: "",
      description: "",
      priceSource: null,
      costPrice: undefined,
      measures: NO_MEASURES,
      costRequired: false,
      incomeAccount: "",
    };
    if (item?.kind === "part") {
      form.setFieldValue(`lines[${i}]`, { ...line, partId: item.id });
      void applyDefaults(i);
      return;
    }
    const charge = item?.kind === "charge" ? charges.find((c) => c.code === item.code) : null;
    if (!charge) {
      // Neither: the line is typed, starting from what it says now.
      form.setFieldValue(`lines[${i}]`, { ...line, description: current.description });
      return;
    }
    const a = charge.attributes;
    const price = typeof a.price === "number" ? a.price : undefined;
    // A charge's quantity is in its own unit (3 pallets at $45), so it is priced each.
    const unit = unitOf(units, typeof a.priceUnit === "string" ? a.priceUnit : "EAC");
    form.setFieldValue(`lines[${i}]`, {
      ...line,
      chargeType: charge.code,
      description: charge.description,
      price,
      priceSource: price === undefined ? null : "charge",
      priceUnitCode: isPieceUnit(unit)
        ? unit.code
        : (pieceUnitFor(unit.perValue ?? 1) ?? unit.code),
      taxCode: typeof a.taxCode === "string" ? a.taxCode : DEFAULT_TAX,
      incomeAccount: typeof a.incomeAccount === "string" ? a.incomeAccount : "",
    });
  };

  const taxOptions = [
    {
      value: DEFAULT_TAX,
      label: defaultTax ? taxCodeLabel(taxCodes, defaultTax) : "No tax",
    },
    ...taxCodes
      .filter((t) => t.active && t.code !== defaultTax)
      .map((t) => ({ value: t.code, label: taxCodeLabel(taxCodes, t.code) })),
  ];
  return (
    <form.Field name="lines" mode="array">
      {(linesField) => (
        <div>
          <div className="mb-2 text-sm font-medium">Lines</div>
          <div className="overflow-x-auto rounded-lg border">
            <table data-many-lines="" className={cn("w-full text-sm", condensedTable)}>
              <thead className="bg-muted/40 text-muted-foreground text-xs">
                <tr className="[&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
                  {/* Least widths, so a US$ line's two amounts don't squeeze the boxes shut. */}
                  <th className="w-44 min-w-36 pl-3 text-left">Part or charge</th>
                  <th className="min-w-44 text-left">Description</th>
                  <th className="w-24 min-w-24 text-right">Quantity</th>
                  <th className="w-32 min-w-32 text-right">Price</th>
                  <th className="w-28 min-w-24 text-left">Per</th>
                  <th className="w-40 min-w-32 text-left">Tax</th>
                  <th className="w-28 min-w-24 text-right">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="cursor-help underline decoration-dotted underline-offset-2"
                        >
                          Cost
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs">
                        What the line cost us, for the margin. Not printed on the invoice.
                      </TooltipContent>
                    </Tooltip>
                  </th>
                  <th className="w-32 min-w-24 text-right">Amount</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {linesField.state.value.map((row, i) => {
                  const n = i + 1;
                  return (
                    <tr key={i} className="border-t align-top [&>td]:px-2 [&>td]:py-1.5">
                      <td className="pl-3">
                        {fromOrder(row) ? (
                          <div className="px-1 pt-2 text-xs font-medium">
                            {row.partNo ?? "Order charge"}
                          </div>
                        ) : (
                          <form.Subscribe
                            selector={(s) => ({
                              partId: s.values.lines[i]?.partId ?? 0,
                              chargeType: s.values.lines[i]?.chargeType ?? "",
                            })}
                          >
                            {({ partId, chargeType }) => (
                              <>
                                <label htmlFor={`manual-invoice-part-${i}`} className="sr-only">
                                  Part or charge, line {n}
                                </label>
                                <LineItemPicker
                                  id={`manual-invoice-part-${i}`}
                                  customerCode={code}
                                  parts={parts}
                                  charges={charges}
                                  value={
                                    partId > 0
                                      ? { kind: "part", id: partId }
                                      : chargeType !== ""
                                        ? { kind: "charge", code: chargeType }
                                        : null
                                  }
                                  onChange={(item) => pickItem(i, item)}
                                />
                              </>
                            )}
                          </form.Subscribe>
                        )}
                      </td>
                      <td>
                        <form.Field name={`lines[${i}].description`}>
                          {(field) => (
                            <CountedInput
                              aria-label={`Description, line ${n}`}
                              className="h-8"
                              placeholder="e.g. Cutting die"
                              maxLength={200}
                              value={field.state.value}
                              onBlur={() => afterPress(field.handleBlur)}
                              onChange={(e) => field.handleChange(e.target.value)}
                            />
                          )}
                        </form.Field>
                        <form.Field name={`lines[${i}].deliveryRef`}>
                          {(field) => (
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="text-muted-foreground text-[11px] whitespace-nowrap">
                                Slip no.
                              </span>
                              <Input
                                aria-label={`Slip no., line ${n}`}
                                className="h-7 min-w-0 text-xs"
                                placeholder={
                                  row.salesOrderLineId !== undefined ? "From the order" : undefined
                                }
                                maxLength={60}
                                value={field.state.value}
                                onBlur={() => afterPress(field.handleBlur)}
                                onChange={(e) => field.handleChange(e.target.value)}
                              />
                            </div>
                          )}
                        </form.Field>
                        {accounts.length > 0 && (
                          <form.Field name={`lines[${i}].incomeAccount`}>
                            {(field) => (
                              <div className="mt-1 flex items-center gap-1.5">
                                <span className="text-muted-foreground text-[11px] whitespace-nowrap">
                                  Account
                                </span>
                                {/* An item's or an order charge's comes from Setup > Codes >
                                    Income accounts, which the server reads as it saves. */}
                                <form.Subscribe
                                  selector={(s) => {
                                    const line = s.values.lines[i];
                                    return (
                                      line !== undefined && (line.partId > 0 || fromOrder(line))
                                    );
                                  }}
                                >
                                  {(byItem) => (
                                    <IncomeAccountSelect
                                      className="h-7 w-full min-w-0 text-xs"
                                      label={`Income account, line ${n}`}
                                      accounts={accounts}
                                      allowNone={byItem}
                                      noneLabel="As set for this item"
                                      value={field.state.value || (byItem ? "" : defaultAccount)}
                                      onChange={field.handleChange}
                                    />
                                  )}
                                </form.Subscribe>
                              </div>
                            )}
                          </form.Field>
                        )}
                        <form.Subscribe selector={(s) => s.values.lines[i]}>
                          {(line) =>
                            line?.fromOrder ? (
                              <div
                                className="text-muted-foreground mt-0.5 text-[11px]"
                                data-testid={`from-order-${i}`}
                              >
                                {line.fromOrder}
                                {line.salesOrderLineId !== undefined &&
                                  line.maxQuantity !== undefined &&
                                  ` · ${formatNumber(line.maxQuantity)} left to invoice`}
                              </div>
                            ) : null
                          }
                        </form.Subscribe>
                      </td>
                      <td>
                        <NumberCell
                          form={form}
                          name={`lines[${i}].quantity`}
                          label={`Quantity, line ${n}`}
                          onBlur={() => void applyDefaults(i)}
                        />
                      </td>
                      <td>
                        <NumberCell
                          form={form}
                          name={`lines[${i}].price`}
                          label={`Price, line ${n}`}
                          currency={currency}
                          onChange={() => form.setFieldValue(`lines[${i}].priceSource`, "typed")}
                        />
                        <form.Subscribe selector={(s) => s.values.lines[i]?.priceSource ?? null}>
                          {(source) =>
                            source && source !== "typed" ? (
                              <div
                                className="text-muted-foreground mt-0.5 text-right text-[11px]"
                                data-testid={`price-source-${i}`}
                              >
                                {priceSourceLabel[source]}
                              </div>
                            ) : null
                          }
                        </form.Subscribe>
                        <form.Subscribe selector={(s) => s.values.lines[i]}>
                          {(line) =>
                            line?.orderPrice !== undefined &&
                            line.price !== undefined &&
                            line.priceUnitCode === line.orderPrice.priceUnitCode &&
                            line.price < line.orderPrice.price ? (
                              <p role="note" className="text-warning-ink mt-0.5 text-[11px]">
                                Below the order's{" "}
                                {formatMoneyIn(line.orderPrice.price, currency, String)}: the rest
                                is never billed. For a deposit, use New deposit on the order.
                              </p>
                            ) : null
                          }
                        </form.Subscribe>
                      </td>
                      <td>
                        <form.Field name={`lines[${i}].priceUnitCode`}>
                          {(field) => (
                            <Select value={field.state.value} onValueChange={field.handleChange}>
                              <SelectTrigger
                                size="sm"
                                className="w-full"
                                aria-label={`Price per, line ${n}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <form.Subscribe
                                  selector={(s) => s.values.lines[i]?.measures ?? NO_MEASURES}
                                >
                                  {(measures) =>
                                    lineUnits(unitOptions, units, measures, field.state.value).map(
                                      (u) => (
                                        <SelectItem key={u.code} value={u.code}>
                                          {unitChoice(u)}
                                        </SelectItem>
                                      ),
                                    )
                                  }
                                </form.Subscribe>
                              </SelectContent>
                            </Select>
                          )}
                        </form.Field>
                        <form.Subscribe selector={(s) => s.values.lines[i]}>
                          {(line) => {
                            const saved = line ? savedPrice(units, line) : null;
                            return saved !== null && saved.priceUnitCode !== line?.priceUnitCode ? (
                              <div
                                className="text-muted-foreground mt-0.5 text-[11px]"
                                data-testid={`saved-price-${i}`}
                              >
                                {formatMoneyIn(saved.price, currency)} per 1,000
                              </div>
                            ) : null;
                          }}
                        </form.Subscribe>
                      </td>
                      <td>
                        <form.Field name={`lines[${i}].taxCode`}>
                          {(field) => (
                            <Select value={field.state.value} onValueChange={field.handleChange}>
                              <SelectTrigger
                                size="sm"
                                className="w-full"
                                aria-label={`Tax code, line ${n}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {taxOptions.map((t) => (
                                  <SelectItem key={t.value} value={t.value}>
                                    {t.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </form.Field>
                      </td>
                      <td>
                        <NumberCell
                          form={form}
                          name={`lines[${i}].costPrice`}
                          label={`Cost, line ${n}`}
                        />
                        <form.Subscribe
                          selector={(s) =>
                            Boolean(
                              s.values.lines[i]?.costRequired &&
                                s.values.lines[i]?.costPrice === undefined,
                            )
                          }
                        >
                          {(missing) =>
                            missing ? (
                              <div className="text-critical-ink mt-0.5 text-right text-[11px]">
                                Enter a cost
                              </div>
                            ) : null
                          }
                        </form.Subscribe>
                      </td>
                      <td className="pt-3 text-right tabular">
                        <form.Subscribe selector={(s) => s.values.lines[i]}>
                          {(line) => (line ? moneyIn(lineGoods(units, line), currency) : "—")}
                        </form.Subscribe>
                      </td>
                      <td>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove line ${n}`}
                          disabled={linesField.state.value.length === 1}
                          onClick={() => linesField.removeValue(i)}
                        >
                          <Trash2Icon />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mt-2"
            onClick={() => linesField.pushValue(blankLine())}
          >
            <PlusIcon />
            Add line
          </Button>
        </div>
      )}
    </form.Field>
  );
}

function NumberCell({
  form,
  name,
  label,
  currency = HOME_PRICE_CURRENCY,
  onBlur,
  onChange,
}: {
  readonly form: ManualInvoiceForm;
  readonly name:
    | `lines[${number}].quantity`
    | `lines[${number}].price`
    | `lines[${number}].costPrice`;
  readonly label: string;
  /** What a price is in: typed in Canadian dollars too when that is another one. */
  readonly currency?: PriceCurrency;
  readonly onBlur?: () => void;
  readonly onChange?: () => void;
}) {
  return (
    <form.Field name={name}>
      {(field) => (
        <PriceInput
          twin={cadTwin(currency)}
          type="number"
          inputMode="decimal"
          aria-label={label}
          className="h-8 text-right tabular"
          min={0}
          step="any"
          placeholder="0"
          value={field.state.value ?? ""}
          onBlur={() => {
            field.handleBlur();
            onBlur?.();
          }}
          onChange={(e) => {
            field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber);
            onChange?.();
          }}
        />
      )}
    </form.Field>
  );
}
