import { useAtomSet } from "@effect/atom-react";
import { type ScheduleRow, TRIP_STATUS_LABELS, type Trip, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { ArrowUpRightIcon } from "lucide-react";
import { toast } from "sonner";
import { RowCommentsButton } from "@/components/comments/comments-button";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { CustomerLink, ItemLink, JobLink, OrderLink, TripLink } from "@/components/links";
import { breakable, OneLine } from "@/components/one-line";
import { NameCell } from "@/components/purchasing/cells";
import type { ReportColumn } from "@/components/report/report";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StarButton } from "@/components/watching/stars";
import { describeExit } from "@/lib/errors";
import { formatDate, qty, todayIso } from "@/lib/format";
import { planOrderLinesMutation, tripsKey } from "@/rpc/trips";

/**
 * The delivery schedule's rows (OrderlineBOX's PCKe014 and PCKe016): an order line's delivery
 * still owed, with its stock, job, board and trip.
 */

/** "Board to order", "Board on order", "Board late": the job's board isn't in yet. */
export const materialFlag = (row: ScheduleRow): string | null => {
  switch (row.board) {
    case "to_order":
      return "Board to order";
    case "ordered":
      return "Board on order";
    case "late":
      return "Board late";
    default:
      return null;
  }
};

/** Where the job is: its last machine, "Done" when complete, "Not started" before. */
export const whereText = (row: ScheduleRow): string => {
  if (row.worksOrderNo === null) return row.covered ? "Stock" : "No job";
  if (row.jobStatus === "complete") return "Done";
  return row.lastMachine ?? "Not started";
};

export const orderText = (row: ScheduleRow) =>
  `${row.orderNo}/${row.lineNo}${row.callOffSeq === null ? "" : ` #${row.callOffSeq}`}`;

export const tripText = (row: ScheduleRow) =>
  row.tripNo === null
    ? ""
    : `${tripLabel(row.tripNo)}${row.tripDate ? ` ${formatDate(row.tripDate)}` : ""}`;

const NOT_PLANNED = "none";

/** Plans the row's order line onto a planned trip, or off it. */
export function TripPicker({
  row,
  trips,
}: {
  readonly row: ScheduleRow;
  /** Planned trips it can go on. */
  readonly trips: ReadonlyArray<Trip>;
}) {
  const locked = row.tripNo !== null && row.tripStatus !== "planned";
  if (locked) {
    return (
      <span>
        <TripCell row={row} /> · {TRIP_STATUS_LABELS[row.tripStatus!]}
      </span>
    );
  }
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
    <>
      <JobLink woNo={row.worksOrderNo} /> · {whereText(row)}
    </>
  );
}

function TripSelect({
  row,
  trips,
}: {
  readonly row: ScheduleRow;
  readonly trips: ReadonlyArray<Trip>;
}) {
  const plan = useAtomSet(planOrderLinesMutation, { mode: "promiseExit" });
  return (
    <Select
      value={row.tripNo === null ? NOT_PLANNED : String(row.tripNo)}
      onValueChange={async (value) => {
        const tripNo = value === NOT_PLANNED ? null : Number(value);
        const exit = await plan({
          payload: { tripNo, salesOrderLineIds: [row.salesOrderLineId] },
          reactivityKeys: [tripsKey],
        });
        if (Exit.isSuccess(exit))
          toast.success(
            tripNo === null
              ? `Order ${orderText(row)} taken off its trip`
              : `Order ${orderText(row)} on ${tripLabel(tripNo)}`,
          );
        else toast.error(describeExit(exit) ?? "Could not plan it");
      }}
    >
      <SelectTrigger
        size="sm"
        className="h-8 w-32 in-data-fit-tight:w-30 in-data-fit-tight:px-1.5"
        aria-label={`Trip for order ${orderText(row)}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NOT_PLANNED}>Not planned</SelectItem>
        {row.tripNo !== null && !trips.some((t) => t.tripNo === row.tripNo) && (
          <SelectItem value={String(row.tripNo)}>{tripText(row)}</SelectItem>
        )}
        {trips.map((t) => (
          <SelectItem key={t.tripNo} value={String(t.tripNo)}>
            {tripLabel(t.tripNo)} · {formatDate(t.tripDate)} · {t.truckName}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The order's comment button on a schedule row: the delivery is talked over on its order. */
export function OrderCommentsButton({
  row,
  count,
}: {
  readonly row: ScheduleRow;
  readonly count: number;
}) {
  return (
    <RowCommentsButton
      kind="salesOrder"
      recordKey={row.orderNo}
      title={`Order ${row.orderNo} · ${row.customerName}`}
      count={count}
      className="print:hidden"
    />
  );
}

/** A schedule row's Ship button (Trello card 83): its trip's other lines start ticked. */
function ShipCell({ row }: { readonly row: ScheduleRow }) {
  return (
    <ShipButton
      compact
      target={{
        customerCode: row.customerCode,
        orderNo: row.orderNo,
        lineNo: row.lineNo,
        salesOrderLineId: row.salesOrderLineId,
        callOffSeq: row.callOffSeq,
        tripNo: row.tripNo,
        onTrip: row.tripStatus === "planned" ? row.tripNo : null,
      }}
    />
  );
}

/** Its day has passed and it hasn't shipped. */
export const isOverdue = (r: ScheduleRow) => r.dueOn < todayIso();

/** The name may be cut short, the town under it never: it says which of a customer's places. */
function DeliverTo({ row }: { readonly row: ScheduleRow }) {
  return (
    <>
      {row.deliverToName && <NameCell text={row.deliverToName} />}{" "}
      <span data-kept="" className="text-muted-foreground block text-xs">
        {row.city}
      </span>
    </>
  );
}

const deliverToText = (r: ScheduleRow) => [r.deliverToName, r.city].filter(Boolean).join(", ");

/**
 * The schedule's columns; the trip column picks a trip when `trips` is given, the order
 * column has a star and a comment button when `comments` gives each order's comment count,
 * and with `ship` the last column has each row's Ship button (on screen only, inside a
 * `ShipProvider`).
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
      isOverdue(r) ? (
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
        {comments && <OrderCommentsButton row={r} count={comments(r.orderNo)} />}
      </span>
    ),
  },
  {
    header: "Customer",
    value: (r) => r.customerName,
    cell: (r) => (
      <NameCell text={r.customerName}>
        <CustomerLink code={r.customerCode}>
          <span className="font-sans">{breakable(r.customerName)}</span>
        </CustomerLink>
      </NameCell>
    ),
  },
  {
    header: "Deliver to",
    value: deliverToText,
    manyLines: true,
    cell: (r) => <DeliverTo row={r} />,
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
  {
    header: "Where",
    value: whereText,
    manyLines: true,
    className: "min-w-20 min-[1360px]:min-w-24",
    cell: (r) => <WhereCell row={r} />,
  },
  {
    header: "Flags",
    priority: 1,
    manyLines: true,
    className: "min-w-20 min-[1360px]:min-w-24",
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
          cell: (r: ScheduleRow) => <ShipCell row={r} />,
          className: "w-0 print:hidden",
        },
      ]
    : []),
];
