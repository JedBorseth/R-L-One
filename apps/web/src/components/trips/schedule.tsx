import { type ScheduleRow, TRIP_STATUS_LABELS, type Trip, tripLabel } from "@rl-one/domain";
import { ArrowUpRightIcon } from "lucide-react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { RowCommentsButton } from "@/components/comments/comments-button";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { CustomerLink, ItemLink, JobLink, OrderLink, TripLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { NameCell } from "@/components/purchasing/cells";
import type { ReportColumn } from "@/components/report/report";
import { StarButton } from "@/components/watching/stars";
import { formatDate, qty, todayIso } from "@/lib/format";
import { useToldSave } from "@/lib/toast-refusal";
import { planOrderLinesMutation, tripsKey } from "@/rpc/trips";

const BOARD_FLAGS: Partial<Record<NonNullable<ScheduleRow["board"]>, string>> = {
  to_order: "Board to order",
  ordered: "Board on order",
  late: "Board late",
};
/** Why the job's board isn't in yet; null when it is, or none is needed. */
export const materialFlag = (row: ScheduleRow): string | null =>
  (row.board && BOARD_FLAGS[row.board]) ?? null;

/** Where the job is: its last machine, "Done" when complete, "Not started" before. */
const whereText = (row: ScheduleRow): string => {
  if (row.worksOrderNo === null) return row.covered ? "Stock" : "No job";
  if (row.jobStatus === "complete") return "Done";
  return row.lastMachine ?? "Not started";
};

export const orderText = (row: ScheduleRow) =>
  `${row.orderNo}/${row.lineNo}${row.callOffSeq === null ? "" : ` #${row.callOffSeq}`}`;

const tripText = (row: ScheduleRow) =>
  row.tripNo === null
    ? ""
    : `${tripLabel(row.tripNo)}${row.tripDate ? ` ${formatDate(row.tripDate)}` : ""}`;

const NOT_PLANNED = "none";

/** Plans the row's order line onto a planned trip, or off it. */
function TripPicker({
  row,
  trips,
}: {
  readonly row: ScheduleRow;
  /** Planned trips it can go on. */
  readonly trips: ReadonlyArray<Trip>;
}) {
  if (row.tripNo !== null && row.tripStatus !== "planned")
    return (
      <span>
        <TripCell row={row} /> · {TRIP_STATUS_LABELS[row.tripStatus!]}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <TripSelect row={row} trips={trips} />
      {row.tripNo !== null && (
        // The picker already says which trip: an icon leaves the table room at 1280 px.
        <TripLink tripNo={row.tripNo} tripDate={row.tripDate}>
          <span title={`Open ${tripLabel(row.tripNo)}`}>
            <ArrowUpRightIcon aria-hidden="true" className="size-4" />
            <span className="sr-only">Open {tripLabel(row.tripNo)}</span>
          </span>
        </TripLink>
      )}
    </span>
  );
}

/** The row's trip as a link to its day on the trips board, with its date. */
function TripCell({ row }: { readonly row: ScheduleRow }) {
  if (row.tripNo === null) return null;
  return (
    <>
      <TripLink tripNo={row.tripNo} tripDate={row.tripDate} />
      {row.tripDate && ` ${formatDate(row.tripDate)}`}
    </>
  );
}

/** Where the job is, linked to the job when there is one. */
function WhereCell({ row }: { readonly row: ScheduleRow }) {
  if (row.worksOrderNo === null) return whereText(row);
  return (
    <span className="whitespace-nowrap">
      <JobLink woNo={row.worksOrderNo} /> · {whereText(row)}
    </span>
  );
}

function TripSelect({
  row,
  trips,
}: {
  readonly row: ScheduleRow;
  readonly trips: ReadonlyArray<Trip>;
}) {
  const plan = useToldSave(planOrderLinesMutation, [tripsKey]);
  return (
    <Choice
      value={row.tripNo === null ? NOT_PLANNED : String(row.tripNo)}
      onChange={async (value) => {
        const tripNo = value === NOT_PLANNED ? null : Number(value);
        if (await plan({ tripNo, salesOrderLineIds: [row.salesOrderLineId] }))
          toast.success(
            `Order ${orderText(row)} ${tripNo === null ? "taken off its trip" : `on ${tripLabel(tripNo)}`}`,
          );
      }}
      options={[
        [NOT_PLANNED, "Not planned"],
        row.tripNo !== null &&
          !trips.some((t) => t.tripNo === row.tripNo) && [String(row.tripNo), tripText(row)],
        ...trips.map(
          (t) =>
            [
              String(t.tripNo),
              <>
                {tripLabel(t.tripNo)} · {formatDate(t.tripDate)} · {t.truckName}
              </>,
            ] as const,
        ),
      ]}
      size="sm"
      className="h-8 w-32 in-data-fit-tight:w-30"
      aria-label={`Trip for order ${orderText(row)}`}
    />
  );
}

const deliverToText = (r: ScheduleRow) => [r.deliverToName, r.city].filter(Boolean).join(", ");

/**
 * The schedule's columns. `trips` are those a row can go on, `comments` gives each order's comment
 * count, and `ship` adds the Ship buttons (on screen only, inside a `ShipProvider`).
 */
export const scheduleColumns = (
  trips: ReadonlyArray<Trip> | null,
  comments: ((orderNo: number) => number) | null = null,
  ship = false,
): ReadonlyArray<ReportColumn<ScheduleRow>> => [
  {
    header: "Due",
    value: (r) => r.dueOn,
    cell: (r) =>
      r.dueOn < todayIso() ? (
        <span className="text-critical-ink font-medium">
          <span data-whole="">{formatDate(r.dueOn)}</span>{" "}
          <span data-aside="note" className="text-xs">
            Overdue
          </span>
        </span>
      ) : (
        formatDate(r.dueOn)
      ),
  },
  {
    header: "Order",
    value: orderText,
    cell: (r) => (
      <span className="flex items-center whitespace-nowrap">
        {comments && <StarButton row={{ orderNo: r.orderNo }} name={`order ${r.orderNo}`} />}
        <OrderLink orderNo={r.orderNo}>{orderText(r)}</OrderLink>
        {/* The delivery is talked over on its order. */}
        {comments && (
          <RowCommentsButton
            kind="salesOrder"
            recordKey={r.orderNo}
            title={`Order ${r.orderNo} · ${r.customerName}`}
            count={comments(r.orderNo)}
            className="print:hidden"
          />
        )}
      </span>
    ),
  },
  {
    header: "Customer",
    value: (r) => r.customerName,
    cell: (r) => (
      <NameCell text={r.customerName}>
        <CustomerLink code={r.customerCode}>
          <span className="font-sans">{r.customerName}</span>
        </CustomerLink>
      </NameCell>
    ),
  },
  {
    header: "Deliver to",
    value: deliverToText,
    cell: (r) => <NameCell text={deliverToText(r)} />,
  },
  { header: "Post code", priority: 3, value: (r) => r.postcode },
  { header: "Zone", priority: 2, value: (r) => r.zoneCode ?? "" },
  { header: "Customer PO", priority: 2, value: (r) => r.customerPo },
  // Not a 3: those go before the names give up any room, and a wide screen has room for both.
  { header: "Customer ref", priority: 2, value: (r) => r.customerRef },
  {
    header: "Item",
    value: (r) => r.partNo,
    cell: (r) => (
      <ItemLink specNo={r.specNo} versionNo={r.versionNo} partId={r.partId}>
        {r.partNo}
      </ItemLink>
    ),
  },
  {
    header: "Description",
    value: (r) => r.description,
    cell: (r) => <OneLine className="text-muted-foreground max-w-56">{r.description}</OneLine>,
  },
  { header: "Quantity", value: (r) => r.quantity, numeric: true, format: qty, total: "sum" },
  // Left out only when leaving out Stock isn't enough (long item numbers at 1280 px).
  { header: "Pallets", priority: 1, value: (r) => r.pallets, numeric: true, total: "sum" },
  {
    header: "Stock",
    priority: 1,
    value: (r) => r.allocatedStock + r.freeStock,
    numeric: true,
    cell: (r) => (
      <span className={r.covered ? "" : "text-destructive"}>
        {qty(r.allocatedStock + r.freeStock)}
      </span>
    ),
  },
  { header: "Where", value: whereText, cell: (r) => <WhereCell row={r} /> },
  {
    header: "Flags",
    priority: 1,
    value: (r) => [r.late ? "Late" : "", materialFlag(r) ?? ""].filter(Boolean).join(", "),
  },
  {
    header: "Trip",
    value: tripText,
    cell: trips
      ? (r: ScheduleRow) => (
          <>
            <span className="hidden print:inline">{tripText(r) || "—"}</span>
            <span className="print:hidden">
              <TripPicker row={r} trips={trips} />
            </span>
          </>
        )
      : (r: ScheduleRow) => (r.tripNo === null ? "—" : <TripCell row={r} />),
  },
  ...(ship
    ? [
        {
          header: "Ship",
          value: () => "",
          cell: (r: ScheduleRow) => (
            <ShipButton
              compact
              target={{ ...r, onTrip: r.tripStatus === "planned" ? r.tripNo : null }}
            />
          ),
          className: "w-0 print:hidden",
        },
      ]
    : []),
];
