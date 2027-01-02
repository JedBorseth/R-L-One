import type { ToolingNeed, ToolingRepairNeed, ToolingRepairUse } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { PaperclipIcon, PlusIcon, ScissorsIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { OrderLink, PurchaseOrderLink, QuoteLink, SpecLink, ToolingLink } from "@/components/links";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, figures, lastColumn, oneLine } from "@/components/setup/setup-parts";
import { cutAt, jobLink, only, orderLink, poLink } from "@/components/tooling/columns";
import { whatOf, whatWithNumber } from "@/components/tooling/kind-name";
import { type RepairTarget, toolName } from "@/components/tooling/tooling-repair";
import { RepairedDialog } from "@/components/tooling/tooling-repair-dialogs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { date, formatDate, formatMoney, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams } from "@/lib/search-params";
import { useToldSave } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import {
  dismissToolingNeedAtom,
  restoreToolingNeedAtom,
  toolingKey,
  toolingNeedsAtom,
  toolingRepairsAtom,
} from "@/rpc/tooling";

const NewPurchaseOrderDialog = openedLater(() =>
  import("@/components/purchasing/new-po-dialog").then((m) => m.NewPurchaseOrderDialog),
);
const RaiseToolingPoDialog = openedLater(() =>
  import("@/components/tooling/raise-tooling-po").then((m) => m.RaiseToolingPoDialog),
);
const RepairPoDialog = openedLater(() =>
  import("@/components/tooling/raise-tooling-po").then((m) => m.RepairPoDialog),
);

const TABS = {
  to_order: "To order",
  ordered: "On order",
  dismissed: "Dismissed",
  repairs: "Repairs",
} as const;
type Tab = keyof typeof TABS;
const tabs = Object.keys(TABS) as ReadonlyArray<Tab>;

const toOrderSearch = searchParams({
  state: literal(tabs),
});

export const Route = createFileRoute("/_staff/tooling/to-order")({
  validateSearch: toOrderSearch,
  component: ToolingToOrderPage,
});

const sentText = (at: Date | null) => (at ? formatDate(at) : "Not sent");

type ItemUse = Pick<ToolingRepairUse, "specNo" | "customerName" | "customerCode">;
const itemColumn: Column<ItemUse> = column(
  "Item",
  (n) => n.specNo,
  (specNo) => <SpecLink specNo={specNo} />,
);
const customerColumn: Column<ItemUse> = column(
  "Customer",
  (n) => n.customerName || n.customerCode,
  oneLine,
  { priority: 2 },
);

/**
 * The new dies and plate sets won quotes said they need (Trello card 69), and the dies and plates
 * to repair (card 105).
 */
function ToolingToOrderPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = search.state ?? "to_order";
  const state = tab === "repairs" ? "to_order" : tab;
  const { canCall } = useAccess();
  const canRaise = canCall("createPurchaseOrder");
  const canDismiss = canCall("dismissToolingNeed");
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [raising, setRaising] = useState<ReadonlyArray<ToolingNeed> | null>(null);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [dismissing, setDismissing] = useState<ToolingNeed | null>(null);
  const [filesOf, setFilesOf] = useState<ToolingNeed | null>(null);
  const restore = useToldSave(restoreToolingNeedAtom, [toolingKey]);

  const toggle = (id: number, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const columnsFor = (
    rows: ReadonlyArray<ToolingNeed>,
  ): ReadonlyArray<Column<ToolingNeed> | false> => [
    state === "to_order" &&
      canRaise && {
        header: (
          <Checkbox
            aria-label="Pick all"
            checked={rows.length > 0 && rows.every((r) => picked.has(r.id))}
            onCheckedChange={(c) =>
              setPicked(c === true ? new Set(rows.map((r) => r.id)) : new Set())
            }
          />
        ),
        cell: (n) => (
          <Checkbox
            aria-label={`Pick ${whatOf(n)} for ${n.specNo}`}
            checked={picked.has(n.id)}
            onCheckedChange={(c) => toggle(n.id, c === true)}
          />
        ),
        keep: true,
      },
    {
      header: "Tooling",
      cell: whatWithNumber,
      manyLines: true,
      className: "min-w-32",
      sort: whatOf,
    },
    itemColumn,
    column("Description", (n) => n.itemDescription, cutAt("max-w-64"), { priority: 2 }),
    customerColumn,
    column("Order", (n) => n.salesOrderNo, orderLink, { priority: 2 }),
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
    column("Won", (n) => n.createdAt, formatDate, { priority: 3 }),
    figures("Charged", (n) => n.charge, formatMoney, { priority: 1 }),
    ...only<Column<ToolingNeed>>(
      state === "ordered",
      column("PO", (n) => n.poNo, poLink),
      column("Sent", (n) => n.poSentAt, sentText),
      column("Due", (n) => n.poDueOn, date),
    ),
    ...only<Column<ToolingNeed>>(
      state === "dismissed",
      column("Dismissed", (n) => n.dismissedAt, formatDate),
      column("By", (n) => n.dismissedBy, text, { priority: 1 }),
      column("Why", (n) => n.dismissNote, oneLine),
    ),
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
                if (await restore({ id: n.id })) toast.success("Back on Tooling to order");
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
          {tabs
            .filter((s) => s !== "repairs" || canSeeRepairs)
            .map((s) => (
              <TabsTrigger key={s} value={s}>
                {TABS[s]}
              </TabsTrigger>
            ))}
        </TabsList>
      </Tabs>
      {tab === "repairs" ? (
        <RepairsPanel />
      ) : (
        <Panel contentClassName="space-y-4">
          <QueryView atom={toolingNeedsAtom({ state })}>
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
                    columns={columnsFor(rows).filter((column) => !!column)}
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
      {/* Before it is ordered (Trello card 114): raising the PO puts the approved file on it. */}
      <DialogFor
        on={filesOf}
        onClose={() => setFilesOf(null)}
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
      >
        {(need) => (
          <div className="grid gap-4">
            <DialogHead title={`Files for ${whatOf(need).toLowerCase()} for ${need.specNo}`}>
              Add the {need.kind === "die" ? "CAD" : "artwork"} to the item, give its revision and
              approve it. Raising the PO sends the current, approved one to the maker.
            </DialogHead>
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
      </DialogFor>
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

function DismissDialog({
  need,
  onClose,
}: {
  readonly need: ToolingNeed | null;
  readonly onClose: () => void;
}) {
  const id = useId();
  const save = useSave(dismissToolingNeedAtom, [toolingKey]);
  const [note, setNote] = useState("");
  const run = async () => {
    if (!need) return;
    const why = note.trim();
    if (!(await save.run({ id: need.id, ...(why && { note: why }) }))) return;
    toast.success("Dismissed");
    setNote("");
    onClose();
  };
  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHead title="Dismiss?">
          {need ? `${whatOf(need)} for ${need.specNo}` : ""} comes off Tooling to order. Restore it
          from the Dismissed tab.
        </DialogHead>
        <InputField
          id={id}
          label="Why"
          autoComplete="off"
          placeholder="e.g. The old die will do"
          value={note}
          onValue={setNote}
        />
        <Refusal message={save.error} plain />
        <DialogButtons
          onCancel={onClose}
          cancel="Back"
          save="Dismiss"
          disabled={save.busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}

/** A dash for a job made for stock. */
function UseOrder({ use }: { readonly use: ToolingRepairUse | undefined }) {
  if (!use || use.salesOrderNo === null) return <>—</>;
  return (
    <span>
      <OrderLink orderNo={use.salesOrderNo} />
      {use.lineNo !== null && <span className="text-muted-foreground">/{use.lineNo}</span>}
    </span>
  );
}

const useColumns: ReadonlyArray<Column<ToolingRepairUse>> = [
  { header: "Order", cell: (u) => <UseOrder use={u} />, sort: (u) => u.salesOrderNo },
  column("Job", (u) => u.woNo, jobLink),
  { ...itemColumn, priority: 2 },
  customerColumn,
  column("Needed by", (u) => u.dueOn, date),
];

function RepairsPanel() {
  const { canCall } = useAccess();
  const canRaise = canCall("createPurchaseOrder");
  const canClear = canCall("markToolingRepaired");
  const [raising, setRaising] = useState<ToolingRepairNeed | null>(null);
  const [clearing, setClearing] = useState<RepairTarget | null>(null);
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
    column("Description", (n) => n.description, oneLine, { priority: 3 }),
    column("Needs repair", (n) => n.repair.note, cutAt("text-critical-ink max-w-72")),
    {
      header: "Flagged",
      cell: (n) => formatDate(n.repair.flaggedAt),
      sort: (n) => n.repair.flaggedAt.toISOString(),
      priority: 2,
    },
    column("Flagged by", (n) => n.repair.flaggedBy, text, { priority: 3 }),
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
        sort: (n) => (n.uses[0] && sort ? sort(n.uses[0]) : null),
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
      cell: (n) => (n.poNo === null ? "—" : sentText(n.poSentAt)),
      sort: (n) => n.poSentAt,
      priority: 1,
    },
    column("Due back", (n) => n.poDueOn, date, { priority: 1 }),
    ...lastColumn<ToolingRepairNeed>(
      canRaise || canClear,
      (n) => (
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
              onClick={() => setClearing({ ...n, id: n.toolingId })}
            >
              Repaired
            </Button>
          )}
        </div>
      ),
      { className: "text-right", keep: true },
    ),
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
      <DialogFor
        on={usesOf}
        onClose={() => setUsesOf(null)}
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
      >
        {(need) => (
          <>
            <DialogHead title={`What needs ${toolName(need)}`}>
              Every open order and job waiting on it, soonest due first.
            </DialogHead>
            <DataTable
              rows={need.uses}
              columns={useColumns}
              rowKey={(u) => `${u.salesOrderNo}-${u.lineNo}-${u.woNo}`}
            />
          </>
        )}
      </DialogFor>
      <RepairPoDialog need={raising} onOpenChange={(open) => !open && setRaising(null)} />
      <RepairedDialog tool={clearing} onOpenChange={(open) => !open && setClearing(null)} />
    </Panel>
  );
}
