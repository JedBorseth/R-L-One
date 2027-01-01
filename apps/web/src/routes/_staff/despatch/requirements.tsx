import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DespatchableLine, IsoDate } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalendarClockIcon,
  DownloadIcon,
  MessageSquareTextIcon,
  StickyNoteIcon,
  XIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { ListHead } from "@/components/data-table/frozen";
import { deliverToLabel } from "@/components/despatch/model";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, OrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { MoveReasonFields, NO_ANSWER } from "@/components/orders/new-date";
import { Page, Section } from "@/components/page";
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import type { ReportColumn } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  FollowFilterFields,
  followPayload,
  useRepName,
} from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { type CsvColumn, cents, csvOf, downloadCsv } from "@/lib/csv";
import { date, dateTime, formatDate, qty, todayIso } from "@/lib/format";
import { everyRow, wholeListAtom } from "@/lib/paged-list";
import { boolean, day, followSearch, literal, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { despatchKey, rescheduleDeliveriesAtom } from "@/rpc/despatch";
import { RlOneClient } from "@/rpc-client";

const requirementsSearch = searchParams({
  customer: string,
  from: day,
  to: day,
  /** Show what each row's outstanding quantity is worth. */
  value: boolean,
  /**
   * OrderlineBOX's report type: rows on no draft despatch note ("Despatch Note Not Printed"),
   * or on one not yet confirmed ("Despatch Not Confirmed"); all when absent.
   */
  report: literal(["not_printed", "not_confirmed"]),
  ...followSearch,
});

const reportOptions = [
  ["not_printed", "BOL not printed"],
  ["not_confirmed", "Shipment not confirmed"],
] as const;

export const Route = createFileRoute("/_staff/despatch/requirements")({
  validateSearch: requirementsSearch,
  component: DeliveryRequirementsPage,
});

const keys = { reactivityKeys: [despatchKey] };
const addNoteAtom = RlOneClient.mutation("addOrderNote");
const notesAtom = (orderNo: number) =>
  RlOneClient.query("listOrderNotes", { orderNo }, { ...keys, timeToLive: "1 minute" });

/** One row of the list: an order line, or one call-off instalment of it. */
const rowKey = (l: DespatchableLine) =>
  l.callOffId === null ? String(l.salesOrderLineId) : `${l.salesOrderLineId}-${l.callOffId}`;

const orderLine = (l: DespatchableLine) =>
  `${l.orderNo}/${l.lineNo}${l.callOffSeq === null ? "" : ` call-off ${l.callOffSeq}`}`;

/** "2 · ZZREL-B" for a call-off instalment, "Not scheduled" for what is still to call off. */
const callOffText = (l: DespatchableLine) =>
  l.callOffSeq === null
    ? l.unscheduled
      ? "Not scheduled"
      : ""
    : `${l.callOffSeq}${l.callOffReference ? ` · ${l.callOffReference}` : ""}`;

const dash = <span className="text-muted-foreground/60">—</span>;

/**
 * The table is laid out for paper only, so it is never measured to fit a screen: its text
 * columns wrap instead, to keep every column on the page.
 */
const WRAPS = "whitespace-normal";

/**
 * The printed list's columns: the old Delivery Requirements By Date Report's, without the
 * screen's tick boxes, stars and note buttons. Order value prints when the screen shows it,
 * with no total: each row's value is in its own order's currency.
 */
const printColumns = (withValue: boolean): ReadonlyArray<ReportColumn<DespatchableLine>> => [
  { header: "Due", value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  { header: "Notes", numeric: true, value: (l) => l.orderNoteCount || null },
  { header: "Order", value: orderLine },
  { header: "Customer PO", className: WRAPS, value: (l) => l.customerPo },
  {
    header: "Customer",
    className: WRAPS,
    value: (l) => l.customerCode,
    cell: (l) => `${l.customerCode} ${l.customerName}`,
  },
  { header: "Del no", numeric: true, value: (l) => l.deliveryAddressNumber },
  { header: "Deliver to", className: WRAPS, value: deliverToLabel },
  { header: "Post code", value: (l) => l.postcode },
  { header: "Customer ref", className: WRAPS, value: (l) => l.customerRef },
  {
    header: "Item",
    className: WRAPS,
    value: (l) => l.partNo,
    cell: (l) => `${l.partNo} ${l.description}`,
  },
  {
    header: "Draft note",
    value: (l) => (l.draftNo === null ? null : `D${l.draftNo}`),
  },
  { header: "Quantity", numeric: true, value: (l) => l.outstanding, format: qty },
  { header: "Pallets", numeric: true, value: (l) => l.palletsRequired },
  ...(withValue
    ? [
        {
          header: "Value",
          numeric: true,
          value: (l: DespatchableLine) => l.outstandingValue,
          cell: (l: DespatchableLine) => moneyIn(l.outstandingValue, l),
        } as const,
      ]
    : []),
];

/**
 * The export's columns: every field of a row. Value is left out for staff without
 * `prices.view`, who are sent none.
 */
const csvColumns = (prices: boolean): ReadonlyArray<CsvColumn<DespatchableLine>> => [
  { header: "Due", value: (l) => l.dueOn },
  { header: "Order", value: (l) => l.orderNo },
  { header: "Line", value: (l) => l.lineNo },
  { header: "Call-off", value: (l) => l.callOffSeq },
  { header: "Call-off ref", value: (l) => l.callOffReference },
  { header: "Customer PO", value: (l) => l.customerPo },
  { header: "Customer", value: (l) => l.customerCode },
  { header: "Customer name", value: (l) => l.customerName },
  { header: "Del no", value: (l) => l.deliveryAddressNumber },
  { header: "Deliver to", value: deliverToLabel },
  { header: "Post code", value: (l) => l.postcode },
  { header: "Customer ref", value: (l) => l.customerRef },
  { header: "Item", value: (l) => l.partNo },
  { header: "Description", value: (l) => l.description },
  { header: "Draft note", value: (l) => (l.draftNo === null ? null : `D${l.draftNo}`) },
  { header: "Quantity", value: (l) => l.outstanding },
  { header: "Pallets", value: (l) => l.palletsRequired },
  { header: "Order notes", value: (l) => l.orderNoteCount },
  ...(prices
    ? [
        { header: "Value", value: (l: DespatchableLine) => cents(l.outstandingValue) } as const,
        { header: "Currency", value: (l: DespatchableLine) => l.currencyCode } as const,
      ]
    : []),
];

/** What the due dates in force cover, in words. */
const dueBetween = (from: string | undefined, to: string | undefined) =>
  from && to
    ? `${formatDate(from)} to ${formatDate(to)}`
    : from
      ? `from ${formatDate(from)}`
      : to
        ? `up to ${formatDate(to)}`
        : "All dates";

const DESCRIPTION = "Open order lines due to ship, whether or not their stock is ready.";

function DeliveryRequirementsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const canReschedule = canCall("rescheduleDeliveries");
  const canNote = canCall("addOrderNote");
  const customerId = useId();
  const starred = useStarred();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const [selected, setSelected] = useState<ReadonlyMap<string, DespatchableLine>>(new Map());
  const [noteFor, setNoteFor] = useState<DespatchableLine | null>(null);

  const payload = {
    includeWithoutStock: true,
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
    ...(search.to ? { dueTo: search.to as IsoDate } : {}),
    ...(search.report ? { onDraft: search.report === "not_confirmed" } : {}),
    ...followPayload(search),
  };
  const atom = wholeListAtom("pageDespatchableLines", payload, { ...keys, rowKey });
  const result = useAtomValue(atom);
  const listed = AsyncResult.isSuccess(result) ? result.value : [];
  const repName = useRepName(search.rep);
  // Every row that matches: the file and the printed list wait for the last page.
  const every = everyRow(result);

  const exportAll = () => {
    if (every === undefined) return;
    downloadCsv(`delivery-requirements-${todayIso()}.csv`, csvOf(csvColumns(prices), every));
  };

  const toggle = (line: DespatchableLine) =>
    setSelected((prev) => {
      const next = new Map(prev);
      const key = rowKey(line);
      if (next.has(key)) next.delete(key);
      else next.set(key, line);
      return next;
    });

  const columns: Array<Column<DespatchableLine>> = [
    ...(canReschedule
      ? [
          {
            header: <span className="sr-only">Select</span>,
            className: "w-8",
            cell: (l: DespatchableLine) => (
              <Checkbox
                checked={selected.has(rowKey(l))}
                onCheckedChange={() => toggle(l)}
                aria-label={`Select ${l.orderNo}/${l.lineNo}${l.callOffSeq === null ? "" : ` call-off ${l.callOffSeq}`}`}
              />
            ),
          },
        ]
      : []),
    {
      header: starHeader,
      className: "w-9 pr-0",
      cell: (l) => <StarButton row={{ orderNo: l.orderNo }} name={`order ${l.orderNo}`} />,
    },
    {
      header: "Due",
      sort: (l) => l.dueOn,
      cell: (l) => (
        <span className={cn(l.dueOn < todayIso() && "text-critical-ink font-medium")}>
          {date(l.dueOn)}
        </span>
      ),
    },
    {
      header: "Note",
      cell: (l) => (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          aria-label={`Notes on order ${l.orderNo}`}
          onClick={() => setNoteFor(l)}
          disabled={!canNote && l.orderNoteCount === 0}
        >
          {l.orderNoteCount > 0 ? (
            <>
              <StickyNoteIcon className="text-warning-ink" />
              <span className="tabular">{l.orderNoteCount}</span>
            </>
          ) : (
            <MessageSquareTextIcon className="text-muted-foreground" />
          )}
        </Button>
      ),
    },
    {
      header: "Customer PO",
      sort: (l) => l.customerPo,
      cell: (l) =>
        l.customerPo ? (
          <span data-whole="" className="block max-w-28 truncate" title={l.customerPo}>
            {l.customerPo}
          </span>
        ) : (
          dash
        ),
    },
    {
      header: "Order / line",
      sort: (l) => l.orderNo + l.lineNo / 1000,
      cell: (l) => (
        <OrderLink orderNo={l.orderNo}>
          {l.orderNo}/{l.lineNo}
        </OrderLink>
      ),
    },
    // Few lines are called off: the column is there only when one is.
    ...(listed.some((l) => l.callOffSeq !== null || l.unscheduled)
      ? [
          {
            header: "Call-off",
            sort: callOffText,
            cell: (l: DespatchableLine) => (
              <OneLine fill className="min-w-24">
                {callOffText(l)}
              </OneLine>
            ),
          },
        ]
      : []),
    {
      header: "Customer ref",
      priority: 3,
      sort: (l) => l.customerRef,
      cell: (l) => (
        <OneLine fill className="min-w-24">
          {l.customerRef}
        </OneLine>
      ),
    },
    {
      header: "Code",
      priority: 3,
      sort: (l) => l.customerCode,
      cell: (l) => <CustomerLink code={l.customerCode} />,
    },
    {
      header: "Customer",
      className: "w-1/6",
      sort: (l) => l.customerName,
      cell: (l) => (
        <OneLine fill className="min-w-24">
          {l.customerName}
        </OneLine>
      ),
    },
    {
      header: "Deliver to",
      priority: 2,
      className: "w-1/6",
      sort: deliverToLabel,
      cell: (l) => (
        <OneLine fill className="min-w-32">
          {deliverToLabel(l)}
        </OneLine>
      ),
    },
    {
      header: "Post code",
      priority: 3,
      sort: (l) => l.postcode,
      cell: (l) => l.postcode || dash,
    },
    {
      header: "Item",
      sort: (l) => l.partNo,
      cell: (l) => (
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-xs">{l.partNo}</span>
          <ItemFlags ids={l.flagIds} />
        </span>
      ),
    },
    {
      header: "Description",
      priority: 1,
      className: "w-1/4",
      sort: (l) => l.description,
      cell: (l) => (
        <OneLine fill className="text-muted-foreground min-w-24">
          {l.description}
        </OneLine>
      ),
    },
    // Like Call-off, there only when a line is on one: the room is the description's.
    ...(listed.some((l) => l.draftNo !== null)
      ? [
          {
            header: "Draft note",
            sort: (l: DespatchableLine) => l.draftNo,
            cell: (l: DespatchableLine) =>
              l.draftNo === null ? (
                dash
              ) : (
                <Link
                  to="/despatches/drafts/$draftNo"
                  params={{ draftNo: String(l.draftNo) }}
                  className="text-primary font-mono underline-offset-4 hover:underline"
                >
                  D{l.draftNo}
                </Link>
              ),
          },
        ]
      : []),
    {
      header: "Quantity",
      sort: (l) => l.outstanding,
      cell: (l) => qty(l.outstanding),
      numeric: true,
    },
    {
      header: "Pallets",
      sort: (l) => l.palletsRequired,
      cell: (l) => (l.palletsRequired === null ? "—" : l.palletsRequired),
      numeric: true,
    },
    ...(prices && search.value
      ? [
          {
            header: "Value",
            sort: (l: DespatchableLine) => l.outstandingValue,
            cell: (l: DespatchableLine) => moneyIn(l.outstandingValue, l),
            numeric: true,
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Delivery requirements"
      description={DESCRIPTION}
      actions={
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button asChild variant="outline" size="sm">
            <Link to="/despatch">Shipping</Link>
          </Button>
          <Button variant="outline" size="sm" disabled={!every?.length} onClick={exportAll}>
            <DownloadIcon />
            Export CSV
          </Button>
          <PrintPdfDialog
            title="Delivery requirements"
            fileName={`delivery-requirements-${todayIso()}`}
            label="Print list"
            disabled={!every?.length}
            make={
              every === undefined
                ? null
                : () =>
                    import("@/components/pdf/report/render").then((m) =>
                      m.renderReportPdf({
                        title: "Delivery requirements",
                        eyebrow: "Delivery and invoicing",
                        description: DESCRIPTION,
                        parameters: [
                          ["Customer", search.customer?.toUpperCase() ?? "All"],
                          ["Due", dueBetween(search.from, search.to)],
                          [
                            "Report",
                            reportOptions.find(([value]) => value === search.report)?.[1] ??
                              "All requirements",
                          ],
                          ...(search.rep ? ([["Rep", repName]] as const) : []),
                          ...(search.starred ? ([["Starred", "Only"]] as const) : []),
                        ],
                        tables: [
                          printTable({
                            columns: printColumns(prices && search.value === true),
                            rows: every,
                            rowKey,
                            empty: "Nothing is due to ship in these dates.",
                          }),
                        ],
                      }),
                    )
            }
          />
        </div>
      }
    >
      <Section title="Due to ship">
        <div className="space-y-4">
          <ListHead className="print:hidden">
            <FilterBar>
              <div className="grid w-full gap-1.5 sm:w-64">
                <Label htmlFor={customerId}>Customer</Label>
                <CustomerPicker
                  id={customerId}
                  value={search.customer?.toUpperCase() ?? null}
                  onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                  placeholder="All customers"
                  noneLabel="All customers"
                />
              </div>
              <DateFilter
                label="Due from"
                value={search.from}
                onChange={(from) => setSearch({ from })}
              />
              <DateFilter label="Due to" value={search.to} onChange={(to) => setSearch({ to })} />
              <PeriodFilter
                from={search.from}
                to={search.to}
                onChange={setSearch}
                onClear={() => setSearch({ from: undefined, to: undefined })}
              />
              <SelectFilter
                label="Report"
                value={search.report}
                options={reportOptions}
                allLabel="All requirements"
                onChange={(report) => setSearch({ report })}
              />
              <FollowFilterFields search={search} onChange={setSearch} />
              {prices && (
                <CheckboxFilter
                  label="Show order value"
                  checked={search.value === true}
                  onChange={(value) => setSearch({ value: value || undefined })}
                />
              )}
            </FilterBar>
          </ListHead>
          {/* The screen's list; Print list makes the PDF, without the tick boxes, stars and
              note buttons. */}
          <div>
            <QueryView atom={atom}>
              {(rows) => (
                <DataTable
                  rows={rows}
                  columns={columns}
                  rowKey={rowKey}
                  rowProps={(l) => starredRowProps(starred({ orderNo: l.orderNo }))}
                  empty="No open order lines are due in these dates."
                />
              )}
            </QueryView>
          </div>
        </div>
      </Section>
      {selected.size > 0 && (
        <RescheduleBar rows={[...selected.values()]} onDone={() => setSelected(new Map())} />
      )}
      <NotesDialog line={noteFor} canAdd={canNote} onClose={() => setNoteFor(null)} />
    </Page>
  );
}

/** Moves the selected rows to one new due date. */
function RescheduleBar({
  rows,
  onDone,
}: {
  rows: ReadonlyArray<DespatchableLine>;
  onDone: () => void;
}) {
  const reschedule = useAtomSet(rescheduleDeliveriesAtom, { mode: "promiseExit" });
  const [dueOn, setDueOn] = useState("");
  const [answer, setAnswer] = useState(NO_ANSWER);
  const [busy, setBusy] = useState(false);
  const id = useId();
  // Later than somebody was promised: say why, and whether they know. Staff who don't keep
  // orders (Production, Warehouse) always say why.
  const always = !useAccess().can("orders.edit");
  const needsReason = dueOn !== "" && (always || rows.some((r) => dueOn > r.dueOn));
  const submit = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
      toast.error("Pick the new due date");
      return;
    }
    if (needsReason && answer.reason === null) {
      toast.error("Pick why it moves");
      return;
    }
    setBusy(true);
    const exit = await reschedule({
      payload: {
        dueOn: dueOn as IsoDate,
        targets: rows.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          ...(r.callOffId === null ? {} : { callOffId: r.callOffId }),
        })),
        ...(needsReason && answer.reason !== null
          ? { reason: answer.reason, customerTold: answer.told }
          : {}),
      },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      // A line planned onto a trip keeps its place there when its due date moves from here.
      const onTrips = rows.filter((r) => r.tripNo !== null).length;
      const tripNote =
        onTrips === 0
          ? undefined
          : rows.length === 1
            ? "It is planned on a trip and stays on it."
            : onTrips === 1
              ? "1 of them is planned on a trip and stays on it."
              : `${onTrips} of them are planned on a trip and stay on it.`;
      toast.success(
        `${exit.value.moved} ${exit.value.moved === 1 ? "line" : "lines"} rescheduled to ${date(dueOn)}`,
        tripNote === undefined ? undefined : { description: tripNote },
      );
      onDone();
    } else {
      toast.error(mutationErrorMessage(exit.cause));
    }
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-4 md:left-[var(--sidebar-width)] print:hidden">
      <div className="bg-popover text-popover-foreground pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl border py-2 pr-2 pl-4 text-sm shadow-lg">
        <span className="font-medium tabular">
          {rows.length} {rows.length === 1 ? "line" : "lines"}
        </span>
        <Label htmlFor={id} className="font-normal">
          New due date
        </Label>
        <Input
          id={id}
          type="date"
          className="h-8 w-40"
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
        {needsReason && <MoveReasonFields value={answer} onChange={setAnswer} />}
        <Button variant="ghost" size="sm" onClick={onDone} aria-label="Clear selection">
          <XIcon />
          Clear
        </Button>
        <Button size="sm" onClick={() => void submit()} disabled={busy}>
          <CalendarClockIcon />
          Reschedule
        </Button>
      </div>
    </div>
  );
}

/** The order's notes, and a box to add one. */
function NotesDialog({
  line,
  canAdd,
  onClose,
}: {
  line: DespatchableLine | null;
  canAdd: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        {line && <NotesBody line={line} canAdd={canAdd} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function NotesBody({
  line,
  canAdd,
  onClose,
}: {
  line: DespatchableLine;
  canAdd: boolean;
  onClose: () => void;
}) {
  const notes = useAtomValue(notesAtom(line.orderNo));
  const add = useAtomSet(addNoteAtom, { mode: "promiseExit" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const list = AsyncResult.isSuccess(notes) ? notes.value : undefined;
  const submit = async () => {
    if (text.trim() === "") return;
    setBusy(true);
    const exit = await add({
      payload: { orderNo: line.orderNo, note: text.trim() },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Note added to order ${line.orderNo}`);
      setText("");
      onClose();
    } else {
      toast.error(mutationErrorMessage(exit.cause));
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Notes on order {line.orderNo}</DialogTitle>
        <DialogDescription>
          {line.customerName}
          {line.customerPo ? ` · PO ${line.customerPo}` : ""}
        </DialogDescription>
      </DialogHeader>
      <div className="grid max-h-64 gap-2 overflow-y-auto">
        {list === undefined ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : list.length === 0 ? (
          <p className="text-muted-foreground text-sm">No notes yet.</p>
        ) : (
          list.map((n) => (
            <div key={n.id} className="bg-muted/40 rounded-md px-3 py-2 text-sm">
              <p className="whitespace-pre-line">{n.note}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                {n.createdBy ?? "Someone"} · {dateTime(n.createdAt)}
              </p>
            </div>
          ))
        )}
      </div>
      {canAdd && (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>Add a note</Label>
          <Textarea
            id={id}
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {canAdd && (
          <Button onClick={() => void submit()} disabled={busy || text.trim() === ""}>
            Add note
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
