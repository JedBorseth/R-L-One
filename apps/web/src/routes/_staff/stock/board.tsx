import { useAtomValue } from "@effect/atom-react";
import {
  type BoardSupplierOption,
  bandPrice,
  boardLineValue,
  boardMsf,
  boardTestLabel,
  HOME_PRICE_CURRENCY,
  IsoDate,
  isSizeSearched,
  type PurchaseOrder,
  type StockBoardLevel,
  type StockBoardLine,
  type StockBoardOrderReviewLine,
  sizedFinder,
  sizeSearch,
  stockBoardForStock,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CircleAlertIcon,
  CylinderIcon,
  LayersIcon,
  Loader2Icon,
  PlusIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  TruckIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  EmptyMessage,
  Page,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  type Tone,
} from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { Choice } from "@/components/choice";
import { type Column, DataTable } from "@/components/data-table";
import { condensedTable } from "@/components/data-table/condensed";
import { TableFrame } from "@/components/data-table/frozen";
import { useGrowingRows } from "@/components/data-table/growing";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { JobLink, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { RaisedOrders } from "@/components/purchasing/lines-to-buy";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { Refusal } from "@/components/refusal";
import { ReportActions, type ReportColumn } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { figures } from "@/components/setup/setup-parts";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import {
  MsfInput,
  StockBoardLineReview,
  StockBoardPoReview,
  StockBoardSizeSummary,
  StockSheetPrice,
  standardOrderOf,
  useStockBoardReview,
} from "@/components/stock/stock-board-review";
import { some } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  formatInteger,
  formatMoney,
  formatMoneyIn,
  formatNumber,
  moneyUnit,
  qty,
  todayIso,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cadTwin } from "@/lib/price-twin";
import { boolean, searchParams, string } from "@/lib/search-params";
import { sheetSizeText } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { purchasingKey } from "@/rpc/purchasing";
import { raiseStockBoardPurchaseOrdersAtom, stockBoardAtom, stockKey } from "@/rpc/stock";

const PartFormDialog = openedLater(() =>
  import("@/components/stock/part-form-dialog").then((m) => m.PartFormDialog),
);
const StockBoardSettingsDialog = openedLater(() =>
  import("@/components/stock/stock-board-settings-dialog").then((m) => m.StockBoardSettingsDialog),
);

/**
 * Board stock (OrderlineBOX Maintain Stock Board, `PCKm007`): the stock sheet sizes RL keeps
 * for any job, apart from finished goods and other stocked items. Each size shows its sheets
 * against its minimum and re-order level; a buyer ticks the sizes that are short and raises the
 * board POs from here.
 */
const boardStockSearch = searchParams({
  q: string,
  /** Only sizes with sheets on hand. */
  onhand: boolean,
  /** Only sizes due a re-order. */
  reorder: boolean,
  /** Also board bought for one job. */
  job: boolean,
});

export const Route = createFileRoute("/_staff/stock/board")({
  validateSearch: boardStockSearch,
  component: BoardStockPage,
});

const levelLabel: Record<StockBoardLevel, string> = {
  below_min: "Below min",
  reorder: "Re-order",
  ok: "In stock",
};
const levelTone: Record<StockBoardLevel, Tone> = {
  below_min: "warning",
  reorder: "info",
  ok: "success",
};

/** "48 × 80.5 in": width (across the corrugator) × length. */
const sizeText = (l: { readonly width16ths: number; readonly length16ths: number }) =>
  sheetSizeText(l.width16ths, l.length16ths);

/** Open jobs cut from it need more than is free or on order for stock: it is bought here. */
const isShort = (l: StockBoardLine) => stockBoardForStock(l) < 0;
const statusText = (l: StockBoardLine) =>
  l.available < 0
    ? "Short for jobs"
    : l.level === "ok" && l.onHand <= 0
      ? "No stock"
      : levelLabel[l.level];

/** Who the standard order is from, when a size has one. */
const standardSupplier = (l: StockBoardLine) => {
  const standard = standardOrderOf(l);
  return standard ? (standard.supplierName ?? "Usual supplier") : null;
};

const standardWorth = (l: StockBoardLine) => {
  const standard = standardOrderOf(l);
  return standard && standard.pricePerMsf !== null
    ? boardLineValue(standard.sheets, l.sheetFt2, standard.pricePerMsf)
    : null;
};
const standardValue = (l: StockBoardLine) => {
  const worth = standardWorth(l);
  return worth === null
    ? null
    : formatMoneyIn(worth, standardOrderOf(l)?.option ?? HOME_PRICE_CURRENCY);
};

const nameOf = (l: StockBoardLine) => `${l.grade} ${sizeText(l)}`;

/** A column of the sizes, as the CSV and print have it, and its cell on screen. */
interface BoardColumn extends ReportColumn<StockBoardLine> {
  /** Left out, the figure, or a dash for none. */
  readonly show?: (line: StockBoardLine, showMoney: boolean) => ReactNode;
  readonly look?: string | ((line: StockBoardLine) => string | false | null);
  readonly attributes?: (
    line: StockBoardLine,
    showMoney: boolean,
  ) => { readonly title: string | undefined; readonly "data-testid": string };
  /** Left out of a narrower screen; the CSV and print keep it. */
  readonly wideOnly?: true;
}

const muted = "text-muted-foreground";
const figure = { numeric: true, look: muted } as const;

/** The table's columns, in its order: what each sorts by, and what the CSV and print hold. */
const boardColumns: ReadonlyArray<BoardColumn> = [
  {
    header: "Grade",
    value: (l) => l.grade,
    show: (l) => (
      <OneLine
        className="max-w-36 2xl:max-w-none"
        text={[
          l.grade,
          l.fluteCode && `${l.fluteCode} flute`,
          boardTestLabel(l),
          !l.isStockBoard && "custom sheet",
          !l.active && "inactive",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <PartLink partId={l.partId}>
          <span className="font-medium">{l.grade}</span>
        </PartLink>
        {l.fluteCode && (
          <span data-aside="note" className={muted}>
            {" "}
            · {l.fluteCode} flute
          </span>
        )}
        {!l.isStockBoard && <span className={muted}> · custom sheet</span>}
        {!l.active && <span className={muted}> · inactive</span>}
      </OneLine>
    ),
  },
  {
    header: "Test",
    value: (l) => boardTestLabel(l),
    show: (l) => boardTestLabel(l) ?? "—",
    look: `${muted} whitespace-nowrap`,
    wideOnly: true,
  },
  {
    header: "Width × Length (in)",
    value: sizeText,
    show: sizeText,
    look: "whitespace-nowrap tabular",
  },
  { header: "On hand", value: (l) => l.onHand, numeric: true },
  {
    header: "Set aside",
    value: (l) => l.setAside || null,
    numeric: true,
    look: "text-warning-ink",
  },
  { header: "Allocated", value: (l) => l.allocated, ...figure, wideOnly: true },
  { header: "On order", value: (l) => l.onOrder, ...figure },
  { header: "Required", value: (l) => l.required, ...figure },
  {
    header: "Available",
    value: (l) => l.available,
    numeric: true,
    look: (l) =>
      cn(
        "font-medium",
        l.level === "below_min" && "text-warning-ink",
        l.available < 0 && "text-critical-ink",
      ),
  },
  { header: "Min", value: (l) => l.minStock || null, ...figure },
  { header: "Re-order", value: (l) => l.reorderLevel || null, ...figure, wideOnly: true },
  { header: "Use / week", value: (l) => l.usage.weeklySheets || null, ...figure },
  {
    header: "Weeks cover",
    value: (l) => l.usage.weeksOfCover,
    numeric: true,
    look: (l) =>
      l.usage.weeksOfCover !== null && l.usage.weeksOfCover > l.maxCoverWeeks && "text-warning-ink",
  },
  {
    header: "Status",
    value: statusText,
    show: (l) => <BoardStatus line={l} />,
    look: "whitespace-nowrap",
  },
  {
    header: "Standard order",
    value: (l) => standardOrderOf(l)?.sheets ?? null,
    numeric: true,
    look: "tabular",
    show: (l, showMoney) => {
      const standard = standardOrderOf(l);
      if (!standard) return <span className={muted}>—</span>;
      return (
        <>
          <span className="whitespace-nowrap">{formatInteger(standard.sheets)} sh ·</span>{" "}
          <span className="whitespace-nowrap">{formatNumber(standard.msf)} MSF</span>
          {showMoney && standard.pricePerMsf === null && (
            <span className="text-critical-ink 2xl:hidden"> · no price</span>
          )}
        </>
      );
    },
    // A narrower screen leaves the value and supplier out: they are in the tooltip.
    attributes: (l, showMoney) => ({
      "data-testid": `standard-${l.partId}`,
      title:
        [showMoney && standardValue(l), standardSupplier(l)].filter(Boolean).join(" · ") ||
        undefined,
    }),
  },
  {
    header: "Standard value",
    value: standardWorth,
    format: formatMoney,
    numeric: true,
    show: (l) => (standardOrderOf(l) ? (standardValue(l) ?? "No price on file") : "—"),
    look: (l) =>
      cn(
        "whitespace-nowrap",
        standardOrderOf(l) && standardValue(l) === null && "text-critical-ink",
      ),
    wideOnly: true,
  },
  {
    header: "Standard supplier",
    value: standardSupplier,
    show: (l) => <OneLine text={standardSupplier(l)} className="max-w-36" />,
    wideOnly: true,
  },
];

/** The standard order's figures, two facts in one cell, start at the left. */
const atRight = (column: BoardColumn) => column.numeric && column.header !== "Standard order";

/** On paper and in the file the flute, folded into the grade on screen, is its own column. */
const exportColumns = (
  columns: ReadonlyArray<ReportColumn<StockBoardLine>>,
): ReadonlyArray<ReportColumn<StockBoardLine>> => [
  ...columns.slice(0, 1),
  { header: "Flute", value: (l) => l.fluteCode },
  ...columns.slice(1),
];

interface BoardSort {
  readonly header: string;
  readonly desc: boolean;
}

/** By one heading, blanks last either way; as the server lists them until one is pressed. */
const sortBoard = (lines: ReadonlyArray<StockBoardLine>, sort: BoardSort | null) => {
  const column = boardColumns.find((c) => c.header === sort?.header);
  if (!sort || !column) return lines;
  // A size sorts by its width, then its length, not as text.
  const value = (l: StockBoardLine) =>
    column.header.startsWith("Width") ? l.width16ths * 100_000 + l.length16ths : column.value(l);
  return lines.toSorted((x, y) => {
    const [a, b] = [value(x), value(y)];
    if (a === null || b === null || a === undefined || b === undefined) {
      return Number(a === null || a === undefined) - Number(b === null || b === undefined);
    }
    const order =
      typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b), undefined, { numeric: true });
    return sort.desc ? -order : order;
  });
};

/** A heading that sorts the table: up, then down, then back to the list's own order. */
function SortHead({
  column,
  sort,
  onSort,
  className,
}: {
  readonly column: BoardColumn;
  readonly sort: BoardSort | null;
  readonly onSort: (sort: BoardSort | null) => void;
  readonly className: string;
}) {
  const on = sort?.header === column.header ? sort : null;
  const Icon = on?.desc ? ArrowDownIcon : ArrowUpIcon;
  return (
    <th
      aria-sort={on ? (on.desc ? "descending" : "ascending") : "none"}
      className={cn("py-2 font-medium", atRight(column) && "text-right", className)}
    >
      <button
        type="button"
        className="hover:text-foreground inline-flex cursor-pointer items-center gap-1"
        onClick={() =>
          onSort(
            !on ? { header: column.header, desc: false } : on.desc ? null : { ...on, desc: true },
          )
        }
      >
        {column.header}
        {on && <Icon className="size-3" />}
      </button>
    </th>
  );
}

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one ticked size. */
interface Draft {
  readonly supplierCode: string;
  readonly sheets: number | undefined;
  /** Typed over the supplier's price per MSF; undefined = the supplier's for the area. */
  readonly price: number | undefined;
  readonly dueOn: string;
}

/** The sheets typed, or 0 for what can't be ordered. */
const wholeSheets = (sheets = 0) => (Number.isInteger(sheets) && sheets > 0 ? sheets : 0);

const draftOf = (l: StockBoardLine): Draft => ({
  // The standard order's supplier while it still sells the grade, else the proposed one.
  supplierCode:
    l.suppliers.find((s) => s.supplierCode === l.standardOrderSupplierCode)?.supplierCode ??
    l.supplierCode ??
    "",
  // The standard order, unless jobs need more than it; else back to the minimum or re-order level
  // when due, else what usage suggests.
  sheets:
    l.standardOrderSheets !== null && stockBoardForStock(l) + l.standardOrderSheets >= 0
      ? l.standardOrderSheets
      : l.reorderSheets > 0
        ? l.reorderSheets
        : l.suggestedSheets !== null && l.suggestedSheets > 0
          ? l.suggestedSheets
          : undefined,
  price: undefined,
  dueOn: "",
});

function BoardStockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const { canCall } = useAccess();
  const [newSize, setNewSize] = useState(false);
  return (
    <Page>
      {/* Due a re-order only, it is the "To order" page's Stock sheets tab. */}
      {search.reorder && <ToOrderTabs current="stockSheets" />}
      <PageHeader
        title="Board inventory"
        description="Stock sheet sizes kept for any job, by grade, with sheets on hand, on order and needed by open jobs against each size's minimum. Tick the sizes that are short and raise the board POs."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/board-to-order">
                <TruckIcon />
                Board to order for jobs
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/stock/rolls">
                <CylinderIcon />
                Roll stock
              </Link>
            </Button>
            <AdjustStockAction />
            {canCall("createPart") && (
              <Button onClick={() => setNewSize(true)}>
                <PlusIcon />
                New sheet size
              </Button>
            )}
          </>
        }
      />
      <FilterBar>
        <SearchFilter
          label="Search"
          placeholder="Grade, size or part"
          value={search.q ?? ""}
          onChange={(q) => setSearch({ q: q || undefined })}
        />
        <CheckboxFilter
          label="On hand only"
          checked={search.onhand ?? false}
          onChange={(onhand) => setSearch({ onhand: onhand || undefined })}
        />
        <CheckboxFilter
          label="Due a re-order only"
          checked={search.reorder ?? false}
          onChange={(reorder) => setSearch({ reorder: reorder || undefined })}
        />
        <CheckboxFilter
          label="Include custom sheets"
          checked={search.job ?? false}
          onChange={(job) => setSearch({ job: job || undefined })}
        />
      </FilterBar>
      <ClientOnly fallback={<LoadingState />}>
        <BoardStockContent search={search} />
      </ClientOnly>
      <PartFormDialog
        mode={newSize ? { kind: "new", board: true } : null}
        onOpenChange={(open) => !open && setNewSize(false)}
      />
    </Page>
  );
}

function LoadingState() {
  return (
    <div className="grid gap-4">
      <PageFigures page="/stock/board">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[110px] rounded-xl" />
          ))}
        </div>
      </PageFigures>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

type Search = ReturnType<typeof Route.useSearch>;

function BoardStockContent({ search }: { readonly search: Search }) {
  const result = useAtomValue(stockBoardAtom(search.job ? { includeJobBoard: true } : {}));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the board inventory"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((lines) => <BoardStockLoaded lines={lines} search={search} />)
    .render();
}

/** Where a size stands; for one open jobs are short of, the jobs waiting for it. */
function BoardStatus({ line }: { readonly line: StockBoardLine }) {
  const here = isShort(line);
  if (!here && line.available >= 0) {
    return line.level === "ok" && line.onHand <= 0 ? (
      <StatusBadge tone="neutral">No stock</StatusBadge>
    ) : (
      <StatusBadge tone={levelTone[line.level]}>{levelLabel[line.level]}</StatusBadge>
    );
  }
  const { shortFor = [] } = line;
  const [first] = shortFor;
  return (
    <span
      className="flex flex-wrap items-center gap-x-1.5"
      title={
        here
          ? shortFor.map((j) => `Job ${j.woNo} needs ${formatNumber(j.sheets)}`).join("\n")
          : undefined
      }
    >
      <StatusBadge tone="critical">Short for jobs</StatusBadge>
      {here ? (
        <>
          {first && <JobLink woNo={first.woNo} />}
          {shortFor.length > 1 && (
            <span className="text-muted-foreground text-xs">
              +{formatInteger(shortFor.length - 1)}
            </span>
          )}
        </>
      ) : (
        <Link
          to="/board-to-order"
          className="text-xs underline underline-offset-2"
          title="Bought for its jobs, on Board to order"
        >
          Board to order
        </Link>
      )}
    </span>
  );
}

function BoardStockLoaded({
  lines,
  search: { q = "", onhand: onHandOnly = false, reorder: reorderOnly = false },
}: {
  readonly lines: ReadonlyArray<StockBoardLine>;
  readonly search: Search;
}) {
  const { can, canCall } = useAccess();
  const canRaise = canCall("raiseStockBoardPurchaseOrders") && can("costs.view");
  const canSet = canCall("setStockBoardSettings");
  const showMoney = can("costs.view");
  const [settingsFor, setSettingsFor] = useState<StockBoardLine | null>(null);
  const raise = useSave(raiseStockBoardPurchaseOrdersAtom, [purchasingKey, stockKey]);
  const [drafts, setDrafts] = useState<ReadonlyMap<number, Draft>>(new Map());
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  const found = useMemo(() => {
    // By the size as shown, however it is typed: "48x96", "48 X 96", a fraction, or with a grade.
    const has = sizedFinder(q);
    const size = sizeSearch(q);
    const ofSize = (l: StockBoardLine) =>
      size !== null &&
      isSizeSearched(size, { deckle16ths: l.width16ths, chop16ths: l.length16ths }) &&
      l.grade.toLowerCase().includes(size.rest.toLowerCase());
    return lines.filter(
      (l) =>
        (!onHandOnly || l.onHand > 0) &&
        (!reorderOnly || l.level !== "ok") &&
        (ofSize(l) || has(l.grade) || has(l.partNo) || has(l.description) || has(sizeText(l))),
    );
  }, [lines, q, onHandOnly, reorderOnly]);
  /** Sheets set aside get a column only when there are some to look at. */
  const anySetAside = found.some((l) => (l.setAside ?? 0) > 0);
  const [sort, setSort] = useState<BoardSort | null>(null);
  const listColumns = useMemo(
    () =>
      boardColumns.filter(
        (c) =>
          (showMoney || c.header !== "Standard value") && (anySetAside || c.header !== "Set aside"),
      ),
    [showMoney, anySetAside],
  );
  /** The padding of a column's cells, and whether this screen has it. */
  const room = (c: BoardColumn) =>
    cn(
      c.header === "Grade" ? cn("pr-3", !canRaise && "pl-5") : "px-3",
      c.wideOnly && "hidden 2xl:table-cell",
    );
  const shown = useMemo(() => sortBoard(found, sort), [found, sort]);
  // With sizes ticked, Re-order is under the table: more rows then wait for Load more.
  const { drawn, foot } = useGrowingRows(shown.length, {
    id: "board",
    auto: drafts.size === 0,
    className: "px-5 py-2",
  });
  const byId = useMemo(() => new Map(lines.map((l) => [l.partId, l])), [lines]);
  // A custom size is bought here only when jobs cut from it are short.
  const orderable = (l: StockBoardLine) => (l.isStockBoard || isShort(l)) && l.active;
  const due = lines.filter((l) => l.level !== "ok" && orderable(l));

  const toggle = (l: StockBoardLine, on: boolean) =>
    setDrafts((m) => {
      const next = new Map(m);
      if (on) next.set(l.partId, m.get(l.partId) ?? draftOf(l));
      else next.delete(l.partId);
      return next;
    });
  const setDraft = (partId: number, patch: Partial<Draft>) =>
    setDrafts((m) => {
      const current = m.get(partId);
      return current ? new Map(m).set(partId, { ...current, ...patch }) : m;
    });

  /** Each ticked size priced: its MSF and value at the chosen supplier. */
  const ticked = useMemo(
    () =>
      [...drafts].flatMap(([partId, draft]) => {
        const line = byId.get(partId);
        if (!line) return [];
        const option = line.suppliers.find((s) => s.supplierCode === draft.supplierCode);
        const sheets = draft.sheets ?? 0;
        const listPrice = option ? bandPrice(option.bands, sheets * line.sheetFt2) : null;
        // As the PO is raised: with none on file, the last price paid the supplier.
        const lastPaid =
          draft.price === undefined && listPrice === null ? option?.lastPaid : undefined;
        const price = draft.price ?? listPrice ?? lastPaid?.pricePerMsf ?? null;
        return [
          {
            line,
            draft,
            option,
            msf: boardMsf(sheets, line.sheetFt2),
            price,
            lastPaid,
            value: price === null ? null : boardLineValue(sheets, line.sheetFt2, price),
          },
        ];
      }),
    [drafts, byId],
  );
  const bought = ticked.flatMap(({ option, ...size }) => (option ? [{ ...size, option }] : []));
  const pos = [...new Set(bought.map((t) => t.option.supplierCode))].map((code) => {
    const sizes = bought.filter((t) => t.option.supplierCode === code);
    return {
      code,
      option: sizes[0]!.option,
      lines: sizes.length,
      msf: sizes.reduce((sum, t) => sum + t.msf, 0),
      value: sizes.reduce((sum, t) => sum + (t.value ?? 0), 0),
    };
  });

  // The server's review of what is ticked: tiers, next breaks, cover and minimums.
  const { review, stale } = useStockBoardReview({
    lines: bought.map(({ line, option, draft }) => ({
      partId: line.partId,
      supplierCode: option.supplierCode,
      quantity: wholeSheets(draft.sheets),
      ...(draft.price !== undefined && draft.price >= 0 ? { pricePerMsf: draft.price } : {}),
    })),
  });
  const reviewOf = (partId: number) => review?.lines.find((r) => r.partId === partId);

  const submit = async () => {
    const payload = [];
    for (const t of ticked) {
      const name = nameOf(t.line);
      if (!t.option) return raise.refuse(`Choose a supplier for ${name}.`);
      const sheets = wholeSheets(t.draft.sheets);
      if (sheets === 0) {
        return raise.refuse(`Enter a whole number of sheets for ${name}.`);
      }
      if (t.price === null) return raise.refuse(`Enter a price per MSF for ${name}.`);
      payload.push({
        partId: t.line.partId,
        supplierCode: t.option.supplierCode,
        quantity: sheets,
        ...(t.draft.price === undefined ? {} : { pricePerMsf: t.draft.price }),
        ...(t.draft.dueOn ? { dueOn: toIsoDate(t.draft.dueOn) } : {}),
      });
    }
    if (payload.length === 0) return raise.refuse("Tick the sizes to order.");
    const saved = await raise.run({ lines: payload });
    if (!saved) return;
    const nos = saved.value.map((po) => po.poNo).join(", ");
    toast.success(`${saved.value.length === 1 ? "Board PO" : "Board POs"} ${nos} raised`);
    setRaised(saved.value);
    setDrafts(new Map());
  };

  const short = lines.filter(isShort).length;
  const belowMin = lines.filter((l) => l.level === "below_min" && !isShort(l)).length;
  const atReorder = lines.filter((l) => l.level === "reorder").length;
  const onOrder = lines.reduce((s, l) => s + l.onOrder, 0);

  return (
    <>
      <PageFigures page="/stock/board">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Sheet sizes" icon={LayersIcon} value={formatInteger(lines.length)} />
          <StatCard
            label="Below minimum"
            icon={AlertTriangleIcon}
            value={formatInteger(belowMin)}
            footer={
              short > 0 ? (
                <StatusBadge tone="critical">
                  {formatInteger(short)} more short for jobs
                </StatusBadge>
              ) : belowMin === 0 ? (
                <StatusBadge tone="success">Every size covered</StatusBadge>
              ) : undefined
            }
          />
          <StatCard
            label="At re-order level"
            icon={AlertTriangleIcon}
            value={formatInteger(atReorder)}
          />
          <StatCard label="Sheets on order" icon={TruckIcon} value={formatNumber(onOrder)} />
        </div>
      </PageFigures>

      <RaisedOrders orders={raised} worth={(po) => formatMoneyIn(po.totalValue, po)} />

      <Panel
        title="Sheet sizes"
        description="Available is what is on hand and on order, less what open jobs need, as on Board to order. Below 0 the size is short for jobs; it is below its minimum when available is under it, and due a re-order at or under its re-order level. Sheets set aside because they are not what was ordered are not on hand."
        action={
          <div className="flex flex-wrap justify-end gap-2">
            {canRaise && due.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="-my-1 h-7"
                onClick={() =>
                  setDrafts((m) => {
                    const next = new Map(m);
                    for (const l of due) if (!next.has(l.partId)) next.set(l.partId, draftOf(l));
                    return next;
                  })
                }
              >
                Tick all {formatInteger(due.length)} due a re-order
              </Button>
            )}
            <ReportActions
              filename={`board-inventory-${todayIso()}`}
              columns={exportColumns(listColumns)}
              rows={shown}
              print={{
                title: "Board inventory",
                eyebrow: "Stock",
                parameters: [
                  ["Sizes", formatInteger(shown.length)],
                  ...(q.trim() ? [["Search", q.trim()] as const] : []),
                  ...(onHandOnly ? [["Only", "On hand"] as const] : []),
                  ...(reorderOnly ? [["Only", "Due a re-order"] as const] : []),
                ],
                tables: [
                  printTable({
                    columns: exportColumns(listColumns),
                    rows: shown,
                    rowKey: (l) => String(l.partId),
                    empty: "No sizes match.",
                  }),
                ],
              }}
            />
          </div>
        }
        contentClassName="px-0 pb-1"
      >
        {shown.length === 0 ? (
          <EmptyMessage
            icon={LayersIcon}
            title={lines.length === 0 ? "No stock sheet sizes yet" : "No sizes match"}
            description={
              lines.length === 0
                ? "Add the sheet sizes you keep with New sheet size, and give each a minimum."
                : "Try another search or clear the filters."
            }
          />
        ) : (
          <TableFrame footer={foot}>
            <table className={cn("w-full text-sm", condensedTable)} aria-label="Board inventory">
              <thead data-slot="table-header" className="text-muted-foreground text-xs">
                <tr className="border-b text-left">
                  {canRaise && (
                    <th className="w-10 py-2 pl-5">
                      <span className="sr-only">Order</span>
                    </th>
                  )}
                  {listColumns.map((c) => (
                    <SortHead
                      key={c.header}
                      column={c}
                      sort={sort}
                      onSort={setSort}
                      className={room(c)}
                    />
                  ))}
                  {canSet && (
                    <th className="w-10 py-2 pr-5 pl-3">
                      <span className="sr-only">Settings</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, drawn).map((l) => {
                  const label = nameOf(l);
                  return (
                    <tr
                      key={l.partId}
                      data-testid={`board-${l.partId}`}
                      className={cn(
                        "border-b last:border-b-0",
                        l.level === "below_min" && "bg-warning-soft/40",
                        isShort(l) && "bg-critical-soft/40",
                        drafts.has(l.partId) && "bg-primary/5",
                      )}
                    >
                      {canRaise && (
                        <td className="py-2 pl-5">
                          <Checkbox
                            checked={drafts.has(l.partId)}
                            disabled={!orderable(l)}
                            aria-label={`Order ${label}`}
                            onCheckedChange={(v) => toggle(l, v === true)}
                          />
                        </td>
                      )}
                      {listColumns.map((c) => (
                        <td
                          key={c.header}
                          className={cn(
                            "py-2",
                            room(c),
                            atRight(c) && "text-right tabular",
                            typeof c.look === "function" ? c.look(l) : c.look,
                          )}
                          {...c.attributes?.(l, showMoney)}
                        >
                          {c.show ? c.show(l, showMoney) : qty(c.value(l) as number | null)}
                        </td>
                      ))}
                      {canSet && (
                        <td className="py-1 pr-5 pl-3 text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 compact:size-6"
                            title="Re-order settings and standard order"
                            aria-label={`Settings for ${label}`}
                            onClick={() => setSettingsFor(l)}
                          >
                            <SettingsIcon />
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableFrame>
        )}
      </Panel>

      {canRaise && ticked.length > 0 && (
        <Panel
          title="Re-order"
          description="One board PO per supplier, to general stock. Each size starts from its standard order when it has one that covers the jobs short of it; else the sheets bring it back up to its re-order level or minimum, whichever is higher (else what its usage suggests), from the supplier it was last ordered from, else the cheapest. Type the quantity in sheets or in MSF. The price is the supplier's on file, else the last one paid them; type another over it. Each size shows its price, usage and cover, the quantity its usage suggests and the next price break."
          contentClassName="grid gap-3"
        >
          <ReorderTable
            sizes={ticked}
            reviewOf={reviewOf}
            onChange={setDraft}
            onRemove={(line) => toggle(line, false)}
            onSettings={canSet ? setSettingsFor : undefined}
          />
          <Refusal message={raise.error} />
          <div className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
            {review && review.orders.length > 0 && !stale ? (
              <StockBoardPoReview orders={review.orders} />
            ) : (
              <ul className="grid gap-0.5 text-sm tabular" aria-label="Board POs">
                {pos.map((po) => (
                  <li key={po.code}>
                    <span className="font-medium">{po.option.supplierName}</span>: {po.lines}{" "}
                    {po.lines === 1 ? "line" : "lines"}, {formatNumber(po.msf)} MSF in all,{" "}
                    {formatMoneyIn(po.value, po.option)}
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={submit} disabled={raise.busy}>
              {raise.busy && <Loader2Icon className="animate-spin" />}
              {pos.length > 1 ? `Raise ${pos.length} board POs` : "Raise board PO"}
            </Button>
          </div>
        </Panel>
      )}
      <StockBoardSettingsDialog
        line={settingsFor ? (byId.get(settingsFor.partId) ?? settingsFor) : null}
        onOpenChange={(open) => !open && setSettingsFor(null)}
      />
    </>
  );
}

/** A ticked size with what the buyer has made of it, and what it comes to. */
interface TickedSize {
  readonly line: StockBoardLine;
  readonly draft: Draft;
  readonly price: number | null;
  /** What `price` is when the supplier has none on file and none is typed. */
  readonly lastPaid: BoardSupplierOption["lastPaid"];
  readonly option: BoardSupplierOption | undefined;
}

/**
 * The ticked sizes, one row each to fill in. Each row starts open to what the buyer checks before
 * ordering it: its usage and cover, the quantities a click away, and its price.
 */
function ReorderTable({
  sizes,
  reviewOf,
  onChange,
  onRemove,
  onSettings,
}: {
  readonly sizes: ReadonlyArray<TickedSize>;
  readonly reviewOf: (partId: number) => StockBoardOrderReviewLine | undefined;
  readonly onChange: (partId: number, patch: Partial<Draft>) => void;
  readonly onRemove: (line: StockBoardLine) => void;
  readonly onSettings: ((line: StockBoardLine) => void) | undefined;
}) {
  const columns: ReadonlyArray<Column<TickedSize>> = [
    {
      header: "Grade",
      cell: ({ line }) => <span className="font-medium">{line.grade}</span>,
      sort: ({ line }) => line.grade,
    },
    {
      header: "Size",
      cell: ({ line }) => <span className="tabular">{sizeText(line)}</span>,
      sort: ({ line }) => line.width16ths * 100_000 + line.length16ths,
    },
    figures("Available", ({ line }) => line.available, qty, { priority: 1 }),
    figures("Min", ({ line }) => line.minStock, some(), { priority: 2 }),
    {
      header: "Supplier",
      cell: ({ line, draft }) =>
        line.suppliers.length === 0 ? (
          <span className="text-critical-ink">
            No supplier sells {line.grade}: add a price on Setup › Board grades.
          </span>
        ) : (
          <Choice
            value={draft.supplierCode}
            onChange={(supplierCode) => onChange(line.partId, { supplierCode, price: undefined })}
            options={line.suppliers.map((s) => [
              s.supplierCode,
              <>
                {s.supplierName}
                {s.byRule ? " (preferred supplier)" : s.preferred ? " (last ordered)" : ""}
              </>,
            ])}
            placeholder="Choose a supplier"
            aria-label={`Supplier for ${nameOf(line)}`}
            className="w-32 2xl:w-52"
          />
        ),
    },
    {
      header: "Sheets",
      cell: ({ line, draft }) => (
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          className="w-18 tabular"
          aria-label={`Sheets of ${nameOf(line)}`}
          value={draft.sheets ?? ""}
          onChange={(e) =>
            onChange(line.partId, {
              sheets: e.target.value === "" ? undefined : e.target.valueAsNumber,
            })
          }
        />
      ),
    },
    {
      header: "MSF",
      cell: ({ line, draft }) => (
        <MsfInput
          sheets={draft.sheets}
          sheetFt2={line.sheetFt2}
          orderMultiple={line.orderMultiple}
          onSheets={(sheets) => onChange(line.partId, { sheets })}
          label={`MSF of ${nameOf(line)}`}
          className="w-18"
        />
      ),
    },
    {
      header: "Price / MSF",
      cell: ({ line, draft, price, option }) => (
        <span className="flex items-center gap-1.5">
          <PriceInput
            twin={cadTwin(option ?? HOME_PRICE_CURRENCY)}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            className="w-20 tabular"
            aria-label={`Price per MSF for ${nameOf(line)}`}
            placeholder={price === null ? "No price" : String(price)}
            value={draft.price ?? ""}
            onChange={(e) =>
              onChange(line.partId, {
                price: e.target.value === "" ? undefined : e.target.valueAsNumber,
              })
            }
          />
          <span className="text-muted-foreground text-xs">{moneyUnit(option?.currencyCode)}</span>
        </span>
      ),
    },
    {
      header: "Due",
      cell: ({ line, draft }) => (
        <Input
          type="date"
          className="w-34"
          aria-label={`Due date for ${nameOf(line)}`}
          value={draft.dueOn}
          onChange={(e) => onChange(line.partId, { dueOn: e.target.value })}
        />
      ),
    },
    {
      header: "",
      cell: ({ line }) => (
        <span className="flex items-center justify-end gap-1">
          {onSettings && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onSettings(line)}
              title="Re-order settings"
              aria-label={`Re-order settings for ${nameOf(line)}`}
            >
              <SlidersHorizontalIcon />
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRemove(line)}
            aria-label={`Remove ${nameOf(line)}`}
          >
            Remove
          </Button>
        </span>
      ),
    },
  ];
  return (
    <DataTable
      rows={sizes}
      columns={columns}
      rowKey={({ line }) => line.partId}
      label="Sizes to order"
      drawAll
      rowProps={({ line }) => ({ "data-testid": `reorder-${line.partId}` })}
      expand={{
        startOpen: true,
        label: ({ line }) => `Details for ${nameOf(line)}`,
        testId: ({ line }) => `reorder-${line.partId}-detail`,
        detail: ({ line, draft, price, lastPaid, option }) => (
          <div className="grid gap-3 whitespace-normal">
            <div className="flex flex-wrap items-start gap-x-8 gap-y-2">
              <StockSheetPrice
                sheets={draft.sheets ?? 0}
                sheetFt2={line.sheetFt2}
                pricePerMsf={price}
                currency={option ?? HOME_PRICE_CURRENCY}
                priceBook={draft.price === undefined ? option?.priceBook : undefined}
                lastPaid={lastPaid}
              />
              <div className="min-w-0 flex-1">
                <StockBoardSizeSummary line={line} review={reviewOf(line.partId)} showMoney />
              </div>
            </div>
            <StockBoardLineReview
              review={reviewOf(line.partId)}
              label={nameOf(line)}
              sheets={draft.sheets}
              onSheets={(sheets) => onChange(line.partId, { sheets })}
            />
          </div>
        ),
      }}
    />
  );
}
