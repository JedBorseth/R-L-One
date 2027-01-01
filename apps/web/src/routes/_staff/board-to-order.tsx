import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardDecision,
  type BoardHint,
  type BoardProposal,
  type BoardSupplierOption,
  bandPrice,
  boardLineValue,
  boardMsf,
  boardOrderHints,
  HOME_PRICE_CURRENCY,
  INNER_SLEEVE_COMPONENT,
  IsoDate,
  inchesText,
  type JobWithoutBoard,
  type MaterialStockLine,
  type PriceCurrency,
  type PurchaseOrder,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  BoxesIcon,
  CircleAlertIcon,
  InfoIcon,
  LayersIcon,
  LightbulbIcon,
  Loader2Icon,
  PackageCheckIcon,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Code,
  EmptyMessage,
  Page,
  PageHeader,
  Panel,
  StatusBadge,
  type Tone,
} from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, DateFilter, FilterBar } from "@/components/filters";
import { JobLink, OrderRef, PurchaseOrderLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import {
  BoardDecisionStatusBadge,
  decisionText,
  NeededBy,
} from "@/components/purchasing/board-decisions";
import { BoardPricesButton } from "@/components/purchasing/board-prices-button";
import { BoughtInLinesToOrder } from "@/components/purchasing/bought-in-to-order";
import { CustomerCell } from "@/components/purchasing/cells";
import { FieldWarning } from "@/components/purchasing/field-warning";
import { KitPartsToOrder } from "@/components/purchasing/kit-parts-to-order";
import { withMillScoresLabel } from "@/components/purchasing/mill-scores";
import {
  afterRunText,
  badPriceText,
  dayPassedText,
  isBadPrice,
  manyTimesText,
} from "@/components/purchasing/order-checks";
import {
  ChosenStockSheet,
  type StockBoardJob,
  StockBoardPicker,
  type StockSheetUse,
  StockShortfall,
} from "@/components/purchasing/stock-board-picker";
import { supplierNote } from "@/components/purchasing/supplier-note";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { lacksPieces } from "@/components/specs/item-gaps-note";
import { PartitionWorking } from "@/components/specs/spec-partition";
import { PartNo } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useWideScreen } from "@/hooks/use-wide-screen";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { date, formatMoneyIn, formatNumber, moneyUnit, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cadTwin } from "@/lib/price-twin";
import { day, searchParams } from "@/lib/search-params";
import { sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import {
  boardDecisionKeys,
  openBoardDecisionsAtom,
  stockBoardForJobAtom,
} from "@/rpc/board-decisions";
import {
  holdFreeBoardForJobAtom,
  jobBoardProposalsInRangeAtom,
  jobsWithoutBoardInRangeAtom,
  purchasingKey,
  raiseJobBoardPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/** Board Shortages' due range (OrderlineBOX `PCKe009`): jobs due between two dates. */
const boardToOrderSearch = searchParams({ from: day, to: day });

export const Route = createFileRoute("/_staff/board-to-order")({
  validateSearch: boardToOrderSearch,
  component: BoardToOrderPage,
});

type DueRange = { readonly dueFrom?: IsoDate; readonly dueTo?: IsoDate };

const useDueRange = (): DueRange => {
  const search = Route.useSearch();
  return useMemo(
    () => ({
      ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
      ...(search.to ? { dueTo: search.to as IsoDate } : {}),
    }),
    [search.from, search.to],
  );
};

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one proposal. */
interface Draft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly sheets: number | undefined;
  /** A price per MSF typed over the supplier's; undefined = the supplier's for the area. */
  readonly price: number | undefined;
  readonly dueOn: string;
  /** A sheet with mill scores: order it with them (the default) or plain. */
  readonly withMillScores: boolean;
}

/**
 * A proposal's key: its job, and its component (a spec's second component and a laminated
 * item's inner sleeve have their own).
 */
const keyOf = (p: BoardProposal) => `${p.worksOrderNo}/${p.component}`;

/** The component a proposal is for, as its badge says: null for the first. */
const componentLabel = (p: BoardProposal) =>
  p.component === 1
    ? null
    : p.component === INNER_SLEEVE_COMPONENT
      ? "Inner sleeve"
      : `Component ${p.component}`;

/** How a proposal is named in labels: "job 123", "job 123 component 2", "job 123 inner sleeve". */
const nameOf = (p: BoardProposal) => {
  const label = componentLabel(p);
  return label === null ? `job ${p.worksOrderNo}` : `job ${p.worksOrderNo} ${label.toLowerCase()}`;
};

/** Something to order: no problem, and free sheets of its size don't cover it already. */
const canOrder = (p: BoardProposal) => p.problem === null && p.sheets > 0;

const draftOf = (p: BoardProposal): Draft => ({
  ticked: false,
  supplierCode: p.supplierCode ?? "",
  sheets: p.sheets,
  price: undefined,
  dueOn: p.requiredBy,
  withMillScores: true,
});

function BoardToOrderPage() {
  return (
    <Page width="full">
      <ToOrderTabs current="board" />
      <PageHeader
        title="Board to order"
        description="Jobs that need corrugated sheets and are short of them. Each line is the board RL One proposes: the sheets the job needs, less any already on order, held or issued (a top-up), and less free sheets of the job's own size left over from other jobs. An item with a second component gets a second line for that component's sheet, and a laminated item whose inner sleeve is bought for the job gets a line for the sleeve's sheets. Check the hints, change what you need, tick the lines and raise the POs. Bought-in parts for kits are listed below the board."
      />
      <DueRangeFilter />
      <ClientOnly fallback={<LoadingState />}>
        <BoardToOrderContent />
        <JobsWithoutBoardPanel />
        <KitPartsToOrder />
        <BoughtInLinesToOrder />
        <BoardStockPanel />
      </ClientOnly>
    </Page>
  );
}

/** Only jobs due in a range: the board they need, and the jobs with no board on the item. */
function DueRangeFilter() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return (
    <FilterBar frozen={false}>
      <DateFilter
        label="Jobs due from"
        value={search.from}
        onChange={(from) => setSearch({ from })}
      />
      <DateFilter label="Jobs due to" value={search.to} onChange={(to) => setSearch({ to })} />
    </FilterBar>
  );
}

/**
 * Board stock, on order, what open jobs need and what is left, per board part (OrderlineBOX's
 * Material Stock List, `PCKp015`, offered on Board Shortages): the stock report's board rows.
 */
function BoardStockPanel() {
  const canList = useAccess().canCall("materialStockList");
  const [stockBoardOnly, setStockBoardOnly] = useState(false);
  if (!canList) return null;
  return (
    <Panel
      title="Board inventory"
      description="Each board grade and sheet size: sheets on hand, on order and still needed by every open job, and what is left, the same figures as Inventory › Board inventory. Sheets set aside because they are not what was ordered are not on hand. Below 0 is short: order stock sheets on Re-order stock sheets, and a job's own board above."
      action={
        <div className="flex items-center gap-3">
          <Link
            to="/stock/board"
            search={{ reorder: true }}
            className="text-sm font-medium underline-offset-4 hover:underline"
          >
            Re-order stock sheets
          </Link>
          <CheckboxFilter
            label="Stock board only"
            checked={stockBoardOnly}
            onChange={setStockBoardOnly}
          />
        </div>
      }
      contentClassName="px-0 pb-1"
    >
      <BoardStockTable stockBoardOnly={stockBoardOnly} />
    </Panel>
  );
}

function BoardStockTable({ stockBoardOnly }: { readonly stockBoardOnly: boolean }) {
  const result = useAtomValue(
    RlOneClient.query(
      "materialStockList",
      { kind: "board", ...(stockBoardOnly ? { stockBoardOnly: true } : {}) },
      { reactivityKeys: [purchasingKey, stockKey] },
    ),
  );
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  if (!AsyncResult.isSuccess(result)) return <Skeleton className="mx-5 h-24 rounded-lg" />;
  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground px-5 py-3 text-sm">
        No board is in stock, on order or needed.
      </p>
    );
  }
  return (
    <div className="px-5 pb-4">
      <DataTable
        rows={rows}
        columns={boardStockColumns}
        rowKey={(r) => r.partId}
        label="Board inventory"
      />
    </div>
  );
}

const boardStockColumns: ReadonlyArray<Column<MaterialStockLine>> = [
  {
    header: "Board",
    cell: (r) => (
      <PartNo partNo={r.partNo} inline>
        {r.isStockBoard ? (
          <span className="text-muted-foreground font-normal"> · stock</span>
        ) : null}
      </PartNo>
    ),
    sort: (r) => r.partNo,
  },
  { header: "Grade", priority: 2, cell: (r) => r.grade ?? "—", sort: (r) => r.grade },
  {
    header: "On hand",
    numeric: true,
    cell: (r) => formatNumber(r.physical - r.setAside),
    sort: (r) => r.physical - r.setAside,
  },
  {
    header: "Set aside",
    priority: 2,
    numeric: true,
    cell: (r) =>
      r.setAside === 0 ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="text-warning-ink">{formatNumber(r.setAside)}</span>
      ),
    sort: (r) => r.setAside,
  },
  {
    header: "On order",
    numeric: true,
    cell: (r) => formatNumber(r.onOrder),
    sort: (r) => r.onOrder,
  },
  {
    header: "Required",
    numeric: true,
    cell: (r) => formatNumber(r.required),
    sort: (r) => r.required,
  },
  {
    header: "Available",
    numeric: true,
    cell: (r) => (
      <span className={cn("font-medium", r.available < 0 && "text-critical-ink")}>
        {formatNumber(r.available)}
      </span>
    ),
    sort: (r) => r.available,
  },
];

function LoadingState() {
  return (
    <div className="grid gap-4">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-40 rounded-xl" />
      ))}
    </div>
  );
}

/** Jobs Board to order cannot propose because their spec names no board (3.1). */
function JobsWithoutBoardPanel() {
  const canList = useAccess().canCall("listJobsWithoutBoard");
  if (!canList) return null;
  return <JobsWithoutBoardList />;
}

function JobsWithoutBoardList() {
  const canSetBoard = useAccess().can("estimating.edit");
  const jobs = AsyncResult.getOrElse(
    useAtomValue(jobsWithoutBoardInRangeAtom(useDueRange())),
    () => [] as ReadonlyArray<JobWithoutBoard>,
  );
  if (jobs.length === 0) return null;
  return (
    <Panel
      title="Jobs with no board on the item"
      description={`These jobs need board, but their item names no grade or stock sheet, so none can be proposed above. ${
        canSetBoard
          ? "Set the board on the item"
          : `${whoCan("estimating.edit")} can set the board on the item`
      }, or order it by hand.`}
    >
      <DataTable
        rows={jobs}
        columns={withoutBoardColumns}
        rowKey={(j) => j.worksOrderNo}
        label="Jobs with no board on the item"
      />
    </Panel>
  );
}

/** The columns that say whose job a row is for, on both lists of jobs. */
const orderColumn = <T extends JobOf>(): Column<T> => ({
  header: "Order",
  priority: 2,
  cell: (j) =>
    j.salesOrderNo === null ? (
      <OneLine />
    ) : (
      <OneLine
        text={orderText({ customerPo: j.customerPo, orderNo: j.salesOrderNo, lineNo: j.lineNo })}
        className="max-w-36"
      >
        <OrderRef link customerPo={j.customerPo} orderNo={j.salesOrderNo} lineNo={j.lineNo} />
      </OneLine>
    ),
  sort: (j) => j.salesOrderNo,
});

const itemColumns = <T extends JobOf>(): ReadonlyArray<Column<T>> => [
  {
    header: "Customer",
    priority: 0,
    cell: (j) => <CustomerCell code={j.customerCode} name={j.customerName} />,
    sort: (j) => j.customerName ?? j.customerCode,
  },
  {
    header: "Item",
    priority: 2,
    cell: (j) => <SpecLink specNo={j.specNo} versionNo={j.versionNo} />,
    sort: (j) => j.specNo,
  },
  {
    header: "Description",
    priority: 3,
    className: fillColumn,
    cell: (j) => <OneLine fill text={j.description} />,
    sort: (j) => j.description,
  },
  {
    header: "Qty",
    priority: 2,
    numeric: true,
    cell: (j) => qty(j.jobQuantity),
    sort: (j) => j.jobQuantity,
  },
];

type JobOf = Pick<
  JobWithoutBoard,
  | "salesOrderNo"
  | "customerPo"
  | "lineNo"
  | "customerCode"
  | "customerName"
  | "specNo"
  | "versionNo"
  | "description"
  | "jobQuantity"
>;

const withoutBoardColumns: ReadonlyArray<Column<JobWithoutBoard>> = [
  {
    header: "Job",
    cell: (j) => (
      <span className="font-medium">
        <JobLink woNo={j.worksOrderNo}>{j.worksOrderNo}</JobLink>
      </span>
    ),
    sort: (j) => j.worksOrderNo,
  },
  orderColumn(),
  ...itemColumns<JobWithoutBoard>(),
  { header: "Due", cell: (j) => date(j.jobDueOn), sort: (j) => j.jobDueOn },
];

function BoardToOrderContent() {
  const result = useAtomValue(jobBoardProposalsInRangeAtom(useDueRange()));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the board to order"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((proposals) => <BoardToOrderLoaded proposals={proposals} />)
    .render();
}

function BoardToOrderLoaded({ proposals }: { readonly proposals: ReadonlyArray<BoardProposal> }) {
  const raise = useAtomSet(raiseJobBoardPurchaseOrdersAtom, { mode: "promiseExit" });
  const canRaise = useAccess().canCall("raiseJobBoardPurchaseOrders");
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);
  // Jobs sent for a board decision: the buyer sees it before ordering over it.
  const decisionsResult = useAtomValue(openBoardDecisionsAtom);
  const decisions = useMemo(
    () =>
      new Map(
        (AsyncResult.isSuccess(decisionsResult) ? decisionsResult.value : []).map((d) => [
          d.woNo,
          d,
        ]),
      ),
    [decisionsResult],
  );

  const draft = (p: BoardProposal) => drafts.get(keyOf(p)) ?? draftOf(p);
  const setDraft = (p: BoardProposal, patch: Partial<Draft>) =>
    setDrafts((m) => new Map(m).set(keyOf(p), { ...draft(p), ...patch }));
  const jobCount = new Set(proposals.map((p) => p.worksOrderNo)).size;

  const orderable = proposals.filter(canOrder);
  const ticked = orderable.filter((p) => draft(p).ticked);

  /** Each ticked line's MSF and value, by supplier: what each PO will be. */
  const lines = useMemo<ReadonlyArray<ProposalLine>>(
    () =>
      proposals.map((p) => {
        const d = drafts.get(keyOf(p)) ?? draftOf(p);
        const sheets = d.sheets ?? 0;
        const option = p.suppliers.find((s) => s.supplierCode === d.supplierCode);
        const listPrice = option ? bandPrice(option.bands, sheets * p.sheetFt2) : null;
        const price = isBadPrice(d.price)
          ? null
          : (d.price ?? listPrice ?? option?.lastPaid?.pricePerMsf ?? null);
        return {
          proposal: p,
          draft: d,
          option,
          msf: boardMsf(sheets, p.sheetFt2),
          price,
          lastPaid: d.price === undefined && listPrice === null ? option?.lastPaid : undefined,
          value: price === null ? null : boardLineValue(sheets, p.sheetFt2, price),
        };
      }),
    [proposals, drafts],
  );
  /** The MSF of the other ticked lines on the PO a ticked line is for. */
  const otherMsf = (l: ProposalLine) =>
    l.draft.ticked
      ? lines
          .filter(
            (o) =>
              o !== l &&
              o.draft.ticked &&
              canOrder(o.proposal) &&
              o.option?.supplierCode === l.option?.supplierCode,
          )
          .reduce((sum, o) => sum + o.msf, 0)
      : 0;
  const pos = useMemo(() => {
    const bySupplier = new Map<
      string,
      PriceCurrency & { name: string; lines: number; msf: number; value: number }
    >();
    for (const l of lines) {
      if (!l.draft.ticked || !canOrder(l.proposal) || !l.option) continue;
      const po = bySupplier.get(l.option.supplierCode) ?? {
        name: l.option.supplierName,
        currencyCode: l.option.currencyCode,
        exchangeRate: l.option.exchangeRate,
        lines: 0,
        msf: 0,
        value: 0,
      };
      po.lines += 1;
      po.msf += l.msf;
      po.value += l.value ?? 0;
      bySupplier.set(l.option.supplierCode, po);
    }
    return [...bySupplier.entries()];
  }, [lines]);

  const submit = async () => {
    setError(null);
    const payload = [];
    for (const l of lines) {
      const p = l.proposal;
      if (!l.draft.ticked || !canOrder(p)) continue;
      if (!l.option) return setError(`Choose a supplier for ${nameOf(p)}.`);
      const sheets = l.draft.sheets;
      if (!sheets || !Number.isInteger(sheets) || sheets <= 0) {
        return setError(`Enter a whole number of sheets for ${nameOf(p)}.`);
      }
      if (isBadPrice(l.draft.price)) return setError(`${nameOf(p)}: ${badPriceText}`);
      payload.push({
        worksOrderNo: p.worksOrderNo,
        component: p.component,
        supplierCode: l.option.supplierCode,
        quantity: sheets,
        ...(l.draft.price !== undefined
          ? { pricePerMsf: l.draft.price }
          : l.lastPaid
            ? { pricePerMsf: l.lastPaid.pricePerMsf }
            : {}),
        ...(l.draft.dueOn ? { dueOn: toIsoDate(l.draft.dueOn) } : {}),
        ...(p.millScores16ths.length > 0 ? { withMillScores: l.draft.withMillScores } : {}),
      });
    }
    if (payload.length === 0) return setError("Tick the lines to order.");
    setBusy(true);
    const exit = await raise({
      payload: { lines: payload },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const nos = exit.value.map((po) => po.poNo).join(", ");
      toast.success(`${exit.value.length === 1 ? "Board PO" : "Board POs"} ${nos} raised`);
      setRaised(exit.value);
      setDrafts(new Map());
    } else {
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | { readonly message?: string }
        | undefined;
      setError(e?.message ?? "Couldn't raise the board POs. Try again.");
    }
  };

  return (
    <>
      {raised.length > 0 && (
        <div
          role="status"
          className="bg-success-soft text-success-ink flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-4 py-3 text-sm"
        >
          <PackageCheckIcon className="size-4 shrink-0" />
          <span>Raised:</span>
          {raised.map((po) => (
            <span key={po.poNo}>
              <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> ({po.supplierName},{" "}
              {formatMoneyIn(po.totalValue, po)})
            </span>
          ))}
        </div>
      )}

      {proposals.length === 0 ? (
        <Panel>
          <EmptyMessage
            icon={LayersIcon}
            title="No board to order"
            description="Every open job whose item names its board has enough of it ordered, held or issued."
          />
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-sm">
              {qty(jobCount)} {jobCount === 1 ? "job" : "jobs"} need board, by when it is needed.
              Nothing is ordered until you raise the POs.
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setDrafts(
                    (m) =>
                      new Map(
                        orderable.map((p) => [
                          keyOf(p),
                          { ...(m.get(keyOf(p)) ?? draftOf(p)), ticked: true },
                        ]),
                      ),
                  )
                }
              >
                Tick all
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={ticked.length === 0}
                onClick={() =>
                  setDrafts(
                    (m) => new Map([...m].map(([k, d]) => [k, { ...d, ticked: false }] as const)),
                  )
                }
              >
                Clear ticks
              </Button>
            </div>
          </div>

          <Panel>
            <ProposalTable
              lines={lines.map((l) => ({ ...l, hints: hintsOf(l, otherMsf(l)) }))}
              decisions={decisions}
              onChange={setDraft}
            />
          </Panel>

          <div className="bg-card shadow-card sticky bottom-4 z-15 grid gap-3 rounded-xl p-4">
            {error && (
              <div
                role="alert"
                className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
              >
                <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                {pos.length === 0 ? (
                  <span className="text-muted-foreground">Tick the lines to order.</span>
                ) : (
                  <ul className="grid gap-0.5 tabular">
                    {pos.map(([code, po]) => (
                      <li key={code}>
                        <span className="font-medium">{po.name}</span>: {po.lines}{" "}
                        {po.lines === 1 ? "line" : "lines"}, {formatNumber(po.msf)} MSF,{" "}
                        {formatMoneyIn(po.value, po)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {canRaise && (
                <Button onClick={submit} disabled={busy || ticked.length === 0}>
                  {busy && <Loader2Icon className="animate-spin" />}
                  {pos.length > 1 ? `Raise ${pos.length} board POs` : "Raise board PO"}
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** Sheets already on order, held or issued for the job. */
const covered = (p: BoardProposal) => p.orderedSheets + p.heldSheets + p.issuedSheets;

const hintTone: Record<BoardHint["kind"], string> = {
  no_price: "text-critical-ink",
  below_minimum: "text-warning-ink",
  price_break: "text-success-ink",
  cheaper_supplier: "text-success-ink",
  stock_sheet: "text-success-ink",
  tolerance: "text-muted-foreground",
};

/** A hint in a word or two, on the row. The shipping tolerance is on every line, so it has none. */
const hintBadge: Record<BoardHint["kind"], { readonly tone: Tone; readonly text: string } | null> =
  {
    no_price: { tone: "critical", text: "No price" },
    below_minimum: { tone: "warning", text: "Under minimum" },
    price_break: { tone: "success", text: "Price break" },
    cheaper_supplier: { tone: "success", text: "Cheaper supplier" },
    stock_sheet: { tone: "success", text: "Stock sheets fit" },
    tolerance: null,
  };

/** A proposal with what the buyer has made of it, and what that comes to. */
interface ProposalLine {
  readonly proposal: BoardProposal;
  readonly draft: Draft;
  readonly option: BoardSupplierOption | undefined;
  readonly msf: number;
  readonly price: number | null;
  /** The supplier has no price for the grade and none is typed: what was last paid is offered. */
  readonly lastPaid: BoardSupplierOption["lastPaid"];
  readonly value: number | null;
}

interface HintedLine extends ProposalLine {
  readonly hints: ReadonlyArray<BoardHint>;
}

const hintsOf = (
  { proposal: p, draft: d, option, lastPaid }: ProposalLine,
  otherMsf: number,
): ReadonlyArray<BoardHint> =>
  canOrder(p)
    ? boardOrderHints({
        sheets: d.sheets ?? 0,
        sheetFt2: p.sheetFt2,
        // A top-up only has to cover what the job is still short of.
        jobQuantity: p.shortBlanks,
        blankW: p.blankW,
        blankL: p.blankL,
        rotate: p.rotate,
        partition: p.partition,
        supplier: option,
        pricePerMsf: d.price ?? lastPaid?.pricePerMsf ?? null,
        suppliers: p.suppliers,
        stockSheets: p.stockSheets,
        otherMsf,
      })
    : [];

/** A proposal in test ids: "123", "123-2" for its second component, "123-sleeve". */
const tagOf = (p: BoardProposal) =>
  p.component === 1
    ? `${p.worksOrderNo}`
    : p.component === INNER_SLEEVE_COMPONENT
      ? `${p.worksOrderNo}-sleeve`
      : `${p.worksOrderNo}-${p.component}`;

/** A supplier's prices are in its own currency. */
const moneyOf = (l: ProposalLine, v: number) => formatMoneyIn(v, l.option ?? HOME_PRICE_CURRENCY);

interface FieldProps {
  readonly line: ProposalLine;
  readonly onChange: (patch: Partial<Draft>) => void;
}

/** The price a line is ordered at: the supplier's own for that many sheets until one is typed. */
function PriceField({ line: l, withUnit, onChange }: FieldProps & { readonly withUnit: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <PriceInput
        twin={cadTwin(l.option ?? HOME_PRICE_CURRENCY)}
        stacked
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        className="w-20 tabular"
        aria-label={`Price per MSF for ${nameOf(l.proposal)}`}
        aria-invalid={isBadPrice(l.draft.price) || undefined}
        placeholder={l.price === null ? "No price" : String(l.price)}
        value={l.draft.price ?? ""}
        onChange={(e) =>
          onChange({ price: e.target.value === "" ? undefined : e.target.valueAsNumber })
        }
      />
      {withUnit && (
        <span className="text-muted-foreground text-xs">{moneyUnit(l.option?.currencyCode)}</span>
      )}
    </span>
  );
}

function DueField({ line: { proposal: p, draft: d }, onChange }: FieldProps) {
  return (
    <>
      <Input
        type="date"
        className="w-34"
        aria-label={`Due date for ${nameOf(p)}`}
        value={d.dueOn}
        onChange={(e) => onChange({ dueOn: e.target.value })}
      />
      <FieldWarning text={dayPassedText(d.dueOn)} />
      <FieldWarning text={afterRunText(d.dueOn, p.runsOn)} />
    </>
  );
}

/** What a job has of its board already, and how many sheets it is still short. */
function CoveredText({ proposal: p }: { readonly proposal: BoardProposal }) {
  return (
    <span data-testid={`cover-${tagOf(p)}`} className="tabular">
      {[
        p.orderedSheets > 0 ? `${qty(p.orderedSheets)} on order` : "",
        p.heldSheets > 0 ? `${qty(p.heldSheets)} held` : "",
        p.issuedSheets > 0 ? `${qty(p.issuedSheets)} issued` : "",
      ]
        .filter(Boolean)
        .join(", ")}
      : <span className="text-warning-ink font-medium">{qty(p.sheets + p.freeSheets)} short</span>
    </span>
  );
}

/**
 * The sheet size under its board, on a laptop. A table with no room left puts the length on a
 * line of its own: neither figure is broken.
 */
function SheetSizeUnder({ proposal: p }: { readonly proposal: BoardProposal }) {
  const [width, length] = sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths).split(" × ");
  return (
    <span className="text-muted-foreground tabular block text-xs">
      <span data-whole="">{width} ×</span> <span data-whole="">{length}</span>
    </span>
  );
}

/** The room of a job's customer and order under its number: less on the smallest laptop. */
const jobLine = "max-w-32 min-[1360px]:max-w-40";

/**
 * The board RL One proposes, one row a line: what the job needs, what the buyer orders of it, and
 * in "Check" what to look at first. A row opens to the hints in full, with their buttons,
 * whether its sheets are ordered with mill scores, and on a laptop its price and due date. A
 * laptop also has the customer and order under the job, the sheet size under the board, and what
 * is covered under what is needed.
 */
function ProposalTable({
  lines,
  decisions,
  onChange,
}: {
  readonly lines: ReadonlyArray<HintedLine>;
  /** The open board decisions, by job. */
  readonly decisions: ReadonlyMap<number, BoardDecision>;
  readonly onChange: (proposal: BoardProposal, patch: Partial<Draft>) => void;
}) {
  const canUseStock = useAccess().canCall("useStockBoardForJob");
  const wide = useWideScreen();
  const [usingStock, setUsingStock] = useState<BoardProposal | null>(null);
  /** Prices are each supplier's own currency: named in the heading when there is only one. */
  const currencies = [...new Set(lines.map((l) => l.option?.currencyCode ?? "CAD"))];
  const columns: ReadonlyArray<Column<HintedLine>> = [
    {
      header: <span className="sr-only">Order</span>,
      className: "w-8",
      cell: ({ proposal: p, draft: d }) => (
        <Checkbox
          checked={d.ticked}
          disabled={!canOrder(p)}
          aria-label={`Order board for ${nameOf(p)}`}
          onCheckedChange={(v) => onChange(p, { ticked: v === true })}
        />
      ),
    },
    {
      header: "Job",
      cell: ({ proposal: p }) => {
        const badge = componentLabel(p);
        const job = (
          <span className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="font-medium">
              <JobLink woNo={p.worksOrderNo}>{p.worksOrderNo}</JobLink>
            </span>
            {badge !== null && (
              <span data-whole="" className="bg-muted rounded px-1.5 text-xs font-medium">
                {badge}
              </span>
            )}
            {covered(p) > 0 && (
              <span
                data-whole=""
                className="bg-warning-soft text-warning-ink rounded px-1.5 text-xs font-medium"
              >
                Top-up
              </span>
            )}
          </span>
        );
        if (wide) return job;
        return (
          <>
            {job}
            <OneLine text={p.customerName ?? p.customerCode} className={cn(jobLine, "text-xs")} />
            {p.salesOrderNo !== null && (
              <OneLine
                text={orderText({
                  customerPo: p.customerPo,
                  orderNo: p.salesOrderNo,
                  lineNo: p.lineNo,
                })}
                className={cn(jobLine, "text-muted-foreground text-xs")}
              >
                <OrderRef
                  link
                  customerPo={p.customerPo}
                  orderNo={p.salesOrderNo}
                  lineNo={p.lineNo}
                />
              </OneLine>
            )}
          </>
        );
      },
      sort: (l) => l.proposal.worksOrderNo,
    },
    // A laptop has no room for these columns: whose job it is goes under its number.
    ...(wide
      ? [orderColumn<BoardProposal>(), ...itemColumns<BoardProposal>()]
      : itemColumns<BoardProposal>().filter((c) => c.header !== "Customer")
    ).map(ofProposal),
    {
      header: "Board",
      cell: ({ proposal: p }) =>
        wide ? (
          <Code>{p.grade}</Code>
        ) : (
          <>
            <Code>{p.grade}</Code>
            <SheetSizeUnder proposal={p} />
          </>
        ),
      sort: (l) => l.proposal.grade,
    },
    ...(wide
      ? [
          {
            header: "Sheet size",
            cell: ({ proposal: p }: HintedLine) => (
              <span className="tabular">{sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)}</span>
            ),
            sort: (l: HintedLine) =>
              l.proposal.sheetDeckle16ths * 100_000 + l.proposal.sheetChop16ths,
          },
        ]
      : []),
    {
      header: "Up",
      priority: 2,
      numeric: true,
      cell: ({ proposal: p }) => (lacksPieces(p) ? "—" : p.numberUp),
      sort: (l) => l.proposal.numberUp,
    },
    {
      header: "Needs",
      numeric: true,
      cell: ({ proposal: p }) => (
        <>
          <span data-testid={`needs-${tagOf(p)}`}>{qty(p.neededSheets)}</span>
          {!wide && covered(p) > 0 && (
            <span className="block max-w-28 text-xs whitespace-normal">
              <CoveredText proposal={p} />
            </span>
          )}
        </>
      ),
      sort: (l) => l.proposal.neededSheets,
    },
    ...(wide && lines.some((l) => covered(l.proposal) > 0)
      ? [
          {
            header: "Already covered",
            cell: ({ proposal: p }: HintedLine) =>
              covered(p) === 0 ? <OneLine /> : <CoveredText proposal={p} />,
            sort: (l: HintedLine) => covered(l.proposal),
          },
        ]
      : []),
    {
      header: "Board needed by",
      cell: ({ proposal: p }) => <NeededBy on={p.requiredBy} estimated={p.requiredByEstimated} />,
      sort: (l) => l.proposal.requiredBy,
    },
    {
      header: "Customer due",
      priority: 1,
      cell: ({ proposal: p }) => <span data-testid="customer-due">{date(p.customerDueOn)}</span>,
      sort: (l) => l.proposal.customerDueOn,
    },
    {
      header: "Supplier",
      cell: ({ proposal: p, draft: d }) =>
        canOrder(p) && (
          <Select
            value={d.supplierCode}
            onValueChange={(supplierCode) => onChange(p, { supplierCode, price: undefined })}
          >
            <SelectTrigger
              aria-label={`Supplier for ${nameOf(p)}`}
              title={p.suppliers.find((s) => s.supplierCode === d.supplierCode)?.supplierName}
              // A long name goes onto a second line instead of being cut off.
              className="w-36 min-[1360px]:w-40 whitespace-normal text-left leading-tight data-[size=default]:h-auto data-[size=default]:min-h-(--control-h) py-1 *:data-[slot=select-value]:line-clamp-none 2xl:w-48"
            >
              <SelectValue placeholder="Choose a supplier">
                {p.suppliers.find((s) => s.supplierCode === d.supplierCode)?.supplierName}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {p.suppliers.map((s) => (
                <SelectItem key={s.supplierCode} value={s.supplierCode}>
                  {s.supplierName}
                  {supplierNote(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ),
      sort: (l) => l.option?.supplierName,
    },
    {
      header: "Sheets",
      cell: ({ proposal: p, draft: d }) =>
        canOrder(p) && (
          <>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="w-18 tabular"
              aria-label={`Sheets for ${nameOf(p)}`}
              value={d.sheets ?? ""}
              onChange={(e) =>
                onChange(p, {
                  sheets: e.target.value === "" ? undefined : e.target.valueAsNumber,
                })
              }
            />
            <FieldWarning text={manyTimesText(d.sheets, p.sheets)} />
          </>
        ),
    },
    ...(wide
      ? [
          {
            header: currencies.length === 1 ? `${moneyUnit(currencies[0])} / MSF` : "Price / MSF",
            cell: (l: HintedLine) =>
              canOrder(l.proposal) && (
                <PriceField
                  line={l}
                  withUnit={currencies.length > 1}
                  onChange={(patch) => onChange(l.proposal, patch)}
                />
              ),
          },
          {
            header: "Due",
            cell: (l: HintedLine) =>
              canOrder(l.proposal) && (
                <DueField line={l} onChange={(patch) => onChange(l.proposal, patch)} />
              ),
          },
        ]
      : []),
    {
      header: "MSF",
      priority: 3,
      numeric: true,
      cell: (l) => (canOrder(l.proposal) ? formatNumber(l.msf) : "—"),
      sort: (l) => l.msf,
    },
    {
      header: "Value",
      priority: 1,
      numeric: true,
      cell: (l) =>
        canOrder(l.proposal) ? (
          <span className="font-semibold" data-testid={`value-${tagOf(l.proposal)}`}>
            {l.value === null ? "No price" : moneyOf(l, l.value)}
          </span>
        ) : (
          "—"
        ),
      sort: (l) => l.value,
    },
    {
      header: "Check",
      wrap: true,
      cell: (l) => <Checks line={l} decision={decisions.get(l.proposal.worksOrderNo)} />,
    },
    {
      header: "",
      cell: ({ proposal: p }) => (
        <span className="flex items-center justify-end gap-1">
          {canUseStock && p.component === 1 && p.sheets > 0 && (
            <Button
              variant="outline"
              size={wide ? "sm" : "icon-sm"}
              aria-label={`Use stock board for ${nameOf(p)}`}
              title="Cut the job from stock sheets of any grade instead of ordering it"
              onClick={() => setUsingStock(p)}
            >
              <BoxesIcon />
              {wide && "Use stock"}
            </Button>
          )}
        </span>
      ),
    },
  ];
  return (
    <>
      <DataTable
        rows={lines}
        columns={columns}
        rowKey={(l) => keyOf(l.proposal)}
        label="Board to order"
        // The buyer fills this in and ticks down it: no row waits to be scrolled to.
        drawAll
        rowProps={(l) => ({
          "data-testid": `proposal-${tagOf(l.proposal)}`,
          ...(l.draft.ticked ? { className: "bg-muted" } : {}),
        })}
        expand={{
          label: (l) => `Details for ${nameOf(l.proposal)}`,
          testId: (l) => `proposal-${tagOf(l.proposal)}-detail`,
          detail: (l) => (
            <ProposalDetail
              line={l}
              decision={decisions.get(l.proposal.worksOrderNo)}
              onChange={(patch) => onChange(l.proposal, patch)}
            />
          ),
        }}
      />
      {usingStock && (
        <UseStockBoardDialog proposal={usingStock} onClose={() => setUsingStock(null)} />
      )}
    </>
  );
}

/** A job's column, of the proposal on a line. */
const ofProposal = (column: Column<BoardProposal>): Column<HintedLine> => {
  const { sort } = column;
  return {
    header: column.header,
    cell: (l) => column.cell(l.proposal),
    ...(column.priority !== undefined ? { priority: column.priority } : {}),
    ...(column.numeric ? { numeric: true } : {}),
    ...(column.className ? { className: column.className } : {}),
    ...(sort ? { sort: (l: HintedLine) => sort(l.proposal) } : {}),
  };
};

/** What to look at before ordering a line, in a few words each; the row opens to them in full. */
function Checks({
  line: { proposal: p, draft: d, lastPaid, hints },
  decision,
}: {
  readonly line: HintedLine;
  readonly decision: BoardDecision | undefined;
}) {
  const badges = hints.flatMap((h) => hintBadge[h.kind] ?? []);
  return (
    <span className="flex flex-wrap items-center gap-1" data-testid={`check-${tagOf(p)}`}>
      {p.problem !== null && (
        <span className="text-critical-ink">
          {p.problem}{" "}
          <Link
            to="/specs/$specNo"
            params={{ specNo: p.specNo }}
            className="font-medium underline underline-offset-2"
          >
            Open the item
          </Link>
        </span>
      )}
      {decision && (
        <Link to="/board-decisions" title="Sent for a board decision">
          <BoardDecisionStatusBadge status={decision.status} />
        </Link>
      )}
      {p.freeSheets > 0 && <HoldFreeSheets proposal={p} />}
      {badges.map((b) => (
        <StatusBadge key={b.text} tone={b.tone}>
          {b.text}
        </StatusBadge>
      ))}
      {canOrder(p) && afterRunText(d.dueOn, p.runsOn) !== null && (
        <StatusBadge tone="critical">Due after the job runs</StatusBadge>
      )}
      {canOrder(p) && lastPaid && <StatusBadge tone="info">Last price paid</StatusBadge>}
      {p.millScores16ths.length > 0 && !d.withMillScores && (
        <StatusBadge tone="neutral">No mill scores</StatusBadge>
      )}
    </span>
  );
}

function Labelled({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-muted-foreground text-xs">{text}</span>
      <div>{children}</div>
    </div>
  );
}

/** What a line's row is too short for: the sheet, the open decision, mill scores and the hints. */
function ProposalDetail({
  line,
  decision,
  onChange,
}: {
  readonly line: HintedLine;
  readonly decision: BoardDecision | undefined;
  readonly onChange: (patch: Partial<Draft>) => void;
}) {
  const id = useId();
  const wide = useWideScreen();
  const { proposal: p, draft: d, price, lastPaid, msf, hints } = line;
  const name = nameOf(p);
  return (
    <div className="grid gap-3 text-sm whitespace-normal">
      <p className="text-muted-foreground tabular">
        {qty(p.jobQuantity)} off ·{" "}
        {lacksPieces(p) ? "on the item's sheet of" : `${p.numberUp} up on a sheet of`}{" "}
        {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)}, {formatNumber(p.sheetFt2)} ft²
        {canOrder(p) &&
          ` · ${formatNumber(msf)} MSF${price === null ? "" : ` at ${moneyOf(line, price)}`}`}
      </p>
      {p.partition && <PartitionWorking partition={p.partition} quantity={p.jobQuantity} />}
      {p.setAside && (
        <p
          className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2"
          data-testid={`set-aside-${tagOf(p)}`}
        >
          {qty(p.setAside.sheets)} sheets came but are not what was ordered: {p.setAside.note}.
          Accept them on{" "}
          <Link
            to="/production/$woNo"
            params={{ woNo: String(p.worksOrderNo) }}
            className="font-medium underline underline-offset-4"
          >
            job {p.worksOrderNo}
          </Link>{" "}
          or order again.
        </p>
      )}
      {p.stockDecided && (
        <p className="text-warning-ink" data-testid={`stock-decided-${tagOf(p)}`}>
          {qty(p.stockDecided.sheets)} stock sheets of {p.stockDecided.partNo} are decided for this
          job and make {qty(p.stockDecided.blanks)}. This is the board for the rest.
        </p>
      )}
      {p.freeSheets > 0 && (
        <p
          className="bg-success-soft text-success-ink rounded-lg px-3 py-2"
          data-testid={`own-size-free-${tagOf(p)}`}
        >
          {qty(p.freeSheets)} free sheets of this size are in stock.{" "}
          {p.sheets > 0
            ? `Order the other ${qty(p.sheets)}: raising the PO holds these for the job.`
            : "They cover the job: hold them for it, and there is nothing to order."}
        </p>
      )}
      {decision && (
        <div className="bg-info-soft text-info-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2">
          <BoardDecisionStatusBadge status={decision.status} />
          <span className="min-w-0 flex-1">
            {decision.choice !== null
              ? decisionText(
                  decision,
                  p.suppliers.find((s) => s.supplierCode === decision.supplierCode),
                )
              : "Sent for a board decision: wait for it rather than ordering here."}
          </span>
          <Link to="/board-decisions" className="font-medium underline underline-offset-2">
            Board decisions
          </Link>
        </div>
      )}
      {canOrder(p) && lastPaid && (
        <div className="text-info-ink flex flex-wrap items-center gap-2">
          <p>
            {line.option?.supplierName} has no price on file for this grade, so the last price paid
            is used: {moneyOf(line, lastPaid.pricePerMsf)} per MSF on{" "}
            <PurchaseOrderLink poNo={lastPaid.poNo}>PO {lastPaid.poNo}</PurchaseOrderLink>,{" "}
            {date(lastPaid.on)}. Type another to change it.
          </p>
          <BoardPricesButton />
        </div>
      )}
      {!wide && canOrder(p) && (
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
          <Labelled text="Price / MSF">
            <PriceField line={line} withUnit onChange={onChange} />
          </Labelled>
          <Labelled text="Due">
            <DueField line={line} onChange={onChange} />
          </Labelled>
        </div>
      )}
      {canOrder(p) && p.millScores16ths.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Checkbox
            id={`${id}-mill-scores`}
            checked={d.withMillScores}
            aria-label={`With mill scores for ${name}`}
            onCheckedChange={(v) => onChange({ withMillScores: v === true })}
          />
          <label htmlFor={`${id}-mill-scores`}>{withMillScoresLabel(p.millScores16ths)}</label>
          {!d.withMillScores && (
            <span className="text-muted-foreground">
              · plain sheets: the PO says "No mill scores"
            </span>
          )}
        </div>
      )}
      {hints.length > 0 && (
        <ul className="grid gap-1.5" aria-label={`Hints for ${name}`}>
          {hints.map((h) => (
            <li key={h.kind} className={cn("flex items-start gap-2", hintTone[h.kind])}>
              {h.kind === "tolerance" ? (
                <InfoIcon className="mt-0.5 size-4 shrink-0" />
              ) : (
                <LightbulbIcon className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0">{h.message}</span>
              {h.kind === "no_price" && <BoardPricesButton />}
              {h.quantity !== null && h.quantity !== d.sheets && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0"
                  onClick={() => onChange({ sheets: h.quantity ?? undefined })}
                >
                  Order {qty(h.quantity)}
                </Button>
              )}
              {h.kind === "cheaper_supplier" && h.supplierCode && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0"
                  onClick={() => onChange({ supplierCode: h.supplierCode ?? "", price: undefined })}
                >
                  Switch
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Puts free sheets of the job's own size, left over from other jobs, aside for it: they come off
 * what is ordered.
 */
function HoldFreeSheets({ proposal: p }: { readonly proposal: BoardProposal }) {
  const hold = useAtomSet(holdFreeBoardForJobAtom, { mode: "promiseExit" });
  const canHold = useAccess().canCall("holdFreeBoardForJob");
  const [busy, setBusy] = useState(false);
  if (!canHold) return <StatusBadge tone="success">{qty(p.freeSheets)} free in stock</StatusBadge>;
  const onHold = async () => {
    setBusy(true);
    const exit = await hold({
      payload: { woNo: p.worksOrderNo, component: p.component },
      reactivityKeys: [...boardDecisionKeys, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${qty(exit.value.sheets)} sheets held for ${nameOf(p)}`);
    } else {
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | { readonly message?: string }
        | undefined;
      toast.error("Couldn't hold the sheets", { description: e?.message ?? "Try again." });
    }
  };
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      aria-label={`Hold free sheets for ${nameOf(p)}`}
      onClick={onHold}
    >
      {busy && <Loader2Icon className="animate-spin" />}
      Hold {qty(p.freeSheets)} free
    </Button>
  );
}

/**
 * "Use stock board" on a Board to order line: the stock board picker for the job, and the
 * sheets it takes. Saving decides stock sheets for the job (a board decision, as on Board
 * decisions), so it leaves Board to order and its job sheet prints the stock sheet.
 */
function UseStockBoardDialog({
  proposal: p,
  onClose,
}: {
  readonly proposal: BoardProposal;
  readonly onClose: () => void;
}) {
  const id = useId();
  const putOnStock = useAtomSet(stockBoardForJobAtom, { mode: "promiseExit" });
  const [use, setUse] = useState<StockSheetUse | undefined>(undefined);
  const [sheets, setSheets] = useState<number | undefined>(undefined);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The blanks still short, as the item's sheet lays them out.
  const job = useMemo<StockBoardJob>(
    () => ({
      woNo: p.worksOrderNo,
      blankW: p.blankW,
      blankL: p.blankL,
      rotate: p.rotate,
      partition: p.partition,
      // The sheets chosen here take the place of any decided before, so they make both parts.
      blanks: p.sheets * p.numberUp + (p.stockDecided?.blanks ?? 0),
      board: { grade: p.grade, fluteCode: p.fluteCode },
    }),
    [p],
  );

  const submit = async () => {
    setError(null);
    if (!use) return setError("Choose the stock sheet.");
    if (!sheets || !Number.isInteger(sheets) || sheets <= 0) {
      return setError("Enter a whole number of sheets.");
    }
    setBusy(true);
    const exit = await putOnStock({
      payload: {
        woNo: p.worksOrderNo,
        stockPartId: use.sheet.partId,
        sheets,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: [...boardDecisionKeys, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${p.worksOrderNo} goes on stock board`, {
        description: decisionText(exit.value),
      });
      onClose();
    } else {
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | { readonly message?: string }
        | undefined;
      setError(e?.message ?? "Couldn't put the job on stock board. Try again.");
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[860px]">
        <DialogHeader>
          <DialogTitle>Use stock board for job {p.worksOrderNo}</DialogTitle>
          <DialogDescription>
            Cut the job from stock sheets instead of ordering board. Any stock board can be chosen;
            one that is not the item's board is marked. The office then processes it on Board
            decisions and the job sheet prints the stock sheet.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm tabular">
            <span>{qty(p.jobQuantity)} off</span>
            <span>
              Item's board <Code>{p.grade}</Code>
            </span>
            <span>
              Blank {inchesText(p.blankW)} × {inchesText(p.blankL)} in
            </span>
            <span>
              Short {qty(p.sheets)} sheets of {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)}{" "}
              ({p.numberUp} up)
            </span>
          </div>
          <StockBoardPicker
            job={job}
            value={use?.sheet.partId ?? null}
            onChange={(u) => {
              setUse(u);
              setSheets(u.needed ?? undefined);
            }}
          />
          <ChosenStockSheet use={use} />
          {p.stockDecided && (
            <p className="text-sm">
              Saving replaces the {qty(p.stockDecided.sheets)} sheets of {p.stockDecided.partNo}{" "}
              already decided for this job.
            </p>
          )}
          <Field className="max-w-40 gap-1.5">
            <FieldLabel htmlFor={`${id}-sheets`}>Sheets to use</FieldLabel>
            <Input
              id={`${id}-sheets`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="tabular"
              value={sheets ?? ""}
              onChange={(e) =>
                setSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
              }
            />
          </Field>
          <StockShortfall sheets={sheets} up={use?.up ?? 0} blanks={job.blanks} />
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`${id}-note`}>Note for the office (optional)</FieldLabel>
            <Textarea
              id={`${id}-note`}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          {error && (
            <div
              role="alert"
              className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
            >
              <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter className="bg-background sticky bottom-0 z-10 border-t py-3">
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Back
            </Button>
            <Button onClick={submit} disabled={busy || !use}>
              {busy && <Loader2Icon className="animate-spin" />}
              Use stock sheets
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
