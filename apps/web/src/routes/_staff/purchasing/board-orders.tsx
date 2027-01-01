import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BoardOrderKind, BoardOrderToPrint } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, LockIcon, PrinterIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { JobLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause, describeExit } from "@/lib/errors";
import { date, dateTime, formatInteger, formatNumber } from "@/lib/format";
import { boolean, code, literal, searchParams } from "@/lib/search-params";
import {
  boardOrdersToPrintAtom,
  markPurchaseOrdersPrintedAtom,
  purchasingKey,
} from "@/rpc/purchasing";

/**
 * Print board orders (Trello card 67; OrderlineBOX Board Orders, Batch `PCKp005` and Select
 * `PCKp045`): the board POs raised and not yet printed or sent to the supplier, on two tabs,
 * stock board (stock sheets and re-orders) and job orders (board bought for jobs). Each PO
 * prints on its own, or several in one run: the ones ticked, the ones a filter shows (one
 * supplier, or raised by me), or the whole tab; printing it ("Mark printed", or recording
 * it sent) takes it off the tab. "Recently printed" shows the ones that went.
 */
const TABS = ["stock", "job"] as const satisfies ReadonlyArray<BoardOrderKind>;

export const Route = createFileRoute("/_staff/purchasing/board-orders")({
  validateSearch: searchParams({
    tab: literal(TABS),
    printed: boolean,
    supplier: code,
    mine: boolean,
  }),
  component: PrintBoardOrdersPage,
});

const tabs: Record<BoardOrderKind, { readonly label: string; readonly empty: string }> = {
  stock: {
    label: "Stock board",
    empty: "Every stock board order has been printed.",
  },
  job: {
    label: "Job orders",
    empty: "Every board order for a job has been printed.",
  },
};

function PrintBoardOrdersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = search.tab ?? "stock";
  const printed = search.printed === true;
  return (
    <Page>
      <PageHeader
        title="Print board orders"
        description="Board purchase orders raised and not yet printed or sent to the supplier. Print one, the ones you tick, or the whole tab in one run; once marked printed (or sent) an order leaves the list and is locked."
        actions={
          <Button variant="outline" asChild>
            <Link to="/purchasing/delete-board-orders">
              <Trash2Icon />
              Delete board orders
            </Link>
          </Button>
        }
      />
      <ClientOnly fallback={<Skeleton className="h-64 rounded-xl" />}>
        <Tabs
          value={tab}
          onValueChange={(v) =>
            void navigate({
              search: (prev) => ({ ...prev, tab: v as BoardOrderKind }),
              replace: true,
            })
          }
          className="gap-4"
        >
          <TabsList>
            {TABS.map((t) => (
              <TabsTrigger key={t} value={t}>
                {tabs[t].label}
                <WaitingCount kind={t} />
              </TabsTrigger>
            ))}
          </TabsList>
          {TABS.map((t) => (
            <TabsContent key={t} value={t}>
              {tab === t && <BoardOrderList kind={t} printed={printed} />}
            </TabsContent>
          ))}
        </Tabs>
      </ClientOnly>
    </Page>
  );
}

/** How many orders wait to be printed on a tab. */
function WaitingCount({ kind }: { readonly kind: BoardOrderKind }) {
  const result = useAtomValue(boardOrdersToPrintAtom({ kind, printed: false }));
  if (!AsyncResult.isSuccess(result)) return null;
  return (
    <span
      className="bg-muted-foreground/15 ml-1.5 rounded px-1.5 text-xs tabular"
      data-testid={`board-orders-count-${kind}`}
    >
      {formatInteger(result.value.length)}
    </span>
  );
}

function BoardOrderList({
  kind,
  printed,
}: {
  readonly kind: BoardOrderKind;
  readonly printed: boolean;
}) {
  const result = useAtomValue(boardOrdersToPrintAtom({ kind, printed }));
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const canMark = canCall("markPurchaseOrdersPrinted");
  const { supplier, mine } = Route.useSearch();
  const all = AsyncResult.isSuccess(result) ? result.value : [];
  const rows = all.filter(
    (o) => (supplier === undefined || o.supplierCode === supplier) && (mine !== true || o.mine),
  );
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  // Only what is on the list counts: an order printed or filtered out is no longer ticked.
  const chosen = rows.filter((o) => ticked.has(o.poNo)).map((o) => o.poNo);
  const tick = (poNos: ReadonlyArray<number>, on: boolean) =>
    setTicked((before) => {
      const next = new Set(before);
      for (const no of poNos) on ? next.add(no) : next.delete(no);
      return next;
    });
  const suppliers = [...new Map(all.map((o) => [o.supplierCode, o.supplierName] as const))].sort(
    (a, b) => a[1].localeCompare(b[1]),
  );
  /** What the print button prints: the orders ticked, else all the list shows. */
  const run =
    chosen.length > 0
      ? { label: `Print selected (${formatInteger(chosen.length)})`, nos: chosen.join(",") }
      : mine === true
        ? {
            label: `Print these (${formatInteger(rows.length)})`,
            nos: rows.map((o) => o.poNo).join(","),
          }
        : supplier !== undefined
          ? { label: `Print these (${formatInteger(rows.length)})`, supplier }
          : { label: `Print all (${formatInteger(rows.length)})` };
  const { label: runLabel, ...runSearch } = run;
  const toggle = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant={printed ? "outline" : "secondary"}
        size="sm"
        aria-pressed={!printed}
        onClick={() => void navigate({ search: ({ printed: _p, ...rest }) => rest, replace: true })}
      >
        To print
      </Button>
      <Button
        variant={printed ? "secondary" : "outline"}
        size="sm"
        aria-pressed={printed}
        onClick={() =>
          void navigate({ search: (prev) => ({ ...prev, printed: true }), replace: true })
        }
      >
        Recently printed
      </Button>
      {!printed && rows.length > 0 && (
        <Button size="sm" asChild>
          <Link to="/purchasing/print" search={{ kind, ...runSearch }}>
            <PrinterIcon />
            {runLabel}
          </Link>
        </Button>
      )}
    </div>
  );
  return (
    <Panel
      title={printed ? `${tabs[kind].label}: recently printed` : `${tabs[kind].label} to print`}
      action={toggle}
    >
      {AsyncResult.builder(result)
        .onInitial(() => <Skeleton className="h-40 rounded-lg" />)
        .onFailure((cause) => (
          <EmptyMessage
            icon={CircleAlertIcon}
            title="Couldn't load the board orders"
            description={describeCause(cause)}
          />
        ))
        .onSuccess(() => (
          <div className="grid gap-3">
            {all.length > 0 && (
              <FilterBar frozen={false}>
                <SelectFilter
                  label="Supplier"
                  value={supplier}
                  options={suppliers}
                  onChange={(next) =>
                    void navigate({
                      search: ({ supplier: _s, ...rest }) =>
                        next === undefined ? rest : { ...rest, supplier: next },
                      replace: true,
                    })
                  }
                />
                <CheckboxFilter
                  label="Raised by me"
                  checked={mine === true}
                  onChange={(on) =>
                    void navigate({
                      search: ({ mine: _m, ...rest }) => (on ? { ...rest, mine: true } : rest),
                      replace: true,
                    })
                  }
                />
              </FilterBar>
            )}
            <DataTable
              rows={rows}
              columns={[
                ...(printed ? [] : [tickColumn(rows, chosen, tick)]),
                ...columnsFor(kind, printed, canMark),
              ]}
              rowKey={(o) => o.poNo}
              linkRows
              empty={
                all.length > 0
                  ? "No board order here matches the filters."
                  : printed
                    ? "No board order on this tab has been printed yet."
                    : tabs[kind].empty
              }
            />
          </div>
        ))
        .render()}
    </Panel>
  );
}

/** Ticks the orders to print together; its heading ticks or clears the whole list. */
const tickColumn = (
  rows: ReadonlyArray<BoardOrderToPrint>,
  chosen: ReadonlyArray<number>,
  tick: (poNos: ReadonlyArray<number>, on: boolean) => void,
): Column<BoardOrderToPrint> => ({
  header: (
    <Checkbox
      aria-label="Select every order"
      checked={chosen.length === 0 ? false : chosen.length === rows.length ? true : "indeterminate"}
      onCheckedChange={(v) =>
        tick(
          rows.map((o) => o.poNo),
          v === true,
        )
      }
    />
  ),
  className: "w-8",
  cell: (o) => (
    <Checkbox
      aria-label={`Select PO ${o.poNo}`}
      checked={chosen.includes(o.poNo)}
      onCheckedChange={(v) => tick([o.poNo], v === true)}
    />
  ),
});

const columnsFor = (
  kind: BoardOrderKind,
  printed: boolean,
  canMark: boolean,
): ReadonlyArray<Column<BoardOrderToPrint>> => [
  {
    header: "PO",
    cell: (o) => <PurchaseOrderLink poNo={o.poNo} />,
    sort: (o) => o.poNo,
  },
  {
    header: "Supplier",
    className: fillColumn,
    cell: (o) => (
      <OneLine fill text={`${o.supplierName} (${o.supplierCode})`}>
        <SupplierLink code={o.supplierCode}>{o.supplierName}</SupplierLink>
      </OneLine>
    ),
    sort: (o) => o.supplierName,
  },
  { header: "Raised", cell: (o) => date(o.orderDate), sort: (o) => o.orderDate },
  {
    header: "Raised by",
    priority: 3,
    cell: (o) => <OneLine text={o.createdByName} className="max-w-36" />,
    sort: (o) => o.createdByName,
  },
  ...(kind === "job"
    ? [
        {
          header: "Jobs",
          cell: (o: BoardOrderToPrint) => (
            <span data-whole="" className="space-x-2" title={o.jobNos.join(", ")}>
              {o.jobNos.slice(0, 4).map((no) => (
                <JobLink key={no} woNo={no} />
              ))}
              {o.jobNos.length > 4 && (
                <span className="text-muted-foreground">+{o.jobNos.length - 4}</span>
              )}
            </span>
          ),
          priority: 2 as const,
        },
      ]
    : []),
  {
    header: "Lines",
    cell: (o) => formatInteger(o.lineCount),
    numeric: true,
    priority: 3,
    sort: (o) => o.lineCount,
  },
  {
    header: "Sheets",
    cell: (o) => formatInteger(o.sheets),
    numeric: true,
    priority: 2,
    sort: (o) => o.sheets,
  },
  { header: "MSF", cell: (o) => formatNumber(o.msf), numeric: true, sort: (o) => o.msf },
  { header: "Due", cell: (o) => date(o.dueOn), sort: (o) => o.dueOn },
  ...(printed
    ? [
        {
          header: "Printed",
          cell: (o: BoardOrderToPrint) => <span data-whole="">{dateTime(o.printedAt)}</span>,
          sort: (o: BoardOrderToPrint) => o.printedAt?.getTime(),
        },
        {
          header: "Printed by",
          priority: 3 as const,
          cell: (o: BoardOrderToPrint) => <OneLine text={o.printedByName} className="max-w-36" />,
          sort: (o: BoardOrderToPrint) => o.printedByName,
        },
      ]
    : []),
  {
    header: "",
    cell: (o) => <OrderActions order={o} canMark={canMark && !printed} />,
    className: "text-right",
  },
];

function OrderActions({
  order,
  canMark,
}: {
  readonly order: BoardOrderToPrint;
  readonly canMark: boolean;
}) {
  const mark = useAtomSet(markPurchaseOrdersPrintedAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  return (
    <span className="flex justify-end gap-2">
      <Button variant="outline" size="sm" asChild>
        <Link
          to="/purchasing/print"
          search={{ nos: String(order.poNo) }}
          aria-label={`Print PO ${order.poNo}`}
        >
          <PrinterIcon />
          Print
        </Link>
      </Button>
      {canMark && (
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          aria-label={`Mark PO ${order.poNo} printed`}
          onClick={async () => {
            setPending(true);
            const exit = await mark({
              payload: { poNos: [order.poNo] },
              reactivityKeys: [purchasingKey],
            });
            setPending(false);
            if (Exit.isSuccess(exit)) {
              toast.success(`PO ${order.poNo} marked printed and locked`);
              return;
            }
            toast.error("Couldn't mark it printed", { description: describeExit(exit) });
          }}
        >
          <LockIcon />
          Mark printed
        </Button>
      )}
    </span>
  );
}
