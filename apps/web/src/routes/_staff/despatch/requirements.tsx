import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DespatchableLine, IsoDate } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarClockIcon, MessageSquareTextIcon, StickyNoteIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { deliverToLabel } from "@/components/despatch/model";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, OrderRef } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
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
import { FollowFilterFields, followPayload } from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { date, dateTime, money, qty, todayIso } from "@/lib/format";
import { boolean, followSearch, literal, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { despatchKey } from "@/rpc/despatch";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 500;

const requirementsSearch = searchParams({
  customer: string,
  from: string,
  to: string,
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
const rescheduleAtom = RlOneClient.mutation("rescheduleDeliveries");
const addNoteAtom = RlOneClient.mutation("addOrderNote");
const notesAtom = (orderNo: number) =>
  RlOneClient.query("listOrderNotes", { orderNo }, { ...keys, timeToLive: "1 minute" });

/** One row of the list: an order line, or one call-off instalment of it. */
const rowKey = (l: DespatchableLine) =>
  l.callOffId === null ? String(l.salesOrderLineId) : `${l.salesOrderLineId}-${l.callOffId}`;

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

  const atom = RlOneClient.query(
    "listDespatchableLines",
    {
      includeWithoutStock: true,
      ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
      ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
      ...(search.to ? { dueTo: search.to as IsoDate } : {}),
      ...(search.report ? { onDraft: search.report === "not_confirmed" } : {}),
      ...followPayload(search),
      limit: LIMIT,
    },
    keys,
  );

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
      header: "Customer PO / order",
      cell: (l) => (
        <span className="flex flex-col">
          <OrderRef link orderNo={l.orderNo} lineNo={l.lineNo} customerPo={l.customerPo} />
          {l.customerRef && (
            <span className="text-muted-foreground text-xs">Ref {l.customerRef}</span>
          )}
          {l.callOffSeq !== null && (
            <span className="text-muted-foreground text-xs">
              Call-off {l.callOffSeq}
              {l.callOffReference ? ` · ${l.callOffReference}` : ""}
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Customer",
      cell: (l) => (
        <span className="flex flex-col">
          <CustomerLink code={l.customerCode} />
          <span className="text-muted-foreground max-w-40 truncate text-xs">{l.customerName}</span>
        </span>
      ),
    },
    {
      header: "Deliver to",
      priority: 2,
      cell: (l) => (
        <span className="flex flex-col">
          <span className="block max-w-48 truncate">{deliverToLabel(l)}</span>
          {l.postcode && <span className="text-muted-foreground text-xs">{l.postcode}</span>}
        </span>
      ),
    },
    {
      header: "Item",
      cell: (l) => (
        <span className="flex flex-col">
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-xs">{l.partNo}</span>
            <ItemFlags ids={l.flagIds} />
          </span>
          <span className="text-muted-foreground max-w-56 truncate text-xs">{l.description}</span>
        </span>
      ),
    },
    {
      header: "Draft note",
      cell: (l) =>
        l.draftNo === null ? (
          <span className="text-muted-foreground/60">—</span>
        ) : (
          <Link
            to="/despatches/drafts/$draftNo"
            params={{ draftNo: String(l.draftNo) }}
            className="font-mono text-xs underline-offset-2 hover:underline"
          >
            D{l.draftNo}
          </Link>
        ),
    },
    { header: "Quantity", cell: (l) => qty(l.outstanding), numeric: true },
    {
      header: "Pallets",
      cell: (l) => (l.palletsRequired === null ? "—" : l.palletsRequired),
      numeric: true,
    },
    ...(prices && search.value
      ? [
          {
            header: "Value",
            cell: (l: DespatchableLine) => money(l.outstandingValue),
            numeric: true,
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Delivery requirements"
      description="Open order lines due to ship, whether or not their stock is ready."
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/despatch">Shipping</Link>
        </Button>
      }
    >
      <Section title="Due to ship">
        <div className="space-y-4">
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
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={rowKey}
                rowProps={(l) => starredRowProps(starred({ orderNo: l.orderNo }))}
                limit={LIMIT}
                empty="No open order lines are due in these dates."
              />
            )}
          </QueryView>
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
  const reschedule = useAtomSet(rescheduleAtom, { mode: "promiseExit" });
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const submit = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
      toast.error("Pick the new due date");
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
      },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${exit.value.moved} ${exit.value.moved === 1 ? "line" : "lines"} rescheduled to ${date(dueOn)}`,
      );
      onDone();
    } else {
      toast.error(mutationErrorMessage(exit.cause));
    }
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-4 md:left-[var(--sidebar-width)]">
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
