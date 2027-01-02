import { businessDate, type ExpectedDelivery, poLineItemCode, supplierPoRef } from "@rl-one/domain";
import {
  CalendarClockIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { CustomerCell, SupplierCell } from "@/components/purchasing/cells";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { addDays, date, formatNumber } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { deliveryUnit } from "@/lib/units";
import {
  arrange,
  etaText,
  groupKey,
  groupTitle,
  lateText,
  type Sort,
  STATUS_TONES,
  statusLabel,
  totalsText,
  unloadText,
  whatText,
} from "./model";

const EtaHistoryDialog = openedLater(() => import("./dialogs").then((m) => m.EtaHistoryDialog));
const EtaDialog = openedLater(() => import("./dialogs").then((m) => m.EtaDialog));
const DetailsDialog = openedLater(() => import("./dialogs").then((m) => m.DetailsDialog));

/**
 * Expected deliveries as a table: one row per PO line still to come, under a heading per day
 * with late ones at the top. The office ticks lines to move them together, or clicks a line's
 * ETA to change it; everyone else sees the same table without the controls.
 */
export function DeliveriesList({
  rows,
  sort,
  canEdit,
}: {
  readonly rows: ReadonlyArray<ExpectedDelivery>;
  readonly sort: Sort;
  readonly canEdit: boolean;
}) {
  const today = useToday();
  const tomorrow = addDays(today, 1);
  const arranged = useMemo(() => arrange(rows, today, sort), [rows, today, sort]);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [moving, setMoving] = useState<ReadonlyArray<ExpectedDelivery>>([]);
  const [history, setHistory] = useState<ExpectedDelivery | null>(null);
  const [details, setDetails] = useState<ExpectedDelivery | null>(null);

  // Lines that have arrived since they were ticked drop out of the selection.
  const shownIds = new Set(rows.map((r) => r.poLineId));
  const picked = arranged.filter((r) => selected.has(r.poLineId));
  const toggle = (ids: ReadonlyArray<number>, on: boolean) =>
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => shownIds.has(id)));
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const columns: ReadonlyArray<Column<ExpectedDelivery>> = [
    ...(canEdit
      ? [
          {
            header: "",
            cell: (d: ExpectedDelivery) => (
              <Checkbox
                aria-label={`Select PO ${d.poNo}/${d.lineNo}`}
                checked={selected.has(d.poLineId)}
                onCheckedChange={(on) => toggle([d.poLineId], on === true)}
              />
            ),
          },
        ]
      : []),
    {
      header: "ETA",
      cell: (d) =>
        canEdit ? (
          <Button
            variant="link"
            className="h-auto p-0 font-medium"
            aria-label={`Change ETA of PO ${d.poNo}/${d.lineNo}, now ${etaText(d)}`}
            onClick={() => setMoving([d])}
          >
            {etaText(d)}
          </Button>
        ) : (
          <span className="font-medium">{etaText(d)}</span>
        ),
    },
    {
      header: "Status",
      cell: (d) => <StatusBadge tone={STATUS_TONES[d.status]}>{statusLabel(d.status)}</StatusBadge>,
    },
    {
      header: "Supplier",
      cell: (d) => <SupplierCell code={d.supplierCode} name={d.supplierName} />,
    },
    ...(rows.some((d) => d.ourPickup)
      ? [
          {
            header: "Pickup",
            priority: 1 as const,
            cell: (d: ExpectedDelivery) =>
              d.ourPickup ? <StatusBadge tone="brand">Our pickup</StatusBadge> : "",
          },
        ]
      : []),
    {
      header: "PO",
      cell: (d) => (
        <PurchaseOrderLink poNo={d.poNo}>
          {d.poNo}/{d.lineNo}
        </PurchaseOrderLink>
      ),
    },
    // As the load tag shows it (Trello card 120).
    ...(rows.some((d) => poLineItemCode(d) !== null)
      ? [
          {
            header: "Supplier's PO",
            priority: 2 as const,
            cell: (d: ExpectedDelivery) =>
              poLineItemCode(d) === null ? (
                "—"
              ) : (
                <span className="text-muted-foreground" data-whole="" title="As on the load tag">
                  {supplierPoRef(d.poNo, poLineItemCode(d))}
                </span>
              ),
          },
        ]
      : []),
    {
      // Board: the sheet's width × length in inches and the grade; else the line's description.
      header: "Size / grade or item",
      className: fillColumn,
      cell: (d) => (
        <OneLine fill text={d.description || d.partNo} className="min-w-40">
          {whatText(d) || d.partNo}
        </OneLine>
      ),
    },
    {
      header: "To come",
      numeric: true,
      cell: (d) => (
        <span>
          {formatNumber(d.outstandingQty)}{" "}
          <span className="text-muted-foreground text-xs">{deliveryUnit(d)}</span>
        </span>
      ),
    },
    {
      header: "Pallets",
      numeric: true,
      cell: (d) =>
        d.pallets === null ? (
          <span title="No pallet quantity on the item, and no sheets per stack on the board's flute, to work it out from">
            —
          </span>
        ) : (
          <span title={d.palletsSet ? "As entered" : "Estimated"}>
            {d.palletsSet ? d.pallets : `~${d.pallets}`}
          </span>
        ),
    },
    {
      header: "Customer",
      priority: 2,
      cell: (d) => <CustomerCell code={d.customerCode} name={d.customerName} />,
    },
    {
      header: "Job",
      cell: (d) =>
        d.worksOrderNo === null ? (
          "—"
        ) : (
          <span className="inline-flex items-center gap-1">
            <JobLink woNo={d.worksOrderNo} />
            {d.afterJobRun && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <TriangleAlertIcon
                    className="text-warning-ink size-4"
                    aria-label="Expected after the job is planned to run"
                  />
                </TooltipTrigger>
                <TooltipContent>Expected after the job is planned to run</TooltipContent>
              </Tooltip>
            )}
          </span>
        ),
    },
    {
      header: "Job runs",
      priority: 1,
      cell: (d) =>
        d.worksOrderNo === null ? (
          "—"
        ) : (
          <span className="text-muted-foreground">
            {d.jobRunOn ? date(d.jobRunOn) : "not planned"}
          </span>
        ),
    },
    {
      header: "Due",
      priority: 2,
      cell: (d) => (
        <span data-whole="">
          {date(d.dueOn)}
          {d.daysLate !== null && d.daysLate !== 0 && (
            <span
              className={
                d.daysLate > 0
                  ? "text-critical-ink ml-1 text-xs"
                  : "text-muted-foreground ml-1 text-xs"
              }
            >
              {lateText(d.daysLate)}
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Unload",
      priority: 2,
      cell: (d) =>
        unloadText(d) || (
          <span className="text-muted-foreground">
            {d.jobMachineCode ? `${d.jobMachineCode}?` : "—"}
          </span>
        ),
    },
    {
      header: "Last change",
      priority: 3,
      cell: (d) => (
        <OneLine
          className="text-muted-foreground max-w-56"
          text={
            d.changedAt === null
              ? null
              : `${d.lastNote ? `"${d.lastNote}" · ` : ""}${d.changedByName ?? "System"}, ${date(businessDate(d.changedAt))}`
          }
        />
      ),
    },
    {
      header: "",
      cell: (d) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for PO ${d.poNo}/${d.lineNo}`}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && (
              <DropdownMenuItem onSelect={() => setMoving([d])}>
                <CalendarClockIcon />
                Change ETA
              </DropdownMenuItem>
            )}
            {canEdit && (
              <DropdownMenuItem onSelect={() => setDetails(d)}>Unload and pallets</DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setHistory(d)}>
              <HistoryIcon />
              ETA history{d.changeCount > 0 ? ` (${d.changeCount})` : ""}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const allIds = arranged.map((r) => r.poLineId);
  const allPicked = picked.length > 0 && picked.length === arranged.length;

  return (
    <div className="space-y-3">
      {canEdit && arranged.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <div className="flex items-center gap-2">
            <Checkbox
              id="select-all-deliveries"
              checked={allPicked ? true : picked.length > 0 ? "indeterminate" : false}
              onCheckedChange={(on) => toggle(allIds, on === true)}
            />
            <label htmlFor="select-all-deliveries" className="text-sm">
              {picked.length > 0 ? `${picked.length} selected` : "Select all"}
            </label>
          </div>
          <Button size="sm" disabled={picked.length === 0} onClick={() => setMoving(picked)}>
            <CalendarClockIcon />
            Move selected{picked.length > 0 ? ` (${picked.length})` : ""}
          </Button>
          {picked.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          )}
        </div>
      )}
      <DataTable
        rows={arranged}
        columns={columns}
        rowKey={(d) => d.poLineId}
        printAll
        empty="Nothing is expected. Try other kinds or another supplier."
        rowProps={(d) => (d.status === "late" ? { className: "bg-critical-soft/40" } : {})}
        groupBy={{
          key: (d) => groupKey(d, today),
          label: (group) => {
            const first = group[0];
            const key = first ? groupKey(first, today) : "none";
            return (
              <span className="flex flex-wrap items-baseline gap-x-3">
                <span className={key === "late" ? "text-critical-ink" : undefined}>
                  {groupTitle(key, today, tomorrow)}
                </span>
                <span className="text-muted-foreground text-xs font-normal">
                  {totalsText(group)}
                </span>
              </span>
            );
          },
        }}
      />
      <EtaDialog
        lines={moving}
        onClose={() => setMoving([])}
        onSaved={() => setSelected(new Set())}
      />
      <EtaHistoryDialog line={history} onClose={() => setHistory(null)} />
      <DetailsDialog line={details} onClose={() => setDetails(null)} />
    </div>
  );
}
