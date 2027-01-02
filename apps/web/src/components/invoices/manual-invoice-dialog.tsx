import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type DeliveryAddress,
  depositsOff,
  HOME_CURRENCY,
  type InvoiceableOrder,
  type IsoDate,
  isPieceUnit,
  linePriceFrom,
  NO_MEASURES,
  type PieceMeasures,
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
import { CheckIcon, ChevronsUpDownIcon, MapPinPlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { TaxProblemNote, useShipToTax } from "@/components/customers/tax-warning";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { useAppForm, useFormDirty } from "@/components/form";
import { moneyIn } from "@/components/money-in";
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
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access";
import { afterPress } from "@/lib/after-press";
import { useCadRates } from "@/lib/cad-rates";
import { formatDate, formatMoneyIn, formatNumber, formatPlace, todayIso } from "@/lib/format";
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
  lineDefaultsMutation,
  orderDepositsAtom,
} from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";
import {
  Caution,
  CustomerField,
  chooseCustomerFirst,
  chosenTax,
  DayField,
  DEFAULT_TAX,
  DescriptionCell,
  filledIn,
  isDay,
  NumberCell,
  TaxCell,
  TotalRow,
  Totals,
  TypedLines,
  usePriceUnits,
  useTaxCodes,
  withEach,
} from "./document-form";
import { documentTotals } from "./document-totals";
import { defaultAccountOf, IncomeAccountSelect, useIncomeAccounts } from "./income-account";
import { DepositNotIssuedNote } from "./invoice-notes";
import { TaxReasons } from "./invoice-tax-reasons";
import { type LineItem, LineItemPicker } from "./line-item-picker";
import type { RebilledLine } from "./rebill";
import { taxCodeRate } from "./tax-codes";

/** Select value for no override: the account address. */
const ACCOUNT_ADDRESS = "account";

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
  units: ReadonlyArray<ReferenceCode>,
  { measures, priceUnitCode: current }: LineValues,
) =>
  unitsOnce(withEach(units), current).filter(
    (u) => u.code === current || linePriceFrom(1, unitOf(units, u.code), measures) !== null,
  );

/** What stops the invoice being created, checked when it is submitted. */
const checkInvoice = (
  value: ManualInvoiceValues,
  units: ReadonlyArray<ReferenceCode>,
): string | null => {
  if (value.customerCode === "") return "Choose the customer to invoice.";
  if (!isDay(value.invoiceDate)) return "Pick the invoice date.";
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
  const units = usePriceUnits();

  const form = useManualInvoiceForm(rebills, async (value) => {
    const problem = checkInvoice(value, units);
    setError(problem);
    if (problem) return;
    const { customerPo, narrative, haulier, noteNo } = value;
    const exit = await create({
      payload: {
        customerCode: value.customerCode as CustomerCode,
        invoiceDate: value.invoiceDate as IsoDate,
        ...filledIn({ customerPo, narrative, haulier, noteNo }),
        ...(value.deliveryAddressId !== ACCOUNT_ADDRESS
          ? { deliveryAddressId: Number(value.deliveryAddressId) }
          : {}),
        ...(value.salesOrderNo !== undefined ? { salesOrderNo: value.salesOrderNo } : {}),
        ...(value.invoiceOnly ? {} : { invoiceOnly: false }),
        lines: value.lines.map((line) => ({
          description: line.description.trim(),
          ...filledIn({ deliveryRef: line.deliveryRef }),
          ...(line.taxCode !== DEFAULT_TAX ? { taxCode: line.taxCode } : {}),
          ...(line.incomeAccount !== "" ? { incomeAccount: line.incomeAccount } : {}),
          ...(line.price !== undefined ? { price: line.price } : {}),
          ...(line.salesOrderChargeId !== undefined
            ? { quantity: 1, salesOrderChargeId: line.salesOrderChargeId }
            : {
                quantity: line.quantity ?? 0,
                priceUnitCode: line.priceUnitCode,
                ...(line.salesOrderLineId !== undefined
                  ? { salesOrderLineId: line.salesOrderLineId }
                  : {}),
                ...(line.partId > 0 ? { partId: line.partId } : {}),
                ...(line.costPrice !== undefined ? { costPrice: line.costPrice } : {}),
              }),
        })),
      },
      reactivityKeys: value.invoiceOnly ? [invoicesKey] : [invoicesKey, stockKey],
    });
    if (Exit.isFailure(exit)) return setError(mutationErrorMessage(exit.cause));
    const invoice = exit.value;
    toast.success(`Manual invoice ${invoice.invoiceNo} created`, {
      description: `${formatMoneyIn(invoice.total, invoice)} for ${endOn(invoice.customerName)} It waits for accounting to issue.`,
    });
    onCreated(invoice.invoiceNo);
  });
  const optional = (
    name: "customerPo" | "haulier" | "noteNo",
    label: string,
    maxLength: number,
  ) => (
    <form.AppField name={name}>
      {(f) => (
        <f.TextField
          label={label}
          placeholder="Optional"
          autoComplete="off"
          maxLength={maxLength}
        />
      )}
    </form.AppField>
  );

  useDirtyDialog(useFormDirty(form));
  return (
    <form onChange={() => setError(null)} onSubmit={submits(() => form.handleSubmit())}>
      <DialogHead framed title={rebills ? "Bill another customer" : "New manual invoice"}>
        {rebills
          ? `A new invoice of what credit note ${rebills.creditNoteNo} credits. Choose the customer who should have been billed: their tax and terms apply. The credit note then names it, and it waits for accounting to issue.`
          : "For anything not invoiced by a shipment, such as tooling, a one-off charge or goods sent another way. Pick a part or a charge item to fill the line. It waits for accounting to issue, like any other invoice."}
      </DialogHead>

      <div className="relative grid max-h-[70vh] grid-cols-1 gap-5 overflow-y-auto px-6 py-5">
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <form.Field name="customerCode">
            {(field) => (
              <CustomerField
                id="manual-invoice-customer"
                field={field}
                onPicked={() => {
                  form.setFieldValue("deliveryAddressId", ACCOUNT_ADDRESS);
                  // Another customer's order and its lines don't belong on this invoice.
                  nameOrder(form, undefined);
                  setError(null);
                }}
              />
            )}
          </form.Field>
          <form.AppField name="invoiceDate">
            {(f) => <DayField field={f} label="Invoice date" />}
          </form.AppField>
          {optional("customerPo", "Customer PO", 60)}
        </div>

        <div className="grid gap-5 sm:grid-cols-3">
          <FieldBox id="manual-invoice-order" label="Our order no.">
            <form.Subscribe selector={(s) => s.values.customerCode}>
              {(code) => <OrderPicker key={code} code={code} form={form} />}
            </form.Subscribe>
          </FieldBox>
          {optional("haulier", "Carrier", 200)}
          {optional("noteNo", "Delivery note no.", 60)}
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
              chooseCustomerFirst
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

      <DialogButtons framed onCancel={onCancel}>
        <form.AppForm>
          <form.SubmitButton>Create invoice</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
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
  const customer = useInvoiceCustomer(code);
  const { currencyCode } = useInvoiceCurrency(form, code);
  if (customer === null || currencyCode === rebills.currencyCode) return null;
  return (
    <Caution data-testid="rebill-currency">
      Credit note {rebills.creditNoteNo} is in {rebills.currencyCode}, and this customer is billed
      in {currencyCode}. The prices were not converted: check each one.
    </Caution>
  );
}

/**
 * Bills an order, or none, without filling the lines in: what was typed stays, and the lines of
 * the order it named before go.
 */
const nameOrder = (form: ManualInvoiceForm, orderNo: number | undefined) => {
  form.setFieldValue("salesOrderNo", orderNo);
  const kept = form.getFieldValue("lines").filter((l) => !fromOrder(l));
  form.setFieldValue("lines", kept.length > 0 ? kept : [blankLine()]);
};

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
    nameOrder(form, orderNo);
    setOpen(false);
    setSearch("");
  };
  const clear = () => {
    setOpen(false);
    if (form.getFieldValue("salesOrderNo") !== undefined) nameOrder(form, undefined);
  };
  const value = useStore(form.store, (s) => s.values.salesOrderNo);
  const selected = listed.find((o) => o.orderNo === value);
  const searchText = (o: InvoiceableOrder) => `${o.orderNo} ${o.customerPo}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id="manual-invoice-order"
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
        <Command picked={selected && searchText(selected)}>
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
            {typed !== null && !listed.some((o) => o.orderNo === typed) && (
              <CommandGroup>
                <CommandItem value={`use ${typed}`} onSelect={() => typeIn(typed)}>
                  Use order {typed} without filling the lines
                </CommandItem>
              </CommandGroup>
            )}
            {listed.length > 0 && (
              <CommandGroup heading="Open orders left to invoice">
                {listed.map((o) => (
                  <CommandItem key={o.orderNo} value={searchText(o)} onSelect={() => choose(o)}>
                    <CheckIcon
                      className={cn("size-4", o.orderNo === value ? "opacity-100" : "opacity-0")}
                    />
                    <span className="tabular font-medium">{o.orderNo}</span>
                    <span className="text-muted-foreground text-xs">{formatDate(o.orderDate)}</span>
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
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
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
  const customer = useInvoiceCustomer(code);
  const addresses = AsyncResult.getOrElse(useAtomValue(deliveryAddressesAtom(code)), () => []);
  const shipTo = addresses.filter((a) => a.active && a.number !== 0);
  const canAddAddress = useAccess().canCall("createDeliveryAddress");
  const addressId = useStore(form.store, (s) => s.values.deliveryAddressId);
  const address = shipTo.find((a) => String(a.id) === addressId) ?? null;
  // Lines are taxed where the goods go, as the server taxes them (`taxForShipTo`): the address's
  // own code, its province's, or the customer's.
  const shipTax = useShipToTax(code, address);
  const defaultTax =
    shipTax === null ? (address?.taxCode ?? customer?.taxCode ?? null) : shipTax.tax.taxCode;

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
      {canAddAddress && (
        <div>
          <DeliveryAddressDialog
            customerCode={code}
            trigger={
              <Button variant="outline" size="sm">
                <MapPinPlusIcon />
                New address
              </Button>
            }
            onSaved={(address) => form.setFieldValue("deliveryAddressId", String(address.id))}
          />
        </div>
      )}
      <Lines form={form} code={code} defaultTax={defaultTax} />
      <TaxAndTotals form={form} code={code} address={address} defaultTax={defaultTax} />
    </>
  );
}

/** What to check about the lines' tax, and what the invoice comes to, as the lines are typed. */
function TaxAndTotals({
  form,
  code,
  address,
  defaultTax,
}: {
  readonly form: ManualInvoiceForm;
  readonly code: CustomerCode;
  readonly address: DeliveryAddress | null;
  readonly defaultTax: string | null;
}) {
  const units = usePriceUnits();
  const taxCodes = useTaxCodes();
  const customer = useInvoiceCustomer(code);
  const currency = useInvoiceCurrency(form, code);
  const deposits = useDepositsLeft(
    useStore(form.store, (s) => s.values.salesOrderNo),
    currency.currencyCode,
  );
  const lines = useStore(form.store, (s) => s.values.lines).map((line) => {
    const taxCode = chosenTax(line, defaultTax);
    return {
      goods: lineGoods(units, line),
      taxCode,
      // A code with no rate set adds no tax here; it is warned about instead.
      ratePct: taxCodeRate(taxCodes, taxCode) ?? 0,
    };
  });
  const lineCodes = lines.map((line) => line.taxCode);
  const unrated = new Set(lineCodes.filter((c) => c !== null && taxCodeRate(taxCodes, c) === null));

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
      {/* A code with no rate is said once, for every line at it, whoever chose it. */}
      {unrated.size > 0 ? (
        <Caution data-testid="manual-invoice-tax-warning">
          Tax code {[...unrated].join(", ")} has no rate set, so this invoice can't be issued until
          accounting sets the rate on Setup &gt; Codes. Pick another tax code to issue it now.
        </Caution>
      ) : (
        lineCodes.includes(defaultTax) && (
          <TaxProblemNote customerCode={code} address={address} on="invoice" />
        )
      )}
      <TaxReasons customerCode={code} address={address} lineCodes={lineCodes} warnPst />
      {waiting.length > 0 && <DepositNotIssuedNote deposits={waiting} />}
      <Totals
        className="ml-auto max-w-80"
        currency={currency}
        goods={goods}
        tax={net.tax}
        taxLabel={<>Tax{taxOff > 0 && " less the deposit's"}</>}
        total={net.goods + net.tax}
        totalLabel="Total"
        totalNote={
          customer &&
          currency.currencyCode === HOME_CURRENCY && (
            <span className="text-muted-foreground ml-1 text-xs font-normal">{HOME_CURRENCY}</span>
          )
        }
        testId="manual-invoice-total"
      >
        {off.map((d) => (
          <TotalRow
            key={d.deposit.invoiceNo}
            className="gap-3"
            label={`Less deposit, invoice ${d.deposit.invoiceNo}`}
          >
            {formatMoneyIn(-d.goods / 100, currency)}
          </TotalRow>
        ))}
      </Totals>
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
  return deposits
    .filter((d) => d.orderNo === orderNo && d.currencyCode === currencyCode && (d.left ?? 0) > 0)
    .map((d) => ({
      invoiceNo: d.invoiceNo,
      issued: d.status !== "pending",
      goods: toCents(d.left ?? 0),
      tax: toCents(d.leftTax ?? 0),
      taxCode: d.taxCode,
      taxRatePct: d.taxRatePct,
    }));
}

const useInvoiceCustomer = (code: CustomerCode) =>
  AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);

/** What the invoice is in: the currency of the order it names, at its rate, else the customer's. */
function useInvoiceCurrency(form: ManualInvoiceForm, code: CustomerCode) {
  const customer = useInvoiceCustomer(code);
  const orders = AsyncResult.getOrElse(useAtomValue(invoiceableOrdersAtom(code)), () => []);
  const orderNo = useStore(form.store, (s) => s.values.salesOrderNo);
  return useCadRates().selling(orders.find((o) => o.orderNo === orderNo) ?? customer);
}

interface LinesOf {
  readonly form: ManualInvoiceForm;
  readonly code: CustomerCode;
  readonly defaultTax: string | null;
}

const Lines = (of: LinesOf) => (
  <of.form.Field name="lines" mode="array">
    {(field) => (
      <TypedLines
        field={field}
        blank={blankLine}
        head={
          <>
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
          </>
        }
      >
        {(i) => <LineCells {...of} i={i} />}
      </TypedLines>
    )}
  </of.form.Field>
);

/** A small box under the description, with its name before it. */
const Aside = ({ name, children }: { readonly name: string; readonly children: ReactNode }) => (
  <div className="mt-1 flex items-center gap-1.5">
    <span className="text-muted-foreground text-[11px] whitespace-nowrap">{name}</span>
    {children}
  </div>
);

function LineCells({ form, code, defaultTax, i }: LinesOf & { readonly i: number }) {
  const at = `lines[${i}]` as const;
  const n = i + 1;
  const line = useStore(form.store, (s) => s.values.lines[i]);
  const units = usePriceUnits();
  const parts = AsyncResult.getOrElse(useAtomValue(customerPartsAtom(code)), () => []);
  const charges = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  const accounts = useIncomeAccounts();
  const currency = useInvoiceCurrency(form, code);
  const loadDefaults = useAtomSet(lineDefaultsMutation, { mode: "promiseExit" });
  if (!line) return null;

  /**
   * Fill a part's line from what the server defaults: description (if blank), price (unless
   * typed), unit and cost. Every value stays editable.
   */
  const applyDefaults = async () => {
    const line = form.getFieldValue(at);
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
        ...(isDay(invoiceDate) ? { invoiceDate } : {}),
        ...(addressId !== ACCOUNT_ADDRESS ? { deliveryAddressId: Number(addressId) } : {}),
        ...(salesOrderNo !== undefined ? { salesOrderNo } : {}),
      },
    });
    if (!Exit.isSuccess(exit)) return;
    const d = exit.value;
    const current = form.getFieldValue(at);
    if (!current || current.partId !== d.partId) return;
    form.setFieldValue(at, {
      ...current,
      ...(current.description.trim() === "" ? { description: d.description } : {}),
      ...(current.priceSource !== "typed"
        ? {
            price: d.price ?? undefined,
            priceSource: d.priceSource,
            priceUnitCode: d.priceUnitCode,
          }
        : {}),
      measures: d.measures,
      costRequired: d.costPrice === null,
      costPrice: current.costPrice ?? d.costPrice ?? undefined,
    });
  };

  /**
   * Point a line at a part, a charge item or neither. A part's values come from the server
   * (`applyDefaults`); a charge item fills in what it has in Setup > Codes.
   */
  const pickItem = (item: LineItem) => {
    const current = form.getFieldValue(at);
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
      form.setFieldValue(at, { ...line, partId: item.id });
      void applyDefaults();
      return;
    }
    const charge = item?.kind === "charge" ? charges.find((c) => c.code === item.code) : null;
    if (!charge) {
      // Neither: the line is typed, starting from what it says now.
      form.setFieldValue(at, { ...line, description: current.description });
      return;
    }
    const a = charge.attributes;
    const price = typeof a.price === "number" ? a.price : undefined;
    // A charge's quantity is in its own unit (3 pallets at $45), so it is priced each.
    const unit = unitOf(units, typeof a.priceUnit === "string" ? a.priceUnit : "EAC");
    form.setFieldValue(at, {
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

  // An item's or an order charge's account comes from Setup > Codes > Income accounts, which the
  // server reads as it saves.
  const byItem = line.partId > 0 || fromOrder(line);
  const saved = savedPrice(units, line);
  return (
    <>
      <td className="pl-3">
        {fromOrder(line) ? (
          <div className="px-1 pt-2 text-xs font-medium">{line.partNo ?? "Order charge"}</div>
        ) : (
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
                line.partId > 0
                  ? { kind: "part", id: line.partId }
                  : line.chargeType !== ""
                    ? { kind: "charge", code: line.chargeType }
                    : null
              }
              onChange={pickItem}
            />
          </>
        )}
      </td>
      <td>
        <form.Field name={`${at}.description`}>
          {(field) => <DescriptionCell field={field} n={n} placeholder="e.g. Cutting die" />}
        </form.Field>
        <form.Field name={`${at}.deliveryRef`}>
          {(field) => (
            <Aside name="Slip no.">
              <Input
                aria-label={`Slip no., line ${n}`}
                className="h-7 min-w-0 text-xs"
                placeholder={line.salesOrderLineId !== undefined ? "From the order" : undefined}
                maxLength={60}
                value={field.state.value}
                onBlur={() => afterPress(field.handleBlur)}
                onChange={(e) => field.handleChange(e.target.value)}
              />
            </Aside>
          )}
        </form.Field>
        {accounts.length > 0 && (
          <form.Field name={`${at}.incomeAccount`}>
            {(field) => (
              <Aside name="Account">
                <IncomeAccountSelect
                  className="h-7 w-full min-w-0 text-xs"
                  label={`Income account, line ${n}`}
                  accounts={accounts}
                  allowNone={byItem}
                  noneLabel="As set for this item"
                  value={field.state.value || (byItem ? "" : defaultAccountOf(accounts))}
                  onChange={field.handleChange}
                />
              </Aside>
            )}
          </form.Field>
        )}
        {line.fromOrder && (
          <div className="text-muted-foreground mt-0.5 text-[11px]" data-testid={`from-order-${i}`}>
            {line.fromOrder}
            {line.salesOrderLineId !== undefined &&
              line.maxQuantity !== undefined &&
              ` · ${formatNumber(line.maxQuantity)} left to invoice`}
          </div>
        )}
      </td>
      <td>
        <form.Field name={`${at}.quantity`}>
          {(field) => (
            <NumberCell
              field={field}
              label={`Quantity, line ${n}`}
              onLeave={() => void applyDefaults()}
            />
          )}
        </form.Field>
      </td>
      <td>
        <form.Field name={`${at}.price`}>
          {(field) => (
            <NumberCell
              field={field}
              label={`Price, line ${n}`}
              currency={currency}
              onTyped={() => form.setFieldValue(`${at}.priceSource`, "typed")}
            />
          )}
        </form.Field>
        {line.priceSource && line.priceSource !== "typed" && (
          <div
            className="text-muted-foreground mt-0.5 text-right text-[11px]"
            data-testid={`price-source-${i}`}
          >
            {priceSourceLabel[line.priceSource]}
          </div>
        )}
        {line.orderPrice !== undefined &&
          line.price !== undefined &&
          line.priceUnitCode === line.orderPrice.priceUnitCode &&
          line.price < line.orderPrice.price && (
            <p role="note" className="text-warning-ink mt-0.5 text-[11px]">
              Below the order's {formatMoneyIn(line.orderPrice.price, currency, String)}: the rest
              is never billed. For a deposit, use New deposit on the order.
            </p>
          )}
      </td>
      <td>
        <form.Field name={`${at}.priceUnitCode`}>
          {(field) => (
            <Choice
              value={field.state.value}
              onChange={field.handleChange}
              options={lineUnits(units, line).map((u) => [u.code, unitChoice(u)])}
              size="sm"
              className="w-full"
              aria-label={`Price per, line ${n}`}
            />
          )}
        </form.Field>
        {saved !== null && saved.priceUnitCode !== line.priceUnitCode && (
          <div
            className="text-muted-foreground mt-0.5 text-[11px]"
            data-testid={`saved-price-${i}`}
          >
            {formatMoneyIn(saved.price, currency)} per 1,000
          </div>
        )}
      </td>
      <td>
        <form.Field name={`${at}.taxCode`}>
          {(field) => <TaxCell field={field} n={n} defaultTax={defaultTax} />}
        </form.Field>
      </td>
      <td>
        <form.Field name={`${at}.costPrice`}>
          {(field) => <NumberCell field={field} label={`Cost, line ${n}`} />}
        </form.Field>
        {line.costRequired && line.costPrice === undefined && (
          <div className="text-critical-ink mt-0.5 text-right text-[11px]">Enter a cost</div>
        )}
      </td>
      <td className="pt-3 text-right tabular">{moneyIn(lineGoods(units, line), currency)}</td>
    </>
  );
}
