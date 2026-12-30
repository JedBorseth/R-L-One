import type { IsoDate, PurchaseInvoiceSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FilePlus2Icon } from "lucide-react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { ExportSupplierInvoicesButton } from "@/components/finance/supplier-invoice-export";
import { PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { SupplierCell } from "@/components/purchasing/cells";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, money } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { purchaseInvoicesList } from "@/rpc/supplier-invoices";

const invoicesSearch = searchParams({
  supplier: string,
  status: literal(["entered", "posted"] as const),
  q: string,
  from: string,
  to: string,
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
    cell: (i) => `${money(i.total)} ${i.currencyCode}`,
    numeric: true,
    sort: (i) => i.total,
  },
  {
    header: "Variance",
    cell: (i) => (Math.abs(i.variance) >= 0.005 ? money(i.variance) : ""),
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
  const canAllocate = useAccess().canCall("allocatePurchaseInvoice");

  const filter = {
    supplierCode: search.supplier,
    status: search.status,
    search: search.q,
    invoicedFrom: search.from as IsoDate | undefined,
    invoicedTo: search.to as IsoDate | undefined,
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
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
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
          </FilterBar>
          <PagedView query={list} noun="invoices">
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(i) => i.id}
                linkRows
                empty="No supplier invoices match."
              />
            )}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
