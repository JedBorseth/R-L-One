import {
  type JobLeftover,
  type JobReceipt,
  type MaterialIssue,
  type ProductionBooking,
  poRefText,
  type WorksOrderPallet,
} from "@rl-one/domain";
import { CornerDownRightIcon, PencilIcon, ScissorsIcon, Undo2Icon } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { DataTable, DataTableColumnHeader, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { fillColumn, OneLine } from "@/components/one-line";
import { issuedQty } from "@/components/production/issue-units";
import { PartNo } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { describePartNo } from "@/lib/units";
import { cn } from "@/lib/utils";
import { correctedText } from "./booked-by";

const ReverseReceiptDialog = openedLater(() =>
  import("./reverse-receipt-dialog").then((m) => m.ReverseReceiptDialog),
);
const AmendReceiptDialog = openedLater(() =>
  import("./reverse-receipt-dialog").then((m) => m.AmendReceiptDialog),
);

/** When it happened, "12/11/26 2:05 p.m.". */
export const formatDateTime = (d: Date) => dateTime(d);

const hours = (v: number) => (v === 0 ? "—" : `${formatNumber(Math.round(v * 100) / 100)}h`);
const qty = (v: number) => (v === 0 ? "—" : formatInteger(v));

/** Who did it: the operator, or the crew lead with how many were on the crew. */
function Operator({
  operatorCode,
  crewSize,
}: {
  readonly operatorCode: string | null;
  readonly crewSize: number | null;
}) {
  if (operatorCode === null && crewSize === null) return "—";
  return (
    <span data-whole="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {operatorCode !== null && <Code>{operatorCode}</Code>}
      {crewSize !== null && (
        <span className="text-muted-foreground text-xs">crew of {crewSize}</span>
      )}
    </span>
  );
}

/* Bookings ----------------------------------------------------------------------------------- */

/** Edit booking on a row, when the table offers it. */
const EditBookingContext = createContext<((booking: ProductionBooking) => void) | null>(null);

/** A correction is edited through the booking it corrects. */
const editable = (booking: ProductionBooking) => booking.correctsId === null;

function EditBookingButton({ booking }: { readonly booking: ProductionBooking }) {
  const onEdit = useContext(EditBookingContext);
  if (onEdit === null || !editable(booking)) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 compact:h-6"
      onClick={() => onEdit(booking)}
      aria-label={`Edit booking of ${formatDateTime(booking.bookedAt)} on ${booking.machineCode}`}
    >
      <PencilIcon />
      Edit
    </Button>
  );
}

const bookingHelper = createDataTableColumns<ProductionBooking>();
const bookingColumns = bookingHelper.columns([
  bookingHelper.accessor((r) => r.bookedAt.getTime(), {
    id: "bookedAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Booked" />,
    cell: ({ row }) => (
      <span data-whole="" className="inline-flex items-center gap-1.5 tabular">
        {row.original.correctsId !== null && (
          <CornerDownRightIcon className="text-muted-foreground size-3.5" aria-label="Correction" />
        )}
        {formatDateTime(row.original.bookedAt)}
      </span>
    ),
    meta: { label: "Booked" },
  }),
  bookingHelper.accessor("machineCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Operation" />,
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        <span className="text-muted-foreground w-5 text-right text-xs tabular">
          {row.original.seq}
        </span>
        <Code>{row.original.machineCode}</Code>
      </span>
    ),
    meta: { label: "Operation" },
  }),
  bookingHelper.accessor("goodQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Good" />,
    cell: (info) => (
      <span className={cn("font-medium", info.getValue() < 0 && "text-critical-ink")}>
        {qty(info.getValue())}
      </span>
    ),
    meta: { label: "Good", align: "right" },
  }),
  bookingHelper.accessor("scrapQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Scrap" />,
    cell: (info) => qty(info.getValue()),
    meta: { label: "Scrap", align: "right" },
  }),
  bookingHelper.accessor("setupHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Setup" />,
    cell: (info) => hours(info.getValue()),
    meta: { priority: 3, label: "Setup", align: "right" },
  }),
  bookingHelper.accessor("runHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Run" />,
    cell: (info) => hours(info.getValue()),
    meta: { priority: "phone", label: "Run", align: "right" },
  }),
  bookingHelper.accessor("downHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Down" />,
    cell: (info) => hours(info.getValue()),
    meta: { priority: "phone", label: "Down", align: "right" },
  }),
  bookingHelper.accessor(
    (r) =>
      [r.downtimeReasonCode, r.wasteReasonCode, r.reasonCode].filter((c) => c !== null).join(" · "),
    {
      id: "reasons",
      header: "Reasons",
      cell: ({ row }) => {
        const b = row.original;
        const parts = [
          b.downtimeReasonCode && `Down: ${b.downtimeReasonCode}`,
          b.wasteReasonCode && `Waste: ${b.wasteReasonCode}`,
          b.reasonCode,
        ].filter(Boolean);
        return parts.length > 0 ? (
          <span data-whole="" className="text-xs whitespace-nowrap">
            {parts.join(" · ")}
          </span>
        ) : (
          "—"
        );
      },
      meta: { label: "Reasons" },
    },
  ),
  bookingHelper.accessor((r) => r.operatorCode ?? r.correctedBy ?? "", {
    id: "operator",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Operator" />,
    // How many were on the crew is the next column's.
    cell: ({ row: { original: b } }) =>
      b.operatorCode === null ? (
        b.correctedBy ? (
          <span data-whole="" className="text-muted-foreground text-xs whitespace-nowrap">
            {correctedText(b)}
          </span>
        ) : (
          "—"
        )
      ) : (
        <span data-whole="" className="whitespace-nowrap">
          <Code>{b.operatorCode}</Code>
          {b.helperNames.length > 0 && (
            <span className="text-muted-foreground text-xs"> + {b.helperNames.join(", ")}</span>
          )}
        </span>
      ),
    meta: { priority: 1, label: "Operator" },
  }),
  bookingHelper.accessor((r) => r.crewSize ?? 0, {
    id: "crew",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Crew" />,
    cell: ({ row }) => {
      const { crewSize, stdLabourHours } = row.original;
      if (crewSize === null) return "—";
      return (
        <span data-whole="" className="whitespace-nowrap">
          {crewSize} {crewSize === 1 ? "person" : "people"}
          {stdLabourHours !== null && (
            <span className="text-muted-foreground"> · {hours(stdLabourHours)} std</span>
          )}
        </span>
      );
    },
    meta: { label: "Crew" },
  }),
  bookingHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => (
      <OneLine fill className="text-muted-foreground">
        {info.getValue()}
      </OneLine>
    ),
    meta: { label: "Notes", cellClassName: fillColumn },
  }),
  bookingHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <EditBookingButton booking={row.original} />,
    meta: { align: "right" },
  }),
]);

const bookingColumnsWithoutCrew = bookingColumns.filter((c) => c.id !== "crew");

export function BookingsTable({
  rows,
  onEdit,
  empty,
}: {
  readonly rows: ReadonlyArray<ProductionBooking>;
  /** Said on one line when there are none. */
  readonly empty?: string;
  /** Offers Edit on each booking (not on corrections). */
  readonly onEdit?: ((booking: ProductionBooking) => void) | undefined;
}) {
  // Only hand work is booked by crew: the column is left out on every other job.
  const crewed = rows.some((r) => r.crewSize !== null);
  const table = useDataTable({
    data: rows,
    columns: crewed ? bookingColumns : bookingColumnsWithoutCrew,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "bookedAt", desc: true }] },
  });
  return (
    <EditBookingContext.Provider value={onEdit ?? null}>
      <DataTable
        table={table}
        dense
        emptyState={empty}
        compactEmpty={empty !== undefined}
        onRowClick={onEdit ? (row) => onEdit(row.original) : undefined}
        canClickRow={editable}
      />
    </EditBookingContext.Provider>
  );
}

/* Material issues ---------------------------------------------------------------------------- */

/** Return to stock on a row, when the table offers it. */
const ReturnIssueContext = createContext<((issue: MaterialIssue) => void) | null>(null);

function ReturnIssueButton({ issue }: { readonly issue: MaterialIssue }) {
  const onReturn = useContext(ReturnIssueContext);
  if (onReturn === null || issue.reversalOf !== null || issue.returnableQty <= 0) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 whitespace-nowrap compact:h-6"
      onClick={() => onReturn(issue)}
      aria-label={`Return ${issuedQty(issue, issue.returnableQty)} of ${describePartNo(issue.partNo)} to stock`}
    >
      <Undo2Icon />
      Return
    </Button>
  );
}

const issueHelper = createDataTableColumns<MaterialIssue>();
const issueColumns = issueHelper.columns([
  issueHelper.accessor((r) => r.issuedAt.getTime(), {
    id: "issuedAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Issued" />,
    cell: ({ row }) => (
      <span data-whole="" className="tabular">
        {formatDateTime(row.original.issuedAt)}
      </span>
    ),
    meta: { label: "Issued" },
  }),
  issueHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Material" />,
    cell: ({ row }) => (
      <span data-whole="" className="inline-flex items-center gap-1.5">
        <PartNo partNo={row.original.partNo} inline />
        {row.original.substitute && <StatusBadge tone="warning">Substitute</StatusBadge>}
        {row.original.trim && <StatusBadge tone="info">Trim $0</StatusBadge>}
      </span>
    ),
    meta: { label: "Material" },
  }),
  issueHelper.accessor((r) => r.poRef ?? "", {
    id: "poRef",
    header: ({ column }) => <DataTableColumnHeader column={column} title="PO" />,
    // Board is traced by the PO on its load tag, and rolls by theirs (docs/departures.md).
    cell: ({ row }) =>
      row.original.isBoard || row.original.poRef !== null ? poRefText(row.original.poRef) : "—",
    meta: { label: "PO" },
  }),
  issueHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Qty" />,
    cell: (info) => (
      <span className={cn(info.getValue() < 0 && "text-muted-foreground")}>
        {issuedQty(info.row.original, info.getValue())}
        {info.getValue() < 0 && " returned"}
      </span>
    ),
    meta: { label: "Quantity", align: "right" },
  }),
  issueHelper.accessor("damagedQty", {
    header: "Damaged",
    cell: (info) => qty(info.getValue()),
    meta: { priority: "phone", label: "Damaged", align: "right" },
  }),
  issueHelper.accessor("shortQty", {
    header: "Short",
    cell: (info) => qty(info.getValue()),
    meta: { priority: "phone", label: "Short", align: "right" },
  }),
  issueHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => (
      <OneLine fill className="text-muted-foreground">
        {info.getValue()}
      </OneLine>
    ),
    meta: { label: "Notes", cellClassName: fillColumn },
  }),
  issueHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <ReturnIssueButton issue={row.original} />,
    meta: { align: "right" },
  }),
]);

export function MaterialIssuesTable({
  rows,
  onReturn,
  empty,
}: {
  readonly rows: ReadonlyArray<MaterialIssue>;
  /** Said on one line when there are none. */
  readonly empty?: string;
  /** Offers Return on each issue with something left to return. */
  readonly onReturn?: ((issue: MaterialIssue) => void) | undefined;
}) {
  const table = useDataTable({
    data: rows,
    columns: issueColumns,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "issuedAt", desc: true }] },
  });
  return (
    <ReturnIssueContext.Provider value={onReturn ?? null}>
      <DataTable table={table} dense emptyState={empty} compactEmpty={empty !== undefined} />
    </ReturnIssueContext.Provider>
  );
}

/* Pallets ------------------------------------------------------------------------------------ */

interface PalletRow {
  readonly palletId: number;
  readonly locationCode: string;
  readonly producedQty: number;
  readonly quantity: number;
  readonly shipped: boolean;
  readonly writtenOff: boolean;
  readonly toStock: boolean;
}

const palletHelper = createDataTableColumns<PalletRow>();
const palletColumns = palletHelper.columns([
  palletHelper.accessor("palletId", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Pallet" />,
    cell: (info) => <Code>#{info.getValue()}</Code>,
    meta: { label: "Pallet" },
  }),
  palletHelper.accessor("locationCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Location" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Location" },
  }),
  palletHelper.accessor("producedQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Produced" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Produced", align: "right" },
  }),
  palletHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="On pallet" />,
    cell: ({ row }) => (
      <span className={cn(row.original.quantity === 0 && "text-muted-foreground")}>
        {row.original.writtenOff && row.original.quantity === 0
          ? "Written off"
          : row.original.quantity === 0
            ? row.original.shipped
              ? "Shipped"
              : "Empty"
            : row.original.toStock
              ? `${formatInteger(row.original.quantity)} (to stock)`
              : formatInteger(row.original.quantity)}
      </span>
    ),
    meta: { label: "On pallet", align: "right" },
  }),
]);

const SplitPalletContext = createContext<((row: PalletRow) => void) | null>(null);

function SplitPalletButton({ row }: { readonly row: PalletRow }) {
  const onSplit = useContext(SplitPalletContext);
  if (onSplit === null || row.quantity <= 1) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 whitespace-nowrap compact:h-6"
      onClick={() => onSplit(row)}
      aria-label={`Split pallet ${row.palletId}`}
    >
      <ScissorsIcon />
      Split
    </Button>
  );
}

const palletColumnsWithSplit = [
  ...palletColumns,
  palletHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <SplitPalletButton row={row.original} />,
    meta: { align: "right" },
  }),
];

export function PalletsTable({
  rows,
  leftovers = [],
  empty,
  onSplit,
}: {
  readonly rows: ReadonlyArray<WorksOrderPallet>;
  /** Said on one line when there are none. */
  readonly empty?: string;
  /** Marks pallets cleared when the job closed. */
  readonly leftovers?: ReadonlyArray<JobLeftover>;
  /** Offers Split on each pallet with more than one box on it. */
  readonly onSplit?: ((pallet: { palletId: number; quantity: number }) => void) | undefined;
}) {
  const disposition = new Map(leftovers.map((l) => [l.palletId, l.disposition]));
  const data: ReadonlyArray<PalletRow> = rows.map((r) => ({
    ...r,
    writtenOff: disposition.get(r.palletId) === "waste",
    toStock: disposition.get(r.palletId) === "stock",
  }));
  const table = useDataTable({
    data,
    columns: onSplit ? palletColumnsWithSplit : palletColumns,
    pageSize: 100,
    getRowId: (r) => String(r.palletId),
  });
  return (
    <SplitPalletContext.Provider value={onSplit ?? null}>
      <DataTable table={table} dense emptyState={empty} compactEmpty={empty !== undefined} />
    </SplitPalletContext.Provider>
  );
}

/* Stock received ----------------------------------------------------------------------------- */

const receiptHelper = createDataTableColumns<JobReceipt>();
/** What a receipt is other than stock in: "Reversal", "Amends #12" ("…, reversed"), "Reversed", or nothing. */
const receiptState = (r: JobReceipt): string =>
  r.reversalOf !== null
    ? "Reversal"
    : r.amendsId !== null
      ? `Amends #${r.amendsId}${r.reversed ? ", reversed" : ""}`
      : r.reversed
        ? "Reversed"
        : "";

/** With or without the unit cost column (null for users without `costs.view`). */
const receiptColumnsFor = (
  showCost: boolean,
  onReverse: ((r: JobReceipt) => void) | null,
  onAmend: ((r: JobReceipt) => void) | null,
) =>
  receiptHelper.columns([
    receiptHelper.accessor((r) => r.receivedAt.getTime(), {
      id: "receivedAt",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Received" />,
      cell: ({ row }) => (
        <span data-whole="" className="tabular">
          {formatDateTime(row.original.receivedAt)}
        </span>
      ),
      meta: { label: "Received" },
    }),
    receiptHelper.accessor("quantity", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Quantity" />,
      cell: ({ row, getValue }) => (
        <span
          className={cn(
            "font-medium",
            row.original.reversed && "text-muted-foreground line-through decoration-1",
          )}
        >
          {formatInteger(getValue())}
          {row.original.amendsId === null &&
            row.original.reversalOf === null &&
            row.original.netQuantity !== getValue() && (
              <span className="text-muted-foreground font-normal">
                {" "}
                → {formatInteger(row.original.netQuantity)}
              </span>
            )}
        </span>
      ),
      meta: { label: "Quantity", align: "right" },
    }),
    ...(showCost
      ? [
          receiptHelper.accessor("unitCost", {
            header: "Unit cost",
            cell: (info) => {
              const cost = info.getValue();
              return cost === null ? "—" : formatMoney(cost);
            },
            meta: { priority: "phone", label: "Unit cost", align: "right" },
          }),
        ]
      : []),
    receiptHelper.accessor((r) => r.palletIds.length, {
      id: "pallets",
      header: "Pallets",
      cell: (info) => (info.getValue() === 0 ? "—" : formatInteger(info.getValue())),
      meta: { priority: 1, label: "Pallets", align: "right" },
    }),
    receiptHelper.accessor((r) => r.operatorCode ?? "", {
      id: "crew",
      header: "Crew",
      cell: ({ row }) => <Operator {...row.original} />,
      meta: { priority: 2, label: "Crew" },
    }),
    receiptHelper.accessor(receiptState, {
      id: "state",
      header: "Status",
      cell: ({ row }) => {
        const r = row.original;
        const state = receiptState(r);
        return state === "" ? (
          "—"
        ) : (
          <StatusBadge
            tone={r.reversalOf !== null ? "serious" : r.amendsId !== null ? "info" : "neutral"}
          >
            {state}
          </StatusBadge>
        );
      },
      meta: { label: "Status" },
    }),
    receiptHelper.accessor("reason", {
      header: "Reason given",
      cell: (info) => <OneLine>{info.getValue()}</OneLine>,
      meta: { label: "Reason given" },
    }),
    receiptHelper.accessor("notes", {
      header: "Notes",
      cell: (info) => (
        <OneLine fill className="text-muted-foreground">
          {info.getValue()}
        </OneLine>
      ),
      meta: { label: "Notes", cellClassName: fillColumn },
    }),
    ...(onReverse || onAmend
      ? [
          receiptHelper.display({
            id: "actions",
            header: "",
            cell: ({ row }) => {
              const r = row.original;
              // A kit's receipt (it names a crew) also used up its components.
              if (
                r.reversalOf !== null ||
                r.amendsId !== null ||
                r.reversed ||
                r.operatorCode !== null
              ) {
                return null;
              }
              // An amended receipt is put right by amending it again (to 0 for all of it).
              const amended = r.netQuantity !== r.quantity;
              return (
                <span className="flex justify-end gap-1">
                  {onAmend && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 compact:h-6"
                      onClick={() => onAmend(r)}
                      aria-label={`Amend receipt of ${formatInteger(r.quantity)}`}
                    >
                      <PencilIcon />
                      Amend
                    </Button>
                  )}
                  {onReverse && !amended && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 compact:h-6"
                      onClick={() => onReverse(r)}
                      aria-label={`Reverse receipt of ${formatInteger(r.quantity)}`}
                    >
                      <Undo2Icon />
                      Reverse
                    </Button>
                  )}
                </span>
              );
            },
            meta: { label: "Actions", align: "right" },
          }),
        ]
      : []),
  ]);

/** The job's stock receipts, newest first, with Reverse for staff who may. */
export function ReceiptsTable({
  rows,
  woNo,
  empty,
}: {
  readonly rows: ReadonlyArray<JobReceipt>;
  readonly woNo?: number;
  /** Said on one line when there are none. */
  readonly empty?: string;
}) {
  const { can, canCall } = useAccess();
  const [reversing, setReversing] = useState<JobReceipt | null>(null);
  const [amending, setAmending] = useState<JobReceipt | null>(null);
  const canReverse = canCall("reverseJobReceipt");
  const canAmend = canCall("amendJobReceipt");
  const showCost = can("costs.view");
  const columns = useMemo(
    () =>
      receiptColumnsFor(showCost, canReverse ? setReversing : null, canAmend ? setAmending : null),
    [showCost, canReverse, canAmend],
  );
  const table = useDataTable({
    data: rows,
    columns,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "receivedAt", desc: true }] },
  });
  return (
    <>
      <DataTable table={table} dense emptyState={empty} compactEmpty={empty !== undefined} />
      <ReverseReceiptDialog
        receipt={reversing}
        woNo={woNo ?? reversing?.woNo ?? 0}
        onOpenChange={(open) => !open && setReversing(null)}
      />
      <AmendReceiptDialog
        receipt={amending}
        woNo={woNo ?? amending?.woNo ?? 0}
        onOpenChange={(open) => !open && setAmending(null)}
      />
    </>
  );
}

/* Leftover stock ----------------------------------------------------------------------------- */

const leftoverHelper = createDataTableColumns<JobLeftover>();
const leftoverColumns = leftoverHelper.columns([
  leftoverHelper.accessor("palletId", {
    header: "Pallet",
    cell: (info) => <Code>#{info.getValue()}</Code>,
    meta: { label: "Pallet" },
  }),
  leftoverHelper.accessor("disposition", {
    header: "Went to",
    cell: (info) =>
      info.getValue() === "waste" ? (
        <StatusBadge tone="serious">Waste</StatusBadge>
      ) : (
        <StatusBadge tone="info">Stock</StatusBadge>
      ),
    meta: { label: "Went to" },
  }),
  leftoverHelper.accessor("quantity", {
    header: "Qty",
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Quantity", align: "right" },
  }),
  leftoverHelper.accessor((r) => r.quantity * r.unitCost, {
    id: "cost",
    header: "Cost",
    cell: ({ row }) =>
      row.original.disposition === "waste"
        ? formatMoney(row.original.quantity * row.original.unitCost)
        : "—",
    meta: { label: "Cost", align: "right" },
  }),
]);

/** Without `costs.view` the server sends zero costs, so the column is left out. */
const leftoverColumnsWithoutCost = leftoverColumns.filter((c) => c.id !== "cost");

export function LeftoversTable({
  rows,
  showCosts,
}: {
  readonly rows: ReadonlyArray<JobLeftover>;
  readonly showCosts: boolean;
}) {
  const table = useDataTable({
    data: rows,
    columns: showCosts ? leftoverColumns : leftoverColumnsWithoutCost,
    pageSize: 100,
    getRowId: (r) => String(r.id),
  });
  return <DataTable table={table} dense />;
}
