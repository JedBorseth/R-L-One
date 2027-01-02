import { useAtomValue } from "@effect/atom-react";
import {
  dueDate as dueDateFor,
  type IsoDate,
  type PurchaseInvoiceSummary,
  type PurchaseOrderBookLine,
  type ReferenceCode,
  type UnallocatedReceipt,
  type UnbilledPurchaseCharge,
} from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { type ComponentProps, Fragment, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { type Column, DataTable } from "@/components/data-table";
import { FieldBox, InputField } from "@/components/field-box";
import { FilterBar, SearchFilter } from "@/components/filters";
import { isDay } from "@/components/finance/closed-date";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { poLineColumn } from "@/components/purchasing/po-line-columns";
import {
  CostFields,
  type CostLine,
  costForToSave,
  DocumentDate,
  forPo,
  headProblem,
  isFilledIn,
  moneyColumn,
  newCost,
  partColumn,
  round2,
  SupplierTaxFields,
  typedNumber,
  useSupplierTax,
} from "@/components/purchasing/supplier-invoice-parts";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { QueryView } from "@/components/query-view";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Refusal } from "@/components/refusal";
import { column } from "@/components/setup/setup-parts";
import { boardSize } from "@/components/stock/part-no";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useCadRates } from "@/lib/cad-rates";
import { date, formatMoneyIn, price, qty, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
import { useLongForm } from "@/lib/long-form";
import { cadTwin } from "@/lib/price-twin";
import { searchParams, string } from "@/lib/search-params";
import {
  perWord,
  pricedByTheCount,
  purchaseLineGrade,
  purchaseLineText,
  purchaseUnit,
} from "@/lib/units";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { purchasingKey, supplierLinesToComeAtom } from "@/rpc/purchasing";
import {
  allocatePurchaseInvoiceAtom,
  purchaseInvoicesAtom,
  supplierChargesAtom,
  unallocatedReceiptsAtom,
  unbilledPurchaseChargesAtom,
} from "@/rpc/supplier-invoices";
import { suppliersAtom } from "@/rpc/suppliers";

/** `find` lists only the receipts of a PO or GRN at first, for someone who came from one. */
const newSearch = searchParams({ supplier: string, find: string });

export const Route = createFileRoute("/_staff/supplier-invoices/new")({
  validateSearch: newSearch,
  component: AllocateInvoicePage,
});

/** What a ticked line bills, as typed: "" for the usual quantity, and for its value at the PO price. */
interface Typed {
  readonly quantity: string;
  readonly value: string;
  /** A receipt's expense account, once changed from its own. */
  readonly nominal?: string;
}
const NOTHING_TYPED: Typed = { quantity: "", value: "" };

/** A PO line billed before its goods came, as it was when last typed in. */
type Ahead = Typed & { readonly line: PurchaseOrderBookLine };

interface Charge extends CostLine {
  /** The `supplier_charge` code it was picked as; "" when typed. */
  readonly type: string;
  /** The purchase order's own charge it bills. */
  readonly poCharge?: UnbilledPurchaseCharge;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

const nominalOf = (code: ReferenceCode | undefined) =>
  typeof code?.attributes.nominal === "string" ? code.attributes.nominal : "";

const what = (r: UnallocatedReceipt) => `GRN ${r.grnNo} line ${r.lineNo}`;
const sum = (amounts: ReadonlyArray<number>) => amounts.reduce((total, n) => total + n, 0);

/** What a line bills. Typed and not a number (or no quantity above 0) is 0, and never saved. */
const billing = (typed: Typed, usual: number, poValueOf: (quantity: number) => number) => {
  const number = typedNumber(typed.quantity);
  const quantity = number === null ? usual : Number.isFinite(number) && number > 0 ? number : 0;
  const poValue = poValueOf(quantity);
  const value = typedNumber(typed.value);
  const invoiced = value === null ? poValue : Number.isFinite(value) ? round2(value) : 0;
  return { quantity, poValue, invoiced, variance: round2(invoiced - poValue) };
};

/** A receipt's value at the PO price. */
const poValueOf = (r: UnallocatedReceipt, quantity: number) =>
  Math.abs(quantity - r.unallocatedQty) < 1e-9 ? r.unallocatedValue : round2(quantity * r.unitCost);

const receiptBilling = (r: UnallocatedReceipt, typed: Typed = NOTHING_TYPED) => {
  const billed = billing(typed, r.unallocatedQty, (quantity) => poValueOf(r, quantity));
  /** Billed and not received: kept as that. */
  const excess = Math.max(0, round2(billed.quantity - r.unallocatedQty));
  return { ...billed, excess };
};

/** On order, less what an earlier invoice billed ahead. */
const stillToBill = (l: PurchaseOrderBookLine) =>
  Math.max(0, round2(l.outstandingQty - l.billedNotReceivedQty));

const aheadBilling = (l: PurchaseOrderBookLine, typed: Typed = NOTHING_TYPED) =>
  billing(typed, stillToBill(l), (quantity) =>
    l.value !== null && l.quantity > 0 ? round2((l.value * quantity) / l.quantity) : 0,
  );

/** Why a receipt cannot be allocated as typed, or null. */
const receiptProblem = (r: UnallocatedReceipt, typed: Typed) => {
  const quantity = typedNumber(typed.quantity);
  if (quantity !== null && !(Number.isFinite(quantity) && quantity > 0)) {
    return `Type a quantity above 0 for ${what(r)}, or leave it blank to allocate all of it.`;
  }
  return Number.isFinite(typedNumber(typed.value) ?? 0)
    ? null
    : `Type the invoiced value for ${what(r)} as a number, or leave it blank for the PO value.`;
};

const aheadProblem = (ahead: Ahead) => {
  const { poNo, lineNo } = ahead.line;
  if (aheadBilling(ahead.line, ahead).quantity <= 0) {
    return `Type how many of PO ${poNo} line ${lineNo} the supplier billed.`;
  }
  return Number.isFinite(typedNumber(ahead.value) ?? 0)
    ? null
    : `Type the invoiced value for PO ${poNo} line ${lineNo} as a number, or leave it blank.`;
};

/** "5 sheets", "95 pcs": a quantity as the goods are counted. */
const countText = (
  line: { readonly unitCode: string; readonly priceBasis: string },
  quantity: number,
) => `${qty(quantity)} ${purchaseUnit(line)}`;

/** Whether a receipt has what was typed in its PO, GRN, advice note, part, size or description. */
const receiptMatches = (r: UnallocatedReceipt, find: string) => {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [
    r.poNo,
    r.grnNo,
    r.supplierAdviceNo,
    r.partNo ?? "",
    boardSize(r.partNo) ?? "",
    purchaseLineText(r),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => text.includes(word));
};

/** What a PO's charge is billed at beside what the PO says; 0 for any other charge. */
const chargeVariance = (c: Charge) =>
  c.poCharge ? round2((typedNumber(c.value) || 0) - c.poCharge.value) : 0;

/** The lines ticked, by id, with what was typed for each. */
function useTicked<T extends Typed>() {
  const [ticked, setTicked] = useState<ReadonlyMap<number, T>>(new Map());
  const set = (id: number, typed: T | null) =>
    setTicked((prev) => {
      const next = new Map(prev);
      if (typed === null) next.delete(id);
      else next.set(id, typed);
      return next;
    });
  return [ticked, set] as const;
}

const tickColumn = <T,>(
  header: string,
  label: (row: T) => string,
  ticked: (row: T) => boolean,
  onTick: (row: T, typed: Typed | null) => void,
): Column<T> => ({
  header: <span className="sr-only">{header}</span>,
  cell: (row) => (
    <Checkbox
      aria-label={label(row)}
      checked={ticked(row)}
      onCheckedChange={(on) => onTick(row, on === true ? NOTHING_TYPED : null)}
    />
  ),
});

/** What a ticked line's quantity and value are typed in. */
const QuantityInput = (props: ComponentProps<typeof Input>) => (
  <Input className="h-8 w-24 text-right" inputMode="decimal" {...props} />
);
const ValueInput = (props: Omit<ComponentProps<typeof PriceInput>, "ref">) => (
  <PriceInput decimals={2} className="h-8 w-28 text-right" inputMode="decimal" {...props} />
);

/**
 * OrderlineBOX's Allocate PO Invoice (`PCKt017`): a supplier's invoice, the receipts it bills (all
 * of each or part of it, a split), what it bills them at, and its charges and tax.
 */
function AllocateInvoicePage() {
  const { buying } = useCadRates();
  const id = useId();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const setSupplier = (supplier: string | null) =>
    navigate({ to: "/supplier-invoices/new", search: supplier ? { supplier } : {}, replace: true });
  const supplierCode = search.supplier?.trim().toUpperCase() || undefined;

  const save = useSave(allocatePurchaseInvoiceAtom, [purchasingKey]);
  const [invoiceNo, setInvoiceNo] = useState("");
  /** The invoice number once typing pauses, looked up among invoices already entered. */
  const [checkedNo, setCheckedNo] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setCheckedNo(invoiceNo.trim()), 400);
    return () => clearTimeout(timer);
  }, [invoiceNo]);
  const [internalRef, setInternalRef] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(todayIso());
  /** Null until typed or cleared: the supplier's terms say it until then. */
  const [typedDue, setTypedDue] = useState<string | null>(null);
  const supplier = useLoaded(suppliersAtom)?.find((s) => s.code === supplierCode);
  const chargeTypes = useLoaded(supplierChargesAtom) ?? [];
  const terms = supplier?.paymentTerms ?? "";
  const termsDue = isDay(invoiceDate) ? dueDateFor(terms, invoiceDate) : null;
  const dueDate = typedDue ?? termsDue ?? "";
  const [picks, setPick] = useTicked();
  const [ahead, setAhead] = useTicked<Ahead>();
  const [charges, setCharges] = useState<ReadonlyArray<Charge>>([]);
  const existing = useExistingInvoice(supplierCode, checkedNo);
  // An invoice already entered has its tax: lines added to it leave that as it is.
  const tax = useSupplierTax(existing ? null : supplier?.taxCode);
  const onPos =
    useLoaded(
      queryIf(supplierCode !== undefined, () => unbilledPurchaseChargesAtom({ supplierCode })),
    ) ?? [];
  const [acceptVariance, setAcceptVariance] = useState(false);
  const [acceptNotReceived, setAcceptNotReceived] = useState(false);
  const [find, setFind] = useState(search.find ?? "");
  const longForm = useLongForm<HTMLDivElement>(save.busy, { starts: true });

  /** Set once it is saved, so opening the invoice doesn't ask. */
  const leaving = useRef(false);
  const typed =
    invoiceNo.trim() !== "" ||
    internalRef.trim() !== "" ||
    typedDue !== null ||
    tax.typed ||
    picks.size > 0 ||
    ahead.size > 0 ||
    charges.length > 0;

  const aheadLines = [...ahead.values()].map((typed) => ({
    ...typed,
    ...aheadBilling(typed.line, typed),
    place: `PO ${typed.line.poNo} line ${typed.line.lineNo}`,
  }));
  const billedOn = (r: UnallocatedReceipt) => receiptBilling(r, picks.get(r.grnLineId));
  const pickedOf = (rows: ReadonlyArray<UnallocatedReceipt>) =>
    rows
      .filter((r) => picks.has(r.grnLineId))
      .map((r) => ({ r, typed: picks.get(r.grnLineId)!, ...billedOn(r) }));

  const addCharge = (start: Partial<Charge>) =>
    setCharges((prev) => [...prev, { ...newCost(), type: "", ...start }]);
  const setCharge = (key: number, patch: Partial<Charge>) =>
    setCharges((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  /** Fills the description and account from the type, keeping what was typed over the last one. */
  const setChargeType = (charge: Charge, code: string) => {
    const was = chargeTypes.find((t) => t.code === charge.type);
    const next = chargeTypes.find((t) => t.code === code);
    const keepText = charge.description.trim() !== "" && charge.description !== was?.description;
    const keepNominal = charge.nominal.trim() !== "" && charge.nominal !== nominalOf(was);
    setCharge(charge.key, {
      type: code,
      ...(keepText ? {} : { description: next?.description || code }),
      ...(keepNominal ? {} : { nominal: nominalOf(next) }),
    });
  };

  const submit = async (rows: ReadonlyArray<UnallocatedReceipt>) => {
    if (!supplierCode) return save.refuse("Choose the supplier.");
    const wrong = headProblem(invoiceNo, invoiceDate, dueDate);
    if (wrong) return save.refuse(wrong);
    const picked = pickedOf(rows);
    const chargeLines = charges.filter(isFilledIn);
    if (picked.length === 0 && chargeLines.length === 0 && aheadLines.length === 0) {
      return save.refuse("Tick at least one receipt, or add a charge.");
    }
    for (const { r, typed } of picked) {
      const problem = receiptProblem(r, typed);
      if (problem) return save.refuse(problem);
    }
    for (const line of aheadLines) {
      const problem = aheadProblem(line);
      if (problem) return save.refuse(problem);
    }
    const notReceived = aheadLines.length > 0 || picked.some((p) => p.excess > 0);
    if (notReceived && !acceptNotReceived) {
      return save.refuse(
        "The supplier billed goods that have not come. Tick that it is right, or lower the quantity.",
      );
    }
    const chargesToSave = [];
    for (const c of chargeLines) {
      const value = typedNumber(c.value);
      if (!c.description.trim() || value === null || !Number.isFinite(value)) {
        return save.refuse("Give each charge a description and a value.");
      }
      const isFor = c.poCharge ? { poChargeId: c.poCharge.id } : costForToSave(c);
      if (typeof isFor === "string") return save.refuse(isFor);
      const nominal = c.nominal.trim();
      chargesToSave.push({
        description: c.description.trim(),
        value: round2(value),
        ...(nominal || c.poCharge ? { nominal } : {}),
        ...isFor,
      });
    }
    const net = round2(
      sum(picked.map((p) => p.invoiced)) +
        sum(aheadLines.map((l) => l.invoiced)) +
        sum(chargesToSave.map((c) => c.value)),
    );
    const taxes = tax.toSave(net);
    if (typeof taxes === "string") return save.refuse(taxes);
    const saved = await save.run({
      supplierCode,
      invoiceNo: invoiceNo.trim(),
      invoiceDate: invoiceDate as IsoDate,
      receipts: picked.map(({ r, typed, quantity, poValue, invoiced }) => {
        const nominal = typed.nominal?.trim();
        return {
          grnLineId: r.grnLineId,
          ...given({
            quantity: Math.abs(quantity - r.unallocatedQty) > 1e-9 ? quantity : undefined,
            value: Math.abs(invoiced - poValue) >= 0.005 ? invoiced : undefined,
            nominal: nominal === r.nominal ? undefined : nominal,
          }),
        };
      }),
      charges: chargesToSave,
      ...given({
        internalRef: internalRef.trim() || undefined,
        // Untouched, the server reads the terms; cleared, it has none.
        dueDate: typedDue === null ? undefined : (typedDue as IsoDate) || null,
        orderLines:
          aheadLines.length === 0
            ? undefined
            : aheadLines.map(({ line, value, quantity, invoiced }) => ({
                poLineId: line.id,
                quantity,
                ...(typedNumber(value) === null ? {} : { value: invoiced }),
              })),
        taxes: taxes.length > 0 ? taxes : undefined,
        acceptVariance: acceptVariance || undefined,
        acceptNotReceived: notReceived || undefined,
      }),
    });
    if (!saved) return;
    leaving.current = true;
    toast.success(`Invoice ${saved.value.invoiceNo} allocated`);
    navigate({ to: "/supplier-invoices/$id", params: { id: String(saved.value.id) } });
  };

  const receiptColumns: ReadonlyArray<Column<UnallocatedReceipt>> = [
    tickColumn(
      "Allocate",
      (r) => `Allocate ${what(r)}`,
      (r) => picks.has(r.grnLineId),
      (r, typed) => setPick(r.grnLineId, typed),
    ),
    column("Received", (r) => r.receivedOn, date, { priority: 2 }),
    column(
      "GRN",
      (r) => r.grnNo,
      (grnNo) => <GoodsReceiptLink grnNo={grnNo} />,
    ),
    poLineColumn,
    {
      header: "Advice no.",
      priority: 3,
      cell: (r) => <OneLine text={r.supplierAdviceNo} className="max-w-36" />,
      sort: (r) => r.supplierAdviceNo,
    },
    // With the description, what the bill is matched by: never left out.
    partColumn,
    {
      header: "Description",
      className: fillColumn,
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-2">
          {r.notAsOrdered !== null && (
            <span title={r.notAsOrdered}>
              <StatusBadge tone="warning">Not what was ordered</StatusBadge>
            </span>
          )}
          <OneLine fill text={purchaseLineGrade(r)} />
        </span>
      ),
      sort: purchaseLineGrade,
    },
    {
      header: "To match",
      cell: (r) => countText(r, r.unallocatedQty),
      numeric: true,
      sort: (r) => r.unallocatedQty,
    },
    {
      // As the supplier's paper has it: board per MSF, goods priced per 1,000 or as a lot each.
      header: "PO price",
      priority: 1,
      cell: (r) => (
        <>
          {moneyIn(
            r.sheetFt2 ? round4((r.unitCost / r.sheetFt2) * 1000) : r.unitCost,
            buying(r),
            price,
          )}{" "}
          <span className="text-muted-foreground">
            / {r.sheetFt2 ? "MSF" : perWord(pricedByTheCount(r.unitCode) ? "EAC" : r.unitCode)}
          </span>
        </>
      ),
      numeric: true,
      sort: (r) => r.unitCost,
    },
    moneyColumn("PO value", (r) => r.unallocatedValue, buying),
    {
      header: "Quantity",
      cell: (r) => {
        const typed = picks.get(r.grnLineId);
        const { excess } = billedOn(r);
        return (
          <span className="inline-flex flex-col">
            <QuantityInput
              aria-label={`Quantity to allocate, ${what(r)}`}
              disabled={!typed}
              placeholder={qty(r.unallocatedQty)}
              value={typed?.quantity ?? ""}
              onChange={(e) =>
                typed && setPick(r.grnLineId, { ...typed, quantity: e.target.value })
              }
            />
            {excess > 0 && (
              <span className="text-warning-ink text-right text-xs">
                {qty(excess)} more than came
              </span>
            )}
          </span>
        );
      },
    },
    {
      header: "Invoiced value",
      cell: (r) => {
        const typed = picks.get(r.grnLineId);
        return (
          <ValueInput
            twin={cadTwin(buying(r))}
            aria-label={`Invoiced value, ${what(r)}`}
            disabled={!typed}
            placeholder={billedOn(r).poValue.toFixed(2)}
            value={typed?.value ?? ""}
            onChange={(e) => typed && setPick(r.grnLineId, { ...typed, value: e.target.value })}
          />
        );
      },
    },
    {
      header: "Variance",
      cell: (r) => {
        const { variance } = billedOn(r);
        return Math.abs(variance) >= 0.005 ? moneyIn(variance, buying(r)) : "";
      },
      numeric: true,
    },
    {
      header: "Expense account",
      cell: (r) => {
        const typed = picks.get(r.grnLineId);
        return (
          <Input
            aria-label={`Expense account, ${what(r)}`}
            className="h-8 w-28"
            autoComplete="off"
            maxLength={40}
            disabled={!typed}
            value={typed?.nominal ?? r.nominal}
            onChange={(e) => typed && setPick(r.grnLineId, { ...typed, nominal: e.target.value })}
          />
        );
      },
    },
  ];

  return (
    <Page
      title="Allocate supplier invoice"
      description="Match a supplier's invoice to the goods received it bills. Tick each receipt; type a quantity to bill only part of one, and the invoiced value where it differs from the PO price."
    >
      <LeaveGuard
        withinPage
        shouldBlock={() => typed && !leaving.current}
        description="This supplier invoice has not been saved. Leaving now throws away what you entered."
      />
      <div {...longForm} className="contents">
        <Section title="Invoice">
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <FieldBox id={id} label="Supplier">
              <SupplierPicker id={id} value={supplierCode ?? null} onChange={setSupplier} />
            </FieldBox>
            <InputField
              label="Supplier invoice no."
              autoComplete="off"
              value={invoiceNo}
              onValue={setInvoiceNo}
            />
            <InputField
              label="Internal ref"
              autoComplete="off"
              value={internalRef}
              onValue={setInternalRef}
            />
            <DocumentDate label="Invoice date" value={invoiceDate} onValue={setInvoiceDate} />
            <InputField
              label="Due date"
              type="date"
              value={dueDate}
              onValue={setTypedDue}
              hint={
                typedDue === null && termsDue !== null
                  ? `From the supplier's terms, ${terms}`
                  : undefined
              }
            />
          </div>
          {existing && <ExistingInvoiceNote invoice={existing} />}
        </Section>
        {supplierCode ? (
          <QueryView atom={unallocatedReceiptsAtom({ supplierCode })}>
            {(rows) => {
              const picked = pickedOf(rows);
              // What the supplier billed and did not send, as it will be kept.
              const notReceived = [
                ...picked
                  .filter((p) => p.excess > 0)
                  .map(({ r, excess }) => ({
                    text: `${countText(r, excess)} on PO ${r.poNo} line ${r.lineNo}`,
                    key: `r${r.grnLineId}`,
                    value: poValueOf(r, excess),
                  })),
                ...aheadLines.map(({ line, quantity, place, invoiced }) => ({
                  text: `${countText(line, quantity)} on ${place}`,
                  key: `l${line.id}`,
                  value: invoiced,
                })),
              ];
              const goods = round2(
                sum(picked.map((p) => p.invoiced)) + sum(aheadLines.map((l) => l.invoiced)),
              );
              const extra = round2(sum(charges.map((c) => typedNumber(c.value) || 0)));
              const net = round2(goods + extra);
              const taxed = tax.total(net);
              const variances = [
                ...picked.map((p) => p.variance),
                ...aheadLines.map((l) => l.variance),
                ...charges.map(chargeVariance),
              ];
              const words = find.trim();
              const listed = rows.filter((r) => picks.has(r.grnLineId) || receiptMatches(r, find));
              // One PO's goods are ticked: a charge added is most likely on that PO.
              const pickedPos = new Set(picked.map((p) => p.r.poNo));
              const usualFor = pickedPos.size === 1 ? forPo([...pickedPos][0]!) : {};
              const waiting = onPos.filter((c) => !charges.some((o) => o.poCharge?.id === c.id));
              const currency = buying(picked[0]?.r ?? supplier);
              return (
                <>
                  <Section
                    title="Receipts not yet invoiced"
                    description={`Goods received from ${supplierCode} that no supplier invoice covers yet. Billed for more than came? Type the quantity on the invoice.`}
                  >
                    {(rows.length > 5 || find !== "") && (
                      <FilterBar>
                        <SearchFilter
                          label="Find a receipt"
                          placeholder="PO, GRN, advice no., size…"
                          value={find}
                          onChange={setFind}
                        />
                      </FilterBar>
                    )}
                    <DataTable
                      rows={listed}
                      columns={receiptColumns}
                      rowKey={(r) => r.grnLineId}
                      empty={
                        words === ""
                          ? `Nothing received from ${supplierCode} is waiting for an invoice.`
                          : `No receipt waiting for an invoice matches "${words}".`
                      }
                    />
                  </Section>
                  <BilledAhead
                    key={supplierCode}
                    supplierCode={supplierCode}
                    ticked={ahead}
                    onChange={setAhead}
                  />
                  <Section
                    title="Charges"
                    description="Delivery, duty and other charges with no receipt behind them. One for a PO or a job is added to what that job cost."
                    actions={
                      <Button variant="outline" size="sm" onClick={() => addCharge(usualFor)}>
                        <PlusIcon />
                        Add charge
                      </Button>
                    }
                  >
                    {waiting.length > 0 && (
                      <div className="mb-3">
                        <DataTable
                          rows={waiting}
                          rowKey={(c) => c.id}
                          label="Charges on its purchase orders"
                          columns={[
                            column(
                              "PO",
                              (c) => c.poNo,
                              (poNo) => <PurchaseOrderLink poNo={poNo} />,
                            ),
                            {
                              header: "Charge",
                              className: fillColumn,
                              cell: (c) => <OneLine fill text={c.description} />,
                              sort: (c) => c.description,
                            },
                            {
                              header: "Goods",
                              cell: (c) => (c.received ? "Received" : "Nothing received yet"),
                              sort: (c) => (c.received ? 1 : 0),
                            },
                            moneyColumn("Value", (c) => c.value, buying),
                            {
                              header: "",
                              cell: (c) => (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Bill ${c.description} on PO ${c.poNo}`}
                                  onClick={() =>
                                    addCharge({
                                      ...forPo(c.poNo),
                                      description: c.description,
                                      value: c.value.toFixed(2),
                                      nominal: c.nominal,
                                      poCharge: c,
                                    })
                                  }
                                >
                                  <PlusIcon />
                                  On this invoice
                                </Button>
                              ),
                            },
                          ]}
                        />
                      </div>
                    )}
                    {charges.length === 0 ? (
                      <p className="text-muted-foreground text-sm">No charges.</p>
                    ) : (
                      <div className="space-y-2">
                        {charges.map((c, i) => (
                          <CostFields
                            key={c.key}
                            kind="charge"
                            no={i + 1}
                            line={c}
                            currency={currency}
                            before={
                              chargeTypes.length > 0 &&
                              !c.poCharge && (
                                <Choice
                                  value={c.type}
                                  onChange={(code) => setChargeType(c, code)}
                                  options={chargeTypes.map((t) => [
                                    t.code,
                                    t.description || t.code,
                                  ])}
                                  placeholder="Type of charge"
                                  className="w-44"
                                  aria-label={`Charge type, ${i + 1}`}
                                />
                              )
                            }
                            isFor={
                              c.poCharge && (
                                <span className="w-36 text-sm">On PO {c.poCharge.poNo}</span>
                              )
                            }
                            onChange={(patch) => setCharge(c.key, patch)}
                            onRemove={() =>
                              setCharges((prev) => prev.filter((other) => other.key !== c.key))
                            }
                          />
                        ))}
                      </div>
                    )}
                  </Section>
                  <Section
                    title="Tax"
                    description={
                      existing
                        ? "The invoice already entered keeps its tax. Add tax only to replace it, with the whole invoice's."
                        : "GST, PST or HST as the supplier printed it. Left blank, it is the code's rate on the goods and charges."
                    }
                  >
                    <SupplierTaxFields
                      tax={tax}
                      supplierCode={supplierCode}
                      base={net}
                      currency={currency}
                    />
                  </Section>
                  <Section title="Allocate">
                    <div className="space-y-4">
                      <dl
                        className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4"
                        data-testid="allocation-totals"
                      >
                        {(
                          [
                            ["Goods", goods],
                            ["Charges", extra],
                            ["Before tax", net],
                            ["Tax", taxed],
                            ["Invoice total", round2(goods + extra + taxed), "font-medium"],
                            ["Variance from PO prices", round2(sum(variances))],
                          ] as const
                        ).map(([label, amount, look]) => (
                          <Fragment key={label}>
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className={cn("tabular-nums", look)}>
                              {formatMoneyIn(amount, currency)}
                            </dd>
                          </Fragment>
                        ))}
                      </dl>
                      {notReceived.length > 0 && (
                        <div
                          role="status"
                          aria-label="Billed and not received"
                          className="bg-warning-soft text-warning-ink space-y-2 rounded-xl px-4 py-3 text-sm"
                        >
                          <p className="font-medium">
                            Billed and not received:{" "}
                            {formatMoneyIn(round2(sum(notReceived.map((n) => n.value))), currency)}
                          </p>
                          <ul className="list-disc pl-5">
                            {notReceived.map((n) => (
                              <li key={n.key}>
                                {n.text}, {formatMoneyIn(n.value, currency)}
                              </li>
                            ))}
                          </ul>
                          <p>
                            It is kept apart from the goods that came. If they come later they are
                            not billed again; until then a follow-up asks the supplier for a credit.
                          </p>
                          <TickBox
                            label="Yes, the supplier billed goods that have not come"
                            checked={acceptNotReceived}
                            onChange={setAcceptNotReceived}
                          />
                        </div>
                      )}
                      {variances.some((v) => Math.abs(v) >= 0.005) && (
                        <TickBox
                          className="text-sm"
                          label="Accept the difference from the PO prices"
                          checked={acceptVariance}
                          onChange={setAcceptVariance}
                        />
                      )}
                      <Refusal message={save.error} />
                      <Button data-save disabled={save.busy} onClick={() => submit(rows)}>
                        {save.busy && <Loader2Icon className="animate-spin" />}
                        Allocate invoice
                      </Button>
                    </div>
                  </Section>
                </>
              );
            }}
          </QueryView>
        ) : (
          <Section title="Receipts not yet invoiced">
            <p className="text-muted-foreground text-sm">
              Choose the supplier to list its receipts not yet invoiced.
            </p>
          </Section>
        )}
      </div>
    </Page>
  );
}

/**
 * Goods on order the supplier billed before any of them came (paid with the order, or an invoice
 * ahead of the truck): their PO lines to tick, shown when asked for.
 */
function BilledAhead({
  supplierCode,
  ticked,
  onChange,
}: {
  readonly supplierCode: string;
  readonly ticked: ReadonlyMap<number, Ahead>;
  readonly onChange: (lineId: number, ahead: Ahead | null) => void;
}) {
  const { buying } = useCadRates();
  const [open, setOpen] = useState(false);
  const set = (line: PurchaseOrderBookLine, typed: Typed | null) =>
    onChange(line.id, typed && { ...typed, line });
  const name = (l: PurchaseOrderBookLine) => `PO ${l.poNo} line ${l.lineNo}`;
  return (
    <Section
      title="Billed before it came"
      description="Goods on the invoice that have not been received at all."
      actions={
        !open && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <PlusIcon />
            Bill goods still to come
          </Button>
        )
      }
    >
      {open && (
        <QueryView atom={supplierLinesToComeAtom(supplierCode)}>
          {(lines) => (
            <DataTable
              rows={lines.filter((l) => ticked.has(l.id) || stillToBill(l) > 0)}
              rowKey={(l) => l.id}
              label="Goods still to come"
              empty={`Nothing on order from ${supplierCode} is still to come and unbilled.`}
              columns={[
                tickColumn(
                  "Billed",
                  (l) => `Billed, ${name(l)}`,
                  (l) => ticked.has(l.id),
                  set,
                ),
                poLineColumn,
                {
                  header: "Description",
                  className: fillColumn,
                  cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
                  sort: purchaseLineText,
                },
                column("Due", (l) => l.dueOn, date, { priority: 1 }),
                {
                  header: "Still to come",
                  numeric: true,
                  cell: (l) => countText(l, l.outstandingQty),
                  sort: (l) => l.outstandingQty,
                },
                {
                  header: "Quantity",
                  cell: (l) => {
                    const typed = ticked.get(l.id);
                    return (
                      <QuantityInput
                        aria-label={`Quantity billed, ${name(l)}`}
                        disabled={!typed}
                        placeholder={qty(stillToBill(l))}
                        value={typed?.quantity ?? ""}
                        onChange={(e) => typed && set(l, { ...typed, quantity: e.target.value })}
                      />
                    );
                  },
                },
                {
                  header: "Invoiced value",
                  cell: (l) => {
                    const typed = ticked.get(l.id);
                    return (
                      <ValueInput
                        twin={cadTwin(buying(l))}
                        aria-label={`Value billed, ${name(l)}`}
                        disabled={!typed}
                        placeholder={aheadBilling(l, typed).poValue.toFixed(2)}
                        value={typed?.value ?? ""}
                        onChange={(e) => typed && set(l, { ...typed, value: e.target.value })}
                      />
                    );
                  },
                },
              ]}
            />
          )}
        </QueryView>
      )}
    </Section>
  );
}

/** The invoice that already has this number from this supplier (case and spaces ignored). */
function useExistingInvoice(supplierCode: string | undefined, invoiceNo: string) {
  const asked = supplierCode !== undefined && invoiceNo !== "";
  const result = useAtomValue(
    queryIf(asked, () => purchaseInvoicesAtom({ supplierCode, search: invoiceNo })),
  );
  if (!AsyncResult.isSuccess(result)) return undefined;
  const wanted = invoiceNo.trim().toLowerCase();
  return result.value?.find((i) => i.invoiceNo.trim().toLowerCase() === wanted);
}

/** Allocating adds the lines to the invoice already entered; a charge it has is refused. */
function ExistingInvoiceNote({ invoice }: { readonly invoice: PurchaseInvoiceSummary }) {
  return (
    <p
      role="status"
      className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
    >
      {invoice.type === "credit_note" ? "Credit note" : "Invoice"}{" "}
      <Link
        to="/supplier-invoices/$id"
        params={{ id: String(invoice.id) }}
        className="font-medium underline"
      >
        {invoice.invoiceNo}
      </Link>{" "}
      from {invoice.supplierCode} is already entered ({formatMoneyIn(invoice.total, invoice)}
      {invoice.status === "posted" ? ", posted" : ""}).{" "}
      {invoice.type === "credit_note"
        ? "Goods can't be matched to it: check the number."
        : "Allocating adds these lines to it: check it has not been keyed in before."}
    </p>
  );
}
