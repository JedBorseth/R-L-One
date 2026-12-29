import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, UnallocatedReceipt } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { GoodsReceiptLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { CutShort, FillText, fillColumn } from "@/components/purchasing/cells";
import { ErrorNote } from "@/components/purchasing/supplier-returns";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { date, money, qty, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { purchasingKey } from "@/rpc/purchasing";
import {
  allocatePurchaseInvoiceAtom,
  purchaseInvoicesAtom,
  unallocatedReceiptsAtom,
} from "@/rpc/supplier-invoices";

const newSearch = searchParams({ supplier: string });

export const Route = createFileRoute("/_staff/supplier-invoices/new")({
  validateSearch: newSearch,
  component: AllocateInvoicePage,
});

/** A ticked receipt: the quantity and invoiced value as typed ("" = all / the PO value). */
interface Pick {
  readonly quantity: string;
  readonly value: string;
}

interface Charge {
  readonly key: number;
  readonly description: string;
  readonly value: string;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const what = (r: UnallocatedReceipt) => `GRN ${r.grnNo} line ${r.lineNo}`;

/** A typed number, thousands commas allowed ("1,250.50"): null when blank, NaN when unreadable. */
const typedNumber = (text: string) => {
  const typed = text.trim();
  if (typed === "") return null;
  return Number(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(",", "") : typed);
};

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

/** What the supplier invoiced for a pick: what was typed, else the PO value. */
const invoicedOf = (r: UnallocatedReceipt, pick: Pick) => {
  const poValue = poValueOf(r, quantityOf(r, pick));
  const typed = typedNumber(pick.value);
  return typed === null ? poValue : Number.isFinite(typed) ? round2(typed) : 0;
};

/**
 * OrderlineBOX's Allocate PO Invoice (`PCKt017`): the supplier's invoice number and dates, the
 * supplier's receipts not yet matched to tick (all of each or part of it, a split), what the
 * supplier invoiced where it differs from the PO price, and charges such as delivery.
 */
function AllocateInvoicePage() {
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
  const [dueDate, setDueDate] = useState("");
  const [picks, setPicks] = useState<ReadonlyMap<number, Pick>>(new Map());
  const [charges, setCharges] = useState<ReadonlyArray<Charge>>([]);
  const [acceptVariance, setAcceptVariance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setPick = (grnLineId: number, pick: Pick | null) =>
    setPicks((prev) => {
      const next = new Map(prev);
      if (pick === null) next.delete(grnLineId);
      else next.set(grnLineId, pick);
      return next;
    });
  const setCharge = (key: number, patch: Partial<Charge>) =>
    setCharges((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const submit = async (rows: ReadonlyArray<UnallocatedReceipt>) => {
    if (!supplierCode) return setError("Enter the supplier.");
    if (!invoiceNo.trim()) return setError("Enter the supplier's invoice number.");
    if (!invoiceDate) return setError("Enter the invoice date.");
    if (dueDate && dueDate < invoiceDate) {
      return setError("The due date is before the invoice date: check them both.");
    }
    const picked = rows.filter((r) => picks.has(r.grnLineId));
    const chargeLines = charges.filter((c) => c.description.trim() || c.value.trim());
    if (picked.length === 0 && chargeLines.length === 0) {
      return setError("Tick at least one receipt, or add a charge.");
    }
    for (const r of picked) {
      const problem = pickProblem(r, picks.get(r.grnLineId)!);
      if (problem) return setError(problem);
    }
    for (const c of chargeLines) {
      const value = typedNumber(c.value);
      if (!c.description.trim() || value === null || !Number.isFinite(value)) {
        return setError("Give each charge a description and a value.");
      }
    }
    setBusy(true);
    setError(null);
    const exit = await allocate({
      payload: {
        supplierCode,
        invoiceNo: invoiceNo.trim(),
        invoiceDate: invoiceDate as IsoDate,
        ...(internalRef.trim() ? { internalRef: internalRef.trim() } : {}),
        ...(dueDate ? { dueDate: dueDate as IsoDate } : {}),
        receipts: picked.map((r) => {
          const pick = picks.get(r.grnLineId)!;
          const quantity = quantityOf(r, pick);
          const invoiced = invoicedOf(r, pick);
          const poValue = poValueOf(r, quantity);
          return {
            grnLineId: r.grnLineId,
            ...(Math.abs(quantity - r.unallocatedQty) > 1e-9 ? { quantity } : {}),
            ...(Math.abs(invoiced - poValue) >= 0.005 ? { value: invoiced } : {}),
          };
        }),
        charges: chargeLines.map((c) => ({
          description: c.description.trim(),
          value: round2(typedNumber(c.value) ?? 0),
        })),
        ...(acceptVariance ? { acceptVariance: true } : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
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
    { header: "Received", cell: (r) => date(r.receivedOn), sort: (r) => r.receivedOn },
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
      priority: 1,
      cell: (r) => <CutShort text={r.supplierAdviceNo} className="max-w-36" />,
      sort: (r) => r.supplierAdviceNo,
    },
    {
      header: "Part",
      priority: 2,
      cell: (r) => (
        <CutShort text={r.partNo ?? (r.partId === null ? null : String(r.partId))}>
          {r.partId !== null && <PartLink partId={r.partId}>{r.partNo ?? r.partId}</PartLink>}
        </CutShort>
      ),
      sort: (r) => r.partNo,
    },
    {
      header: "Description",
      priority: 1,
      className: fillColumn,
      cell: (r) => <FillText text={r.description} />,
      sort: (r) => r.description,
    },
    {
      header: "To match",
      cell: (r) => `${qty(r.unallocatedQty)} ${r.unitCode}`,
      numeric: true,
      sort: (r) => r.unallocatedQty,
    },
    {
      header: "Unit cost",
      priority: 1,
      cell: (r) => r.unitCost.toFixed(4),
      numeric: true,
      sort: (r) => r.unitCost,
    },
    {
      header: "PO value",
      cell: (r) => money(r.unallocatedValue),
      numeric: true,
      sort: (r) => r.unallocatedValue,
    },
    {
      header: "Quantity",
      cell: (r) => {
        const pick = picks.get(r.grnLineId);
        return (
          <Input
            aria-label={`Quantity to allocate, ${what(r)}`}
            className="h-8 w-24 text-right"
            inputMode="decimal"
            disabled={!pick}
            placeholder={qty(r.unallocatedQty)}
            value={pick?.quantity ?? ""}
            onChange={(e) => pick && setPick(r.grnLineId, { ...pick, quantity: e.target.value })}
          />
        );
      },
    },
    {
      header: "Invoiced value",
      cell: (r) => {
        const pick = picks.get(r.grnLineId);
        const poValue = pick ? poValueOf(r, quantityOf(r, pick)) : r.unallocatedValue;
        return (
          <Input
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
        return Math.abs(variance) >= 0.005 ? money(variance) : "";
      },
      numeric: true,
    },
  ];

  return (
    <Page
      title="Allocate supplier invoice"
      description="Match a supplier's invoice to the goods received it bills. Tick each receipt; type a quantity to bill only part of one, and the invoiced value where it differs from the PO price."
    >
      <Section title="Invoice">
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <Field>
            <FieldLabel htmlFor={`${id}-supplier`}>Supplier code</FieldLabel>
            <Input
              id={`${id}-supplier`}
              autoComplete="off"
              defaultValue={supplierCode ?? ""}
              onBlur={(e) => setSupplier(e.target.value.trim().toUpperCase() || undefined)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setSupplier(e.currentTarget.value.trim().toUpperCase() || undefined);
                }
              }}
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
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-due`}>Due date</FieldLabel>
            <Input
              id={`${id}-due`}
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </Field>
        </div>
        {supplierCode && checkedNo ? (
          <ExistingInvoiceNote supplierCode={supplierCode} invoiceNo={checkedNo} />
        ) : null}
      </Section>
      {supplierCode ? (
        <QueryView atom={unallocatedReceiptsAtom({ supplierCode })}>
          {(rows) => {
            const picked = rows.filter((r) => picks.has(r.grnLineId));
            const goods = round2(
              picked.reduce((total, r) => total + invoicedOf(r, picks.get(r.grnLineId)!), 0),
            );
            const extra = round2(
              charges.reduce((total, c) => total + (typedNumber(c.value) || 0), 0),
            );
            const variance = round2(
              picked.reduce((total, r) => {
                const pick = picks.get(r.grnLineId)!;
                return total + invoicedOf(r, pick) - poValueOf(r, quantityOf(r, pick));
              }, 0),
            );
            const varied = picked.some((r) => {
              const pick = picks.get(r.grnLineId)!;
              return Math.abs(invoicedOf(r, pick) - poValueOf(r, quantityOf(r, pick))) >= 0.005;
            });
            return (
              <>
                <Section
                  title="Receipts not yet invoiced"
                  description={`Goods received from ${supplierCode} that no supplier invoice covers yet.`}
                >
                  <DataTable
                    rows={rows}
                    columns={receiptColumns()}
                    rowKey={(r) => r.grnLineId}
                    empty={`Nothing received from ${supplierCode} is waiting for an invoice.`}
                  />
                </Section>
                <Section
                  title="Charges"
                  description="Delivery and other charges on the invoice with no receipt behind them."
                  actions={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setCharges((prev) => [
                          ...prev,
                          { key: Date.now(), description: "", value: "" },
                        ])
                      }
                    >
                      <PlusIcon />
                      Add charge
                    </Button>
                  }
                >
                  {charges.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No charges.</p>
                  ) : (
                    <div className="space-y-2">
                      {charges.map((c, i) => (
                        <div key={c.key} className="flex items-center gap-2">
                          <Input
                            aria-label={`Charge description, ${i + 1}`}
                            placeholder="e.g. Delivery, advice note 1234"
                            value={c.description}
                            onChange={(e) => setCharge(c.key, { description: e.target.value })}
                          />
                          <Input
                            aria-label={`Charge value, ${i + 1}`}
                            className="w-32 text-right"
                            inputMode="decimal"
                            value={c.value}
                            onChange={(e) => setCharge(c.key, { value: e.target.value })}
                          />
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
                <Section title="Allocate">
                  <div className="space-y-4">
                    <dl
                      className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4"
                      data-testid="allocation-totals"
                    >
                      <dt className="text-muted-foreground">Receipts</dt>
                      <dd className="tabular-nums">{money(goods)}</dd>
                      <dt className="text-muted-foreground">Charges</dt>
                      <dd className="tabular-nums">{money(extra)}</dd>
                      <dt className="text-muted-foreground">Invoice total</dt>
                      <dd className="font-medium tabular-nums">{money(round2(goods + extra))}</dd>
                      <dt className="text-muted-foreground">Variance from PO prices</dt>
                      <dd className="tabular-nums">{money(variance)}</dd>
                    </dl>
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
                    <ErrorNote message={error} />
                    <Button disabled={busy} onClick={() => submit(rows)}>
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
            Enter the supplier to list its receipts not yet invoiced.
          </p>
        </Section>
      )}
    </Page>
  );
}

/**
 * Says so when the supplier invoice number is already in RL One (case and spaces ignored):
 * allocating adds these lines to that invoice, and a charge it already has is refused.
 */
function ExistingInvoiceNote({
  supplierCode,
  invoiceNo,
}: {
  readonly supplierCode: string;
  readonly invoiceNo: string;
}) {
  const result = useAtomValue(purchaseInvoicesAtom({ supplierCode, search: invoiceNo }));
  if (!AsyncResult.isSuccess(result)) return null;
  const wanted = invoiceNo.trim().toLowerCase();
  const found = result.value.find((i) => i.invoiceNo.trim().toLowerCase() === wanted);
  if (!found) return null;
  return (
    <p
      role="status"
      className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
    >
      Invoice{" "}
      <Link
        to="/supplier-invoices/$id"
        params={{ id: String(found.id) }}
        className="font-medium underline"
      >
        {found.invoiceNo}
      </Link>{" "}
      from {supplierCode} is already entered ({money(found.total)}
      {found.status === "posted" ? ", posted" : ""}). Allocating adds these lines to it: check it
      has not been keyed in before.
    </p>
  );
}
