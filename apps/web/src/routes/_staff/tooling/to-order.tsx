import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  HOME_CURRENCY,
  IsoDate,
  type Supplier,
  type ToolingNeed,
  type ToolingNeedState,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PlusIcon, ScissorsIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PurchaseOrderLink, SpecLink } from "@/components/links";
import { NewPurchaseOrderDialog } from "@/components/purchasing/new-po-dialog";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { QueryView } from "@/components/query-view";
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
import { describeExit } from "@/lib/errors";
import { date, formatDate, formatMoney } from "@/lib/format";
import { literal, searchParams } from "@/lib/search-params";
import { createPurchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import {
  dismissToolingNeedAtom,
  restoreToolingNeedAtom,
  toolingKey,
  toolingNeedsAtom,
} from "@/rpc/tooling";

const STATES = ["to_order", "ordered", "dismissed"] as const;
const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const PRICE = /^\s*\d+(\.\d+)?\s*$/;

const toOrderSearch = searchParams({
  /** Which proposals: still to order (the default), on a PO, or dismissed. */
  state: literal(STATES),
});

export const Route = createFileRoute("/_staff/tooling/to-order")({
  validateSearch: toOrderSearch,
  component: ToolingToOrderPage,
});

const stateLabels: Record<ToolingNeedState, string> = {
  to_order: "To order",
  ordered: "On order",
  dismissed: "Dismissed",
};

const whatOf = (need: ToolingNeed) =>
  need.kind === "die"
    ? "New cutting die"
    : `New print plates${need.colours.length > 0 ? ` (${need.colours.join(", ")})` : ""}`;

/**
 * Tooling to order (Trello card 69): the new dies and plate sets won quotes said they need,
 * proposed when each quote was converted, the way Board to order proposes board. Nothing is
 * ordered until someone raises a tooling PO: from a row's Create PO, or by ticking several one
 * supplier makes. One not to be bought after all is dismissed. New tooling PO raises one for a
 * die or plate no quote proposed (a replacement or a spare).
 */
function ToolingToOrderPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const state = search.state ?? "to_order";
  const { canCall } = useAccess();
  const canRaise = canCall("createPurchaseOrder");
  const canDismiss = canCall("dismissToolingNeed");
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [raising, setRaising] = useState<ReadonlyArray<ToolingNeed> | null>(null);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [dismissing, setDismissing] = useState<ToolingNeed | null>(null);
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
    { header: "Tooling", cell: (n) => whatOf(n), wrap: true },
    {
      header: "Item",
      cell: (n) => (
        <div className="leading-tight">
          <SpecLink specNo={n.specNo} />
          <div className="text-muted-foreground max-w-64 truncate text-xs">{n.itemDescription}</div>
        </div>
      ),
    },
    { header: "Customer", cell: (n) => n.customerName || n.customerCode, wrap: true, priority: 2 },
    {
      header: "Order",
      cell: (n) =>
        n.salesOrderNo === null ? (
          "—"
        ) : (
          <Link
            to="/orders/$orderNo"
            params={{ orderNo: String(n.salesOrderNo) }}
            className="underline-offset-4 hover:underline"
          >
            {n.salesOrderNo}
          </Link>
        ),
      priority: 2,
    },
    {
      header: "Quote",
      cell: (n) =>
        n.quoteNo === null ? (
          "—"
        ) : (
          <Link
            to="/quotes/$quoteNo"
            params={{ quoteNo: String(n.quoteNo) }}
            className="underline-offset-4 hover:underline"
          >
            {n.quoteReference ?? n.quoteNo}
          </Link>
        ),
      priority: 3,
    },
    {
      header: "Charged",
      cell: (n) => (n.charge === null ? "—" : formatMoney(n.charge)),
      numeric: true,
      priority: 1,
    },
    ...(state === "ordered"
      ? [
          {
            header: "PO",
            cell: (n: ToolingNeed) =>
              n.poNo === null ? (
                "—"
              ) : (
                <div className="leading-tight">
                  <PurchaseOrderLink poNo={n.poNo}>PO {n.poNo}</PurchaseOrderLink>
                  <div className="text-muted-foreground text-xs">
                    {n.poSentAt ? `Sent ${formatDate(n.poSentAt)}` : "Not sent"}
                    {n.poDueOn ? ` · due ${date(n.poDueOn)}` : ""}
                  </div>
                </div>
              ),
          } satisfies Column<ToolingNeed>,
        ]
      : []),
    ...(state === "dismissed"
      ? [
          {
            header: "Dismissed",
            cell: (n: ToolingNeed) => (
              <div className="leading-tight">
                {n.dismissedAt ? formatDate(n.dismissedAt) : "—"}
                {n.dismissedBy && ` by ${n.dismissedBy}`}
                {n.dismissNote && (
                  <div className="text-muted-foreground text-xs whitespace-normal">
                    {n.dismissNote}
                  </div>
                )}
              </div>
            ),
            wrap: true,
          } satisfies Column<ToolingNeed>,
        ]
      : []),
    {
      header: "Won",
      cell: (n) => formatDate(n.createdAt),
      className: "whitespace-nowrap",
      priority: 3,
    },
    ...((state === "to_order" && (canRaise || canDismiss)) || (state === "dismissed" && canDismiss)
      ? [
          {
            header: "",
            cell: (n: ToolingNeed) =>
              state === "to_order" ? (
                <div className="flex justify-end gap-1">
                  {canRaise && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Create PO for ${whatOf(n)} for ${n.specNo}`}
                      onClick={() => setRaising([n])}
                    >
                      Create PO
                    </Button>
                  )}
                  {canDismiss && (
                    <Button variant="ghost" size="sm" onClick={() => setDismissing(n)}>
                      Dismiss
                    </Button>
                  )}
                </div>
              ) : (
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
              ),
            className: "text-right",
            keep: true,
          } satisfies Column<ToolingNeed>,
        ]
      : []),
  ];

  const atom = toolingNeedsAtom({ state });
  return (
    <Page>
      <PageHeader
        eyebrow="Purchasing"
        title="Tooling to order"
        description="New dies and print plates won quotes need. Create a PO from a row, or tick several one supplier makes; nothing is ordered until you do."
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
        value={state}
        onValueChange={(v) => {
          setPicked(new Set());
          void navigate({
            search: { state: v === "to_order" ? undefined : (v as ToolingNeedState) },
            replace: true,
          });
        }}
      >
        <TabsList aria-label="Which tooling">
          {STATES.map((s) => (
            <TabsTrigger key={s} value={s}>
              {stateLabels[s]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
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
                  rows={rows}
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
      <RaiseToolingPoDialog
        needs={raising}
        onClose={(raised) => {
          setRaising(null);
          if (raised) setPicked(new Set());
        }}
      />
      <DismissDialog need={dismissing} onClose={() => setDismissing(null)} />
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
      <DialogContent className="sm:max-w-lg">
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
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(suppliersAtom),
    () => [] as ReadonlyArray<Supplier>,
  );
  const onFile = suggestedSupplier(needs);
  const [supplierCode, setSupplierCode] = useState(
    onFile === null ? "" : (needs[0]?.suggestedSupplierCode ?? ""),
  );
  const [dueOn, setDueOn] = useState("");
  const [prices, setPrices] = useState<Readonly<Record<number, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? HOME_CURRENCY;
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
      toast.success(`Tooling PO ${exit.value.poNo} raised`, {
        description: "Add the number and files, then print or send it.",
      });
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
      <table className="w-full text-sm" aria-label="Lines">
        <thead>
          <tr className="text-muted-foreground text-left text-xs">
            <th className="pb-1 font-medium">Tooling</th>
            {showCharge && <th className="pb-1 text-right font-medium">Charged</th>}
            <th className="w-28 pb-1 pl-2 font-medium">Price ({currency})</th>
          </tr>
        </thead>
        <tbody>
          {needs.map((n) => (
            <tr key={n.id} className="border-t">
              <td className="py-1.5 leading-tight">
                {whatOf(n)}
                <div className="text-muted-foreground text-xs">
                  {n.specNo}
                  {n.itemDescription ? ` · ${n.itemDescription}` : ""}
                </div>
              </td>
              {showCharge && (
                <td className="py-1.5 text-right tabular-nums">
                  {n.charge === null ? "—" : formatMoney(n.charge)}
                </td>
              )}
              <td className="py-1.5 pl-2">
                <Input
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
