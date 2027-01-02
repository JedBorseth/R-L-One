import { useAtomMount } from "@effect/atom-react";
import {
  LB_PER_TON,
  poRefText,
  rollFigures,
  type StockMovement,
  type StockPallet,
  type StockPartDetail,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeftRightIcon,
  LinkIcon,
  PencilIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  ScissorsIcon,
  SlidersHorizontalIcon,
  WarehouseIcon,
} from "lucide-react";
import { useState } from "react";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { HistoryButton } from "@/components/history/history-sheet";
import { CustomerLink, JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";

import { AdjustStockNotAllowed } from "@/components/stock/adjust-stock-action";

import { LoadTagLink } from "@/components/stock/load-tag-link";
import { categoryLabels, offersWarehouseUse } from "@/components/stock/model";
import type { MovePalletTarget } from "@/components/stock/move-pallet-dialog";
import { palletMoveColumn } from "@/components/stock/pallet-columns";

import { boardSize } from "@/components/stock/part-no";
import { PartStocktakes } from "@/components/stock/part-stocktakes";
import {
  formatLinFt,
  formatMsf,
  formatRollWidth,
  formatTons,
  isRoll,
  type RollSpec,
  rollPriceText,
  rollQuantityText,
} from "@/components/stock/roll-figures";
import type { SplitPalletTarget } from "@/components/stock/split-pallet-dialog";

import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import {
  dateTime,
  formatDate,
  formatInteger,
  label,
  money,
  price,
  qty,
  stockReference,
  text,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { perWord, sheetSizeText } from "@/lib/units";
import { partDetailAtom, partMovementsAtom } from "@/rpc/stock";

const AdjustPalletsDialog = openedLater(() =>
  import("@/components/stock/adjust-pallets-dialog").then((m) => m.AdjustPalletsDialog),
);
const AllocatePalletDialog = openedLater(() =>
  import("@/components/stock/allocate-pallet-dialog").then((m) => m.AllocatePalletDialog),
);
const MovePalletDialog = openedLater(() =>
  import("@/components/stock/move-pallet-dialog").then((m) => m.MovePalletDialog),
);
const PartFormDialog = openedLater(() =>
  import("@/components/stock/part-form-dialog").then((m) => m.PartFormDialog),
);
const SplitPalletDialog = openedLater(() =>
  import("@/components/stock/split-pallet-dialog").then((m) => m.SplitPalletDialog),
);
const TransferStockDialog = openedLater(() =>
  import("@/components/stock/transfer-stock-dialog").then((m) => m.TransferStockDialog),
);
const WarehouseUseDialog = openedLater(() =>
  import("@/components/stock/warehouse-use-dialog").then((m) => m.WarehouseUseDialog),
);

export const Route = createFileRoute("/_staff/stock/$partId")({ component: PartPage });

/** What a roll weighs, in the four units staff use: tons, pounds, MSF and linear feet. */
const rollColumns = (roll: RollSpec): ReadonlyArray<Column<StockPallet>> => {
  const figures = (p: StockPallet) => rollFigures(p.quantity, roll.rollWidthIn, roll.lbPerMsf);
  return [
    {
      header: "Weight",
      cell: (p) => formatTons(figures(p).tons),
      numeric: true,
      sort: (p) => p.quantity,
    },
    { header: "Pounds", cell: (p) => `${formatInteger(p.quantity)} lb`, numeric: true },
    { header: "MSF", cell: (p) => formatMsf(figures(p).msf), numeric: true },
    { header: "Linear ft", cell: (p) => formatLinFt(figures(p).linFt), numeric: true },
  ];
};

/** Each roll is a pallet. */
const palletColumns = (roll: RollSpec | null): ReadonlyArray<Column<StockPallet>> => [
  {
    header: roll ? "Roll" : "Pallet",
    cell: (p) => (
      <span className="font-mono">
        {p.id}
        {p.overrun && <span className="text-muted-foreground font-sans"> · Overrun</span>}
      </span>
    ),
    sort: (p) => p.id,
  },
  { header: "Location", cell: (p) => text(p.locationCode), sort: (p) => p.locationCode },
  {
    header: "Warehouse",
    cell: (p) => text(p.warehouseCode),
    sort: (p) => p.warehouseCode,
    priority: 3,
  },
  {
    header: "Type",
    cell: (p) => text(p.palletTypeCode),
    sort: (p) => p.palletTypeCode,
    priority: roll ? 3 : 1,
  },
  {
    header: "Reference",
    cell: (p) => <OneLine>{stockReference(p.reference)}</OneLine>,
    sort: (p) => p.reference,
    priority: 1,
  },
  ...(roll
    ? rollColumns(roll)
    : [
        {
          header: "Quantity",
          cell: (p: StockPallet) => qty(p.quantity),
          numeric: true,
          sort: (p: StockPallet) => p.quantity,
        },
      ]),
  { header: "Unit cost", cell: (p) => price(p.unitCost), numeric: true, sort: (p) => p.unitCost },
  {
    header: "Job",
    cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free"),
    sort: (p) => p.worksOrderNo,
  },
  {
    header: "Created",
    cell: (p) => dateTime(p.createdAt),
    sort: (p) => p.createdAt,
    priority: 3,
  },
];

/**
 * Board is kept by the sheet: each row is the sheets left from one receipt, with the PO on its
 * load tag (docs/departures.md, "Board is tracked by the sheet, by PO"). No pallets or bins.
 */
const lotColumns: ReadonlyArray<Column<StockPallet>> = [
  {
    header: "PO",
    cell: (p) => <span className="font-mono">{poRefText(p.poRef)}</span>,
    sort: (p) => p.poRef,
  },
  { header: "Sheets", cell: (p) => qty(p.quantity), numeric: true, sort: (p) => p.quantity },
  {
    header: "Cost / sheet",
    cell: (p) => price(p.unitCost),
    numeric: true,
    sort: (p) => p.unitCost,
  },
  {
    header: "Held for",
    cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free"),
    sort: (p) => p.worksOrderNo,
  },
  {
    header: "Received",
    cell: (p) => formatDate(p.createdAt),
    sort: (p) => p.createdAt,
  },
];

/** Load tag, on an open pallet's row: board is kept by the sheet and has none. */
const loadTagColumn: Column<StockPallet> = {
  header: "",
  keep: true,
  cell: (p) =>
    p.partKind !== "board" && p.quantity > 0 ? (
      <LoadTagLink
        palletIds={[p.id]}
        label={`Load tag for pallet ${p.id}`}
        size="sm"
        variant="ghost"
      />
    ) : null,
};

/** Split, on a finished pallet's row. */
const splitColumn = (onSplit: (pallet: SplitPalletTarget) => void): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) => (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Split pallet ${p.id}`}
      disabled={p.quantity <= 1}
      onClick={() => onSplit({ id: p.id, partNo: p.partNo, quantity: p.quantity, jobNo: p.jobNo })}
    >
      <ScissorsIcon />
      Split
    </Button>
  ),
});

const movementColumns: ReadonlyArray<Column<StockMovement>> = [
  { header: "Date", cell: (m) => formatDate(m.movedOn), sort: (m) => m.movedOn },
  {
    header: "Keyed",
    priority: 2,
    cell: (m) => dateTime(m.occurredAt),
    sort: (m) => m.occurredAt,
  },
  {
    header: "Pallet",
    cell: (m) => <span className="font-mono">{m.palletId}</span>,
    sort: (m) => m.palletId,
    priority: 3,
  },
  { header: "Type", cell: (m) => label(m.type), sort: (m) => label(m.type) },
  {
    header: "Reference",
    cell: (m) => <OneLine>{stockReference(m.reference)}</OneLine>,
    sort: (m) => m.reference,
    priority: 1,
  },
  {
    header: "Reason code",
    cell: (m) => text(m.reasonCode),
    sort: (m) => m.reasonCode,
    priority: 3,
  },
  {
    header: "Reason",
    cell: (m) => <OneLine fill>{m.reasonText}</OneLine>,
    sort: (m) => m.reasonText,
    className: "w-full",
  },
  {
    header: "By",
    priority: 2,
    cell: (m) => <OneLine>{m.createdByName}</OneLine>,
    sort: (m) => m.createdByName,
  },
  {
    header: "Adjustment",
    cell: (m) => (m.quantityDelta > 0 ? `+${qty(m.quantityDelta)}` : qty(m.quantityDelta)),
    numeric: true,
    sort: (m) => m.quantityDelta,
  },
  {
    header: "Stock on hand",
    cell: (m) => qty(m.stockAfter),
    numeric: true,
    sort: (m) => m.stockAfter,
  },
];

function PartPage() {
  const { partId } = Route.useParams();
  const id = recordNo(partId);
  if (!Number.isInteger(id) || id <= 0) {
    return (
      <Page title="Part">
        <ErrorMessage message={"That part doesn't exist."} />
      </Page>
    );
  }
  return <PartDetail id={id} />;
}

function PartDetail({ id }: { id: number }) {
  const atom = partDetailAtom(id);
  const movementsAtom = partMovementsAtom(id, 50);
  // Start the movements query with the part's, not once the part has loaded.
  useAtomMount(movementsAtom);
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const [moving, setMoving] = useState<MovePalletTarget | null>(null);

  return (
    <QueryView
      atom={atom}
      loading={
        <DetailPageSkeleton
          title={
            <span className="flex flex-wrap items-center gap-2">
              Part <span className="font-mono">#{id}</span>
            </span>
          }
        />
      }
    >
      {(part) => {
        const roll = isRoll(part) ? part : null;
        const amount = (value: number) =>
          roll && value !== 0 ? rollQuantityText(value, roll) : qty(value);
        const size = boardSize(part.partNo, part.deckle16ths, part.chop16ths);
        return (
          <Page
            title={
              <span className="flex flex-wrap items-center gap-2">
                {size && <span className="tabular">{size}</span>}
                <span className={size ? "text-muted-foreground font-mono text-base" : "font-mono"}>
                  {part.partNo}
                </span>
                <span className="text-muted-foreground text-base font-normal">
                  {categoryLabels[part.category]}
                </span>
                {!part.active && <StatusBadge status="inactive" />}
              </span>
            }
            description={part.description || undefined}
            actions={
              <>
                <HistoryButton kind="part" recordKey={part.id} title={part.partNo} />
                <PartActions part={part} />
              </>
            }
          >
            <CrumbLabel label={part.partNo} />
            <Section title="Stock">
              <DetailList
                items={[
                  ["Physical", amount(part.physical)],
                  ["Allocated to jobs", amount(part.allocated)],
                  ["Free", amount(part.free)],
                  ["On order", amount(part.onOrder)],
                  ["Minimum", amount(part.minStock)],
                  ["Re-order level", amount(part.reorderLevel)],
                  ...(part.kind === "finished"
                    ? ([["Maximum", part.maxStock === null ? "—" : amount(part.maxStock)]] as const)
                    : []),
                ]}
              />
            </Section>
            <Section title="Part">
              <DetailList
                items={[
                  ["Customer", part.customerCode ? <CustomerLink code={part.customerCode} /> : "—"],
                  ["Grade", text(part.grade)],
                  ...(roll
                    ? ([
                        ["Roll width", formatRollWidth(roll.rollWidthIn)],
                        ["Basis weight", `${qty(roll.lbPerMsf)} lb / MSF`],
                        ...(showCosts && part.sheetCost !== null
                          ? ([
                              [
                                "Cost",
                                `${money(part.sheetCost)} / lb · ${rollPriceText(
                                  part.sheetCost * LB_PER_TON,
                                  roll.lbPerMsf,
                                )}`,
                              ],
                            ] as const)
                          : []),
                      ] as const)
                    : []),
                  [
                    "Sheet size",
                    part.deckle16ths != null && part.chop16ths != null
                      ? `${sheetSizeText(part.deckle16ths, part.chop16ths)} (W × L)`
                      : "—",
                  ],
                  ["Sheet area", part.sheetFt2 == null ? "—" : `${qty(part.sheetFt2)} ft²`],
                  ["Unit", perWord(part.unitCode)],
                  ["Type", categoryLabels[part.category]],
                  ["Used in our warehouse", part.warehouseUse ? "Yes" : "No"],
                  ...(part.overrun > 0
                    ? [
                        [
                          "Overrun",
                          `${amount(part.overrun)} (a closed-out job's leftovers)`,
                        ] as const,
                      ]
                    : []),
                  ...(showCosts ? [["Sheet cost", money(part.sheetCost)] as const] : []),
                  ["Added", dateTime(part.createdAt)],
                ]}
              />
            </Section>
            {part.kind === "board" ? (
              <Section
                title="Sheets by PO"
                actions={
                  <Link
                    to="/stock/board-trace"
                    className="text-primary text-sm underline-offset-4 hover:underline"
                  >
                    Trace a board PO
                  </Link>
                }
              >
                <DataTable
                  rows={part.pallets}
                  columns={
                    showCosts ? lotColumns : lotColumns.filter((c) => c.header !== "Cost / sheet")
                  }
                  rowKey={(p) => p.id}
                  empty="No sheets in stock."
                />
              </Section>
            ) : (
              <Section
                title="Open pallets"
                actions={
                  <Link
                    to="/stock/pallets"
                    search={{ part: part.id }}
                    className="text-primary text-sm underline-offset-4 hover:underline"
                  >
                    All pallets of this part
                  </Link>
                }
              >
                <DataTable
                  rows={part.pallets}
                  columns={[
                    ...(showCosts
                      ? palletColumns(roll)
                      : palletColumns(roll).filter((c) => c.header !== "Unit cost")),
                    loadTagColumn,
                    ...(canCall("movePallet") ? [palletMoveColumn(setMoving)] : []),
                    ...(part.kind === "finished" && canCall("splitPallet")
                      ? [splitColumn(setSplitting)]
                      : []),
                  ]}
                  rowKey={(p) => p.id}
                  empty="No stock on pallets."
                />
                <MovePalletDialog
                  open={moving !== null}
                  onOpenChange={(open) => !open && setMoving(null)}
                  pallets={moving ? [moving] : []}
                />
                <SplitPalletDialog
                  pallet={splitting}
                  onOpenChange={(open) => !open && setSplitting(null)}
                />
              </Section>
            )}
            <Section
              title="Recent movements"
              actions={
                <Link
                  to="/stock/movements"
                  search={{ part: part.id }}
                  className="text-primary text-sm underline-offset-4 hover:underline"
                >
                  Full stock audit
                </Link>
              }
            >
              <QueryView atom={movementsAtom}>
                {(rows) => (
                  <DataTable
                    rows={rows}
                    columns={movementColumns}
                    rowKey={(m) => m.id}
                    limit={50}
                    empty="No movements."
                  />
                )}
              </QueryView>
            </Section>
            <PartStocktakes partId={part.id} />
          </Page>
        );
      }}
    </QueryView>
  );
}

/**
 * Adjust, transfer, allocate and edit, with their dialogs, for the ones the user may do: the
 * same actions as the part's sheet on the stock list. Then the links only this page has: the
 * part's invoices, and recosting for a board.
 */
function PartActions({ part }: { readonly part: StockPartDetail }) {
  const { canCall } = useAccess();
  const [open, setOpen] = useState<
    "adjust" | "warehouseUse" | "transfer" | "allocate" | "edit" | null
  >(null);
  const close = (isOpen: boolean) => !isOpen && setOpen(null);
  return (
    <>
      {canCall("adjustPalletStock") ? (
        <Button variant="outline" onClick={() => setOpen("adjust")}>
          <SlidersHorizontalIcon />
          Adjust stock
        </Button>
      ) : (
        <AdjustStockNotAllowed />
      )}
      {canCall("recordWarehouseUse") && offersWarehouseUse(part) && (
        <Button variant="outline" onClick={() => setOpen("warehouseUse")} disabled={part.free <= 0}>
          <WarehouseIcon />
          Used in warehouse
        </Button>
      )}
      {canCall("transferStock") && (
        <Button variant="outline" onClick={() => setOpen("transfer")} disabled={part.free <= 0}>
          <ArrowLeftRightIcon />
          Transfer
        </Button>
      )}
      {canCall("allocatePallet") && (
        <Button
          variant="outline"
          onClick={() => setOpen("allocate")}
          disabled={part.pallets.length === 0}
        >
          <LinkIcon />
          Allocate
        </Button>
      )}
      {canCall("updatePart") && (
        <Button variant="outline" onClick={() => setOpen("edit")}>
          <PencilIcon />
          Edit part
        </Button>
      )}
      {canCall("listInvoices") && (
        // OrderlineBOX's invoice lookup by part: every invoice and credit note with a line for it.
        <Button variant="outline" asChild>
          <Link to="/invoices" search={{ part: part.id }}>
            <ReceiptTextIcon />
            Invoices
          </Link>
        </Button>
      )}
      {part.kind === "board" && canCall("previewSpecRecost") && (
        // OrderlineBOX's Recost on Stock Board Prices: the items made from this board, costed
        // again from the price books (docs/departures.md, "Bulk price changes").
        <Button variant="outline" asChild>
          <Link to="/specs/recost" search={{ board: part.id }}>
            <RefreshCwIcon />
            Recost items
          </Link>
        </Button>
      )}
      <AdjustPalletsDialog part={open === "adjust" ? part : null} onOpenChange={close} />
      <WarehouseUseDialog part={open === "warehouseUse" ? part : null} onOpenChange={close} />
      <TransferStockDialog part={open === "transfer" ? part : null} onOpenChange={close} />
      <AllocatePalletDialog part={open === "allocate" ? part : null} onOpenChange={close} />
      <PartFormDialog mode={open === "edit" ? { kind: "edit", part } : null} onOpenChange={close} />
    </>
  );
}
