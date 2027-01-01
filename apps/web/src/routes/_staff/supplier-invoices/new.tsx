import { useAtomSet, useAtomValue } from "@effect/atom-react";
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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter } from "@/components/filters";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { GoodsReceiptLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import {
  type ChargeFor,
  ChargeForFields,
  chargeForToSave,
  forNothing,
  forPo,
  OldTaxCodeNote,
  round2,
  rowKey,
  TAX_NOT_CHOSEN,
  TaxFields,
  type TaxRow,
  taxesToSave,
  taxRowsFor,
  taxTotal,
  typedNumber,
  useTaxCodes,
} from "@/components/purchasing/supplier-invoice-parts";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { QueryView } from "@/components/query-view";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Refusal } from "@/components/refusal";
import { boardSize } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { date, formatMoneyIn, price, qty, todayIso } from "@/lib/format";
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

/** A ticked receipt: the quantity and invoiced value as typed ("" = all / the PO value). */
interface Pick {
  readonly quantity: string;
  readonly value: string;
  /** The expense account as typed; left out until changed from the receipt's own. */
  readonly nominal?: string;
}

interface Charge extends ChargeFor {
  readonly key: number;
  /** The `supplier_charge` code it was picked as; "" when typed. */
  readonly type: string;
  readonly description: string;
  readonly value: string;
  readonly nominal: string;
  /** The purchase order's own charge it bills. */
  readonly poCharge?: UnbilledPurchaseCharge;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

const nominalOf = (code: ReferenceCode | undefined) =>
  typeof code?.attributes.nominal === "string" ? code.attributes.nominal : "";

const what = (r: UnallocatedReceipt) => `GRN ${r.grnNo} line ${r.lineNo}`;

/**
 * The quantity a pick allocates: everything unmatched when left blank, else what was typed.
 * Something typed that is not a quantity above 0 counts as 0 (submit refuses it), never as
 * "all of it".
 */
const quantityOf = (r: UnallocatedReceipt, pick: Pick) => {
  const typed = typedNumber(pick.quantity);
  if (typed === null) return r.unallocatedQty;
  return Number.isFinite(typed) && typed > 0 ? typed : 0;
};

/** Why a pick cannot be allocated as typed, or null. */
const pickProblem = (r: UnallocatedReceipt, pick: Pick) => {
  const quantity = typedNumber(pick.quantity);
  if (quantity !== null && !(Number.isFinite(quantity) && quantity > 0)) {
    return `Type a quantity above 0 for ${what(r)}, or leave it blank to allocate all of it.`;
  }
  const value = typedNumber(pick.value);
  if (value !== null && !Number.isFinite(value)) {
    return `Type the invoiced value for ${what(r)} as a number, or leave it blank for the PO value.`;
  }
  return null;
};

/** The quantity's value at the PO price. */
const poValueOf = (r: UnallocatedReceipt, quantity: number) =>
  Math.abs(quantity - r.unallocatedQty) < 1e-9 ? r.unallocatedValue : round2(quantity * r.unitCost);

/** How many more than came the supplier billed: kept as billed and not received. */
const excessOf = (r: UnallocatedReceipt, pick: Pick) =>
  Math.max(0, round2(quantityOf(r, pick) - r.unallocatedQty));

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

/** A PO line billed before its goods came: the quantity and value as typed, "" for the usual. */
interface AheadPick {
  readonly quantity: string;
  readonly value: string;
}

/** On order, less what an earlier invoice billed ahead: what a bill for it is usually for. */
const stillToBill = (l: PurchaseOrderBookLine) =>
  Math.max(0, round2(l.outstandingQty - l.billedNotReceivedQty));
const aheadQuantity = (l: PurchaseOrderBookLine, pick: AheadPick) => {
  const typed = typedNumber(pick.quantity);
  return typed === null ? stillToBill(l) : Number.isFinite(typed) && typed > 0 ? typed : 0;
};
const aheadPoValue = (l: PurchaseOrderBookLine, quantity: number) =>
  l.value !== null && l.quantity > 0 ? round2((l.value * quantity) / l.quantity) : 0;
const aheadInvoiced = (l: PurchaseOrderBookLine, pick: AheadPick) => {
  const typed = typedNumber(pick.value);
  if (typed === null) return aheadPoValue(l, aheadQuantity(l, pick));
  return Number.isFinite(typed) ? round2(typed) : 0;
};
/** Why goods billed ahead cannot be saved as typed, or null. */
const aheadProblem = (l: PurchaseOrderBookLine, pick: AheadPick) => {
  const value = typedNumber(pick.value);
  if (aheadQuantity(l, pick) <= 0) {
    return `Type how many of PO ${l.poNo} line ${l.lineNo} the supplier billed.`;
  }
  return value !== null && !Number.isFinite(value)
    ? `Type the invoiced value for PO ${l.poNo} line ${l.lineNo} as a number, or leave it blank.`
    : null;
};

/** What the supplier invoiced for a pick: what was typed, else the PO value. */
const invoicedOf = (r: UnallocatedReceipt, pick: Pick) => {
  const poValue = poValueOf(r, quantityOf(r, pick));
  const typed = typedNumber(pick.value);
  return typed === null ? poValue : Number.isFinite(typed) ? round2(typed) : 0;
};

/** What a PO's charge is billed at beside what the PO says; 0 for any other charge. */
const chargeVariance = (c: Charge) =>
  c.poCharge ? round2((typedNumber(c.value) || 0) - c.poCharge.value) : 0;

/**
 * OrderlineBOX's Allocate PO Invoice (`PCKt017`): the supplier's invoice number and dates, the
 * supplier's receipts not yet matched to tick (all of each or part of it, a split), what the
 * supplier invoiced where it differs from the PO price, charges such as delivery, and the tax.
 */
function AllocateInvoicePage() {
  const { buying } = useCadRates();
  const id = useId();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const setSupplier = (supplier: string | undefined) =>
    navigate({ to: "/supplier-invoices/new", search: supplier ? { supplier } : {}, replace: true });
  const supplierCode = search.supplier?.trim().toUpperCase() || undefined;

  const allocate = useAtomSet(allocatePurchaseInvoiceAtom, { mode: "promiseExit" });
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
  const supplier = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).find(
    (s) => s.code === supplierCode,
  );
  const chargeTypes = AsyncResult.getOrElse(useAtomValue(supplierChargesAtom), () => []);
  const terms = supplier?.paymentTerms ?? "";
  const termsDue = /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) ? dueDateFor(terms, invoiceDate) : null;
  const dueDate = typedDue ?? termsDue ?? "";
  const [picks, setPicks] = useState<ReadonlyMap<number, Pick>>(new Map());
  const [charges, setCharges] = useState<ReadonlyArray<Charge>>([]);
  /** Null until changed: the supplier's own tax code until then. */
  const [typedTaxes, setTypedTaxes] = useState<ReadonlyArray<TaxRow> | null>(null);
  const taxCodes = useTaxCodes();
  const existing = useExistingInvoice(supplierCode, checkedNo);
  // An invoice already entered has its tax: lines added to it leave that as it is.
  const starting = taxRowsFor(existing ? null : supplier?.taxCode, taxCodes);
  const taxes = typedTaxes ?? starting.rows;
  const onPos =
    AsyncResult.getOrElse(
      useAtomValue(
        queryIf(supplierCode !== undefined, () => unbilledPurchaseChargesAtom({ supplierCode })),
      ),
      () => null,
    ) ?? [];
  const [acceptVariance, setAcceptVariance] = useState(false);
  const [acceptNotReceived, setAcceptNotReceived] = useState(false);
  const [find, setFind] = useState(search.find ?? "");
  /** PO lines billed before their goods came, by line, with the line as it was when ticked. */
  const [ahead, setAhead] = useState<
    ReadonlyMap<number, AheadPick & { readonly line: PurchaseOrderBookLine }>
  >(new Map());
  const [busy, setBusy] = useState(false);
  const longForm = useLongForm<HTMLDivElement>(busy, { starts: true });
  const [error, setError] = useState<string | null>(null);

  /** Set once it is saved, so opening the invoice doesn't ask. */
  const leaving = useRef(false);
  const typed =
    invoiceNo.trim() !== "" ||
    internalRef.trim() !== "" ||
    typedDue !== null ||
    typedTaxes !== null ||
    picks.size > 0 ||
    ahead.size > 0 ||
    charges.length > 0;

  const setPick = (grnLineId: number, pick: Pick | null) =>
    setPicks((prev) => {
      const next = new Map(prev);
      if (pick === null) next.delete(grnLineId);
      else next.set(grnLineId, pick);
      return next;
    });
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
    if (!supplierCode) return setError("Choose the supplier.");
    if (!invoiceNo.trim()) return setError("Enter the supplier's invoice number.");
    if (!invoiceDate) return setError("Enter the invoice date.");
    if (dueDate && dueDate < invoiceDate) {
      return setError("The due date is before the invoice date: check them both.");
    }
    const picked = rows.filter((r) => picks.has(r.grnLineId));
    const aheadLines = [...ahead.values()];
    const chargeLines = charges.filter((c) => c.description.trim() || c.value.trim());
    if (picked.length === 0 && chargeLines.length === 0 && aheadLines.length === 0) {
      return setError("Tick at least one receipt, or add a charge.");
    }
    for (const r of picked) {
      const problem = pickProblem(r, picks.get(r.grnLineId)!);
      if (problem) return setError(problem);
    }
    for (const pick of aheadLines) {
      const problem = aheadProblem(pick.line, pick);
      if (problem) return setError(problem);
    }
    const notReceived =
      aheadLines.length > 0 || picked.some((r) => excessOf(r, picks.get(r.grnLineId)!) > 0);
    if (notReceived && !acceptNotReceived) {
      return setError(
        "The supplier billed goods that have not come. Tick that it is right, or lower the quantity.",
      );
    }
    const chargesToSave = [];
    for (const c of chargeLines) {
      const value = typedNumber(c.value);
      if (!c.description.trim() || value === null || !Number.isFinite(value)) {
        return setError("Give each charge a description and a value.");
      }
      const place = c.poCharge ? { poChargeId: c.poCharge.id } : chargeForToSave(c);
      if (typeof place === "string") return setError(place);
      chargesToSave.push({
        description: c.description.trim(),
        value: round2(value),
        ...(c.nominal.trim() || c.poCharge ? { nominal: c.nominal.trim() } : {}),
        ...place,
      });
    }
    const net = round2(
      picked.reduce((total, r) => total + invoicedOf(r, picks.get(r.grnLineId)!), 0) +
        aheadLines.reduce((total, pick) => total + aheadInvoiced(pick.line, pick), 0) +
        chargesToSave.reduce((total, c) => total + c.value, 0),
    );
    if (typedTaxes === null && starting.old !== null) return setError(TAX_NOT_CHOSEN);
    const taxesSaved = taxesToSave(taxes, net, taxCodes);
    if (typeof taxesSaved === "string") return setError(taxesSaved);
    setBusy(true);
    setError(null);
    const exit = await allocate({
      payload: {
        supplierCode,
        invoiceNo: invoiceNo.trim(),
        invoiceDate: invoiceDate as IsoDate,
        ...(internalRef.trim() ? { internalRef: internalRef.trim() } : {}),
        // Untouched, the server reads the terms; cleared, it has none.
        ...(typedDue === null ? {} : { dueDate: typedDue ? (typedDue as IsoDate) : null }),
        receipts: picked.map((r) => {
          const pick = picks.get(r.grnLineId)!;
          const quantity = quantityOf(r, pick);
          const invoiced = invoicedOf(r, pick);
          const poValue = poValueOf(r, quantity);
          return {
            grnLineId: r.grnLineId,
            ...(Math.abs(quantity - r.unallocatedQty) > 1e-9 ? { quantity } : {}),
            ...(Math.abs(invoiced - poValue) >= 0.005 ? { value: invoiced } : {}),
            ...(pick.nominal === undefined || pick.nominal.trim() === r.nominal
              ? {}
              : { nominal: pick.nominal.trim() }),
          };
        }),
        charges: chargesToSave,
        ...(aheadLines.length > 0
          ? {
              orderLines: aheadLines.map((pick) => ({
                poLineId: pick.line.id,
                quantity: aheadQuantity(pick.line, pick),
                ...(typedNumber(pick.value) === null
                  ? {}
                  : { value: aheadInvoiced(pick.line, pick) }),
              })),
            }
          : {}),
        ...(taxesSaved.length > 0 ? { taxes: taxesSaved } : {}),
        ...(acceptVariance ? { acceptVariance: true } : {}),
        ...(notReceived ? { acceptNotReceived: true } : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      leaving.current = true;
      toast.success(`Invoice ${exit.value.invoiceNo} allocated`);
      navigate({ to: "/supplier-invoices/$id", params: { id: String(exit.value.id) } });
      return;
    }
    setError(describeExit(exit));
  };

  const receiptColumns = (): ReadonlyArray<Column<UnallocatedReceipt>> => [
    {
      header: <span className="sr-only">Allocate</span>,
      cell: (r) => (
        <Checkbox
          aria-label={`Allocate ${what(r)}`}
          checked={picks.has(r.grnLineId)}
          onCheckedChange={(checked) =>
            setPick(r.grnLineId, checked === true ? { quantity: "", value: "" } : null)
          }
        />
      ),
    },
    {
      header: "Received",
      priority: 2,
      cell: (r) => date(r.receivedOn),
      sort: (r) => r.receivedOn,
    },
    { header: "GRN", cell: (r) => <GoodsReceiptLink grnNo={r.grnNo} />, sort: (r) => r.grnNo },
    {
      header: "PO / line",
      cell: (r) => (
        <PurchaseOrderLink poNo={r.poNo}>
          {r.poNo}/{r.lineNo}
        </PurchaseOrderLink>
      ),
      sort: (r) => `${r.poNo}/${r.lineNo}`,
    },
    {
      header: "Advice no.",
      priority: 3,
      cell: (r) => <OneLine text={r.supplierAdviceNo} className="max-w-36" />,
      sort: (r) => r.supplierAdviceNo,
    },
    {
      // With the description, what the bill is matched by: never left out.
      header: "Part",
      cell: (r) => (
        <OneLine text={r.partNo ?? (r.partId === null ? null : String(r.partId))}>
          {r.partId !== null && (
            <PartLink partId={r.partId}>{boardSize(r.partNo) ?? r.partNo ?? r.partId}</PartLink>
          )}
        </OneLine>
      ),
      sort: (r) => r.partNo,
    },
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
      // Board is billed per MSF, so that is what the supplier's paper has beside it. Goods priced
      // per 1,000, or as a lot, show what one comes to.
      header: "PO price",
      priority: 1,
      cell: (r) => (
        <>
          {formatMoneyIn(
            r.sheetFt2 ? round4((r.unitCost / r.sheetFt2) * 1000) : r.unitCost,
            buying(r),
            price,
          )}{" "}
          <span className="text-muted-foreground">
            {r.sheetFt2
              ? "/ MSF"
              : `/ ${perWord(pricedByTheCount(r.unitCode) ? "EAC" : r.unitCode)}`}
          </span>
        </>
      ),
      numeric: true,
      sort: (r) => r.unitCost,
    },
    {
      header: "PO value",
      cell: (r) => formatMoneyIn(r.unallocatedValue, buying(r)),
      numeric: true,
      sort: (r) => r.unallocatedValue,
    },
    {
      header: "Quantity",
      cell: (r) => {
        const pick = picks.get(r.grnLineId);
        const excess = pick ? excessOf(r, pick) : 0;
        return (
          <span className="inline-flex flex-col">
            <Input
              aria-label={`Quantity to allocate, ${what(r)}`}
              className="h-8 w-24 text-right"
              inputMode="decimal"
              disabled={!pick}
              placeholder={qty(r.unallocatedQty)}
              value={pick?.quantity ?? ""}
              onChange={(e) => pick && setPick(r.grnLineId, { ...pick, quantity: e.target.value })}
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
        const pick = picks.get(r.grnLineId);
        const poValue = pick ? poValueOf(r, quantityOf(r, pick)) : r.unallocatedValue;
        return (
          <PriceInput
            twin={cadTwin(buying(r))}
            stacked
            decimals={2}
            aria-label={`Invoiced value, ${what(r)}`}
            className="h-8 w-28 text-right"
            inputMode="decimal"
            disabled={!pick}
            placeholder={poValue.toFixed(2)}
            value={pick?.value ?? ""}
            onChange={(e) => pick && setPick(r.grnLineId, { ...pick, value: e.target.value })}
          />
        );
      },
    },
    {
      header: "Variance",
      cell: (r) => {
        const pick = picks.get(r.grnLineId);
        if (!pick) return "";
        const variance = round2(invoicedOf(r, pick) - poValueOf(r, quantityOf(r, pick)));
        return Math.abs(variance) >= 0.005 ? formatMoneyIn(variance, buying(r)) : "";
      },
      numeric: true,
    },
    {
      header: "Expense account",
      cell: (r) => {
        const pick = picks.get(r.grnLineId);
        return (
          <Input
            aria-label={`Expense account, ${what(r)}`}
            className="h-8 w-28"
            autoComplete="off"
            maxLength={40}
            disabled={!pick}
            value={pick?.nominal ?? r.nominal}
            onChange={(e) => pick && setPick(r.grnLineId, { ...pick, nominal: e.target.value })}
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
            <Field>
              <FieldLabel htmlFor={`${id}-supplier`}>Supplier</FieldLabel>
              <SupplierPicker
                id={`${id}-supplier`}
                value={supplierCode ?? null}
                onChange={(code) => setSupplier(code ?? undefined)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-no`}>Supplier invoice no.</FieldLabel>
              <Input
                id={`${id}-no`}
                autoComplete="off"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-ref`}>Internal ref</FieldLabel>
              <Input
                id={`${id}-ref`}
                autoComplete="off"
                value={internalRef}
                onChange={(e) => setInternalRef(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-date`}>Invoice date</FieldLabel>
              <Input
                id={`${id}-date`}
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
              <ClosedDateNote date={invoiceDate} supplier />
              <NoPeriodNote dates={[invoiceDate]} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-due`}>Due date</FieldLabel>
              <Input
                id={`${id}-due`}
                type="date"
                value={dueDate}
                onChange={(e) => setTypedDue(e.target.value)}
              />
              {typedDue === null && termsDue !== null && (
                <FieldDescription>From the supplier's terms, {terms}</FieldDescription>
              )}
            </Field>
          </div>
          {existing && <ExistingInvoiceNote invoice={existing} />}
        </Section>
        {supplierCode ? (
          <QueryView atom={unallocatedReceiptsAtom({ supplierCode })}>
            {(rows) => {
              const picked = rows.filter((r) => picks.has(r.grnLineId));
              const aheadLines = [...ahead.values()];
              const goods = round2(
                picked.reduce((total, r) => total + invoicedOf(r, picks.get(r.grnLineId)!), 0) +
                  aheadLines.reduce((total, pick) => total + aheadInvoiced(pick.line, pick), 0),
              );
              // What the supplier billed and did not send, as it will be kept.
              const notReceived = [
                ...picked.flatMap((r) => {
                  const excess = excessOf(r, picks.get(r.grnLineId)!);
                  return excess === 0
                    ? []
                    : [
                        {
                          key: `r${r.grnLineId}`,
                          text: `${countText(r, excess)} on PO ${r.poNo} line ${r.lineNo}`,
                          value: poValueOf(r, excess),
                        },
                      ];
                }),
                ...aheadLines.map((pick) => ({
                  key: `l${pick.line.id}`,
                  text: `${countText(pick.line, aheadQuantity(pick.line, pick))} on PO ${pick.line.poNo} line ${pick.line.lineNo}`,
                  value: aheadInvoiced(pick.line, pick),
                })),
              ];
              const extra = round2(
                charges.reduce((total, c) => total + (typedNumber(c.value) || 0), 0),
              );
              const variances = [
                ...picked.map((r) => {
                  const pick = picks.get(r.grnLineId)!;
                  return round2(invoicedOf(r, pick) - poValueOf(r, quantityOf(r, pick)));
                }),
                ...aheadLines.map((pick) =>
                  round2(
                    aheadInvoiced(pick.line, pick) -
                      aheadPoValue(pick.line, aheadQuantity(pick.line, pick)),
                  ),
                ),
                ...charges.map(chargeVariance),
              ];
              const listed =
                find.trim() === ""
                  ? rows
                  : rows.filter((r) => picks.has(r.grnLineId) || receiptMatches(r, find));
              const variance = round2(variances.reduce((total, v) => total + v, 0));
              const varied = variances.some((v) => Math.abs(v) >= 0.005);
              const tax = taxTotal(taxes, round2(goods + extra), taxCodes);
              // One PO's goods are ticked: a charge added is most likely on that PO.
              const pickedPos = new Set(picked.map((r) => r.poNo));
              const usualFor = pickedPos.size === 1 ? forPo([...pickedPos][0]!) : forNothing;
              const waiting = onPos.filter((c) => !charges.some((o) => o.poCharge?.id === c.id));
              const currency = buying(picked[0] ?? supplier);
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
                      columns={receiptColumns()}
                      rowKey={(r) => r.grnLineId}
                      empty={
                        find.trim() === ""
                          ? `Nothing received from ${supplierCode} is waiting for an invoice.`
                          : `No receipt waiting for an invoice matches "${find.trim()}".`
                      }
                    />
                  </Section>
                  <BilledAhead
                    key={supplierCode}
                    supplierCode={supplierCode}
                    picks={ahead}
                    onChange={setAhead}
                  />
                  <Section
                    title="Charges"
                    description="Delivery, duty and other charges with no receipt behind them. One for a PO or a job is added to what that job cost."
                    actions={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setCharges((prev) => [
                            ...prev,
                            {
                              key: rowKey(),
                              type: "",
                              description: "",
                              value: "",
                              nominal: "",
                              ...usualFor,
                            },
                          ])
                        }
                      >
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
                            {
                              header: "PO",
                              cell: (c) => <PurchaseOrderLink poNo={c.poNo} />,
                              sort: (c) => c.poNo,
                            },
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
                            {
                              header: "Value",
                              numeric: true,
                              cell: (c) => formatMoneyIn(c.value, buying(c)),
                              sort: (c) => c.value,
                            },
                            {
                              header: "",
                              cell: (c) => (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Bill ${c.description} on PO ${c.poNo}`}
                                  onClick={() =>
                                    setCharges((prev) => [
                                      ...prev,
                                      {
                                        key: rowKey(),
                                        type: "",
                                        description: c.description,
                                        value: c.value.toFixed(2),
                                        nominal: c.nominal,
                                        ...forPo(c.poNo),
                                        poCharge: c,
                                      },
                                    ])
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
                          <div key={c.key} className="flex flex-wrap items-center gap-2">
                            {chargeTypes.length > 0 && !c.poCharge && (
                              <Select
                                value={c.type}
                                onValueChange={(code) => setChargeType(c, code)}
                              >
                                <SelectTrigger
                                  className="w-44"
                                  aria-label={`Charge type, ${i + 1}`}
                                >
                                  <SelectValue placeholder="Type of charge" />
                                </SelectTrigger>
                                <SelectContent>
                                  {chargeTypes.map((t) => (
                                    <SelectItem key={t.code} value={t.code}>
                                      {t.description || t.code}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                            <Input
                              aria-label={`Charge description, ${i + 1}`}
                              className="min-w-48 flex-1"
                              placeholder="e.g. Delivery, advice note 1234"
                              value={c.description}
                              onChange={(e) => setCharge(c.key, { description: e.target.value })}
                            />
                            <PriceInput
                              twin={cadTwin(currency)}
                              decimals={2}
                              aria-label={`Charge value, ${i + 1}`}
                              className="w-32 text-right"
                              inputMode="decimal"
                              value={c.value}
                              onChange={(e) => setCharge(c.key, { value: e.target.value })}
                            />
                            <Input
                              aria-label={`Expense account, charge ${i + 1}`}
                              className="w-40"
                              autoComplete="off"
                              maxLength={40}
                              placeholder="Expense account"
                              value={c.nominal}
                              onChange={(e) => setCharge(c.key, { nominal: e.target.value })}
                            />
                            {c.poCharge ? (
                              <span className="w-36 text-sm">On PO {c.poCharge.poNo}</span>
                            ) : (
                              <ChargeForFields
                                name={`charge ${i + 1}`}
                                value={c}
                                onChange={(value) => setCharge(c.key, value)}
                              />
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove charge ${i + 1}`}
                              onClick={() =>
                                setCharges((prev) => prev.filter((other) => other.key !== c.key))
                              }
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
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
                    {starting.old !== null && (
                      <OldTaxCodeNote supplierCode={supplierCode} code={starting.old} />
                    )}
                    <TaxFields
                      rows={taxes}
                      onChange={setTypedTaxes}
                      base={round2(goods + extra)}
                      currency={currency}
                    />
                  </Section>
                  <Section title="Allocate">
                    <div className="space-y-4">
                      <dl
                        className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4"
                        data-testid="allocation-totals"
                      >
                        <dt className="text-muted-foreground">Goods</dt>
                        <dd className="tabular-nums">{formatMoneyIn(goods, currency)}</dd>
                        <dt className="text-muted-foreground">Charges</dt>
                        <dd className="tabular-nums">{formatMoneyIn(extra, currency)}</dd>
                        <dt className="text-muted-foreground">Before tax</dt>
                        <dd className="tabular-nums">
                          {formatMoneyIn(round2(goods + extra), currency)}
                        </dd>
                        <dt className="text-muted-foreground">Tax</dt>
                        <dd className="tabular-nums">{formatMoneyIn(tax, currency)}</dd>
                        <dt className="text-muted-foreground">Invoice total</dt>
                        <dd className="font-medium tabular-nums">
                          {formatMoneyIn(round2(goods + extra + tax), currency)}
                        </dd>
                        <dt className="text-muted-foreground">Variance from PO prices</dt>
                        <dd className="tabular-nums">{formatMoneyIn(variance, currency)}</dd>
                      </dl>
                      {notReceived.length > 0 && (
                        <div
                          role="status"
                          aria-label="Billed and not received"
                          className="bg-warning-soft text-warning-ink space-y-2 rounded-xl px-4 py-3 text-sm"
                        >
                          <p className="font-medium">
                            Billed and not received:{" "}
                            {formatMoneyIn(
                              round2(notReceived.reduce((total, n) => total + n.value, 0)),
                              currency,
                            )}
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
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id={`${id}-not-received`}
                              checked={acceptNotReceived}
                              onCheckedChange={(checked) => setAcceptNotReceived(checked === true)}
                            />
                            <Label htmlFor={`${id}-not-received`} className="font-normal">
                              Yes, the supplier billed goods that have not come
                            </Label>
                          </div>
                        </div>
                      )}
                      {varied ? (
                        <div className="flex items-center gap-2 text-sm">
                          <Checkbox
                            id={`${id}-variance`}
                            checked={acceptVariance}
                            onCheckedChange={(checked) => setAcceptVariance(checked === true)}
                          />
                          <Label htmlFor={`${id}-variance`} className="font-normal">
                            Accept the difference from the PO prices
                          </Label>
                        </div>
                      ) : null}
                      <Refusal message={error} />
                      <Button data-save disabled={busy} onClick={() => submit(rows)}>
                        {busy && <Loader2Icon className="animate-spin" />}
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

type AheadPicks = ReadonlyMap<number, AheadPick & { readonly line: PurchaseOrderBookLine }>;

/**
 * Goods on order the supplier billed before any of them came (paid with the order, or an invoice
 * ahead of the truck): their PO lines to tick, shown when asked for.
 */
function BilledAhead({
  supplierCode,
  picks,
  onChange,
}: {
  readonly supplierCode: string;
  readonly picks: AheadPicks;
  readonly onChange: (picks: AheadPicks) => void;
}) {
  const { buying } = useCadRates();
  const [open, setOpen] = useState(false);
  const set = (line: PurchaseOrderBookLine, pick: AheadPick | null) => {
    const next = new Map(picks);
    if (pick === null) next.delete(line.id);
    else next.set(line.id, { ...pick, line });
    onChange(next);
  };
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
              rows={lines.filter((l) => picks.has(l.id) || stillToBill(l) > 0)}
              rowKey={(l) => l.id}
              label="Goods still to come"
              empty={`Nothing on order from ${supplierCode} is still to come and unbilled.`}
              columns={[
                {
                  header: <span className="sr-only">Billed</span>,
                  cell: (l) => (
                    <Checkbox
                      aria-label={`Billed, ${name(l)}`}
                      checked={picks.has(l.id)}
                      onCheckedChange={(checked) =>
                        set(l, checked === true ? { quantity: "", value: "" } : null)
                      }
                    />
                  ),
                },
                {
                  header: "PO / line",
                  cell: (l) => (
                    <PurchaseOrderLink poNo={l.poNo}>
                      {l.poNo}/{l.lineNo}
                    </PurchaseOrderLink>
                  ),
                  sort: (l) => `${l.poNo}/${l.lineNo}`,
                },
                {
                  header: "Description",
                  className: fillColumn,
                  cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
                  sort: purchaseLineText,
                },
                { header: "Due", priority: 1, cell: (l) => date(l.dueOn), sort: (l) => l.dueOn },
                {
                  header: "Still to come",
                  numeric: true,
                  cell: (l) => countText(l, l.outstandingQty),
                  sort: (l) => l.outstandingQty,
                },
                {
                  header: "Quantity",
                  cell: (l) => {
                    const pick = picks.get(l.id);
                    return (
                      <Input
                        aria-label={`Quantity billed, ${name(l)}`}
                        className="h-8 w-24 text-right"
                        inputMode="decimal"
                        disabled={!pick}
                        placeholder={qty(stillToBill(l))}
                        value={pick?.quantity ?? ""}
                        onChange={(e) =>
                          pick && set(l, { value: pick.value, quantity: e.target.value })
                        }
                      />
                    );
                  },
                },
                {
                  header: "Invoiced value",
                  cell: (l) => {
                    const pick = picks.get(l.id);
                    const quantity = pick ? aheadQuantity(l, pick) : stillToBill(l);
                    return (
                      <PriceInput
                        twin={cadTwin(buying(l))}
                        stacked
                        decimals={2}
                        aria-label={`Value billed, ${name(l)}`}
                        className="h-8 w-28 text-right"
                        inputMode="decimal"
                        disabled={!pick}
                        placeholder={aheadPoValue(l, quantity).toFixed(2)}
                        value={pick?.value ?? ""}
                        onChange={(e) =>
                          pick && set(l, { quantity: pick.quantity, value: e.target.value })
                        }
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
