import {
  COLLECTION_STATUS_LABELS,
  CollectionStatus,
  type IsoDate,
  type PurchaseOrderBookLine,
  tripLabel,
} from "@rl-one/domain";
import { purchaseOrderTypes } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { customerColumn } from "@/components/account-column";
import { SupplierFilter } from "@/components/account-filter";
import { Choice } from "@/components/choice";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { fillColumn, OneLine, oneLineRoom } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { SupplierCell } from "@/components/purchasing/cells";
import { DateRangeFilter } from "@/components/purchasing/date-range-filter";
import { poLineColumn, salesOrderColumn } from "@/components/purchasing/po-line-columns";
import { QueryView } from "@/components/query-view";
import { column, figures } from "@/components/setup/setup-parts";
import { StatusBadge } from "@/components/status-badge";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { date, formatNumber, qty } from "@/lib/format";
import { given } from "@/lib/given";
import { wholeListAtom } from "@/lib/paged-list";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { useToldSave } from "@/lib/toast-refusal";
import { purchaseLineText, purchaseUnit } from "@/lib/units";
import { useLoaded } from "@/lib/use-loaded";
import {
  collectionKeys,
  collectionTripListAtom,
  planCollectionsMutation,
  setCollectionStatusesMutation,
} from "@/rpc/collection-trips";
import { purchasingKey } from "@/rpc/purchasing";
import { tripListAtom, tripsKey } from "@/rpc/trips";

/**
 * The collection schedule (OrderlineBOX `PCKe019`, "Purchase Delivery Schedule"): purchase order
 * lines still to come in a due-date range, what each is bought for, its collection status
 * (`UpdateStatus`), and the collection trip it is planned on (PCKm031), or the delivery trip
 * collecting it at a stop among its drops (docs/transport.md, "Collection stops").
 */

type Line = PurchaseOrderBookLine;

const scheduleSearch = searchParams({
  from: day,
  to: day,
  supplier: string,
  type: literal(purchaseOrderTypes),
  /** Due date is the default order. */
  sort: literal(["customer", "zone", "trip"] as const),
  /** Collection statuses to show, comma separated; every status when unset. */
  show: string,
});

const NO_TRIP = "__none";

export const Route = createFileRoute("/_staff/collection-schedule")({
  validateSearch: scheduleSearch,
  component: CollectionSchedulePage,
});

const area = (ft2: number) => `${formatNumber(Math.round(ft2))} ft²`;

/** Why a line's pallets are a dash: the figures they are worked out from are not on file. */
const NO_PALLETS =
  "No pallet quantity on the item, and no sheets per stack on the board's flute, to work it out from";

const baseColumns: ReadonlyArray<Column<Line>> = [
  column("Due", (l) => l.dueOn, date),
  { ...poLineColumn, header: "PO line", sort: (l) => l.poNo + l.lineNo / 1000 },
  {
    header: "Supplier",
    sort: (l) => l.supplierName,
    cell: (l) => <SupplierCell code={l.supplierCode} name={l.supplierName} />,
  },
  column(
    "Zone",
    (l) => l.zoneCode,
    (zone) => zone ?? "—",
    { priority: 3 },
  ),
  // The sales order the line is bought for: its customer, number, due date and PO.
  { ...customerColumn, priority: 0 },
  { ...salesOrderColumn, priority: 1 },
  column("Order due", (l) => l.linkedDueOn, date, { priority: 3 }),
  {
    header: "Customer PO",
    priority: 2,
    sort: (l) => l.customerPo,
    cell: (l) => (l.customerPo ? <span className={oneLineRoom}>{l.customerPo}</span> : "—"),
  },
  {
    header: "PO status",
    priority: 1,
    sort: (l) => l.status,
    cell: (l) => <StatusBadge kind="purchaseOrderLine" status={l.status} />,
  },
  {
    header: "Part",
    priority: 1,
    sort: (l) => l.partNo,
    cell: (l) => <SheetPartLink part={l} />,
  },
  {
    header: "Description",
    className: fillColumn,
    sort: (l) => l.description,
    cell: (l) => <OneLine fill text={purchaseLineText(l)} className="text-muted-foreground" />,
  },
  {
    header: "To come",
    sort: (l) => l.outstandingQty,
    cell: (l) => `${qty(l.outstandingQty)} ${purchaseUnit(l)}`,
    numeric: true,
  },
  figures("Area", (l) => l.areaFt2, area, { priority: 2 }),
  {
    header: "Pallets",
    sort: (l) => l.pallets,
    cell: (l) => l.pallets ?? <span title={NO_PALLETS}>—</span>,
    numeric: true,
  },
];

/** The trip a line is on: a collection trip's page, or the day of a delivery trip stopping for it. */
function TripOfLine({ line: l }: { readonly line: Line }) {
  if (l.collectionTripNo === null) return "—";
  return l.collectionTripKind === "delivery" ? (
    <Link
      to="/trips"
      search={l.collectionTripDate ? { date: l.collectionTripDate } : {}}
      className="hover:underline"
      title="A collection stop on this delivery trip"
    >
      <span className="font-mono">{tripLabel(l.collectionTripNo)}</span> (delivery)
    </Link>
  ) : (
    <Link
      to="/trips/collections/$tripNo"
      params={{ tripNo: String(l.collectionTripNo) }}
      className="font-mono hover:underline"
    >
      {tripLabel(l.collectionTripNo)}
    </Link>
  );
}

/** A trip collected part of the line and left the rest, to plan on another. */
const partCollected = (l: Line) => l.collectionTripCollected && l.toCollectQty > 0;

/** There only while a line is part collected (`partCollected`). */
const partCollectedColumn: Column<Line> = {
  header: "Part collected",
  cell: (l) =>
    partCollected(l) ? (
      <span>
        <TripOfLine line={l} /> collected part; {qty(l.toCollectQty)} left
      </span>
    ) : (
      "—"
    ),
};

const TRIP_KINDS = { delivery: "Delivery trip", collection: "Collection trip" };

const csvColumns: ReadonlyArray<CsvColumn<Line>> = [
  { header: "Due", value: (l) => l.dueOn },
  { header: "PO", value: (l) => l.poNo },
  { header: "Line", value: (l) => l.lineNo },
  { header: "Supplier", value: (l) => l.supplierCode },
  { header: "Zone", value: (l) => l.zoneCode },
  { header: "Sales order", value: (l) => l.linkedOrderNo },
  { header: "SO line", value: (l) => l.linkedOrderLineNo },
  { header: "Customer", value: (l) => l.customerCode },
  { header: "Customer name", value: (l) => l.customerName },
  { header: "SO due", value: (l) => l.linkedDueOn },
  { header: "Status", value: (l) => l.status },
  { header: "Customer PO", value: (l) => l.customerPo },
  { header: "Part", value: (l) => l.partNo },
  { header: "Description", value: (l) => l.description },
  { header: "To come", value: (l) => l.outstandingQty },
  { header: "Unit", value: purchaseUnit },
  { header: "Pallets", value: (l) => l.pallets },
  { header: "Area ft2", value: (l) => l.areaFt2 },
  { header: "Collection status", value: (l) => COLLECTION_STATUS_LABELS[l.collectionStatus] },
  {
    header: "Trip",
    value: (l) => (l.collectionTripNo === null ? "" : tripLabel(l.collectionTripNo)),
  },
  { header: "Trip date", value: (l) => l.collectionTripDate },
  { header: "Trip kind", value: (l) => l.collectionTripKind && TRIP_KINDS[l.collectionTripKind] },
];

type Order = (a: Line, b: Line) => number;
const NO_DAY = "9999";
const NO_NAME = "\uffff";

const byDue: Order = (a, b) =>
  (a.dueOn ?? NO_DAY).localeCompare(b.dueOn ?? NO_DAY) || a.poNo - b.poNo || a.lineNo - b.lineNo;

/** What each choice of order goes by before the due date, lines without one last. */
const orders: Readonly<Record<"customer" | "zone" | "trip", Order>> = {
  customer: (a, b) => (a.customerName ?? NO_NAME).localeCompare(b.customerName ?? NO_NAME),
  zone: (a, b) => (a.zoneCode ?? NO_NAME).localeCompare(b.zoneCode ?? NO_NAME),
  trip: (a, b) =>
    (a.collectionTripDate ?? NO_DAY).localeCompare(b.collectionTripDate ?? NO_DAY) ||
    (a.collectionTripNo ?? Number.MAX_SAFE_INTEGER) -
      (b.collectionTripNo ?? Number.MAX_SAFE_INTEGER),
};

/** "3 lines · 12 pallets · 4,500 ft²". */
const totalsOf = (rows: ReadonlyArray<Line>) => {
  const pallets = rows.reduce((n, l) => n + (l.pallets ?? 0), 0);
  const ft2 = rows.reduce((n, l) => n + (l.areaFt2 ?? 0), 0);
  return `${rows.length} ${rows.length === 1 ? "line" : "lines"} · ${formatNumber(pallets)} ${pallets === 1 ? "pallet" : "pallets"} · ${area(ft2)}`;
};

const byZoneGroup = {
  key: (l: Line) => l.zoneCode ?? "",
  label: (rows: ReadonlyArray<Line>) => (
    <span>
      {rows[0]?.zoneCode ? `Zone ${rows[0].zoneCode}` : "No zone"}
      <span className="text-muted-foreground font-normal"> · {totalsOf(rows)}</span>
    </span>
  ),
};

/** Planned trips to choose from, under what kind they are. */
function TripGroup<T extends { readonly tripNo: number; readonly tripDate: string }>({
  label,
  trips,
  more,
}: {
  readonly label: string;
  readonly trips: ReadonlyArray<T>;
  readonly more: (trip: T) => string;
}) {
  if (trips.length === 0) return null;
  return (
    <SelectGroup>
      <SelectLabel>{label}</SelectLabel>
      {trips.map((t) => (
        <SelectItem key={t.tripNo} value={String(t.tripNo)}>
          {tripLabel(t.tripNo)} · {date(t.tripDate)}
          {more(t)}
        </SelectItem>
      ))}
    </SelectGroup>
  );
}

function CollectionSchedulePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const { canCall } = useAccess();
  const canSetStatus = canCall("setCollectionStatuses");
  const canPlan = canCall("planCollections");
  const shown = (search.show ?? "")
    .split(",")
    .filter((s): s is CollectionStatus =>
      (CollectionStatus.literals as ReadonlyArray<string>).includes(s),
    );
  const showing = (status: CollectionStatus) => shown.length === 0 || shown.includes(status);
  const toggleShown = (status: CollectionStatus, on: boolean) => {
    const next = CollectionStatus.literals.filter((s) => (s === status ? on : showing(s)));
    // At least one status stays shown.
    if (next.length === 0) return;
    setSearch({
      show: next.length === CollectionStatus.literals.length ? undefined : next.join(","),
    });
  };
  const [pending, setPending] = useState<Readonly<Record<number, CollectionStatus>>>({});
  const setStatuses = useToldSave(setCollectionStatusesMutation, collectionKeys);
  const plan = useToldSave(planCollectionsMutation, [...collectionKeys, tripsKey]);
  const plannedTrips = useLoaded(collectionTripListAtom({ status: "planned" })) ?? [];
  // Planned delivery trips take lines too, at a collection stop among their drops.
  const plannedDeliveries = useLoaded(tripListAtom({ status: "planned" })) ?? [];
  const plannedNos = new Set([...plannedTrips, ...plannedDeliveries].map((t) => t.tripNo));

  const columns: ReadonlyArray<Column<Line>> = [
    ...baseColumns,
    {
      header: "Collection",
      sort: (l) => COLLECTION_STATUS_LABELS[l.collectionStatus],
      cell: (l) => {
        const value = pending[l.id] ?? l.collectionStatus;
        if (!canSetStatus) return COLLECTION_STATUS_LABELS[l.collectionStatus];
        return (
          <Choice
            value={value}
            onChange={(next) =>
              setPending((p) => {
                const { [l.id]: _, ...rest } = p;
                return next === l.collectionStatus
                  ? rest
                  : { ...rest, [l.id]: next as CollectionStatus };
              })
            }
            options={CollectionStatus.literals.map((s) => [s, COLLECTION_STATUS_LABELS[s]])}
            size="sm"
            className="w-28"
            aria-label={`Collection status for PO ${l.poNo}/${l.lineNo}`}
          />
        );
      },
    },
    {
      header: "Trip",
      sort: (l) => l.collectionTripNo,
      cell: (l) => {
        const onTrip = <TripOfLine line={l} />;
        const rest = partCollected(l);
        const free = l.collectionTripNo === null || rest;
        const planned = free || plannedNos.has(l.collectionTripNo!);
        if (!canPlan || !planned || (plannedNos.size === 0 && free)) return onTrip;
        return (
          <Select
            value={free ? NO_TRIP : String(l.collectionTripNo)}
            onValueChange={(next) =>
              void plan({ tripNo: next === NO_TRIP ? null : Number(next), poLineIds: [l.id] })
            }
          >
            <SelectTrigger
              size="sm"
              className="w-32"
              aria-label={`Collection trip for PO ${l.poNo}/${l.lineNo}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TRIP}>
                {rest ? "Rest not on a trip" : "Not on a trip"}
              </SelectItem>
              <TripGroup label="Collection trips" trips={plannedTrips} more={() => ""} />
              <TripGroup
                label="Delivery trips (collection stop)"
                trips={plannedDeliveries}
                more={(t) => ` · ${t.truckName}`}
              />
            </SelectContent>
          </Select>
        );
      },
    },
    column("Trip date", (l) => l.collectionTripDate, date, { priority: 2 }),
  ];

  const updateStatuses = async () => {
    const changes = Object.entries(pending).map(([id, status]) => ({
      poLineId: Number(id),
      status,
    }));
    if (changes.length === 0) return;
    if (!window.confirm("Update amended statuses?")) return;
    if (!(await setStatuses({ changes }))) return;
    setPending({});
    toast.success(`${changes.length} ${changes.length === 1 ? "status" : "statuses"} updated`);
  };

  const atom = wholeListAtom(
    "pagePurchaseOrderLines",
    {
      outstandingOnly: true,
      ...given({
        collectionStatuses: shown.length > 0 ? shown : undefined,
        dueFrom: (search.from as IsoDate | undefined) || undefined,
        dueTo: (search.to as IsoDate | undefined) || undefined,
        supplierCode: search.supplier || undefined,
        type: search.type,
      }),
    },
    { reactivityKeys: [purchasingKey], rowKey: (line) => line.id },
  );

  return (
    <Page
      title="Collection schedule"
      description="Purchase order lines still to come in, by the day they are due: the sales order each is for, and the pallets and area to make room for."
    >
      <Section title="Lines due">
        <div className="space-y-4">
          <FilterBar>
            <DateRangeFilter label="Due" from={search.from} to={search.to} onChange={setSearch} />
            <SupplierFilter
              value={search.supplier}
              onChange={(supplier) => setSearch({ supplier })}
            />
            <SelectFilter
              label="PO type"
              value={search.type}
              options={purchaseOrderTypes}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Sort by"
              value={search.sort}
              options={[
                ["customer", "Customer"],
                ["zone", "Zone"],
                ["trip", "Trip"],
              ]}
              allLabel="Due date"
              onChange={(sort) => setSearch({ sort })}
            />
          </FilterBar>
          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="sr-only">Show lines with collection status</legend>
            <span className="text-muted-foreground text-sm">Show</span>
            {CollectionStatus.literals.map((status) => (
              <TickBox
                key={status}
                className="gap-1.5"
                label={COLLECTION_STATUS_LABELS[status]}
                checked={showing(status)}
                onChange={(on) => toggleShown(status, on)}
              />
            ))}
          </fieldset>
          <QueryView atom={atom}>
            {(rows, loadingMore) => {
              const first = search.sort && orders[search.sort];
              const sorted = first ? [...rows].sort((a, b) => first(a, b) || byDue(a, b)) : rows;
              const amended = Object.keys(pending).length;
              const unknown = rows.filter((l) => l.pallets === null).length;
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-sm" data-testid="collection-totals">
                      {totalsOf(rows)}
                      {loadingMore && " so far, loading more…"}
                      {unknown > 0 && (
                        <span className="block text-xs">
                          Pallets not known for {unknown} {unknown === 1 ? "line" : "lines"} (—):
                          the item has no pallet quantity, and for board its flute has no sheets per
                          stack.
                        </span>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {canSetStatus && (
                        <Button
                          size="sm"
                          disabled={amended === 0}
                          onClick={() => void updateStatuses()}
                        >
                          Update statuses{amended > 0 ? ` (${amended})` : ""}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={rows.length === 0 || loadingMore}
                        onClick={() =>
                          downloadCsv("collection-schedule.csv", csvOf(csvColumns, sorted))
                        }
                      >
                        <DownloadIcon />
                        Download CSV
                      </Button>
                    </div>
                  </div>
                  <DataTable
                    rows={sorted}
                    columns={rows.some(partCollected) ? [...columns, partCollectedColumn] : columns}
                    rowKey={(l) => l.id}
                    rowProps={(l) => postCodeRowProps(l.postcodeColour)}
                    {...(search.sort === "zone" ? { groupBy: byZoneGroup } : {})}
                    empty="Nothing is due in from suppliers in this range."
                  />
                </div>
              );
            }}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
