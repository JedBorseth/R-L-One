import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { customerColumn } from "@/components/account-column";
import { SupplierFilter } from "@/components/account-filter";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { PhoneNumber } from "@/components/app/phone";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { SupplierCell } from "@/components/purchasing/cells";
import type { EtaLine } from "@/components/purchasing/expected/dialogs";
import { etaText } from "@/components/purchasing/expected/model";
import { OrderBookTabs } from "@/components/purchasing/order-book-tabs";
import { useBoardRunsOn } from "@/components/purchasing/use-board-runs-on";
import { QueryView } from "@/components/query-view";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { addDays, date, daysBetween, formatDate, formatDue, qty } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { boolean, number, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { purchaseLineText, purchaseUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { expectedDeliveriesKey } from "@/rpc/expected-deliveries";
import { purchasingKey } from "@/rpc/purchasing";

const EtaDialog = openedLater(() =>
  import("@/components/purchasing/expected/dialogs").then((m) => m.EtaDialog),
);

/**
 * The PO chase list (OrderlineBOX PO Progress Chase List, `PCKe011`): purchase order lines
 * still to come that are overdue or expected within the next few days, latest first, so the
 * buyer knows whom to call. A line goes by the date the supplier last gave (its ETA), else its
 * due date, so one with a new date leaves the overdue ones until that day passes. Built on the
 * order book's lines; OrderlineBOX's chase tasks per line (`PCKe011a`) are not kept, since PO
 * progress tracking is not in use at RL.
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

/** A line as the ETA dialog names it. */
const etaLine = (l: PurchaseOrderBookLine, jobRunOn: string | null): EtaLine => ({
  poLineId: l.id,
  poNo: l.poNo,
  lineNo: l.lineNo,
  supplierCode: l.supplierCode,
  kind: "other",
  width16ths: null,
  length16ths: null,
  boardGrade: null,
  description: purchaseLineText(l),
  dueOn: l.dueOn,
  etaOn: l.etaOn,
  etaPart: l.etaPart,
  confirmed: l.etaConfirmed,
  jobRunOn,
});

function columns(
  today: string,
  onNewDate: ((line: PurchaseOrderBookLine) => void) | null,
): ReadonlyArray<Column<PurchaseOrderBookLine>> {
  return [
    {
      header: "Expected",
      cell: (l) => (
        <span className="grid">
          <span className="whitespace-nowrap">{etaText(l)}</span>
          {l.etaSet && (
            <span className="text-muted-foreground text-xs whitespace-nowrap">
              {l.etaConfirmed ? "Confirmed" : "Not confirmed"}
              {l.dueOn !== null && l.dueOn !== l.etaOn && ` · was ${date(l.dueOn)}`}
            </span>
          )}
        </span>
      ),
      sort: (l) => l.etaOn,
      csv: [
        { header: "Expected", value: (l) => l.etaOn },
        { header: "Due", value: (l) => l.dueOn },
        { header: "Supplier confirmed", value: (l) => (l.etaConfirmed ? "Yes" : "No") },
      ],
    },
    {
      header: "When",
      cell: (l) => {
        const late = l.etaOn !== null && daysBetween(today, l.etaOn) < 0;
        return (
          <span className={cn(late ? "text-critical-ink font-medium" : "text-muted-foreground")}>
            {l.etaOn ? formatDue(l.etaOn, today) : "—"}
          </span>
        );
      },
      csv: (l) => (l.etaOn ? formatDue(l.etaOn, today) : null),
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
      header: "Supplier",
      cell: (l) => <SupplierCell code={l.supplierCode} name={l.supplierName} />,
      sort: (l) => l.supplierName,
      csv: [
        { header: "Supplier code", value: (l) => l.supplierCode },
        { header: "Supplier", value: (l) => l.supplierName },
      ],
    },
    {
      header: "Phone",
      priority: 1,
      cell: (l) => (l.supplierPhone ? <PhoneNumber value={l.supplierPhone} /> : "—"),
      csv: (l) => l.supplierPhone,
    },
    {
      header: "Part",
      priority: 1,
      cell: (l) => <SheetPartLink part={l} />,
      sort: (l) => l.partNo,
    },
    {
      header: "Product",
      className: fillColumn,
      cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
      sort: purchaseLineText,
    },
    {
      header: "To come",
      cell: (l) => `${qty(l.outstandingQty)} ${purchaseUnit(l)}`,
      numeric: true,
      sort: (l) => l.outstandingQty,
      csv: [
        { header: "To come", value: (l) => l.outstandingQty },
        { header: "Unit", value: purchaseUnit },
      ],
    },
    { ...customerColumn, priority: 2 },
    {
      header: "Job",
      priority: 2,
      cell: (l) => (l.worksOrderNo === null ? "—" : <JobLink woNo={l.worksOrderNo} />),
      sort: (l) => l.worksOrderNo,
    },
    {
      header: "Acknowledged",
      priority: 1,
      cell: (l) => (l.acknowledgedAt ? formatDate(l.acknowledgedAt) : "No"),
      sort: (l) => l.acknowledgedAt,
    },
    ...(onNewDate === null
      ? []
      : [
          {
            header: "",
            cell: (l: PurchaseOrderBookLine) => (
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                aria-label={`New date for PO ${l.poNo}/${l.lineNo}`}
                onClick={() => onNewDate(l)}
              >
                New date
              </Button>
            ),
          },
        ]),
  ];
}

function ChaseListPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const today = useToday();
  const mayRedate = useAccess().canCall("setExpectedDeliveryEta");
  const [redating, setRedating] = useState<PurchaseOrderBookLine | null>(null);
  const redatedJobRuns = useBoardRunsOn(redating?.worksOrderNo ?? null);
  const days = search.days === 0 || search.days === 3 || search.days === 14 ? search.days : 7;
  // By the day each line is expected. Overdue is expected before today; "due in N days" takes
  // today and the N days after.
  const expectedTo = (days === 0 ? addDays(today, -1) : addDays(today, days)) as IsoDate;

  const atom = wholeListAtom(
    "pagePurchaseOrderLines",
    {
      outstandingOnly: true,
      expectedTo,
      sortBy: "expected",
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(search.unacknowledged ? { unacknowledgedOnly: true } : {}),
    },
    { reactivityKeys: [purchasingKey, expectedDeliveriesKey], rowKey: (line) => line.id },
  );

  return (
    <Page>
      <OrderBookTabs current="chase" />
      <PageHeader
        title="PO chase list"
        description="Purchase order lines still to come that are late or due soon, by the date the supplier last gave: who to chase, and for what."
      />
      <EtaDialog
        lines={redating === null ? [] : [etaLine(redating, redatedJobRuns)]}
        onClose={() => setRedating(null)}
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
            <SupplierFilter
              value={search.supplier}
              onChange={(supplier) => setSearch({ supplier })}
            />
            <CheckboxFilter
              label="Not acknowledged only"
              checked={search.unacknowledged === true}
              onChange={(checked) => setSearch({ unacknowledged: checked || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows, loadingMore) => {
              const late = rows.filter((l) => l.etaOn !== null && daysBetween(today, l.etaOn) < 0);
              return (
                <div className="space-y-3">
                  <p className="text-muted-foreground text-sm" data-testid="chase-totals">
                    {rows.length} {rows.length === 1 ? "line" : "lines"} · {late.length} overdue
                    {loadingMore && " so far, loading more…"}
                  </p>
                  <DataTable
                    rows={rows}
                    exportAs="chase-list"
                    columns={columns(today, mayRedate ? setRedating : null)}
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
