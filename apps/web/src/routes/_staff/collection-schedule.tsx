import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  COLLECTION_STATUS_LABELS,
  CollectionStatus,
  type IsoDate,
  type PurchaseOrderBookLine,
  tripLabel,
} from "@rl-one/domain";
import { purchaseOrderTypes } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { customerColumn } from "@/components/account-column";
import { SupplierFilter } from "@/components/account-filter";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { OrderLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine, wrapsWithin } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { SupplierCell } from "@/components/purchasing/cells";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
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
import { downloadCsv, toCsv } from "@/lib/csv";
import { describeExit } from "@/lib/errors";
import { date, formatNumber, qty } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { purchaseLineText, purchaseUnit } from "@/lib/units";
import {
  collectionKeys,
  collectionTripListAtom,
  planCollectionsMutation,
  setCollectionStatusesMutation,
} from "@/rpc/collection-trips";
import { purchasingKey } from "@/rpc/purchasing";
import { tripListAtom, tripsKey } from "@/rpc/trips";

/**
 * The collection schedule (OrderlineBOX `PCKe019`, "Purchase Delivery Schedule"): purchase
 * order lines still to come in a due-date range, with the sales order line each is bought for,
 * its customer, due date and PO, and the pallets and area still to come. Each line has a
 * collection status (On order / Ready / Collected / Late) the schedule filters on and records
 * (`UpdateStatus`), and the collection trip it is planned on (PCKm031), or the delivery trip
 * collecting it at a collection stop among its drops (docs/transport.md, "Collection stops").
 */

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

const area = (ft2: number | null) => (ft2 === null ? "—" : `${formatNumber(Math.round(ft2))} ft²`);

/** Why a line's pallets are a dash: the figures they are worked out from are not on file. */
const NO_PALLETS =
  "No pallet quantity on the item, and no sheets per stack on the board's flute, to work it out from";

const baseColumns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
  { header: "Due", sort: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  {
    header: "PO line",
    sort: (l) => l.poNo + l.lineNo / 1000,
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
  },
  {
    header: "Supplier",
    sort: (l) => l.supplierName,
    cell: (l) => <SupplierCell code={l.supplierCode} name={l.supplierName} />,
  },
  { header: "Zone", priority: 3, sort: (l) => l.zoneCode, cell: (l) => l.zoneCode ?? "—" },
  // The sales order the line is bought for: its customer, number, due date and PO.
  { ...customerColumn, priority: 0 },
  {
    header: "Sales order",
    priority: 1,
    sort: (l) => l.linkedOrderNo,
    cell: (l) =>
      l.linkedOrderNo === null ? (
        "—"
      ) : (
        <OrderLink orderNo={l.linkedOrderNo}>
          {l.linkedOrderNo}
          {l.linkedOrderLineNo === null ? "" : `/${l.linkedOrderLineNo}`}
        </OrderLink>
      ),
  },
  {
    header: "Order due",
    priority: 3,
    sort: (l) => l.linkedDueOn,
    cell: (l) => date(l.linkedDueOn),
  },
  {
    header: "Customer PO",
    priority: 2,
    sort: (l) => l.customerPo,
    cell: (l) => (l.customerPo ? <span className={wrapsWithin}>{l.customerPo}</span> : "—"),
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
  {
    header: "Area",
    priority: 2,
    sort: (l) => l.areaFt2,
    cell: (l) => area(l.areaFt2),
    numeric: true,
  },
  {
    header: "Pallets",
    sort: (l) => l.pallets,
    cell: (l) => l.pallets ?? <span title={NO_PALLETS}>—</span>,
    numeric: true,
  },
];

/** The trip a line is on: a collection trip's page, or the day of a delivery trip stopping for it. */
function TripOfLine({ line: l }: { readonly line: PurchaseOrderBookLine }) {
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
const partCollected = (l: PurchaseOrderBookLine) => l.collectionTripCollected && l.toCollectQty > 0;

/** There only while a line is part collected (`partCollected`). */
const partCollectedColumn: Column<PurchaseOrderBookLine> = {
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

const csvOf = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  toCsv(
    [
      "Due",
      "PO",
      "Line",
      "Supplier",
      "Zone",
      "Sales order",
      "SO line",
      "Customer",
      "Customer name",
      "SO due",
      "Status",
      "Customer PO",
      "Part",
      "Description",
      "To come",
      "Unit",
      "Pallets",
      "Area ft2",
      "Collection status",
      "Trip",
      "Trip date",
      "Trip kind",
    ],
    rows.map((l) => [
      l.dueOn,
      l.poNo,
      l.lineNo,
      l.supplierCode,
      l.zoneCode,
      l.linkedOrderNo,
      l.linkedOrderLineNo,
      l.customerCode,
      l.customerName,
      l.linkedDueOn,
      l.status,
      l.customerPo,
      l.partNo,
      l.description,
      l.outstandingQty,
      purchaseUnit(l),
      l.pallets,
      l.areaFt2,
      COLLECTION_STATUS_LABELS[l.collectionStatus],
      l.collectionTripNo === null ? "" : tripLabel(l.collectionTripNo),
      l.collectionTripDate,
      l.collectionTripKind === "delivery"
        ? "Delivery trip"
        : l.collectionTripKind === "collection"
          ? "Collection trip"
          : "",
    ]),
  );

const byTrip = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  [...rows].sort(
    (a, b) =>
      (a.collectionTripDate ?? "9999").localeCompare(b.collectionTripDate ?? "9999") ||
      (a.collectionTripNo ?? Number.MAX_SAFE_INTEGER) -
        (b.collectionTripNo ?? Number.MAX_SAFE_INTEGER) ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.poNo - b.poNo ||
      a.lineNo - b.lineNo,
  );

const NO_ZONE = "￿";

/** By zone (lines with no zone last), then due date: the order trips are planned in. */
const byZone = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  [...rows].sort(
    (a, b) =>
      (a.zoneCode ?? NO_ZONE).localeCompare(b.zoneCode ?? NO_ZONE) ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.poNo - b.poNo ||
      a.lineNo - b.lineNo,
  );

/** A zone's heading: its lines, pallets and area. */
const zoneHeading = (rows: ReadonlyArray<PurchaseOrderBookLine>) => {
  const pallets = rows.reduce((n, l) => n + (l.pallets ?? 0), 0);
  const ft2 = rows.reduce((n, l) => n + (l.areaFt2 ?? 0), 0);
  return (
    <span>
      {rows[0]?.zoneCode ? `Zone ${rows[0].zoneCode}` : "No zone"}
      <span className="text-muted-foreground font-normal">
        {" "}
        · {rows.length} {rows.length === 1 ? "line" : "lines"} · {formatNumber(pallets)}{" "}
        {pallets === 1 ? "pallet" : "pallets"} · {area(ft2)}
      </span>
    </span>
  );
};

const byZoneGroup = {
  key: (l: PurchaseOrderBookLine) => l.zoneCode ?? "",
  label: zoneHeading,
};

const byCustomer = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  [...rows].sort(
    (a, b) =>
      (a.customerName ?? "￿").localeCompare(b.customerName ?? "￿") ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.poNo - b.poNo ||
      a.lineNo - b.lineNo,
  );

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
  const setStatuses = useAtomSet(setCollectionStatusesMutation, { mode: "promiseExit" });
  const plan = useAtomSet(planCollectionsMutation, { mode: "promiseExit" });
  const plannedTrips = AsyncResult.getOrElse(
    useAtomValue(collectionTripListAtom({ status: "planned" })),
    () => [],
  );
  // Planned delivery trips take lines too, at a collection stop among their drops.
  const plannedDeliveries = AsyncResult.getOrElse(
    useAtomValue(tripListAtom({ status: "planned" })),
    () => [],
  );
  const plannedNos = new Set([
    ...plannedTrips.map((t) => t.tripNo),
    ...plannedDeliveries.map((t) => t.tripNo),
  ]);

  const columns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
    ...baseColumns,
    {
      header: "Collection",
      sort: (l) => COLLECTION_STATUS_LABELS[l.collectionStatus],
      cell: (l) => {
        const value = pending[l.id] ?? l.collectionStatus;
        if (!canSetStatus) return COLLECTION_STATUS_LABELS[l.collectionStatus];
        return (
          <Select
            value={value}
            onValueChange={(next) =>
              setPending((p) => {
                const { [l.id]: _, ...rest } = p;
                return next === l.collectionStatus
                  ? rest
                  : { ...rest, [l.id]: next as CollectionStatus };
              })
            }
          >
            <SelectTrigger
              size="sm"
              className="w-28"
              aria-label={`Collection status for PO ${l.poNo}/${l.lineNo}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CollectionStatus.literals.map((s) => (
                <SelectItem key={s} value={s}>
                  {COLLECTION_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
            onValueChange={async (next) => {
              const exit = await plan({
                payload: {
                  tripNo: next === NO_TRIP ? null : Number(next),
                  poLineIds: [l.id],
                },
                reactivityKeys: [...collectionKeys, tripsKey],
              });
              if (Exit.isFailure(exit))
                toast.error(describeExit(exit) ?? "Could not plan the line");
            }}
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
              {plannedTrips.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Collection trips</SelectLabel>
                  {plannedTrips.map((t) => (
                    <SelectItem key={t.tripNo} value={String(t.tripNo)}>
                      {tripLabel(t.tripNo)} · {date(t.tripDate)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              {plannedDeliveries.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Delivery trips (collection stop)</SelectLabel>
                  {plannedDeliveries.map((t) => (
                    <SelectItem key={t.tripNo} value={String(t.tripNo)}>
                      {tripLabel(t.tripNo)} · {date(t.tripDate)} · {t.truckName}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
        );
      },
    },
    {
      header: "Trip date",
      priority: 2,
      sort: (l) => l.collectionTripDate,
      cell: (l) => date(l.collectionTripDate),
    },
  ];

  const updateStatuses = async () => {
    const changes = Object.entries(pending).map(([id, status]) => ({
      poLineId: Number(id),
      status,
    }));
    if (changes.length === 0) return;
    if (!window.confirm("Update amended statuses?")) return;
    const exit = await setStatuses({ payload: { changes }, reactivityKeys: collectionKeys });
    if (Exit.isSuccess(exit)) {
      setPending({});
      toast.success(`${changes.length} ${changes.length === 1 ? "status" : "statuses"} updated`);
    } else toast.error(describeExit(exit) ?? "Could not update the statuses");
  };

  const atom = wholeListAtom(
    "pagePurchaseOrderLines",
    {
      outstandingOnly: true,
      ...(shown.length > 0 ? { collectionStatuses: shown } : {}),
      ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
      ...(search.to ? { dueTo: search.to as IsoDate } : {}),
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(search.type ? { type: search.type } : {}),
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
            <DateFilter
              label="Due from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Due to" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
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
              <div key={status} className="flex items-center gap-1.5">
                <Checkbox
                  id={`show-${status}`}
                  checked={showing(status)}
                  onCheckedChange={(checked) => toggleShown(status, checked === true)}
                />
                <Label htmlFor={`show-${status}`} className="font-normal">
                  {COLLECTION_STATUS_LABELS[status]}
                </Label>
              </div>
            ))}
          </fieldset>
          <QueryView atom={atom}>
            {(rows, loadingMore) => {
              const sorted =
                search.sort === "customer"
                  ? byCustomer(rows)
                  : search.sort === "zone"
                    ? byZone(rows)
                    : search.sort === "trip"
                      ? byTrip(rows)
                      : rows;
              const amended = Object.keys(pending).length;
              const pallets = rows.reduce((n, l) => n + (l.pallets ?? 0), 0);
              const ft2 = rows.reduce((n, l) => n + (l.areaFt2 ?? 0), 0);
              const unknown = rows.filter((l) => l.pallets === null).length;
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-sm" data-testid="collection-totals">
                      {rows.length} {rows.length === 1 ? "line" : "lines"} · {formatNumber(pallets)}{" "}
                      {pallets === 1 ? "pallet" : "pallets"} · {area(ft2)}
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
                        onClick={() => downloadCsv("collection-schedule.csv", csvOf(sorted))}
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
