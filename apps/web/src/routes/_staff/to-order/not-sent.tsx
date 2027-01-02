import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrderKind, PurchaseOrderNotSent } from "@rl-one/domain";
import { purchaseOrderKinds } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, PrinterIcon, SendIcon } from "lucide-react";
import { useState } from "react";
import { NoAccess } from "@/components/app/access-gate";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { FilterBar, SearchFilter } from "@/components/filters";
import { PurchaseOrderLink, SupplierLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";

import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { date, formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams, string } from "@/lib/search-params";
import { purchaseOrdersNotSentAtom } from "@/rpc/queues";

const MarkSentDialog = openedLater(() =>
  import("@/components/purchasing/po-actions").then((m) => m.MarkSentDialog),
);

/**
 * POs not sent (Trello card 117): one list of every open PO raised and not yet printed or
 * marked as sent to the supplier, whatever it buys, on the "To order" page. Filter by what it
 * buys (`?kind=`) or by PO number and supplier (`?q=`), print one or all shown, or mark one
 * as sent; either takes it off the list.
 * POs brought over from OrderlineBOX are left out: the old system sent them.
 */
export const Route = createFileRoute("/_staff/to-order/not-sent")({
  validateSearch: searchParams({ kind: literal(purchaseOrderKinds), q: string }),
  component: PosNotSentPage,
});

const purchaseOrderKindLabels: Record<PurchaseOrderKind, string> = {
  board: "Board",
  stock_sheets: "Stock sheets",
  rolls: "Rolls",
  ink: "Ink",
  tooling: "Tooling",
  sundry: "Sundry",
  bought_in: "Bought-in",
};

/** The print page takes at most this many POs in one run. */
const PRINT_RUN = 100;

function PosNotSentPage() {
  // The To order page needs only `stock.view`; this tab needs `purchasing.view`.
  if (!useAccess().canCall("listPurchaseOrdersNotSent"))
    return <NoAccess needs="purchasing.view" />;
  return (
    <Page>
      <ToOrderTabs current="notSent" />
      <PageHeader
        title="POs not sent"
        description="Every purchase order raised and not yet printed or sent to the supplier, whatever it buys. Print it, or mark it as sent once it has gone; either takes it off this list."
        actions={
          <Button variant="outline" asChild>
            <Link to="/purchasing/board-orders">
              <PrinterIcon />
              Print board orders
            </Link>
          </Button>
        }
      />
      <ClientOnly fallback={<Skeleton className="h-64 rounded-xl" />}>
        <NotSentList />
      </ClientOnly>
    </Page>
  );
}

function NotSentList() {
  const result = useAtomValue(purchaseOrdersNotSentAtom);
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-64 rounded-xl" />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the purchase orders"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((orders) => <NotSentLoaded orders={orders} />)
    .render();
}

function NotSentLoaded({ orders }: { readonly orders: ReadonlyArray<PurchaseOrderNotSent> }) {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const canMarkSent = canCall("recordPurchaseOrderSent");
  const [marking, setMarking] = useState<ReadonlyArray<PurchaseOrderNotSent>>([]);
  const { picked, pick, clear } = usePicked();
  const kind = search.kind;
  const q = (search.q ?? "").trim().toLowerCase();
  // The search narrows the kinds' counts too; the kind narrows only the table.
  const found = q
    ? orders.filter((o) =>
        [String(o.poNo), o.supplierCode, o.supplierName].some((t) => t.toLowerCase().includes(q)),
      )
    : orders;
  const shown = kind === undefined ? found : found.filter((o) => o.kind === kind);
  const present = purchaseOrderKinds.filter((k) => found.some((o) => o.kind === k));
  const setSearch = (patch: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const setKind = (next: PurchaseOrderKind | undefined) => setSearch({ kind: next });
  // Only what is shown: a tick on a PO the filters hide does nothing.
  const ticked = shown.filter((o) => picked.has(o.poNo));
  const toPrint = (ticked.length > 0 ? ticked : shown).slice(0, PRINT_RUN).map((o) => o.poNo);

  const filter = (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would announce as a form section.
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What it buys">
      <KindButton
        label="All"
        count={found.length}
        on={kind === undefined}
        onClick={() => setKind(undefined)}
      />
      {present.map((k) => (
        <KindButton
          key={k}
          label={purchaseOrderKindLabels[k]}
          count={found.filter((o) => o.kind === k).length}
          on={kind === k}
          onClick={() => setKind(k)}
        />
      ))}
      {/* A filter for a kind with none left still shows, so it can be cleared. */}
      {kind !== undefined && !present.includes(kind) && (
        <KindButton
          label={purchaseOrderKindLabels[kind]}
          count={0}
          on
          onClick={() => setKind(undefined)}
        />
      )}
    </div>
  );

  const columns: ReadonlyArray<Column<PurchaseOrderNotSent>> = [
    {
      header: (
        <PickAllBox
          nos={shown.map((o) => o.poNo)}
          label="Tick every PO shown"
          picked={picked}
          pick={pick}
        />
      ),
      cell: (o) => <PickBox no={o.poNo} label={`Tick PO ${o.poNo}`} picked={picked} pick={pick} />,
      className: "w-9 pr-0",
    },
    { header: "PO", cell: (o) => <PurchaseOrderLink poNo={o.poNo} />, sort: (o) => o.poNo },
    {
      header: "Buys",
      cell: (o) => purchaseOrderKindLabels[o.kind],
      sort: (o) => purchaseOrderKindLabels[o.kind],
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
      cell: (o) => <OneLine text={o.createdByName} className="max-w-36" />,
      priority: 2,
      sort: (o) => o.createdByName,
    },
    { header: "Earliest due", cell: (o) => date(o.earliestDueOn), sort: (o) => o.earliestDueOn },
    {
      header: "Lines",
      cell: (o) => formatInteger(o.lineCount),
      numeric: true,
      priority: 3,
      sort: (o) => o.lineCount,
    },
    {
      header: "",
      cell: (o) => (
        <span className="flex justify-end gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link
              to="/purchasing/print"
              search={{ nos: String(o.poNo) }}
              aria-label={`Print PO ${o.poNo}`}
            >
              <PrinterIcon />
              Print
            </Link>
          </Button>
          {canMarkSent && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Mark PO ${o.poNo} as sent`}
              onClick={() => setMarking([o])}
            >
              <SendIcon />
              Mark as sent
            </Button>
          )}
        </span>
      ),
      className: "text-right",
    },
  ];

  return (
    <>
      <FilterBar frozen={false}>
        <SearchFilter
          label="Search"
          placeholder="PO or supplier"
          value={search.q ?? ""}
          onChange={(next) => setSearch({ q: next || undefined })}
        />
        {filter}
      </FilterBar>
      <Panel
        title={kind === undefined ? "Not sent" : `${purchaseOrderKindLabels[kind]}: not sent`}
        description="Oldest first."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {canMarkSent && ticked.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => setMarking(ticked)}>
                <SendIcon />
                Mark {formatInteger(ticked.length)} as sent
              </Button>
            )}
            {toPrint.length > 0 && (
              <Button size="sm" asChild>
                <Link to="/purchasing/print" search={{ nos: toPrint.join(",") }}>
                  <PrinterIcon />
                  Print {ticked.length > 0 ? "ticked" : "all"} ({formatInteger(toPrint.length)})
                </Link>
              </Button>
            )}
          </div>
        }
      >
        <DataTable
          rows={shown}
          columns={columns}
          rowKey={(o) => o.poNo}
          linkRows
          empty={
            q
              ? "No PO waiting to be sent matches the search."
              : kind === undefined
                ? "Every purchase order raised has been printed or sent."
                : `No ${purchaseOrderKindLabels[kind].toLowerCase()} PO is waiting to be sent.`
          }
        />
        {marking[0] && (
          <MarkSentDialog
            order={marking[0]}
            more={marking.slice(1)}
            open
            onOpenChange={(open) => {
              if (open) return;
              setMarking([]);
              clear();
            }}
          />
        )}
      </Panel>
    </>
  );
}

function KindButton({
  label,
  count,
  on,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly on: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button variant={on ? "secondary" : "outline"} size="sm" aria-pressed={on} onClick={onClick}>
      {label}
      <span className="text-muted-foreground tabular text-xs">{formatInteger(count)}</span>
    </Button>
  );
}
