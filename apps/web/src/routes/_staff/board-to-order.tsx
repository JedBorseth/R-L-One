import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardDecision,
  type BoardHint,
  type BoardProposal,
  bandPrice,
  boardLineValue,
  boardMsf,
  boardOrderHints,
  INNER_SLEEVE_COMPONENT,
  IsoDate,
  inchesText,
  type JobWithoutBoard,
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
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { CheckboxFilter, DateFilter, FilterBar } from "@/components/filters";
import { CustomerLink, JobLink, OrderRef, PurchaseOrderLink, SpecLink } from "@/components/links";
import {
  BoardDates,
  BoardDecisionStatusBadge,
  decisionText,
} from "@/components/purchasing/board-decisions";
import { BoughtInLinesToOrder } from "@/components/purchasing/bought-in-to-order";
import { KitPartsToOrder } from "@/components/purchasing/kit-parts-to-order";
import { withMillScoresLabel } from "@/components/purchasing/mill-scores";
import {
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
} from "@/components/purchasing/stock-board-picker";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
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
import { useAccess } from "@/lib/access";
import { date, formatMoneyIn, formatNumber, moneyUnit, qty } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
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
const boardToOrderSearch = searchParams({ from: string, to: string });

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
    <Page>
      <ToOrderTabs current="board" />
      <PageHeader
        title="Board to order"
        description="Jobs that need corrugated sheets and are short of them. Each line is the board RL One proposes: the sheets the job needs, less any already on order, held or issued (a top-up), and less free sheets of the job's own size left over from other jobs. An item with a second component gets a second line for that component's sheet, and a laminated item whose inner sleeve is bought for the job gets a line for the sleeve's sheets. Check the hints, change what you need, tick the lines and raise the POs. Bought-in parts for kits are listed below the board."
      />
      <DueRangeFilter />
      <ClientOnly fallback={<LoadingState />}>
        <JobsWithoutBoardPanel />
        <BoardToOrderContent />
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
      description="Each board grade and sheet size: sheets in stock, on order and needed by every open job, and what is left. Negative is short."
      action={
        <div className="flex items-center gap-3">
          <Link
            to="/stock/board"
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
    <div className="overflow-x-auto">
      <table
        className={cn("w-full text-sm whitespace-nowrap", condensedTable)}
        aria-label="Board inventory"
      >
        <thead className="text-muted-foreground text-xs">
          <tr className="border-b text-left">
            <th className="px-5 py-2 font-medium">Board</th>
            <th className="px-3 py-2 font-medium">Grade</th>
            <th className="px-3 py-2 text-right font-medium">Stock</th>
            <th className="px-3 py-2 text-right font-medium">On order</th>
            <th className="px-3 py-2 text-right font-medium">Required</th>
            <th className="px-5 py-2 text-right font-medium">Available</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.partId} className="border-b last:border-b-0">
              <td className="px-5 py-2">
                <PartNo partNo={r.partNo} inline>
                  {r.isStockBoard ? (
                    <span className="text-muted-foreground font-normal"> · stock</span>
                  ) : null}
                </PartNo>
              </td>
              <td className="px-3 py-2">{r.grade ?? "—"}</td>
              <td className="px-3 py-2 text-right tabular">{formatNumber(r.physical)}</td>
              <td className="px-3 py-2 text-right tabular">{formatNumber(r.onOrder)}</td>
              <td className="px-3 py-2 text-right tabular">{formatNumber(r.required)}</td>
              <td
                className={cn(
                  "px-5 py-2 text-right font-medium tabular",
                  r.available < 0 && "text-critical-ink",
                )}
              >
                {formatNumber(r.available)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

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
  const jobs = AsyncResult.getOrElse(
    useAtomValue(jobsWithoutBoardInRangeAtom(useDueRange())),
    () => [] as ReadonlyArray<JobWithoutBoard>,
  );
  if (jobs.length === 0) return null;
  return (
    <Panel
      title="Jobs with no board on the item"
      description="These jobs need board, but their item names no grade or stock sheet, so none can be proposed here. Set the board on the item, or order it by hand."
      contentClassName="px-0 pb-1"
    >
      <ul className="divide-border/70 divide-y text-sm" aria-label="Jobs with no board on the item">
        {jobs.map((j) => (
          <li
            key={j.worksOrderNo}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-2.5"
          >
            <TriangleAlertIcon className="text-warning-ink size-4 shrink-0 self-center" />
            <span className="font-medium">
              Job <JobLink woNo={j.worksOrderNo}>{j.worksOrderNo}</JobLink>
            </span>
            {j.salesOrderNo !== null && (
              <OrderRef link customerPo={j.customerPo} orderNo={j.salesOrderNo} lineNo={j.lineNo} />
            )}
            {j.customerCode && (
              <CustomerLink code={j.customerCode}>{j.customerName ?? j.customerCode}</CustomerLink>
            )}
            <span className="text-muted-foreground">
              Item <SpecLink specNo={j.specNo} versionNo={j.versionNo} /> · {j.description}
            </span>
            <span className="text-muted-foreground ml-auto tabular">
              {qty(j.jobQuantity)} off · due {date(j.jobDueOn)}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function BoardToOrderContent() {
  const result = useAtomValue(jobBoardProposalsInRangeAtom(useDueRange()));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the board to order"
          description="Check your connection and reload the page."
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
  const lines = useMemo(
    () =>
      proposals.map((p) => {
        const d = drafts.get(keyOf(p)) ?? draftOf(p);
        const sheets = d.sheets ?? 0;
        const option = p.suppliers.find((s) => s.supplierCode === d.supplierCode);
        const listPrice = option ? bandPrice(option.bands, sheets * p.sheetFt2) : null;
        const price = isBadPrice(d.price) ? null : (d.price ?? listPrice);
        return {
          proposal: p,
          draft: d,
          option,
          msf: boardMsf(sheets, p.sheetFt2),
          price,
          value: price === null ? null : boardLineValue(sheets, p.sheetFt2, price),
        };
      }),
    [proposals, drafts],
  );
  const pos = useMemo(() => {
    const bySupplier = new Map<
      string,
      { name: string; currencyCode: string; lines: number; msf: number; value: number }
    >();
    for (const l of lines) {
      if (!l.draft.ticked || !canOrder(l.proposal) || !l.option) continue;
      const po = bySupplier.get(l.option.supplierCode) ?? {
        name: l.option.supplierName,
        currencyCode: l.option.currencyCode,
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
        ...(l.draft.price === undefined ? {} : { pricePerMsf: l.draft.price }),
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
              {formatMoneyIn(po.totalValue, po.currencyCode)})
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

          <ul className="grid gap-4" aria-label="Board to order">
            {lines.map((l) => {
              const otherMsf = lines
                .filter(
                  (o) =>
                    o !== l &&
                    o.draft.ticked &&
                    canOrder(o.proposal) &&
                    o.option?.supplierCode === l.option?.supplierCode,
                )
                .reduce((s, o) => s + o.msf, 0);
              return (
                <ProposalCard
                  key={keyOf(l.proposal)}
                  proposal={l.proposal}
                  draft={l.draft}
                  price={l.price}
                  value={l.value}
                  msf={l.msf}
                  otherMsf={l.draft.ticked ? otherMsf : 0}
                  decision={decisions.get(l.proposal.worksOrderNo)}
                  onChange={(patch) => setDraft(l.proposal, patch)}
                />
              );
            })}
          </ul>

          <div className="bg-card shadow-card sticky bottom-4 z-10 grid gap-3 rounded-xl p-4">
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
                        {formatMoneyIn(po.value, po.currencyCode)}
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

function ProposalCard({
  proposal: p,
  draft: d,
  price,
  value,
  msf,
  otherMsf,
  decision,
  onChange,
}: {
  readonly proposal: BoardProposal;
  /** The job's open board decision, if it was sent for one. */
  readonly decision?: BoardDecision | undefined;
  readonly draft: Draft;
  readonly price: number | null;
  readonly value: number | null;
  readonly msf: number;
  readonly otherMsf: number;
  readonly onChange: (patch: Partial<Draft>) => void;
}) {
  const option = p.suppliers.find((s) => s.supplierCode === d.supplierCode);
  /** The supplier's prices are in its own currency. */
  const money = (v: number) => formatMoneyIn(v, option?.currencyCode ?? "CAD");
  const hints = canOrder(p)
    ? boardOrderHints({
        sheets: d.sheets ?? 0,
        sheetFt2: p.sheetFt2,
        // A top-up only has to cover what the job is still short of.
        jobQuantity: p.shortBlanks,
        blankW: p.blankW,
        blankL: p.blankL,
        rotate: p.rotate,
        supplier: option,
        pricePerMsf: d.price ?? null,
        suppliers: p.suppliers,
        stockSheets: p.stockSheets,
        otherMsf,
      })
    : [];
  const job = p.worksOrderNo;
  // Labels and test ids name the component when it is not the first: "job 123 component 2",
  // "job 123 inner sleeve" (test ids 123-2, 123-sleeve).
  const name = nameOf(p);
  const tag =
    p.component === 1
      ? `${job}`
      : p.component === INNER_SLEEVE_COMPONENT
        ? `${job}-sleeve`
        : `${job}-${p.component}`;
  const badge = componentLabel(p);
  const id = useId();
  const canUseStock = useAccess().canCall("useStockBoardForJob");
  const [usingStock, setUsingStock] = useState(false);
  return (
    <li>
      <Panel className={cn(d.ticked && "ring-primary/40 ring-2")} contentClassName="grid gap-4">
        <div className="flex items-start gap-3">
          <Checkbox
            className="mt-1"
            checked={d.ticked}
            disabled={!canOrder(p)}
            aria-label={`Order board for ${name}`}
            onCheckedChange={(v) => onChange({ ticked: v === true })}
          />
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-semibold">
                Job <JobLink woNo={job}>{job}</JobLink>
              </span>
              {badge !== null && (
                <span className="bg-muted text-foreground rounded px-1.5 text-xs font-medium">
                  {badge}
                </span>
              )}
              {covered(p) > 0 && (
                <span className="bg-warning-soft text-warning-ink rounded px-1.5 text-xs font-medium">
                  Top-up
                </span>
              )}
              {p.salesOrderNo !== null && (
                <OrderRef
                  link
                  customerPo={p.customerPo}
                  orderNo={p.salesOrderNo}
                  lineNo={p.lineNo}
                />
              )}
              {p.customerCode && (
                <CustomerLink code={p.customerCode}>
                  {p.customerName ?? p.customerCode}
                </CustomerLink>
              )}
              <span className="text-muted-foreground text-sm">
                Item <SpecLink specNo={p.specNo} versionNo={p.versionNo} /> · {p.description}
              </span>
            </div>
            <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm tabular">
              <span>{qty(p.jobQuantity)} off</span>
              <BoardDates
                neededBy={p.requiredBy}
                estimated={p.requiredByEstimated}
                customerDueOn={p.customerDueOn}
              />
              <span>
                <Code>{p.grade}</Code>
              </span>
              <span>
                Sheet {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)} ({p.numberUp} up,{" "}
                {formatNumber(p.sheetFt2)} ft²)
              </span>
              {covered(p) > 0 ? (
                <span data-testid={`cover-${tag}`}>
                  Needs {qty(p.neededSheets)} sheets
                  {p.orderedSheets > 0 && `, ${qty(p.orderedSheets)} on order`}
                  {p.heldSheets > 0 && `, ${qty(p.heldSheets)} held`}
                  {p.issuedSheets > 0 && `, ${qty(p.issuedSheets)} issued`}:{" "}
                  <span className="text-warning-ink font-medium">
                    {qty(p.sheets + p.freeSheets)} short
                  </span>
                </span>
              ) : (
                <span>Needs {qty(p.neededSheets)} sheets</span>
              )}
            </div>
          </div>
        </div>

        {p.freeSheets > 0 && <FreeOwnSize proposal={p} name={name} tag={tag} />}
        {canUseStock && p.component === 1 && p.sheets > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button
              variant="outline"
              size="sm"
              aria-label={`Use stock board for ${name}`}
              onClick={() => setUsingStock(true)}
            >
              <BoxesIcon />
              Use stock board
            </Button>
            <span className="text-muted-foreground">
              Cut the job from stock sheets of any grade instead of ordering it.
            </span>
          </div>
        )}
        {usingStock && <UseStockBoardDialog proposal={p} onClose={() => setUsingStock(false)} />}
        {decision && (
          <div className="bg-info-soft text-info-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm">
            <BoardDecisionStatusBadge status={decision.status} />
            <span className="min-w-0 flex-1">
              {decision.choice !== null
                ? decisionText(decision)
                : "Sent for a board decision: wait for it rather than ordering here."}
            </span>
            <Link to="/board-decisions" className="font-medium underline underline-offset-2">
              Board decisions
            </Link>
          </div>
        )}
        {p.problem !== null ? (
          <p className="text-critical-ink flex items-start gap-2 text-sm">
            <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
            {p.problem}
          </p>
        ) : p.sheets === 0 ? null : (
          <>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_7rem_8rem_10rem_minmax(0,1fr)] sm:items-end">
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor={`${id}-supplier`}
                  className="text-muted-foreground text-xs font-normal"
                >
                  Supplier
                </FieldLabel>
                <Select
                  value={d.supplierCode}
                  onValueChange={(supplierCode) => onChange({ supplierCode, price: undefined })}
                >
                  <SelectTrigger
                    id={`${id}-supplier`}
                    aria-label={`Supplier for ${name}`}
                    className="w-full"
                  >
                    <SelectValue placeholder="Choose a supplier" />
                  </SelectTrigger>
                  <SelectContent>
                    {p.suppliers.map((s) => (
                      <SelectItem key={s.supplierCode} value={s.supplierCode}>
                        {s.supplierName}
                        {s.byRule
                          ? " (preferred supplier)"
                          : s.preferred
                            ? " (item's supplier)"
                            : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor={`${id}-sheets`}
                  className="text-muted-foreground text-xs font-normal"
                >
                  Sheets
                </FieldLabel>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  className="tabular"
                  id={`${id}-sheets`}
                  aria-label={`Sheets for ${name}`}
                  value={d.sheets ?? ""}
                  onChange={(e) =>
                    onChange({ sheets: e.target.value === "" ? undefined : e.target.valueAsNumber })
                  }
                />
                {manyTimesText(d.sheets, p.sheets) !== null && (
                  <span role="status" className="text-warning-ink text-xs">
                    {manyTimesText(d.sheets, p.sheets)}
                  </span>
                )}
              </Field>
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor={`${id}-price`}
                  className="text-muted-foreground text-xs font-normal"
                >
                  {moneyUnit(option?.currencyCode)} / MSF
                </FieldLabel>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  className="tabular"
                  id={`${id}-price`}
                  aria-label={`Price per MSF for ${name}`}
                  aria-invalid={isBadPrice(d.price) || undefined}
                  placeholder={price === null ? "No price" : String(price)}
                  value={d.price ?? ""}
                  onChange={(e) =>
                    onChange({ price: e.target.value === "" ? undefined : e.target.valueAsNumber })
                  }
                />
              </Field>
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor={`${id}-due`}
                  className="text-muted-foreground text-xs font-normal"
                >
                  Due
                </FieldLabel>
                <Input
                  type="date"
                  id={`${id}-due`}
                  aria-label={`Due date for ${name}`}
                  value={d.dueOn}
                  onChange={(e) => onChange({ dueOn: e.target.value })}
                />
                {dayPassedText(d.dueOn) !== null && (
                  <span role="status" className="text-warning-ink text-xs">
                    {dayPassedText(d.dueOn)}
                  </span>
                )}
              </Field>
              <div className="grid gap-0.5 text-sm tabular sm:text-right">
                <span className="text-muted-foreground text-xs">
                  {formatNumber(msf)} MSF{price === null ? "" : ` at ${money(price)}`}
                </span>
                <span className="font-semibold" data-testid={`value-${tag}`}>
                  {value === null ? "No price" : money(value)}
                </span>
              </div>
            </div>

            {p.millScores16ths.length > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <Checkbox
                  id={`${id}-mill-scores`}
                  checked={d.withMillScores}
                  aria-label={`With mill scores for ${name}`}
                  onCheckedChange={(v) => onChange({ withMillScores: v === true })}
                />
                <label htmlFor={`${id}-mill-scores`}>
                  {withMillScoresLabel(p.millScores16ths)}
                </label>
                {!d.withMillScores && (
                  <span className="text-muted-foreground">
                    · plain sheets: the PO says "No mill scores"
                  </span>
                )}
              </div>
            )}

            {hints.length > 0 && (
              <ul className="grid gap-1.5 text-sm" aria-label={`Hints for ${name}`}>
                {hints.map((h) => (
                  <li key={h.kind} className={cn("flex items-start gap-2", hintTone[h.kind])}>
                    {h.kind === "tolerance" ? (
                      <InfoIcon className="mt-0.5 size-4 shrink-0" />
                    ) : (
                      <LightbulbIcon className="mt-0.5 size-4 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">{h.message}</span>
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
                        onClick={() =>
                          onChange({ supplierCode: h.supplierCode ?? "", price: undefined })
                        }
                      >
                        Switch
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>
    </li>
  );
}

/**
 * Free sheets of the job's own size, left over from other jobs: they come off what is ordered,
 * and "Hold for the job" puts them aside for it.
 */
function FreeOwnSize({
  proposal: p,
  name,
  tag,
}: {
  readonly proposal: BoardProposal;
  /** "job 123 component 2". */
  readonly name: string;
  readonly tag: string;
}) {
  const hold = useAtomSet(holdFreeBoardForJobAtom, { mode: "promiseExit" });
  const canHold = useAccess().canCall("holdFreeBoardForJob");
  const [busy, setBusy] = useState(false);
  const onHold = async () => {
    setBusy(true);
    const exit = await hold({
      payload: { woNo: p.worksOrderNo, component: p.component },
      reactivityKeys: [...boardDecisionKeys, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${qty(exit.value.sheets)} sheets held for ${name}`);
    } else {
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | { readonly message?: string }
        | undefined;
      toast.error("Couldn't hold the sheets", { description: e?.message ?? "Try again." });
    }
  };
  return (
    <div
      className="bg-success-soft text-success-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm"
      data-testid={`own-size-free-${tag}`}
    >
      <span className="min-w-0 flex-1">
        {qty(p.freeSheets)} free sheets of this size are in stock.{" "}
        {p.sheets > 0
          ? `Order the other ${qty(p.sheets)}: raising the PO holds these for the job.`
          : "They cover the job: hold them for it, and there is nothing to order."}
      </span>
      {canHold && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label={`Hold free sheets for ${name}`}
          onClick={onHold}
        >
          {busy && <Loader2Icon className="animate-spin" />}
          Hold for the job
        </Button>
      )}
    </div>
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
      blanks: p.sheets * p.numberUp,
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
          <DialogFooter>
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
