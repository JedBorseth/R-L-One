import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PurchaseInvoiceSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FilePlus2Icon } from "lucide-react";
import { useId, useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { ExportSupplierInvoicesButton } from "@/components/finance/supplier-invoice-export";
import { PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { SupplierCell } from "@/components/purchasing/cells";
import { SupplierInvoiceBatchBar } from "@/components/purchasing/supplier-invoice-batch";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, formatInteger, formatMoneyIn } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import {
  type PurchaseInvoicesFilter,
  purchaseInvoicesList,
  purchaseInvoiceTotalsAtom,
} from "@/rpc/supplier-invoices";

const invoicesSearch = searchParams({
  supplier: string,
  status: literal(["entered", "posted"] as const),
  q: string,
  from: string,
  to: string,
  due: string,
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
      </Link>
    ),
    sort: (i) => i.invoiceNo,
  },
  {
    header: "Supplier",
    cell: (i) => <SupplierCell code={i.supplierCode} name={i.supplierName} />,
    sort: (i) => i.supplierName,
  },
  { header: "Date", cell: (i) => date(i.invoiceDate), sort: (i) => i.invoiceDate },
  { header: "Due", cell: (i) => date(i.dueDate), sort: (i) => i.dueDate },
  {
    header: "Internal ref",
    priority: 2,
    cell: (i) => <OneLine text={i.internalRef} className="max-w-36" />,
    sort: (i) => i.internalRef,
  },
  {
    header: "POs",
    priority: 1,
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
    header: "Total",
    cell: (i) => formatMoneyIn(i.total, i.currencyCode),
    numeric: true,
    sort: (i) => i.total,
  },
  {
    header: "Variance",
    cell: (i) => (Math.abs(i.variance) >= 0.005 ? formatMoneyIn(i.variance, i.currencyCode) : ""),
    numeric: true,
    sort: (i) => i.variance,
  },
  { header: "Status", cell: (i) => <StatusBadge status={i.status} />, sort: (i) => i.status },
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
    status: search.status,
    search: search.q,
    invoicedFrom: search.from as IsoDate | undefined,
    invoicedTo: search.to as IsoDate | undefined,
    dueBy: search.due as IsoDate | undefined,
  };
  const list = purchaseInvoicesList(filter);

  return (
    <Page
      title="Supplier invoices"
      description="Suppliers' invoices matched to the goods received they bill. What is received and not yet matched is on the Unallocated purchase receipts report."
      actions={
        <>
          <ExportSupplierInvoicesButton filter={filter} />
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
            <DateFilter label="Due by" value={search.due} onChange={(due) => setSearch({ due })} />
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
            {totals.map((t) => formatMoneyIn(t.total, t.currencyCode)).join(" + ")}
          </span>
        </>
      )}
      {undated > 0 &&
        `. ${formatInteger(undated)} more ${undated === 1 ? "has" : "have"} no due date`}
      .
    </p>
  );
}
