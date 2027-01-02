import {
  type JobLeftover,
  type JobReceipt,
  type MaterialIssue,
  type ProductionBooking,
  poRefText,
  type WorksOrderPallet,
} from "@rl-one/domain";
import {
  CornerDownRightIcon,
  type LucideIcon,
  PencilIcon,
  ScissorsIcon,
  Undo2Icon,
} from "lucide-react";
import { type ComponentProps, createContext, useContext, useMemo, useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { titled } from "@/components/data-table/titled";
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

/**
 * What the button on a row does, when its table offers one. Not in the columns, which would be made
 * again, and every cell with them, for another function.
 */
const RowAct = createContext<((row: never) => void) | null>(null);

function RowButton<T>({
  row,
  icon: Icon,
  className = "h-7 whitespace-nowrap compact:h-6",
  ...button
}: {
  readonly row: T;
  readonly icon: LucideIcon;
} & Omit<ComponentProps<typeof Button>, "onClick">) {
  const act = useContext(RowAct) as ((row: T) => void) | null;
  return (
    act && <ActButton icon={Icon} className={className} onClick={() => act(row)} {...button} />
  );
}

const ActButton = ({
  icon: Icon,
  children,
  ...button
}: { readonly icon: LucideIcon } & ComponentProps<typeof Button>) => (
  <Button variant="ghost" size="sm" className="h-7 compact:h-6" {...button}>
    <Icon />
    {children}
  </Button>
);

const notesCell = (info: { readonly getValue: () => string }) => (
  <OneLine fill className="text-muted-foreground">
    {info.getValue()}
  </OneLine>
);

const actionsHeader = () => <span className="sr-only">Actions</span>;

interface ListProps<T> {
  readonly rows: ReadonlyArray<T>;
  /** Said on one line when there are none. */
  readonly empty: string;
}

/** One of the lists on a job's page. */
function JobTable<T extends { readonly id: number } | { readonly palletId: number }>({
  rows,
  columns,
  newest,
  empty,
  onAct = null,
  ...table
}: {
  readonly rows: ReadonlyArray<T>;
  readonly columns: Parameters<typeof useDataTable<T>>[0]["columns"];
  /** The column with the day it happened: the last comes first. */
  readonly newest?: string;
  /** Said on one line when there are none. */
  readonly empty?: string;
  readonly onAct?: ((row: T) => void) | null | undefined;
} & Pick<ComponentProps<typeof DataTable<T>>, "onRowClick" | "canClickRow">) {
  const instance = useDataTable({
    data: rows,
    columns,
    pageSize: 100,
    getRowId: (r) => String("id" in r ? r.id : r.palletId),
    ...(newest === undefined ? {} : { initialState: { sorting: [{ id: newest, desc: true }] } }),
  });
  return (
    <RowAct.Provider value={onAct}>
      <DataTable
        table={instance}
        dense
        emptyState={empty}
        compactEmpty={empty !== undefined}
        {...table}
      />
    </RowAct.Provider>
  );
}

/** A correction is edited through the booking it corrects. */
const editable = (booking: ProductionBooking) => booking.correctsId === null;

const bookingHelper = createDataTableColumns<ProductionBooking>();
const bookingColumns = bookingHelper.columns([
  bookingHelper.accessor((r) => r.bookedAt.getTime(), {
    id: "bookedAt",
    ...titled("Booked"),
    cell: ({ row }) => (
      <span data-whole="" className="inline-flex items-center gap-1.5 tabular">
        {row.original.correctsId !== null && (
          <CornerDownRightIcon className="text-muted-foreground size-3.5" aria-label="Correction" />
        )}
        {dateTime(row.original.bookedAt)}
      </span>
    ),
  }),
  bookingHelper.accessor("machineCode", {
    ...titled("Operation"),
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        <span className="text-muted-foreground w-5 text-right text-xs tabular">
          {row.original.seq}
        </span>
        <Code>{row.original.machineCode}</Code>
      </span>
    ),
  }),
  bookingHelper.accessor("goodQty", {
    ...titled("Good", { align: "right" }),
    cell: (info) => (
      <span className={cn("font-medium", info.getValue() < 0 && "text-critical-ink")}>
        {qty(info.getValue())}
      </span>
    ),
  }),
  bookingHelper.accessor("scrapQty", {
    ...titled("Scrap", { align: "right" }),
    cell: (info) => qty(info.getValue()),
  }),
  bookingHelper.accessor("setupHours", {
    ...titled("Setup", { priority: 3, align: "right" }),
    cell: (info) => hours(info.getValue()),
  }),
  bookingHelper.accessor("runHours", {
    ...titled("Run", { priority: "phone", align: "right" }),
    cell: (info) => hours(info.getValue()),
  }),
  bookingHelper.accessor("downHours", {
    ...titled("Down", { priority: "phone", align: "right" }),
    cell: (info) => hours(info.getValue()),
  }),
  bookingHelper.accessor(
    (r) =>
      [r.downtimeReasonCode, r.wasteReasonCode, r.reasonCode].filter((c) => c !== null).join(" · "),
    {
      id: "reasons",
      header: "Reasons",
      cell: ({ row: { original: b } }) => {
        const said = [
          b.downtimeReasonCode && `Down: ${b.downtimeReasonCode}`,
          b.wasteReasonCode && `Waste: ${b.wasteReasonCode}`,
          b.reasonCode,
        ]
          .filter(Boolean)
          .join(" · ");
        return said === "" ? (
          "—"
        ) : (
          <span data-whole="" className="text-xs whitespace-nowrap">
            {said}
          </span>
        );
      },
      meta: { label: "Reasons" },
    },
  ),
  bookingHelper.accessor((r) => r.operatorCode ?? r.correctedBy ?? "", {
    id: "operator",
    ...titled("Operator", { priority: 1 }),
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
  }),
  bookingHelper.accessor((r) => r.crewSize ?? 0, {
    id: "crew",
    ...titled("Crew"),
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
  }),
  bookingHelper.accessor("notes", {
    header: "Notes",
    cell: notesCell,
    meta: { label: "Notes", cellClassName: fillColumn },
  }),
  bookingHelper.display({
    id: "actions",
    header: actionsHeader,
    cell: ({ row: { original: b } }) =>
      editable(b) && (
        <RowButton
          row={b}
          icon={PencilIcon}
          className="h-7 compact:h-6"
          aria-label={`Edit booking of ${dateTime(b.bookedAt)} on ${b.machineCode}`}
        >
          Edit
        </RowButton>
      ),
    meta: { align: "right" },
  }),
]);

const bookingColumnsWithoutCrew = bookingColumns.filter((c) => c.id !== "crew");

export function BookingsTable({
  rows,
  onEdit,
  empty,
}: ListProps<ProductionBooking> & {
  /** Offers Edit on each booking (not on corrections). */
  readonly onEdit?: ((booking: ProductionBooking) => void) | undefined;
}) {
  // Only hand work is booked by crew: the column is left out on every other job.
  const crewed = rows.some((r) => r.crewSize !== null);
  return (
    <JobTable<ProductionBooking>
      rows={rows}
      columns={crewed ? bookingColumns : bookingColumnsWithoutCrew}
      newest="bookedAt"
      empty={empty}
      onAct={onEdit}
      onRowClick={onEdit && ((row) => onEdit(row.original))}
      canClickRow={editable}
    />
  );
}

const issueHelper = createDataTableColumns<MaterialIssue>();
const issueColumns = issueHelper.columns([
  issueHelper.accessor((r) => r.issuedAt.getTime(), {
    id: "issuedAt",
    ...titled("Issued"),
    cell: ({ row }) => (
      <span data-whole="" className="tabular">
        {dateTime(row.original.issuedAt)}
      </span>
    ),
  }),
  issueHelper.accessor("partNo", {
    ...titled("Material"),
    cell: ({ row }) => (
      <span data-whole="" className="inline-flex items-center gap-1.5">
        <PartNo partNo={row.original.partNo} inline />
        {row.original.substitute && <StatusBadge tone="warning">Substitute</StatusBadge>}
        {row.original.trim && <StatusBadge tone="info">Trim $0</StatusBadge>}
      </span>
    ),
  }),
  issueHelper.accessor((r) => r.poRef ?? "", {
    id: "poRef",
    ...titled("PO"),
    // Board is traced by the PO on its load tag, and rolls by theirs (docs/departures.md).
    cell: ({ row }) =>
      row.original.isBoard || row.original.poRef !== null ? poRefText(row.original.poRef) : "—",
  }),
  issueHelper.accessor("quantity", {
    ...titled("Qty", { label: "Quantity", align: "right" }),
    cell: (info) => (
      <span className={cn(info.getValue() < 0 && "text-muted-foreground")}>
        {issuedQty(info.row.original, info.getValue())}
        {info.getValue() < 0 && " returned"}
      </span>
    ),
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
    cell: notesCell,
    meta: { label: "Notes", cellClassName: fillColumn },
  }),
  issueHelper.display({
    id: "actions",
    header: actionsHeader,
    cell: ({ row: { original: issue } }) =>
      issue.reversalOf === null &&
      issue.returnableQty > 0 && (
        <RowButton
          row={issue}
          icon={Undo2Icon}
          aria-label={`Return ${issuedQty(issue, issue.returnableQty)} of ${describePartNo(issue.partNo)} to stock`}
        >
          Return
        </RowButton>
      ),
    meta: { align: "right" },
  }),
]);

export function MaterialIssuesTable({
  rows,
  onReturn,
  empty,
}: ListProps<MaterialIssue> & {
  /** Offers Return on each issue with something left to return. */
  readonly onReturn?: ((issue: MaterialIssue) => void) | undefined;
}) {
  return (
    <JobTable rows={rows} columns={issueColumns} newest="issuedAt" empty={empty} onAct={onReturn} />
  );
}

interface PalletRow extends WorksOrderPallet {
  /** Where it went when the job closed. */
  readonly cleared: JobLeftover["disposition"] | undefined;
}

const palletHelper = createDataTableColumns<PalletRow>();
const palletColumns = palletHelper.columns([
  palletHelper.accessor("palletId", {
    ...titled("Pallet"),
    cell: (info) => <Code>#{info.getValue()}</Code>,
  }),
  palletHelper.accessor("locationCode", {
    ...titled("Location"),
    cell: (info) => <Code>{info.getValue()}</Code>,
  }),
  palletHelper.accessor("producedQty", {
    ...titled("Produced", { align: "right" }),
    cell: (info) => formatInteger(info.getValue()),
  }),
  palletHelper.accessor("quantity", {
    ...titled("On pallet", { align: "right" }),
    cell: ({ row: { original: p } }) =>
      p.quantity === 0 ? (
        <span className="text-muted-foreground">
          {p.cleared === "waste" ? "Written off" : p.shipped ? "Shipped" : "Empty"}
        </span>
      ) : (
        <span>
          {formatInteger(p.quantity)}
          {p.cleared === "stock" && " (to stock)"}
        </span>
      ),
  }),
]);

const palletColumnsWithSplit = [
  ...palletColumns,
  palletHelper.display({
    id: "actions",
    header: actionsHeader,
    cell: ({ row: { original: pallet } }) =>
      pallet.quantity > 1 && (
        <RowButton row={pallet} icon={ScissorsIcon} aria-label={`Split pallet ${pallet.palletId}`}>
          Split
        </RowButton>
      ),
    meta: { align: "right" },
  }),
];

export function PalletsTable({
  rows,
  leftovers,
  empty,
  onSplit,
}: ListProps<WorksOrderPallet> & {
  /** Marks pallets cleared when the job closed. */
  readonly leftovers: ReadonlyArray<JobLeftover>;
  /** Offers Split on each pallet with more than one box on it. */
  readonly onSplit?: ((pallet: { palletId: number; quantity: number }) => void) | undefined;
}) {
  const cleared = new Map(leftovers.map((l) => [l.palletId, l.disposition]));
  return (
    <JobTable
      rows={rows.map((r) => ({ ...r, cleared: cleared.get(r.palletId) }))}
      columns={onSplit ? palletColumnsWithSplit : palletColumns}
      empty={empty}
      onAct={onSplit}
    />
  );
}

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
      ...titled("Received"),
      cell: ({ row }) => (
        <span data-whole="" className="tabular">
          {dateTime(row.original.receivedAt)}
        </span>
      ),
    }),
    receiptHelper.accessor("quantity", {
      ...titled("Quantity", { align: "right" }),
      cell: ({ row: { original: r } }) => (
        <span
          className={cn(
            "font-medium",
            r.reversed && "text-muted-foreground line-through decoration-1",
          )}
        >
          {formatInteger(r.quantity)}
          {r.amendsId === null && r.reversalOf === null && r.netQuantity !== r.quantity && (
            <span className="text-muted-foreground font-normal">
              {" "}
              → {formatInteger(r.netQuantity)}
            </span>
          )}
        </span>
      ),
    }),
    ...(showCost
      ? [
          receiptHelper.accessor("unitCost", {
            header: "Unit cost",
            cell: ({ row: { original: r } }) =>
              r.unitCost === null ? "—" : formatMoney(r.unitCost),
            meta: { priority: "phone", label: "Unit cost", align: "right" },
          }),
        ]
      : []),
    receiptHelper.accessor((r) => r.palletIds.length, {
      id: "pallets",
      header: "Pallets",
      cell: (info) => qty(info.getValue()),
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
      cell: ({ row: { original: r } }) => {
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
      cell: notesCell,
      meta: { label: "Notes", cellClassName: fillColumn },
    }),
    ...(onReverse || onAmend
      ? [
          receiptHelper.display({
            id: "actions",
            header: "",
            cell: ({ row: { original: r } }) => {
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
                    <ActButton
                      icon={PencilIcon}
                      onClick={() => onAmend(r)}
                      aria-label={`Amend receipt of ${formatInteger(r.quantity)}`}
                    >
                      Amend
                    </ActButton>
                  )}
                  {onReverse && !amended && (
                    <ActButton
                      icon={Undo2Icon}
                      onClick={() => onReverse(r)}
                      aria-label={`Reverse receipt of ${formatInteger(r.quantity)}`}
                    >
                      Reverse
                    </ActButton>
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
}: ListProps<JobReceipt> & { readonly woNo: number }) {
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
  return (
    <>
      <JobTable rows={rows} columns={columns} newest="receivedAt" empty={empty} />
      <ReverseReceiptDialog
        receipt={reversing}
        woNo={woNo}
        onOpenChange={(open) => !open && setReversing(null)}
      />
      <AmendReceiptDialog
        receipt={amending}
        woNo={woNo}
        onOpenChange={(open) => !open && setAmending(null)}
      />
    </>
  );
}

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
  return (
    <JobTable rows={rows} columns={showCosts ? leftoverColumns : leftoverColumnsWithoutCost} />
  );
}
