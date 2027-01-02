import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, TruckIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { Code } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { fillColumn, OneLine } from "@/components/one-line";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, formatNumber, todayIso } from "@/lib/format";
import { currentPlace, rememberPlanningScroll } from "@/lib/planning-back";
import { cn } from "@/lib/utils";
import { customerDespatchableLinesAtom, draftDespatchAtom } from "@/rpc/despatch";
import { ConfirmDraftBody } from "./confirm-draft-dialog";
import { CreateDespatchBody } from "./create-despatch-dialog";
import { DespatchSheet } from "./despatch-sheet";
import { buildReadyRows, draftLabel, type ReadyRow, withStockLeft } from "./model";

/**
 * Ship from a planning view (Trello card 83): the trips day page and the delivery schedule's
 * Table, Board and Trips tabs put a **Ship** button on each order line, in the same place on
 * each. It opens the shipping step over the view instead of going to the order or Shipping:
 *
 * - A line on an open draft note (its BOL printed before it ships) confirms that draft, with
 *   what was loaded (`ConfirmDraftBody`).
 * - Otherwise the customer's lines going to the same address that can ship now are listed with
 *   ticks: the line pressed, and those going with it (planned on the same trip, or the board's
 *   same courier trip or day) ticked to start with. Next is the Shipping screen's own Create
 *   BOL form (`CreateDespatchBody`): quantities and pallets to change for a part load, then
 *   Ship and invoice, or Save as draft. A lone line goes straight to the form.
 *
 * Once it ships, the new BOL opens in a side sheet over the view (Print BOL comes back to the
 * same view and scroll position); a draft opens its print page, which comes back the same way.
 * The view stays where it was the whole time.
 */

/** The order line (or call-off instalment) a Ship button ships. */
export interface ShipTarget {
  readonly customerCode: string;
  readonly orderNo: number;
  readonly lineNo: number;
  readonly salesOrderLineId: number;
  /** The call-off instalment; null for a line without a schedule, or for its unscheduled rest. */
  readonly callOffSeq: number | null;
  /** The planned trip the line is on: the customer's other lines planned on it start ticked. */
  readonly tripNo: number | null;
  /** The trip the BOL goes on: the line's trip while it is still planned (not yet left). */
  readonly onTrip: number | null;
  /** Other deliveries going with it (the board's same courier trip or day), to start ticked. */
  readonly withLines?: ReadonlyArray<{
    readonly salesOrderLineId: number;
    readonly callOffSeq: number | null;
  }>;
  /** The open draft note the line is on, when the view knows it: Ship confirms that draft. */
  readonly draftNo?: number | null;
}

const ShipContext = createContext<((target: ShipTarget) => void) | null>(null);

const orderText = (t: { orderNo: number; lineNo: number; callOffSeq: number | null }) =>
  `${t.orderNo}/${t.lineNo}${t.callOffSeq === null ? "" : ` #${t.callOffSeq}`}`;

/**
 * Holds the Ship dialog and the BOL sheet for a planning view. It sits above the view's rows,
 * so a line that ships in full can leave the view while its BOL stays open.
 */
export function ShipProvider({ children }: { readonly children: ReactNode }) {
  const [target, setTarget] = useState<ShipTarget | null>(null);
  const [shipped, setShipped] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  return (
    <ShipContext.Provider value={setTarget}>
      {children}
      <Dialog open={target !== null} onOpenChange={(open) => !open && !busy && setTarget(null)}>
        <DialogContent className="gap-0 p-0 sm:max-w-5xl">
          {target && (
            <ShipBody
              key={`${target.salesOrderLineId}-${target.callOffSeq ?? ""}`}
              target={target}
              onBusyChange={setBusy}
              onClose={() => setTarget(null)}
              onShipped={(despatchNo) => {
                setBusy(false);
                setTarget(null);
                setShipped(despatchNo);
              }}
              onDrafted={(draftNo) => {
                setBusy(false);
                setTarget(null);
                rememberPlanningScroll();
                void navigate({
                  to: "/despatches/drafts/$draftNo/print",
                  params: { draftNo: String(draftNo) },
                  search: { back: currentPlace() },
                });
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <DespatchSheet
        despatchNo={shipped}
        backToPlanning
        onOpenChange={(open) => !open && setShipped(null)}
      />
    </ShipContext.Provider>
  );
}

/** The Ship button on a planning view's order line; nothing for staff who may not ship. */
export function ShipButton({
  target,
  compact = false,
  className,
}: {
  readonly target: ShipTarget;
  /** The small size of a delivery board card's footer. */
  readonly compact?: boolean;
  readonly className?: string;
}) {
  const open = useContext(ShipContext);
  const { canCall } = useAccess();
  const onDraft = target.draftNo !== undefined && target.draftNo !== null;
  const allowed = onDraft
    ? canCall("confirmDraftDespatch") && canCall("getDraftDespatch")
    : canCall("createDespatch") && canCall("pageDespatchableLines");
  if (open === null || !allowed) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(compact ? "h-7 gap-1 px-2 text-xs has-[>svg]:px-2" : "h-8", className)}
      aria-label={`Ship order ${orderText(target)}`}
      title={
        onDraft
          ? `Confirm BOL ${draftLabel(target.draftNo ?? 0)}: what was loaded ships and is invoiced`
          : "Make the BOL: it ships and is invoiced"
      }
      onClick={() => open(target)}
    >
      <TruckIcon className={compact ? "size-3.5" : undefined} />
      {/* A table with no room to spare has the truck alone, under its heading. */}
      <span className="in-data-fit-tight:max-[1600px]:hidden">Ship</span>
    </Button>
  );
}

/** In the Ship button's place on a delivery that has shipped: "Shipped", with its BOL. */
export function ShippedMark({ despatchNo }: { readonly despatchNo: number }) {
  return (
    <span
      className="text-success-ink inline-flex h-8 items-center gap-1 text-xs font-medium"
      title={`Shipped on BOL ${despatchNo}`}
    >
      <CheckIcon className="size-3.5" />
      Shipped
    </span>
  );
}

interface BodyProps {
  readonly target: ShipTarget;
  readonly onClose: () => void;
  readonly onShipped: (despatchNo: number) => void;
  readonly onDrafted: (draftNo: number) => void;
  readonly onBusyChange: (busy: boolean) => void;
}

function ShipBody(props: BodyProps) {
  const { draftNo } = props.target;
  return draftNo !== undefined && draftNo !== null ? (
    <DraftStep {...props} draftNo={draftNo} />
  ) : (
    <LinesStep {...props} />
  );
}

/** The line is on a draft note: confirm it with what was loaded. */
function DraftStep({
  draftNo,
  target,
  onClose,
  onShipped,
  onBusyChange,
}: BodyProps & { readonly draftNo: number }) {
  const result = useAtomValue(draftDespatchAtom(draftNo));
  if (AsyncResult.isSuccess(result)) {
    const draft = result.value;
    if (draft.status !== "open") {
      return (
        <Message
          title={`Ship order ${orderText(target)}`}
          onClose={onClose}
          message={
            draft.despatchNo === null
              ? `BOL ${draftLabel(draftNo)} was cancelled.`
              : `It shipped on BOL ${draft.despatchNo}.`
          }
        />
      );
    }
    return (
      <div className="p-6">
        <ConfirmDraftBody
          draft={draft}
          cancelLabel="Cancel"
          onCancel={onClose}
          onConfirmed={onShipped}
          onBusyChange={onBusyChange}
        />
      </div>
    );
  }
  if (AsyncResult.isFailure(result)) {
    return (
      <Message
        title={`Ship order ${orderText(target)}`}
        onClose={onClose}
        message={`Couldn't load BOL ${draftLabel(draftNo)}. ${describeCause(result.cause)}`}
      />
    );
  }
  return <Loading target={target} />;
}

/** The ready row the button stands for: its instalment, else the line's first that can ship. */
const pressedRow = (rows: ReadonlyArray<ReadyRow>, target: ShipTarget): ReadyRow | null => {
  const ofLine = rows.filter((r) => r.line.salesOrderLineId === target.salesOrderLineId);
  return (
    ofLine.find((r) => r.line.callOffSeq === target.callOffSeq && r.shipQty > 0) ??
    ofLine.find((r) => r.shipQty > 0) ??
    ofLine[0] ??
    null
  );
};

/** In stock, but some or all of it promised to deliveries due first. */
const promisedText = (row: ReadyRow): string | null =>
  row.shipQty > row.readyQty
    ? `${formatNumber(row.shipQty - row.readyQty)} in stock promised to orders due first`
    : null;

/** Why a row can't go on this BOL, if it can't. */
const blocked = (row: ReadyRow): string | null =>
  row.shipQty <= 0
    ? "Nothing in stock"
    : row.line.draftNo !== null
      ? `On BOL ${draftLabel(row.line.draftNo)}`
      : null;

/** The customer's lines that can ship: pick those going on this BOL, then the BOL form. */
function LinesStep({ target, onClose, onShipped, onDrafted, onBusyChange }: BodyProps) {
  const result = useAtomValue(customerDespatchableLinesAtom(target.customerCode));
  const today = todayIso();
  const rows = useMemo(
    () =>
      AsyncResult.isSuccess(result)
        ? buildReadyRows(result.value, undefined, today, () => false)
        : null,
    [result, today],
  );
  if (rows === null) {
    return AsyncResult.isFailure(result) ? (
      <Message
        title={`Ship order ${orderText(target)}`}
        onClose={onClose}
        message={`Couldn't load what is ready to ship. ${describeCause(result.cause)}`}
      />
    ) : (
      <Loading target={target} />
    );
  }
  const pressed = pressedRow(rows, target);
  if (pressed === null || pressed.shipQty <= 0) {
    return (
      <Message
        title={`Ship order ${orderText(target)}`}
        onClose={onClose}
        message="Nothing of it is in stock to ship yet: it can ship once finished stock is on a pallet."
        action={
          <Button variant="outline" asChild>
            <Link to="/despatch" search={{ order: target.orderNo }}>
              Open Shipping
            </Link>
          </Button>
        }
      />
    );
  }
  // Printed already: its draft note is the BOL to confirm.
  if (pressed.line.draftNo !== null) {
    return (
      <ShipBody
        target={{ ...target, draftNo: pressed.line.draftNo }}
        onClose={onClose}
        onShipped={onShipped}
        onDrafted={onDrafted}
        onBusyChange={onBusyChange}
      />
    );
  }
  return (
    <PickLines
      target={target}
      rows={rows}
      pressed={pressed}
      onClose={onClose}
      onShipped={onShipped}
      onDrafted={onDrafted}
      onBusyChange={onBusyChange}
    />
  );
}

function PickLines({
  target,
  rows,
  pressed,
  onClose,
  onShipped,
  onDrafted,
  onBusyChange,
}: {
  readonly target: ShipTarget;
  readonly rows: ReadonlyArray<ReadyRow>;
  readonly pressed: ReadyRow;
  readonly onClose: () => void;
  readonly onShipped: (despatchNo: number) => void;
  readonly onDrafted: (draftNo: number) => void;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  // One delivery address per BOL: the pressed line's.
  const address = pressed.line.deliveryAddressId;
  const here = rows.filter((r) => r.line.deliveryAddressId === address);
  const elsewhere = new Set(
    rows.filter((r) => r.line.deliveryAddressId !== address).map((r) => r.line.salesOrderLineId),
  ).size;
  const goesWith = (r: ReadyRow) =>
    (target.tripNo !== null && r.line.tripNo === target.tripNo) ||
    (target.withLines ?? []).some(
      (w) =>
        w.salesOrderLineId === r.line.salesOrderLineId &&
        (w.callOffSeq === null || w.callOffSeq === r.line.callOffSeq),
    );
  // The pressed line first, then those going with it, then the rest by due date.
  const listed = [
    pressed,
    ...here.filter((r) => r !== pressed && goesWith(r)),
    ...here.filter((r) => r !== pressed && !goesWith(r)),
  ];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => {
    const lines = new Set([pressed.line.salesOrderLineId]);
    const going = [pressed];
    for (const r of listed) {
      if (lines.has(r.line.salesOrderLineId) || blocked(r) !== null || !goesWith(r)) continue;
      lines.add(r.line.salesOrderLineId);
      going.push(r);
    }
    // Not a line those before it leave no stock for.
    return new Set(withStockLeft(going).map((r) => r.id));
  });
  const chosen = listed.filter((r) => ticked.has(r.id));
  const canPick = listed.some((r) => r !== pressed && blocked(r) === null);
  const [step, setStep] = useState<"pick" | "ship">(canPick ? "pick" : "ship");

  if (step === "ship") {
    return (
      <CreateDespatchBody
        rows={chosen}
        onBusyChange={onBusyChange}
        onCancel={canPick ? () => setStep("pick") : onClose}
        cancelLabel={canPick ? "Back" : "Cancel"}
        onCreated={onShipped}
        onDrafted={onDrafted}
        {...(target.onTrip === null ? {} : { tripNo: target.onTrip })}
      />
    );
  }

  const toggle = (row: ReadyRow, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      // One instalment of a line per BOL: ticking another replaces it.
      for (const r of listed) {
        if (r.line.salesOrderLineId === row.line.salesOrderLineId) next.delete(r.id);
      }
      if (on) next.add(row.id);
      return next;
    });

  return (
    <div>
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Ship order {orderText(target)}</DialogTitle>
        <DialogDescription>
          <span className="text-foreground font-medium">{pressed.customerName}</span>, to{" "}
          <span className="text-foreground">{pressed.deliverTo}</span>. Tick the lines going on this
          BOL; next, set the quantities and pallets loaded.
        </DialogDescription>
      </DialogHeader>
      <div className="relative grid max-h-[60vh] gap-3 overflow-y-auto px-6 py-5">
        <fieldset className="overflow-hidden rounded-lg border">
          <legend className="sr-only">Lines on this BOL</legend>
          <table className={cn("w-full text-sm", condensedTable)}>
            <thead className="bg-muted/40 text-muted-foreground text-xs">
              <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
                <th className="w-8">
                  <span className="sr-only">Ship</span>
                </th>
                <th className="text-left">Line</th>
                <th className={cn(fillColumn, "text-left")}>Details</th>
                <th className="text-left">Due</th>
                <th className="text-right">Ready</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((r) => {
                const reason = r === pressed ? null : blocked(r);
                const id = `ship-line-${r.id}`;
                return (
                  <tr
                    key={r.id}
                    className={cn(
                      "border-t [&>td]:px-3 [&>td]:py-2",
                      reason !== null && "text-muted-foreground",
                    )}
                  >
                    <td>
                      <Checkbox
                        id={id}
                        checked={ticked.has(r.id)}
                        disabled={r === pressed || reason !== null}
                        onCheckedChange={(v) => toggle(r, v === true)}
                        aria-label={`Ship line ${r.orderRef}${r.callOffLabel ? ` (${r.callOffLabel})` : ""}`}
                      />
                    </td>
                    <td>
                      <label
                        htmlFor={id}
                        className="flex items-baseline gap-2 max-sm:flex-wrap sm:whitespace-nowrap"
                      >
                        <Code>{r.orderRef}</Code>
                        <span className="font-mono text-xs">{r.partNo}</span>
                      </label>
                    </td>
                    <td className="text-muted-foreground">
                      <OneLine fill className="max-sm:min-w-20">
                        {[
                          r.callOffLabel,
                          r.customerPo && `PO ${r.customerPo}`,
                          r.line.tripNo !== null && r.line.tripNo === target.tripNo
                            ? "On this trip"
                            : null,
                          reason ?? promisedText(r),
                        ]
                          .filter(Boolean)
                          .join(" · ") || r.description}
                      </OneLine>
                    </td>
                    <td className="text-muted-foreground whitespace-nowrap">
                      {formatDate(r.dueOn)}
                    </td>
                    <td className="text-right tabular">{formatNumber(r.readyQty)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </fieldset>
        {elsewhere > 0 && (
          <p className="text-muted-foreground text-xs">
            {elsewhere} more {elsewhere === 1 ? "line" : "lines"} for {pressed.customerName}{" "}
            {elsewhere === 1 ? "goes" : "go"} to another address: one BOL per address, so{" "}
            {elsewhere === 1 ? "it ships" : "they ship"} on a BOL of{" "}
            {elsewhere === 1 ? "its" : "their"} own.
          </p>
        )}
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={() => setStep("ship")}>
          Next: quantities ({chosen.length} {chosen.length === 1 ? "line" : "lines"})
        </Button>
      </DialogFooter>
    </div>
  );
}

function Loading({ target }: { readonly target: ShipTarget }) {
  return (
    <div className="grid gap-4 p-6">
      <DialogHeader>
        <DialogTitle>Ship order {orderText(target)}</DialogTitle>
        <DialogDescription>Loading what is ready to ship…</DialogDescription>
      </DialogHeader>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function Message({
  title,
  message,
  action,
  onClose,
}: {
  readonly title: string;
  readonly message: string;
  readonly action?: ReactNode;
  readonly onClose: () => void;
}) {
  return (
    <div className="grid gap-4 p-6">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{message}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {action}
      </DialogFooter>
    </div>
  );
}
