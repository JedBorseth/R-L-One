import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  type Attachment,
  attachmentFileType,
  canViewAttachments,
  IsoDate,
  type ToolingNeed,
  type ToolingNeedState,
  type ToolingRepairNeed,
  type ToolingRepairUse,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  Loader2Icon,
  PaperclipIcon,
  PlusIcon,
  ScissorsIcon,
  TriangleAlertIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { DrawingBadge, hasCadExtension } from "@/components/app/drawing-badge";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { type Column, DataTable } from "@/components/data-table";
import { condensedTable } from "@/components/data-table/condensed";
import {
  JobLink,
  OrderLink,
  PurchaseOrderLink,
  QuoteLink,
  SpecLink,
  ToolingLink,
} from "@/components/links";
import { OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { NewPurchaseOrderDialog } from "@/components/purchasing/new-po-dialog";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { QueryView } from "@/components/query-view";
import { RepairedDialog, type RepairTarget, toolName } from "@/components/tooling/tooling-repair";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { date, formatDate, formatMoney } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { literal, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  attachmentsKey,
  attachmentsQuery,
  copyAttachmentsMutation,
  uploadAttachmentFile,
} from "@/rpc/attachments";
import { createPurchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import {
  dismissToolingNeedAtom,
  restoreToolingNeedAtom,
  toolingKey,
  toolingNeedsAtom,
  toolingRepairsAtom,
} from "@/rpc/tooling";

const STATES = ["to_order", "ordered", "dismissed"] as const;
/** The tabs: the proposals' states, then dies and plates needing repair (Trello card 105). */
const TABS = [...STATES, "repairs"] as const;
type Tab = (typeof TABS)[number];
const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const PRICE = /^\s*\d+(\.\d+)?\s*$/;

const toOrderSearch = searchParams({
  /** Which proposals: still to order (the default), on a PO, or dismissed; or repairs. */
  state: literal(TABS),
});

export const Route = createFileRoute("/_staff/tooling/to-order")({
  validateSearch: toOrderSearch,
  component: ToolingToOrderPage,
});

const stateLabels: Record<Tab, string> = {
  to_order: "To order",
  ordered: "On order",
  dismissed: "Dismissed",
  repairs: "Repairs",
};

const whatOf = (need: ToolingNeed) =>
  need.kind === "die"
    ? "New cutting die"
    : `New print plates${need.colours.length > 0 ? ` (${need.colours.join(", ")})` : ""}`;

/** The same with a new die's number when its quote or item gives one. */
const whatWithNumber = (need: ToolingNeed) =>
  [whatOf(need), need.dieNumber].filter(Boolean).join(" ");

/** When a tooling PO went to its supplier. */
const sentText = (po: { readonly poSentAt: Date | null }) =>
  po.poSentAt ? formatDate(po.poSentAt) : "Not sent";

/**
 * Tooling to order (Trello card 69): the new dies and plate sets won quotes said they need,
 * proposed when each quote was converted, the way Board to order proposes board. Nothing is
 * ordered until someone raises a tooling PO: from a row's Create PO, or by ticking several one
 * supplier makes. One not to be bought after all is dismissed. New tooling PO raises one for a
 * die or plate no quote proposed (a replacement or a spare). Repairs lists the dies and plates
 * flagged as needing repair that open orders and jobs need (Trello card 105).
 */
function ToolingToOrderPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = search.state ?? "to_order";
  const state: ToolingNeedState = tab === "repairs" ? "to_order" : tab;
  const { canCall } = useAccess();
  const canRaise = canCall("createPurchaseOrder");
  const canDismiss = canCall("dismissToolingNeed");
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [raising, setRaising] = useState<ReadonlyArray<ToolingNeed> | null>(null);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [dismissing, setDismissing] = useState<ToolingNeed | null>(null);
  const [filesOf, setFilesOf] = useState<ToolingNeed | null>(null);
  const restore = useAtomSet(restoreToolingNeedAtom, { mode: "promiseExit" });

  const toggle = (id: number, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const columns = (rows: ReadonlyArray<ToolingNeed>): ReadonlyArray<Column<ToolingNeed>> => [
    ...(state === "to_order" && canRaise
      ? [
          {
            header: (
              <Checkbox
                aria-label="Pick all"
                checked={rows.length > 0 && rows.every((r) => picked.has(r.id))}
                onCheckedChange={(c) =>
                  setPicked(c === true ? new Set(rows.map((r) => r.id)) : new Set())
                }
              />
            ),
            cell: (n: ToolingNeed) => (
              <Checkbox
                aria-label={`Pick ${whatOf(n)} for ${n.specNo}`}
                checked={picked.has(n.id)}
                onCheckedChange={(c) => toggle(n.id, c === true)}
              />
            ),
            keep: true,
          } satisfies Column<ToolingNeed>,
        ]
      : []),
    {
      header: "Tooling",
      cell: (n) => <OneLine>{whatWithNumber(n)}</OneLine>,
      sort: whatOf,
    },
    { header: "Item", cell: (n) => <SpecLink specNo={n.specNo} />, sort: (n) => n.specNo },
    {
      header: "Description",
      cell: (n) => <OneLine className="max-w-64">{n.itemDescription}</OneLine>,
      sort: (n) => n.itemDescription,
      priority: 2,
    },
    {
      header: "Customer",
      cell: (n) => <OneLine>{n.customerName || n.customerCode}</OneLine>,
      sort: (n) => n.customerName || n.customerCode,
      priority: 2,
    },
    {
      header: "Order",
      cell: (n) => (n.salesOrderNo === null ? "—" : <OrderLink orderNo={n.salesOrderNo} />),
      sort: (n) => n.salesOrderNo,
      priority: 2,
    },
    {
      header: "Quote",
      cell: (n) =>
        n.quoteNo === null ? (
          "—"
        ) : (
          <QuoteLink quoteNo={n.quoteNo}>{n.quoteReference ?? n.quoteNo}</QuoteLink>
        ),
      sort: (n) => n.quoteReference ?? n.quoteNo,
      priority: 3,
    },
    {
      header: "Won",
      cell: (n) => formatDate(n.createdAt),
      sort: (n) => n.createdAt,
      priority: 3,
    },
    {
      header: "Charged",
      cell: (n) => (n.charge === null ? "—" : formatMoney(n.charge)),
      sort: (n) => n.charge,
      numeric: true,
      priority: 1,
    },
    ...(state === "ordered"
      ? [
          {
            header: "PO",
            cell: (n) => (n.poNo === null ? "—" : <PurchaseOrderLink poNo={n.poNo} />),
            sort: (n) => n.poNo,
          } satisfies Column<ToolingNeed>,
          {
            header: "Sent",
            cell: (n) => sentText(n),
            sort: (n) => n.poSentAt,
          } satisfies Column<ToolingNeed>,
          {
            header: "Due",
            cell: (n) => date(n.poDueOn),
            sort: (n) => n.poDueOn,
          } satisfies Column<ToolingNeed>,
        ]
      : []),
    ...(state === "dismissed"
      ? [
          {
            header: "Dismissed",
            cell: (n) => (n.dismissedAt ? formatDate(n.dismissedAt) : "—"),
            sort: (n) => n.dismissedAt,
          } satisfies Column<ToolingNeed>,
          {
            header: "By",
            cell: (n) => n.dismissedBy ?? "—",
            sort: (n) => n.dismissedBy,
            priority: 1,
          } satisfies Column<ToolingNeed>,
          {
            header: "Why",
            cell: (n) => <OneLine>{n.dismissNote}</OneLine>,
            sort: (n) => n.dismissNote,
          } satisfies Column<ToolingNeed>,
        ]
      : []),
    {
      header: "",
      cell: (n) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Files for ${whatOf(n)} for ${n.specNo}`}
            onClick={() => setFilesOf(n)}
          >
            <PaperclipIcon />
            Files
          </Button>
          {state === "to_order" && canRaise && (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Create PO for ${whatOf(n)} for ${n.specNo}`}
              onClick={() => setRaising([n])}
            >
              Create PO
            </Button>
          )}
          {state === "to_order" && canDismiss && (
            <Button variant="ghost" size="sm" onClick={() => setDismissing(n)}>
              Dismiss
            </Button>
          )}
          {state === "dismissed" && canDismiss && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const exit = await restore({
                  payload: { id: n.id },
                  reactivityKeys: [toolingKey],
                });
                const message = describeExit(exit);
                if (message) toast.error(message);
                else toast.success("Back on Tooling to order");
              }}
            >
              Restore
            </Button>
          )}
        </div>
      ),
      className: "text-right",
      keep: true,
    },
  ];

  const atom = toolingNeedsAtom({ state });
  const canSeeRepairs = canCall("listToolingRepairs");
  return (
    <Page>
      <ToOrderTabs current="tooling" />
      <PageHeader
        title="Tooling to order"
        description="New dies and print plates won quotes need, and dies and plates needing repair that orders need. Create a PO from a row, or tick several one supplier makes; nothing is ordered until you do."
        actions={
          canRaise && (
            <Button variant="outline" onClick={() => setNewPoOpen(true)}>
              <PlusIcon />
              New tooling PO
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setPicked(new Set());
          void navigate({
            search: { state: v === "to_order" ? undefined : (v as Tab) },
            replace: true,
          });
        }}
      >
        <TabsList aria-label="Which tooling">
          {TABS.filter((s) => s !== "repairs" || canSeeRepairs).map((s) => (
            <TabsTrigger key={s} value={s}>
              {stateLabels[s]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tab === "repairs" ? (
        <RepairsPanel />
      ) : (
        <Panel contentClassName="space-y-4">
          <QueryView atom={atom}>
            {(rows) => {
              const chosen = rows.filter((r) => picked.has(r.id));
              return (
                <>
                  {state === "to_order" && canRaise && rows.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button disabled={chosen.length === 0} onClick={() => setRaising(chosen)}>
                        <ScissorsIcon />
                        Raise tooling PO
                        {chosen.length > 0 ? ` (${chosen.length})` : ""}
                      </Button>
                      <span className="text-muted-foreground text-sm">
                        Tick the dies and plates one supplier makes.
                      </span>
                    </div>
                  )}
                  <DataTable
                    // Each tab has its own columns, and its own sorting of them.
                    key={state}
                    rows={rows}
                    exportAs={`tooling-${state.replace("_", "-")}`}
                    columns={columns(rows)}
                    rowKey={(n) => n.id}
                    empty={
                      state === "to_order"
                        ? `No tooling to order. A won quote ticked “New die needed” or “New print plate needed” puts it here.${canRaise ? " For a replacement or spare, use New tooling PO." : ""}`
                        : state === "ordered"
                          ? "No tooling on order."
                          : "Nothing dismissed."
                    }
                  />
                </>
              );
            }}
          </QueryView>
        </Panel>
      )}
      <RaiseToolingPoDialog
        needs={raising}
        onClose={(raised) => {
          setRaising(null);
          if (raised) setPicked(new Set());
        }}
      />
      <DismissDialog need={dismissing} onClose={() => setDismissing(null)} />
      <NeedFilesDialog need={filesOf} onClose={() => setFilesOf(null)} />
      {canRaise && (
        <ClientOnly>
          <NewPurchaseOrderDialog
            open={newPoOpen}
            onOpenChange={setNewPoOpen}
            initialType="tooling"
          />
        </ClientOnly>
      )}
    </Page>
  );
}

/** One tooling PO to one supplier, a line for each picked die or plate set. */
function RaiseToolingPoDialog({
  needs,
  onClose,
}: {
  readonly needs: ReadonlyArray<ToolingNeed> | null;
  readonly onClose: (raised: boolean) => void;
}) {
  return (
    <Dialog open={needs !== null} onOpenChange={(open) => !open && onClose(false)}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {needs && <RaiseBody needs={needs} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** The supplier on file for every picked proposal, when they agree on one. */
const suggestedSupplier = (needs: ReadonlyArray<ToolingNeed>) => {
  const codes = new Set(needs.map((n) => n.suggestedSupplierCode));
  const [only] = codes;
  return codes.size === 1 && only ? (needs[0]?.suggestedSupplierName ?? only) : null;
};

function RaiseBody({
  needs,
  onClose,
}: {
  readonly needs: ReadonlyArray<ToolingNeed>;
  readonly onClose: (raised: boolean) => void;
}) {
  const ids = { supplier: useId(), due: useId() };
  const navigate = useNavigate();
  const create = useAtomSet(createPurchaseOrderAtom, { mode: "promiseExit" });
  const onFile = suggestedSupplier(needs);
  const [supplierCode, setSupplierCode] = useState(
    onFile === null ? "" : (needs[0]?.suggestedSupplierCode ?? ""),
  );
  const [dueOn, setDueOn] = useState("");
  const [prices, setPrices] = useState<Readonly<Record<number, string>>>({});
  const copy = useAtomSet(copyAttachmentsMutation, { mode: "promiseExit" });
  // The files that go to the maker with each line (Trello card 114): picked from its item and
  // quote, and new ones attached here, uploaded to the PO once it is raised.
  const [known, setKnown] = useState<Readonly<Record<number, ReadonlyArray<SourceFile>>>>({});
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({});
  const [queued, setQueued] = useState<Readonly<Record<number, ReadonlyArray<QueuedFile>>>>({});
  const ticked = (need: ToolingNeed, f: Attachment) =>
    ticks[`${need.id}:${f.id}`] ?? goesByDefault(need, f);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = useSupplierCurrency(supplierCode);
  const showCharge = needs.some((n) => n.charge !== null);
  const submit = async () => {
    setError(null);
    if (supplierCode === "") return setError("Choose the die maker or plate supplier.");
    const bad = needs.find((n) => {
      const price = prices[n.id]?.trim() ?? "";
      return price !== "" && !PRICE.test(price);
    });
    if (bad) {
      return setError(
        `Enter the price for ${whatOf(bad)} for ${bad.specNo} as a number, like 250, or leave it blank.`,
      );
    }
    setBusy(true);
    const exit = await create({
      payload: {
        type: "tooling",
        supplierCode,
        lines: needs.map((n) => {
          const price = prices[n.id]?.trim() ?? "";
          return {
            quantity: 1,
            ...(price !== "" ? { price: Number(price) } : {}),
            ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
            tooling: { kind: n.kind, needIds: [n.id], specNos: [n.specNo] },
          };
        }),
      },
      reactivityKeys: [purchasingKey, toolingKey],
    });
    setBusy(false);
    if (exit._tag === "Success") {
      const po = exit.value;
      const problems: Array<string> = [];
      for (const n of needs) {
        const line = po.lines.find((l) => l.tooling?.needIds.includes(n.id));
        if (!line) continue;
        const ids = (known[n.id] ?? []).filter((s) => ticked(n, s.file)).map((s) => s.file.id);
        if (ids.length > 0) {
          const copied = await copy({
            payload: { kind: "purchaseOrder", key: String(po.poNo), ids, poLineId: line.id },
            reactivityKeys: [attachmentsKey],
          });
          if (copied._tag !== "Success") problems.push(describeExit(copied) ?? "Files not copied.");
        }
        for (const q of queued[n.id] ?? []) {
          const result = await uploadAttachmentFile(
            {
              kind: "purchaseOrder",
              key: String(po.poNo),
              fileName: q.file.name.slice(-200),
              poLineId: String(line.id),
              ...(q.drawing === "none"
                ? {}
                : {
                    drawing: q.drawing,
                    revision: q.revision.trim().slice(0, 20),
                    ...(q.approved ? { approved: "1" as const } : {}),
                  }),
            },
            q.file,
          );
          if (!result.ok) problems.push(`${q.file.name}: ${result.message}`);
        }
      }
      if (problems.length > 0) {
        toast.warning(`Tooling PO ${po.poNo} raised, but not every file went on it`, {
          description: `${problems.join(" ")} Add them in Files for the maker on the PO.`,
        });
      } else {
        toast.success(`Tooling PO ${po.poNo} raised`, {
          description: po.lines.some((l) => l.tooling !== null && l.tooling.number === "")
            ? "Add the number, then print or send it."
            : "Check it, then print or send it.",
        });
      }
      onClose(true);
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <div className="grid min-w-0 gap-5">
      <DialogHeader>
        <DialogTitle>Raise tooling PO</DialogTitle>
        <DialogDescription>
          One line for each die or plate set. Prices are optional here; add them on the PO later if
          the supplier has not quoted yet.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
        <SupplierSelect id={ids.supplier} value={supplierCode} onChange={setSupplierCode} />
        {onFile !== null && (
          <FieldDescription>Last bought from {onFile}, as on file.</FieldDescription>
        )}
      </Field>
      <table
        className={cn("w-full text-left text-sm [&_td]:py-1.5", condensedTable)}
        aria-label="Lines"
      >
        <thead>
          <tr className="text-muted-foreground text-xs [&>th]:pb-1 [&>th]:font-medium">
            <th>Tooling</th>
            <th>Item</th>
            <th>Description</th>
            {showCharge && <th className="text-right">Charged</th>}
            <th className="w-28">Price ({currency.currencyCode})</th>
          </tr>
        </thead>
        <tbody>
          {needs.map((n) => (
            <tr key={n.id} className="border-t">
              <td>{whatWithNumber(n)}</td>
              <td>{n.specNo}</td>
              <td>
                <OneLine className="max-w-52">{n.itemDescription}</OneLine>
              </td>
              {showCharge && (
                <td className="text-right tabular">
                  {n.charge === null ? "—" : formatMoney(n.charge)}
                </td>
              )}
              <td>
                <PriceInput
                  twin={cadTwin(currency)}
                  stacked
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`Price for ${whatOf(n)} for ${n.specNo}`}
                  value={prices[n.id] ?? ""}
                  onChange={(e) => setPrices((prev) => ({ ...prev, [n.id]: e.target.value }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Field>
        <FieldLabel htmlFor={ids.due}>Due</FieldLabel>
        <Input id={ids.due} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      </Field>
      <section className="grid gap-3" aria-label="Files for the maker">
        <div>
          <h3 className="text-sm font-medium">Files for the maker</h3>
          <p className="text-muted-foreground text-xs">
            The current, approved CAD or artwork on the item or quote is ticked. Attach new files
            here; they go on the PO, and on the die or plates when they arrive.
          </p>
        </div>
        {needs.map((n) => (
          <NeedFilePicker
            key={n.id}
            need={n}
            files={known[n.id]}
            onLoaded={(files) => setKnown((all) => ({ ...all, [n.id]: files }))}
            ticked={(f) => ticked(n, f)}
            onTick={(f, on) => setTicks((all) => ({ ...all, [`${n.id}:${f.id}`]: on }))}
            queued={queued[n.id] ?? []}
            onQueued={(files) => setQueued((all) => ({ ...all, [n.id]: files }))}
          />
        ))}
      </section>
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
        <Button type="button" variant="outline" onClick={() => onClose(false)}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          Raise PO
        </Button>
      </DialogFooter>
    </div>
  );
}

/** Not to be bought after all (an existing die will do), with why. */
function DismissDialog({
  need,
  onClose,
}: {
  readonly need: ToolingNeed | null;
  readonly onClose: () => void;
}) {
  const id = useId();
  const dismiss = useAtomSet(dismissToolingNeedAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!need) return;
    setBusy(true);
    const exit = await dismiss({
      payload: { id: need.id, ...(note.trim() ? { note: note.trim() } : {}) },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    const message = describeExit(exit);
    if (message) return setError(message);
    toast.success("Dismissed");
    setNote("");
    onClose();
  };
  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Dismiss?</DialogTitle>
          <DialogDescription>
            {need ? `${whatOf(need)} for ${need.specNo}` : ""} comes off Tooling to order. Restore
            it from the Dismissed tab.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={id}>Why</FieldLabel>
          <Input
            id={id}
            autoComplete="off"
            placeholder="e.g. The old die will do"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            Dismiss
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The order and line that need a tool; a dash for a job made for stock. */
function UseOrder({ use }: { readonly use: ToolingRepairUse | undefined }) {
  if (!use || use.salesOrderNo === null) return <>—</>;
  return (
    <span>
      <OrderLink orderNo={use.salesOrderNo} />
      {use.lineNo !== null && <span className="text-muted-foreground">/{use.lineNo}</span>}
    </span>
  );
}

/** What needs a tool: an open order line, its job, or a job for stock. */
const useColumns: ReadonlyArray<
  Column<ToolingRepairUse> & Required<Pick<Column<ToolingRepairUse>, "sort">>
> = [
  { header: "Order", cell: (u) => <UseOrder use={u} />, sort: (u) => u.salesOrderNo },
  {
    header: "Job",
    cell: (u) => (u.woNo === null ? "—" : <JobLink woNo={u.woNo} />),
    sort: (u) => u.woNo,
  },
  {
    header: "Item",
    cell: (u) => <SpecLink specNo={u.specNo} />,
    sort: (u) => u.specNo,
    priority: 2,
  },
  {
    header: "Customer",
    cell: (u) => <OneLine>{u.customerName || u.customerCode}</OneLine>,
    sort: (u) => u.customerName || u.customerCode,
    priority: 2,
  },
  { header: "Needed by", cell: (u) => date(u.dueOn), sort: (u) => u.dueOn },
];

/** Every open order line and job that needs one tool, soonest due first. */
function UsesDialog({
  need,
  onClose,
}: {
  readonly need: ToolingRepairNeed | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {need && (
          <>
            <DialogHeader>
              <DialogTitle>What needs {toolName(need)}</DialogTitle>
              <DialogDescription>
                Every open order and job waiting on it, soonest due first.
              </DialogDescription>
            </DialogHeader>
            <DataTable
              rows={need.uses}
              columns={useColumns}
              rowKey={(u) => `${u.salesOrderNo}-${u.lineNo}-${u.woNo}`}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Dies and plates flagged as needing repair that open order lines or jobs need (Trello card
 * 105): what is wrong, the orders and jobs waiting, and the PO sending it for repair. Create
 * repair PO raises a tooling PO line to repair it; Repaired clears the flag.
 */
function RepairsPanel() {
  const { canCall } = useAccess();
  const canRaise = canCall("createPurchaseOrder");
  const canClear = canCall("markToolingRepaired");
  const [raising, setRaising] = useState<ToolingRepairNeed | null>(null);
  const [clearing, setClearing] = useState<RepairTarget | null>(null);
  /** The tool whose waiting orders and jobs are all listed. */
  const [usesOf, setUsesOf] = useState<ToolingRepairNeed | null>(null);
  const columns: ReadonlyArray<Column<ToolingRepairNeed>> = [
    {
      header: "Tooling",
      cell: (n) => (
        <ToolingLink kind={n.kind} toolRef={n.number}>
          {toolName(n)}
        </ToolingLink>
      ),
      sort: toolName,
    },
    {
      header: "Description",
      cell: (n) => <OneLine>{n.description}</OneLine>,
      sort: (n) => n.description,
      priority: 3,
    },
    {
      header: "Needs repair",
      cell: (n) => <OneLine className="text-critical-ink max-w-72">{n.repair.note}</OneLine>,
      sort: (n) => n.repair.note,
    },
    {
      header: "Flagged",
      cell: (n) => formatDate(n.repair.flaggedAt),
      sort: (n) => n.repair.flaggedAt.toISOString(),
      priority: 2,
    },
    {
      header: "Flagged by",
      cell: (n) => n.repair.flaggedBy ?? "—",
      sort: (n) => n.repair.flaggedBy,
      priority: 3,
    },
    // The order or job that needs it soonest; the count beside it lists them all.
    {
      header: "Order",
      cell: (n) => (
        <span data-whole="" className="inline-flex items-center gap-1.5">
          <UseOrder use={n.uses[0]} />
          {n.uses.length > 1 && (
            <Button
              variant="link"
              size="sm"
              className="text-muted-foreground h-auto p-0 text-xs"
              aria-label={`+${n.uses.length - 1} more orders and jobs that need ${toolName(n)}`}
              onClick={() => setUsesOf(n)}
            >
              +{n.uses.length - 1} more
            </Button>
          )}
        </span>
      ),
      sort: (n) => n.uses[0]?.salesOrderNo,
    },
    ...useColumns.slice(1).map(
      ({ cell, sort, csv: _csv, ...column }): Column<ToolingRepairNeed> => ({
        ...column,
        cell: (n) => (n.uses[0] ? cell(n.uses[0]) : "—"),
        sort: (n) => (n.uses[0] ? sort(n.uses[0]) : null),
      }),
    ),
    {
      header: "PO",
      cell: (n) =>
        n.poNo === null ? (
          <span className="text-muted-foreground">None yet</span>
        ) : (
          <PurchaseOrderLink poNo={n.poNo} />
        ),
      sort: (n) => n.poNo,
    },
    {
      header: "PO sent",
      cell: (n) => (n.poNo === null ? "—" : sentText(n)),
      sort: (n) => n.poSentAt,
      priority: 1,
    },
    {
      header: "Due back",
      cell: (n) => date(n.poDueOn),
      sort: (n) => n.poDueOn,
      priority: 1,
    },
    ...(canRaise || canClear
      ? [
          {
            header: "",
            cell: (n: ToolingRepairNeed) => (
              <div className="flex justify-end gap-1">
                {canRaise && n.poNo === null && (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Create repair PO for ${toolName(n)}`}
                    onClick={() => setRaising(n)}
                  >
                    Create repair PO
                  </Button>
                )}
                {canClear && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${n.number} repaired`}
                    onClick={() =>
                      setClearing({
                        id: n.toolingId,
                        kind: n.kind,
                        number: n.number,
                        repair: n.repair,
                      })
                    }
                  >
                    Repaired
                  </Button>
                )}
              </div>
            ),
            className: "text-right",
            keep: true,
          } satisfies Column<ToolingRepairNeed>,
        ]
      : []),
  ];
  return (
    <Panel contentClassName="space-y-4">
      <QueryView atom={toolingRepairsAtom({})}>
        {(rows) => (
          <DataTable
            rows={rows}
            exportAs="tooling-repairs"
            columns={columns}
            rowKey={(n) => n.toolingId}
            empty="No dies or plates needing repair are needed by an open order or job. Flag one with Needs repair on Tooling › Dies or Printing plates."
          />
        )}
      </QueryView>
      <UsesDialog need={usesOf} onClose={() => setUsesOf(null)} />
      <RepairPoDialog need={raising} onClose={() => setRaising(null)} />
      <RepairedDialog
        tool={clearing}
        onOpenChange={(open) => {
          if (!open) setClearing(null);
        }}
      />
    </Panel>
  );
}

/** A tooling PO to repair one die or plate set, its line naming the tool and its items. */
function RepairPoDialog({
  need,
  onClose,
}: {
  readonly need: ToolingRepairNeed | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {need && <RepairPoBody need={need} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function RepairPoBody({
  need,
  onClose,
}: {
  readonly need: ToolingRepairNeed;
  readonly onClose: () => void;
}) {
  const ids = { supplier: useId(), price: useId(), due: useId() };
  const navigate = useNavigate();
  const create = useAtomSet(createPurchaseOrderAtom, { mode: "promiseExit" });
  const [supplierCode, setSupplierCode] = useState(need.suggestedSupplierCode ?? "");
  const [price, setPrice] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = useSupplierCurrency(supplierCode);
  const what = need.kind === "die" ? "cutting die" : "print plates";
  const submit = async () => {
    setError(null);
    if (supplierCode === "") return setError("Choose who repairs it.");
    if (price.trim() !== "" && !PRICE.test(price)) {
      return setError("Enter the price as a number, like 250, or leave it blank.");
    }
    setBusy(true);
    const exit = await create({
      payload: {
        type: "tooling",
        supplierCode,
        lines: [
          {
            quantity: 1,
            description:
              `Repair ${what} ${need.number}${need.repair.note ? `: ${need.repair.note}` : ""}`.slice(
                0,
                200,
              ),
            ...(price.trim() !== "" ? { price: Number(price) } : {}),
            ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
            tooling: {
              kind: need.kind,
              toolingId: need.toolingId,
              repair: true,
              specNos: [...new Set(need.uses.map((u) => u.specNo))].slice(0, 50),
            },
          },
        ],
      },
      reactivityKeys: [purchasingKey, toolingKey],
    });
    setBusy(false);
    if (exit._tag === "Success") {
      toast.success(`Repair PO ${exit.value.poNo} raised`, {
        description: "Print or send it with the die or plates.",
      });
      onClose();
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <div className="grid min-w-0 gap-5">
      <DialogHeader>
        <DialogTitle>Repair PO for {toolName(need)}</DialogTitle>
        <DialogDescription>
          A tooling PO line to repair it{need.repair.note ? `: ${need.repair.note}` : ""}. When it
          comes back and is received, its repair flag clears.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
        <SupplierSelect id={ids.supplier} value={supplierCode} onChange={setSupplierCode} />
        {need.suggestedSupplierName !== null && (
          <FieldDescription>
            Last bought from {need.suggestedSupplierName}, as on file.
          </FieldDescription>
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.price}>Price ({currency.currencyCode})</FieldLabel>
          <PriceInput
            twin={cadTwin(currency)}
            id={ids.price}
            inputMode="decimal"
            autoComplete="off"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.due}>Due back</FieldLabel>
          <Input
            id={ids.due}
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </Field>
      </div>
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
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy ? <Loader2Icon className="animate-spin" /> : <WrenchIcon />}
          Raise repair PO
        </Button>
      </DialogFooter>
    </div>
  );
}

/** What a die is made to: its CAD; plates: their artwork. */
const drawingFor = (kind: ToolingNeed["kind"]) => (kind === "die" ? "cad" : "artwork");

/** A file on a proposal's item or quote, and which. */
interface SourceFile {
  readonly file: Attachment;
  readonly from: "item" | "quote";
}

/** A file attached in the raise window, uploaded to the PO once it is raised. */
interface QueuedFile {
  readonly key: string;
  readonly file: File;
  readonly drawing: "cad" | "artwork" | "none";
  readonly revision: string;
  readonly approved: boolean;
}

/** The item's or quote's current, approved CAD (die) or artwork (plates) goes unless unticked. */
const goesByDefault = (need: ToolingNeed, file: Attachment) =>
  file.drawing === drawingFor(need.kind) && file.drawingStatus === "current";

/** Why a file can't be attached; null when it can. */
const refusal = (file: File): string | null => {
  if (!attachmentFileType(file.name)) {
    return `${file.name} isn't a kind of file RL One keeps. Use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) return `${file.name} is too big.`;
  return null;
};

/**
 * One proposal's files in the raise window: those on its item and quote, to tick, and new ones
 * attached here, each marked as the CAD or artwork with its revision. Warns when none is a
 * current, approved CAD or artwork: the PO warns until it has one.
 */
function NeedFilePicker({
  need,
  files,
  onLoaded,
  ticked,
  onTick,
  queued,
  onQueued,
}: {
  readonly need: ToolingNeed;
  readonly files: ReadonlyArray<SourceFile> | undefined;
  readonly onLoaded: (files: ReadonlyArray<SourceFile>) => void;
  readonly ticked: (file: Attachment) => boolean;
  readonly onTick: (file: Attachment, on: boolean) => void;
  readonly queued: ReadonlyArray<QueuedFile>;
  readonly onQueued: (files: ReadonlyArray<QueuedFile>) => void;
}) {
  const { can } = useAccess();
  const seesItem = canViewAttachments("spec", can);
  const seesQuote = need.quoteNo !== null && canViewAttachments("quote", can);
  const itemFiles = useAtomValue(queryIf(seesItem, () => attachmentsQuery("spec", need.specNo)));
  const quoteFiles = useAtomValue(
    queryIf(seesQuote, () => attachmentsQuery("quote", String(need.quoteNo))),
  );
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // `null` while loading; a list that can't load counts as empty.
  const listOf = (result: typeof itemFiles) =>
    AsyncResult.isFailure(result) ? [] : AsyncResult.getOrElse(result, () => null);
  const itemList = seesItem ? listOf(itemFiles) : [];
  const quoteList = seesQuote ? listOf(quoteFiles) : [];
  const ready = itemList !== null && quoteList !== null;
  const loadedKey = ready
    ? [...itemList, ...quoteList].map((f) => `${f.id}:${f.drawingStatus}`).join(",")
    : null;
  // Reported once per change of the lists.
  useEffect(() => {
    if (itemList === null || quoteList === null) return;
    onLoaded([
      ...itemList.map((file) => ({ file, from: "item" as const })),
      ...quoteList.map((file) => ({ file, from: "quote" as const })),
    ]);
  }, [loadedKey]);
  const drawing = drawingFor(need.kind);
  const drawingName = need.kind === "die" ? "CAD" : "artwork";
  const shown = [...(files ?? [])].sort(
    (a, b) => Number(b.file.drawing !== null) - Number(a.file.drawing !== null),
  );
  const hasApproved =
    shown.some((s) => goesByDefault(need, s.file) && ticked(s.file)) ||
    queued.some((q) => q.drawing === drawing && q.approved);
  const add = (chosen: ReadonlyArray<File>) => {
    const problems = chosen.map(refusal).filter((p): p is string => p !== null);
    setProblem(problems.length > 0 ? problems.join(" ") : null);
    onQueued([
      ...queued,
      ...chosen
        .filter((f) => refusal(f) === null)
        .map((file) => ({
          key: `${file.name}-${file.size}-${Math.random()}`,
          file,
          drawing: (hasCadExtension(file.name) || need.kind === "plate" || queued.length === 0
            ? drawing
            : "none") as QueuedFile["drawing"],
          revision: "",
          approved: true,
        })),
    ]);
    if (input.current) input.current.value = "";
  };
  const change = (key: string, patch: Partial<QueuedFile>) =>
    onQueued(queued.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  return (
    <div className="grid gap-2 rounded-lg border p-3" data-testid="raise-need-files">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {whatWithNumber(need)} for {need.specNo}
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-label={`Attach files for ${whatOf(need)} for ${need.specNo}`}
          onChange={(e) => add(Array.from(e.target.files ?? []))}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <PaperclipIcon />
          Attach files
        </Button>
      </div>
      {files === undefined ? (
        <p className="text-muted-foreground text-xs">Loading the item's files…</p>
      ) : shown.length === 0 && queued.length === 0 ? (
        <p className="text-muted-foreground text-xs">No files on the item or quote yet.</p>
      ) : null}
      {shown.length > 0 && (
        <ul className="grid gap-1.5" aria-label={`Files on ${need.specNo}`}>
          {shown.map(({ file, from }) => (
            <li key={`${from}-${file.id}`} className="flex flex-wrap items-center gap-2 text-sm">
              <Checkbox
                id={`raise-file-${need.id}-${file.id}`}
                checked={ticked(file)}
                aria-label={`Send ${file.fileName}`}
                onCheckedChange={(c) => onTick(file, c === true)}
              />
              <label
                htmlFor={`raise-file-${need.id}-${file.id}`}
                className={cn(
                  "min-w-0 flex-1 truncate",
                  file.drawingStatus === "old" && "text-muted-foreground line-through",
                )}
              >
                {file.fileName}
                <span className="text-muted-foreground"> · on the {from}</span>
              </label>
              <DrawingBadge file={file} />
            </li>
          ))}
        </ul>
      )}
      {queued.length > 0 && (
        <ul className="grid gap-2" aria-label={`Files to attach for ${need.specNo}`}>
          {queued.map((q) => (
            <li key={q.key} className="bg-muted/40 grid gap-2 rounded-md p-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{q.file.name}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Don't attach ${q.file.name}`}
                  onClick={() => onQueued(queued.filter((x) => x.key !== q.key))}
                >
                  <XIcon />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`What ${q.file.name} is`}
                  value={q.drawing}
                  onChange={(e) =>
                    change(q.key, { drawing: e.target.value as QueuedFile["drawing"] })
                  }
                  className="h-8 rounded-md border bg-transparent px-2 text-sm"
                >
                  <option value={drawing}>{need.kind === "die" ? "The CAD" : "The artwork"}</option>
                  <option value="none">Another file</option>
                </select>
                {q.drawing !== "none" && (
                  <>
                    <Input
                      aria-label={`Revision of ${q.file.name}`}
                      placeholder="Revision, e.g. B"
                      maxLength={20}
                      value={q.revision}
                      onChange={(e) => change(q.key, { revision: e.target.value })}
                      className="h-8 w-36"
                    />
                    <span className="flex items-center gap-1.5 text-xs">
                      <Checkbox
                        id={`raise-approved-${q.key}`}
                        checked={q.approved}
                        aria-label={`${q.file.name} is approved`}
                        onCheckedChange={(c) => change(q.key, { approved: c === true })}
                      />
                      <label htmlFor={`raise-approved-${q.key}`}>
                        Approved (you are recorded as approving it)
                      </label>
                    </span>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="text-critical-ink text-xs">{problem}</p>}
      {files !== undefined && !hasApproved && (
        <p className="text-warning-ink flex items-start gap-1.5 text-xs" role="note">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          No approved {drawingName} goes with it yet. The PO warns until it has one: a{" "}
          {need.kind === "die" ? "die" : "plate set"} made from an old {drawingName} is an expensive
          mistake.
        </p>
      )}
    </div>
  );
}

/**
 * A proposal's files before it is ordered (Trello card 114): its item's and quote's Files
 * panels, where the CAD or artwork is added, its revision given and approved. Raising the PO
 * puts the approved one on the PO without uploading it again.
 */
function NeedFilesDialog({
  need,
  onClose,
}: {
  readonly need: ToolingNeed | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {need && (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle>
                Files for {whatOf(need).toLowerCase()} for {need.specNo}
              </DialogTitle>
              <DialogDescription>
                Add the {need.kind === "die" ? "CAD" : "artwork"} to the item, give its revision and
                approve it. Raising the PO sends the current, approved one to the maker.
              </DialogDescription>
            </DialogHeader>
            <RecordFiles
              kind="spec"
              recordKey={need.specNo}
              title={`Item ${need.specNo}`}
              description="Kept with the item: CADs, artwork and drawings"
            />
            {need.quoteNo !== null && (
              <RecordFiles
                kind="quote"
                recordKey={String(need.quoteNo)}
                title={`Quote ${need.quoteReference ?? need.quoteNo}`}
                description="Kept with the quote it was won on"
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
