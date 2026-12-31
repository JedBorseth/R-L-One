import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  businessDate,
  type IsoDate,
  MAX_REQUEST_SUPPLIERS,
  type Quote,
  type SupplierRequest,
} from "@rl-one/domain";
import { isItemNo } from "@rl-one/domain/literals";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { SupplierCell } from "@/components/purchasing/cells";
import { OrdersRaised } from "@/components/purchasing/request-comparison";
import { SupplierList } from "@/components/purchasing/supplier-list";
import {
  blankItem,
  type ItemDraft,
  itemsToSend,
  RequestItemsEditor,
} from "@/components/purchasing/supplier-request-items";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { StatusBadge, statusText } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, qty } from "@/lib/format";
import { boolean, number, searchParams, string } from "@/lib/search-params";
import { queryIf } from "@/rpc/allowed";
import {
  createSupplierRequestAtom,
  supplierRequestsKey,
  supplierRequestsList,
} from "@/rpc/purchasing";
import { quoteQuery } from "@/rpc/quotes";

/**
 * Supplier quote requests (OrderlineBOX Supplier Requests, `PCKp023`): asking a supplier to
 * price one item, or a kit list of several (`PCKt001dk`), at some quantities. Open requests (not sent, or waiting on the reply) first;
 * each opens to its printable request, where it is marked sent and the reply entered.
 */

/** What is typed in the Item no. box. An item number that is all digits arrives as a number. */
const typedItem = (value: unknown) => (typeof value === "number" ? String(value) : string(value));

const requestsSearch = searchParams({
  supplier: string,
  item: typedItem,
  closed: boolean,
  /** Only what was asked for this quote; a new request is then for it too. */
  quote: number,
  /** Opens the new request at once: the way in from a quote. */
  ask: boolean,
});

export const Route = createFileRoute("/_staff/purchasing/supplier-requests/")({
  validateSearch: requestsSearch,
  component: SupplierRequestsPage,
});

const columns: ReadonlyArray<Column<SupplierRequest>> = [
  {
    header: "Request",
    cell: (r) => (
      <Link
        to="/purchasing/supplier-requests/$requestNo"
        params={{ requestNo: String(r.requestNo) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {r.requestNo}
      </Link>
    ),
    sort: (r) => r.requestNo,
  },
  {
    header: "Status",
    cell: (r) => <StatusBadge status={r.status} />,
    sort: (r) => r.status,
    csv: (r) => statusText(r.status),
  },
  {
    header: "Supplier",
    cell: (r) => <SupplierCell code={r.supplierCode} name={r.supplierName} />,
    sort: (r) => r.supplierName,
    csv: [
      { header: "Supplier code", value: (r) => r.supplierCode },
      { header: "Supplier", value: (r) => r.supplierName },
    ],
  },
  {
    header: "Item",
    cell: (r) => (r.specNo ? <SpecLink specNo={r.specNo} /> : "—"),
    sort: (r) => r.specNo,
  },
  {
    header: "Description",
    className: fillColumn,
    cell: (r) => (
      <span
        data-whole=""
        title={r.description}
        className="text-muted-foreground flex min-w-40 [contain:inline-size]"
      >
        <span className="min-w-0 truncate">{r.description}</span>
        {r.items.length > 1 && (
          <span className="shrink-0 whitespace-pre"> and {r.items.length - 1} more</span>
        )}
      </span>
    ),
    sort: (r) => r.description,
  },
  {
    header: "Quantities",
    cell: (r) => (
      <OneLine
        text={
          r.items.length > 1
            ? `${r.items.length} items`
            : r.breaks.map((b) => qty(b.quantity)).join(" / ")
        }
      />
    ),
    csv: [
      { header: "Items", value: (r) => r.items.length },
      { header: "Quantities", value: (r) => r.breaks.map((b) => b.quantity).join(" / ") },
    ],
  },
  {
    header: "PO",
    priority: 1,
    cell: (r) => <OrdersRaised orders={r.orders} />,
    csv: (r) => r.orders.join(" "),
  },
  { header: "Reply by", cell: (r) => date(r.replyBy), sort: (r) => r.replyBy },
  {
    header: "Sent",
    cell: (r) => (r.sentAt ? date(businessDate(r.sentAt)) : "—"),
    sort: (r) => r.sentAt,
  },
];

function SupplierRequestsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const canAsk = canCall("createSupplierRequest");
  const creating = search.ask === true && canAsk;
  const setCreating = (ask: boolean) =>
    navigate({ search: (prev) => ({ ...prev, ask: ask || undefined }), replace: true });
  const quoteNo = search.quote ?? 0;
  const quoteResult = useAtomValue(
    queryIf(quoteNo > 0 && canCall("getQuote"), () => quoteQuery(quoteNo)),
  );
  const quote = AsyncResult.isSuccess(quoteResult) ? (quoteResult.value ?? undefined) : undefined;
  // Requests are kept by the item they price (the old system lists them on the item's
  // pricing): a whole item number finds the requests that ask for it, kit lists included.
  const item = (search.item ?? "").trim().toUpperCase();
  // Text that is not an item number finds nothing, rather than every request.
  const partItem = item !== "" && !isItemNo(item);
  const list = supplierRequestsList({
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(isItemNo(item) ? { specNo: item } : {}),
    ...(search.closed || search.quote ? { includeClosed: true } : {}),
    ...(search.quote ? { quoteNo: search.quote } : {}),
  });
  return (
    <Page>
      <PageHeader
        title="Supplier quote requests"
        description="Ask a supplier to price an item, or a list of items, at the quantities you need: print or copy the request, record how it went, and enter the prices that come back."
        actions={
          canAsk && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon />
              New request
            </Button>
          )
        }
      />
      <Panel
        title="Requests"
        description={
          search.quote && (
            <>
              For quote{" "}
              <Link
                to="/quotes/$quoteNo"
                params={{ quoteNo: String(search.quote) }}
                className="underline underline-offset-4"
              >
                {quote?.reference ?? search.quote}
              </Link>
              , replied and cancelled ones included.{" "}
              <Link to="/purchasing/supplier-requests" className="underline underline-offset-4">
                Show every request
              </Link>
            </>
          )
        }
      >
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-72 gap-1.5">
              <Label htmlFor="requests-supplier">Supplier</Label>
              <SupplierSelect
                id="requests-supplier"
                value={search.supplier ?? ""}
                anyLabel="Every supplier"
                onChange={(code) =>
                  navigate({
                    search: (prev) => ({ ...prev, supplier: code || undefined }),
                    replace: true,
                  })
                }
              />
            </div>
            <SearchFilter
              label="Item no."
              placeholder="Whole item number"
              className="grid w-44 gap-1.5"
              value={search.item ?? ""}
              onChange={(v) =>
                navigate({
                  search: (prev) => ({ ...prev, item: v.trim() || undefined }),
                  replace: true,
                })
              }
            />
            <CheckboxFilter
              label="Include replied and cancelled"
              checked={search.closed === true}
              onChange={(checked) =>
                navigate({
                  search: (prev) => ({ ...prev, closed: checked || undefined }),
                  replace: true,
                })
              }
            />
          </FilterBar>
          {partItem ? (
            <p className="text-muted-foreground py-10 text-center text-sm">
              Type the whole item number to find its requests.
            </p>
          ) : (
            <PagedView query={list} noun="requests">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="supplier-quote-requests"
                  columns={columns}
                  rowKey={(r) => r.requestNo}
                  linkRows
                  empty={
                    item === ""
                      ? "No open quote requests."
                      : search.closed
                        ? `No quote requests for ${item}.`
                        : `No open quote requests for ${item}. Tick Include replied and cancelled to see the rest.`
                  }
                />
              )}
            </PagedView>
          )}
        </div>
      </Panel>
      {creating && (search.quote === undefined || quote) && (
        <NewRequestDialog quote={quote} onClose={() => setCreating(false)} />
      )}
    </Page>
  );
}

function NewRequestDialog({
  quote,
  onClose,
}: {
  /** The quote the prices are for: it says what is wanted and at which quantities. */
  readonly quote: Quote | undefined;
  readonly onClose: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const create = useAtomSet(createSupplierRequestAtom, { mode: "promiseExit" });
  const [supplierCode, setSupplierCode] = useState("");
  const [others, setOthers] = useState<ReadonlyArray<string>>([]);
  const [items, setItems] = useState<Array<ItemDraft>>(() => [
    quote
      ? {
          ...blankItem(),
          description: quote.description || quote.title,
          quantities: quote.breaks
            .slice(0, 8)
            .map((b) => String(b.quantity))
            .join(" "),
        }
      : blankItem(),
  ]);
  const [replyBy, setReplyBy] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!supplierCode) return setError("Choose the supplier.");
    const checked = itemsToSend(items);
    if ("error" in checked) return setError(checked.error);
    setBusy(true);
    setError(null);
    const exit = await create({
      payload: {
        supplierCode,
        ...(others.length > 0 ? { otherSuppliers: [...others] } : {}),
        ...(quote ? { quoteNo: quote.quoteNo } : {}),
        items: checked.items,
        ...(replyBy ? { replyBy: replyBy as IsoDate } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: [supplierRequestsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        others.length === 0
          ? `Request ${exit.value.requestNo} made`
          : `${others.length + 1} requests made`,
        others.length === 0
          ? undefined
          : { description: "Each supplier has its own: open and send each one." },
      );
      onClose();
      void navigate({
        to: "/purchasing/supplier-requests/$requestNo",
        params: { requestNo: String(exit.value.requestNo) },
      });
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New quote request</DialogTitle>
          <DialogDescription>
            What the supplier is to price, and at which quantities. Ask several suppliers for the
            same things to compare their prices.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-supplier`}>Supplier</Label>
            <SupplierSelect
              id={`${id}-supplier`}
              value={supplierCode}
              without={others}
              onChange={setSupplierCode}
            />
          </div>
          {supplierCode !== "" && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-others`}>Ask others too</Label>
              <SupplierList
                id={`${id}-others`}
                value={others}
                onChange={setOthers}
                without={[supplierCode]}
                most={MAX_REQUEST_SUPPLIERS - 1}
                placeholder="Add a supplier to compare"
              />
            </div>
          )}
          <RequestItemsEditor items={items} onChange={setItems} />
          <div className="grid gap-1.5 sm:w-40">
            <Label htmlFor={`${id}-reply`}>Reply by</Label>
            <Input
              id={`${id}-reply`}
              type="date"
              value={replyBy}
              onChange={(e) => setReplyBy(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-notes`}>Notes for the supplier</Label>
            <Textarea
              id={`${id}-notes`}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          {error && (
            <p
              role="alert"
              className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              {others.length === 0 ? "Make request" : `Make ${others.length + 1} requests`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
