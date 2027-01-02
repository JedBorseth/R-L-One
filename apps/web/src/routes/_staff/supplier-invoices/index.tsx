import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PurchaseInvoiceSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalculatorIcon, FilePlus2Icon } from "lucide-react";
import { useId, useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { PostingTotalsView } from "@/components/finance/posting-totals";
import { ExportSupplierInvoicesButton } from "@/components/finance/supplier-invoice-export";
import { PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { SupplierCell } from "@/components/purchasing/cells";
import { RecordSupplierCreditAction } from "@/components/purchasing/supplier-credit";
import { SupplierInvoiceBatchBar } from "@/components/purchasing/supplier-invoice-batch";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, formatInteger, formatTotalIn } from "@/lib/format";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import {
  type PurchaseInvoicesFilter,
  purchaseInvoicesList,
  purchaseInvoiceTotalsAtom,
  supplierPostingTotalsAtom,
} from "@/rpc/supplier-invoices";

const invoicesSearch = searchParams({
  supplier: string,
  type: literal(["invoice", "credit_note"] as const),
  status: literal(["entered", "posted"] as const),
  q: string,
  from: day,
  to: day,
  due: day,
  changed: boolean,
});

export const Route = createFileRoute("/_staff/supplier-invoices/")({
  validateSearch: invoicesSearch,
  component: SupplierInvoicesPage,
});

const columns: ReadonlyArray<Column<PurchaseInvoiceSummary>> = [
  {
    header: "Invoice no.",
    cell: (i) => (
      <Link
        to="/supplier-invoices/$id"
        params={{ id: String(i.id) }}
        className="font-medium hover:underline"
      >
        {i.invoiceNo}
        {i.type === "credit_note" && (
          <span className="text-muted-foreground font-normal"> · credit note</span>
        )}
      </Link>
    ),
    sort: (i) => i.invoiceNo,
  },
  {
    header: "Supplier",
    cell: (i) => <SupplierCell code={i.supplierCode} name={i.supplierName} />,
    sort: (i) => i.supplierName,
  },
  {
    header: "Date",
    cell: (i) =>
      i.accountingDate === i.invoiceDate ? (
        date(i.invoiceDate)
      ) : (
        <span title="It came in after its own month was closed">
          {date(i.invoiceDate)}{" "}
          <span data-aside="note" className="text-muted-foreground text-xs">
            counted {date(i.accountingDate)}
          </span>
        </span>
      ),
    sort: (i) => i.invoiceDate,
  },
  { header: "Due", cell: (i) => date(i.dueDate), sort: (i) => i.dueDate },
  {
    header: "Internal ref",
    priority: "phone",
    cell: (i) => <OneLine text={i.internalRef} className="max-w-36" />,
    sort: (i) => i.internalRef,
  },
  {
    header: "POs",
    priority: "phone",
    cell: (i) => (
      <OneLine text={i.poNos.join(", ")}>
        <span className="space-x-1">
          {i.poNos.map((poNo) => (
            <PurchaseOrderLink key={poNo} poNo={poNo} />
          ))}
        </span>
      </OneLine>
    ),
  },
  {
    header: "Lines",
    priority: 3,
    cell: (i) => i.lineCount,
    numeric: true,
    sort: (i) => i.lineCount,
  },
  {
    header: "Before tax",
    priority: 2,
    cell: (i) => moneyIn(i.total, i),
    numeric: true,
    sort: (i) => i.total,
  },
  {
    header: "Tax",
    priority: 2,
    cell: (i) => moneyIn(i.tax, i),
    numeric: true,
    sort: (i) => i.tax,
  },
  {
    header: "Total",
    cell: (i) => moneyIn(i.payable, i),
    numeric: true,
    sort: (i) => i.payable,
  },
  {
    header: "Variance",
    cell: (i) => (Math.abs(i.variance) >= 0.005 ? moneyIn(i.variance, i) : ""),
    numeric: true,
    sort: (i) => i.variance,
  },
  {
    header: "Status",
    cell: (i) => (
      <span className="inline-flex items-center gap-2">
        <StatusBadge status={i.status} />
        {i.changedSinceExport && (
          <span className="text-warning-ink text-xs">Changed since export</span>
        )}
      </span>
    ),
    sort: (i) => i.status,
  },
];

/**
 * Supplier invoices matched to goods received (OrderlineBOX Allocate PO Invoice, `PCKt017`).
 * Accounting marks them posted once keyed; nothing is sent to accounting from here.
 */
function SupplierInvoicesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const supplierId = useId();
  const { canCall } = useAccess();
  const canAllocate = canCall("allocatePurchaseInvoice");
  const canPost = canCall("markPurchaseInvoicesPosted");
  const canCredit = canCall("recordSupplierCredit");
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const toggle = (ids: ReadonlyArray<number>, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const filter = {
    supplierCode: search.supplier,
    type: search.type,
    status: search.status,
    search: search.q,
    invoicedFrom: search.from as IsoDate | undefined,
    invoicedTo: search.to as IsoDate | undefined,
    dueBy: search.due as IsoDate | undefined,
    changedSinceExport: search.changed,
  };
  const list = purchaseInvoicesList(filter);

  return (
    <Page
      title="Supplier invoices"
      description="Suppliers' invoices matched to the goods received they bill. What is received and not invoiced, or invoiced and not received, is on the Unmatched receipts and supplier invoices report."
      actions={
        <>
          <ControlTotalsButton filter={filter} />
          <ExportSupplierInvoicesButton filter={filter} />
          {canCredit && <RecordSupplierCreditAction supplierCode={search.supplier} />}
          {canAllocate && (
            <Button asChild>
              <Link
                to="/supplier-invoices/new"
                search={search.supplier ? { supplier: search.supplier } : {}}
              >
                <FilePlus2Icon />
                Allocate invoice
              </Link>
            </Button>
          )}
        </>
      }
    >
      <Section title="Invoices">
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-64 gap-1.5">
              <Label htmlFor={supplierId}>Supplier</Label>
              <SupplierPicker
                id={supplierId}
                noneLabel="All suppliers"
                value={search.supplier ?? null}
                onChange={(code) => setSearch({ supplier: code ?? undefined })}
              />
            </div>
            <SearchFilter
              label="Invoice no."
              className="grid w-40 gap-1.5"
              value={search.q ?? ""}
              onChange={(v) => setSearch({ q: v.trim() || undefined })}
            />
            <SelectFilter
              label="Type"
              value={search.type}
              options={[
                ["invoice", "Invoices"],
                ["credit_note", "Credit notes"],
              ]}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={[
                ["entered", "Entered"],
                ["posted", "Posted"],
              ]}
              onChange={(status) => setSearch({ status })}
            />
            <DateFilter
              label="Dated from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Dated to" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
            <DateFilter label="Due by" value={search.due} onChange={(due) => setSearch({ due })} />
            <CheckboxFilter
              label="Changed since export"
              checked={search.changed ?? false}
              onChange={(changed) => setSearch({ changed: changed || undefined })}
            />
          </FilterBar>
          <InvoiceTotals filter={filter} />
          <PagedView query={list} noun="invoices">
            {(rows) => {
              const entered = rows.filter((i) => i.status === "entered");
              // Only what is on the list, and still to post: a filter or a colleague may have
              // taken a ticked one away.
              const ticked = entered.filter((i) => selected.has(i.id));
              return (
                <>
                  <DataTable
                    rows={rows}
                    columns={
                      canPost
                        ? [
                            {
                              header: (
                                <Checkbox
                                  aria-label="Select all supplier invoices not posted"
                                  disabled={entered.length === 0}
                                  checked={
                                    ticked.length > 0 &&
                                    (ticked.length === entered.length ? true : "indeterminate")
                                  }
                                  onCheckedChange={(on) =>
                                    toggle(
                                      entered.map((i) => i.id),
                                      on === true,
                                    )
                                  }
                                />
                              ),
                              cell: (i) =>
                                i.status === "entered" ? (
                                  <Checkbox
                                    aria-label={`Select supplier invoice ${i.invoiceNo}`}
                                    checked={selected.has(i.id)}
                                    onCheckedChange={(on) => toggle([i.id], on === true)}
                                  />
                                ) : null,
                              className: "w-9 pr-0",
                              keep: true,
                            },
                            ...columns,
                          ]
                        : columns
                    }
                    rowKey={(i) => i.id}
                    linkRows
                    empty="No supplier invoices match."
                  />
                  <SupplierInvoiceBatchBar
                    selected={ticked}
                    onDone={() => setSelected(new Set())}
                  />
                </>
              );
            }}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}

/** Counts and totals of the filtered invoices to check against QuickBooks once keyed. */
function ControlTotalsButton({ filter }: { readonly filter: PurchaseInvoicesFilter }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <CalculatorIcon />
        Control totals
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Control totals</DialogTitle>
            <DialogDescription>
              The supplier invoices the filters match, as Export CSV gives them. Check these against
              QuickBooks after keying them.
            </DialogDescription>
          </DialogHeader>
          <QueryView atom={supplierPostingTotalsAtom(filter)}>
            {(totals) => (
              <PostingTotalsView
                totals={totals}
                accountHeading="Expense account"
                documentLink={(e) => (
                  <Link
                    to="/supplier-invoices/$id"
                    params={{ id: String(e.id) }}
                    className="underline"
                  >
                    {e.documentNo}
                  </Link>
                )}
              />
            )}
          </QueryView>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What every invoice the filters match comes to, not only those loaded so far. */
function InvoiceTotals({ filter }: { readonly filter: PurchaseInvoicesFilter }) {
  const result = useAtomValue(purchaseInvoiceTotalsAtom(filter));
  if (!AsyncResult.isSuccess(result)) return null;
  const { totals, undated } = result.value;
  const count = totals.reduce((sum, t) => sum + t.count, 0);
  if (count === 0 && undated === 0) return null;
  return (
    <p className="text-muted-foreground text-sm" data-testid="supplier-invoice-totals">
      {formatInteger(count)} {count === 1 ? "invoice" : "invoices"}
      {filter.dueBy ? ` due by ${date(filter.dueBy)}` : ""}
      {count > 0 && (
        <>
          :{" "}
          <span className="text-foreground font-medium tabular-nums">
            {totals.map((t) => formatTotalIn(t.total, t.currencyCode, t.homeTotal)).join(" + ")}
          </span>
        </>
      )}
      {undated > 0 &&
        `. ${formatInteger(undated)} more ${undated === 1 ? "has" : "have"} no due date`}
      .
    </p>
  );
}
