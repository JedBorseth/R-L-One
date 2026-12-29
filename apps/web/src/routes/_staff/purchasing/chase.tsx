import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { OrderBookTabs } from "@/components/purchasing/order-book-tabs";
import { QueryView } from "@/components/query-view";
import { addDays, date, daysBetween, formatDate, formatDue, qty, todayIso } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { boolean, number, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { purchasingKey } from "@/rpc/purchasing";

/**
 * The PO chase list (OrderlineBOX PO Progress Chase List, `PCKe011`): purchase order lines
 * still to come that are overdue or due within the next few days, latest first, so the buyer
 * knows whom to call. Built on the order book's lines; OrderlineBOX's chase tasks per line
 * (`PCKe011a`) are not kept, since PO progress tracking is not in use at RL.
 */

type Window = "0" | "3" | "14";

const chaseSearch = searchParams({
  /** Days ahead to include besides what is overdue: 0, 3 or 14; default 7. */
  days: number,
  supplier: string,
  unacknowledged: boolean,
});

export const Route = createFileRoute("/_staff/purchasing/chase")({
  validateSearch: chaseSearch,
  component: ChaseListPage,
});

const windowLabels: ReadonlyArray<readonly [Window, string]> = [
  ["0", "Overdue only"],
  ["3", "Due in 3 days"],
  ["14", "Due in 14 days"],
];

function columns(today: string): ReadonlyArray<Column<PurchaseOrderBookLine>> {
  return [
    { header: "Due", cell: (l) => date(l.dueOn) },
    {
      header: "When",
      cell: (l) => {
        const late = l.dueOn !== null && daysBetween(today, l.dueOn) < 0;
        return (
          <span className={cn(late ? "text-critical-ink font-medium" : "text-muted-foreground")}>
            {l.dueOn ? formatDue(l.dueOn, today) : "—"}
          </span>
        );
      },
    },
    {
      header: "PO / line",
      cell: (l) => (
        <PurchaseOrderLink poNo={l.poNo}>
          {l.poNo}/{l.lineNo}
        </PurchaseOrderLink>
      ),
    },
    {
      header: "Supplier",
      wrap: true,
      cell: (l) => (
        <span>
          <SupplierLink code={l.supplierCode} />{" "}
          <span className="text-muted-foreground">{l.supplierName}</span>
        </span>
      ),
    },
    {
      header: "Product",
      cell: (l) => (
        <span>
          {l.partNo ? <span className="font-mono text-[0.93em]">{l.partNo} </span> : null}
          <span className="text-muted-foreground">{l.description}</span>
        </span>
      ),
      className: "max-w-xs truncate",
    },
    { header: "To come", cell: (l) => `${qty(l.outstandingQty)} ${l.unitCode}`, numeric: true },
    {
      header: "For",
      priority: 2,
      cell: (l) =>
        l.customerCode ? (
          <span>
            <CustomerLink code={l.customerCode} />
            {l.worksOrderNo !== null && (
              <span className="text-muted-foreground"> · job {l.worksOrderNo}</span>
            )}
          </span>
        ) : (
          "—"
        ),
    },
    {
      header: "Acknowledged",
      priority: 1,
      cell: (l) => (l.acknowledgedAt ? formatDate(l.acknowledgedAt) : "No"),
    },
  ];
}

function ChaseListPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const today = todayIso();
  const days = search.days === 0 || search.days === 3 || search.days === 14 ? search.days : 7;
  // Overdue is due before today; "due in N days" takes today and the N days after.
  const dueTo = (days === 0 ? addDays(today, -1) : addDays(today, days)) as IsoDate;

  const atom = wholeListAtom(
    "pagePurchaseOrderLines",
    {
      outstandingOnly: true,
      dueTo,
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(search.unacknowledged ? { unacknowledgedOnly: true } : {}),
    },
    { reactivityKeys: [purchasingKey], rowKey: (line) => line.id },
  );

  return (
    <Page>
      <OrderBookTabs current="chase" />
      <PageHeader
        title="PO chase list"
        description="Purchase order lines still to come that are late or due soon: who to chase, and for what."
      />
      <Panel title="Lines to chase">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Take"
              value={days === 7 ? undefined : (String(days) as Window)}
              options={windowLabels}
              allLabel="Due in 7 days"
              onChange={(next) =>
                setSearch({ days: next === undefined ? undefined : Number(next) })
              }
            />
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <CheckboxFilter
              label="Not acknowledged only"
              checked={search.unacknowledged === true}
              onChange={(checked) => setSearch({ unacknowledged: checked || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows, loadingMore) => {
              const late = rows.filter((l) => l.dueOn !== null && daysBetween(today, l.dueOn) < 0);
              return (
                <div className="space-y-3">
                  <p className="text-muted-foreground text-sm" data-testid="chase-totals">
                    {rows.length} {rows.length === 1 ? "line" : "lines"} · {late.length} overdue
                    {loadingMore && " so far, loading more…"}
                  </p>
                  <DataTable
                    rows={rows}
                    columns={columns(today)}
                    rowKey={(l) => l.id}
                    empty="Nothing to chase: every line still to come is due later."
                  />
                </div>
              );
            }}
          </QueryView>
        </div>
      </Panel>
    </Page>
  );
}
