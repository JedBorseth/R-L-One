import type { IsoDate, PurchaseInvoiceSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { FilePlus2Icon } from "lucide-react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, money } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { purchaseInvoicesAtom } from "@/rpc/supplier-invoices";

const LIMIT = 500;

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
  },
  {
    header: "Supplier",
    cell: (i) => (
      <span>
        <SupplierLink code={i.supplierCode} />{" "}
        <span className="text-muted-foreground">{i.supplierName}</span>
      </span>
    ),
  },
  { header: "Date", cell: (i) => date(i.invoiceDate) },
  { header: "Due", cell: (i) => date(i.dueDate) },
  { header: "Internal ref", cell: (i) => i.internalRef || "—" },
  {
    header: "POs",
    cell: (i) =>
      i.poNos.length === 0 ? (
        "—"
      ) : (
        <span className="space-x-1">
          {i.poNos.map((poNo) => (
            <PurchaseOrderLink key={poNo} poNo={poNo} />
          ))}
        </span>
      ),
  },
  { header: "Lines", cell: (i) => i.lineCount, numeric: true },
  { header: "Total", cell: (i) => `${money(i.total)} ${i.currencyCode}`, numeric: true },
  {
    header: "Variance",
    cell: (i) => (Math.abs(i.variance) >= 0.005 ? money(i.variance) : ""),
    numeric: true,
  },
  { header: "Status", cell: (i) => <StatusBadge status={i.status} /> },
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

  const atom = purchaseInvoicesAtom({
    supplierCode: search.supplier,
    status: search.status,
    search: search.q,
    invoicedFrom: search.from as IsoDate | undefined,
    invoicedTo: search.to as IsoDate | undefined,
  });

  return (
    <Page
      title="Supplier invoices"
      description="Suppliers' invoices matched to the goods received they bill. What is received and not yet matched is on the Unallocated purchase receipts report."
      actions={
        canAllocate ? (
          <Button asChild>
            <Link
              to="/supplier-invoices/new"
              search={search.supplier ? { supplier: search.supplier } : {}}
            >
              <FilePlus2Icon />
              Allocate invoice
            </Link>
          </Button>
        ) : null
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
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(i) => i.id}
                linkRows
                limit={LIMIT}
                empty="No supplier invoices match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
