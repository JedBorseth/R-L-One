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
  SlidersHorizontalIcon,
  WarehouseIcon,
} from "lucide-react";
import { useState } from "react";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { HistoryButton } from "@/components/history/history-sheet";
import { CustomerLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { StatusBadge } from "@/components/status-badge";
import { AdjustStockNotAllowed } from "@/components/stock/adjust-stock-action";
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
import { only, wide } from "@/components/tooling/columns";
import {
  jobOrFree,
  loadTagColumn,
  referenceColumn,
  splitColumn,
} from "@/components/tooling/pallet-columns";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatInteger, label, money, price, qty, text } from "@/lib/format";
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
  const of = (p: StockPallet) => rollFigures(p.quantity, roll.rollWidthIn, roll.lbPerMsf);
  return [
    {
      header: "Weight",
      cell: (p) => formatTons(of(p).tons),
      numeric: true,
      sort: (p) => p.quantity,
    },
    { header: "Pounds", cell: (p) => `${formatInteger(p.quantity)} lb`, numeric: true },
    { header: "MSF", cell: (p) => formatMsf(of(p).msf), numeric: true },
    { header: "Linear ft", cell: (p) => formatLinFt(of(p).linFt), numeric: true },
  ];
};

/** Each roll is a pallet. */
const palletColumns = (
  roll: RollSpec | null,
  showCosts: boolean,
): ReadonlyArray<Column<StockPallet>> => [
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
  column("Location", (p) => p.locationCode),
  column("Warehouse", (p) => p.warehouseCode, text, { priority: 3 }),
  column("Type", (p) => p.palletTypeCode, text, { priority: roll ? 3 : 1 }),
  referenceColumn(1),
  ...(roll ? rollColumns(roll) : [figures("Quantity", (p: StockPallet) => p.quantity)]),
  ...only<Column<StockPallet>>(
    showCosts,
    figures("Unit cost", (p) => p.unitCost, price),
  ),
  column("Job", (p) => p.worksOrderNo, jobOrFree),
  column("Created", (p) => p.createdAt, dateTime, { priority: 3 }),
];

/**
 * Board is kept by the sheet: each row is the sheets left from one receipt, with the PO on its
 * load tag (docs/departures.md, "Board is tracked by the sheet, by PO"). No pallets or bins.
 */
const lotColumns = (showCosts: boolean): ReadonlyArray<Column<StockPallet>> => [
  {
    header: "PO",
    cell: (p) => <span className="font-mono">{poRefText(p.poRef)}</span>,
    sort: (p) => p.poRef,
  },
  figures("Sheets", (p) => p.quantity),
  ...only<Column<StockPallet>>(
    showCosts,
    figures("Cost / sheet", (p) => p.unitCost, price),
  ),
  column("Held for", (p) => p.worksOrderNo, jobOrFree),
  column("Received", (p) => p.createdAt, formatDate),
];

const movementColumns: ReadonlyArray<Column<StockMovement>> = [
  column("Date", (m) => m.movedOn, formatDate),
  column("Keyed", (m) => m.occurredAt, dateTime, { priority: 2 }),
  column(
    "Pallet",
    (m) => m.palletId,
    (id) => <span className="font-mono">{id}</span>,
    {
      priority: 3,
    },
  ),
  column("Type", (m) => label(m.type)),
  referenceColumn(1),
  column("Reason code", (m) => m.reasonCode, text, { priority: 3 }),
  wide("Reason", (m) => m.reasonText),
  column("By", (m) => m.createdByName, oneLine, { priority: 2 }),
  figures(
    "Adjustment",
    (m) => m.quantityDelta,
    (n) => (n > 0 ? `+${qty(n)}` : qty(n)),
  ),
  figures("Stock on hand", (m) => m.stockAfter),
];

const textLink = "text-primary text-sm underline-offset-4 hover:underline";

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
        const roll = isRoll(part) && part;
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
                  part.kind === "finished" && [
                    "Maximum",
                    part.maxStock === null ? "—" : amount(part.maxStock),
                  ],
                ]}
              />
            </Section>
            <Section title="Part">
              <DetailList
                items={[
                  ["Customer", part.customerCode ? <CustomerLink code={part.customerCode} /> : "—"],
                  ["Grade", text(part.grade)],
                  roll && ["Roll width", formatRollWidth(roll.rollWidthIn)],
                  roll && ["Basis weight", `${qty(roll.lbPerMsf)} lb / MSF`],
                  roll &&
                    showCosts &&
                    part.sheetCost !== null && [
                      "Cost",
                      `${money(part.sheetCost)} / lb · ${rollPriceText(
                        part.sheetCost * LB_PER_TON,
                        roll.lbPerMsf,
                      )}`,
                    ],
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
                  part.overrun > 0 && [
                    "Overrun",
                    `${amount(part.overrun)} (a closed-out job's leftovers)`,
                  ],
                  showCosts && ["Sheet cost", money(part.sheetCost)],
                  ["Added", dateTime(part.createdAt)],
                ]}
              />
            </Section>
            {part.kind === "board" ? (
              <Section
                title="Sheets by PO"
                actions={
                  <Link to="/stock/board-trace" className={textLink}>
                    Trace a board PO
                  </Link>
                }
              >
                <DataTable
                  rows={part.pallets}
                  columns={lotColumns(showCosts)}
                  rowKey={(p) => p.id}
                  empty="No sheets in stock."
                />
              </Section>
            ) : (
              <Section
                title="Open pallets"
                actions={
                  <Link to="/stock/pallets" search={{ part: part.id }} className={textLink}>
                    All pallets of this part
                  </Link>
                }
              >
                <DataTable
                  rows={part.pallets}
                  columns={[
                    ...palletColumns(roll || null, showCosts),
                    loadTagColumn,
                    ...only(canCall("movePallet"), palletMoveColumn(setMoving)),
                    ...only(
                      part.kind === "finished" && canCall("splitPallet"),
                      splitColumn(setSplitting),
                    ),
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
                <Link to="/stock/movements" search={{ part: part.id }} className={textLink}>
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
