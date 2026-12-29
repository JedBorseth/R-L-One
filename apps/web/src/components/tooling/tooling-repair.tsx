import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Tooling, ToolingRepairNeed, ToolingRepairUse } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { WrenchIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { ServerError } from "@/components/estimating/dialog-parts";
import { JobLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  flagToolingRepairAtom,
  markToolingRepairedAtom,
  toolingKey,
  toolingRepairsAtom,
} from "@/rpc/tooling";

/**
 * Dies and plates that need repair (Trello card 105): staff flag one with what is wrong, and
 * every open order and job whose item uses it warns about it until someone marks it repaired
 * (or a repair or replacement PO line for it comes in).
 */

/** "Die ZZ-101" or "Plates ZZ-P1", as warnings name a tool. */
export const toolName = (tool: { readonly kind: string; readonly number: string }) =>
  `${tool.kind === "die" ? "Die" : "Plates"} ${tool.number}`;

/** "Die ZZ-101 needs repair: Rule broken". */
export const needsRepairText = (need: ToolingRepairNeed) =>
  `${toolName(need)} need${need.kind === "die" ? "s" : ""} repair${need.repair.note ? `: ${need.repair.note}` : ""}`;

/**
 * The repair flag in the register's Condition column: badge, what is wrong, who and when, and
 * Repaired for staff who may clear it. It sits in that cell, not with the row's buttons, so the
 * list keeps its width (only flagged rows have it, and their note is wider anyway).
 */
export function RepairFlag({
  tool,
  onRepaired,
}: {
  readonly tool: Tooling;
  readonly onRepaired?: (() => void) | undefined;
}) {
  if (tool.repair === null) return null;
  return (
    <div className="space-y-0.5" data-testid="tooling-needs-repair">
      <StatusBadge tone="critical">Needs repair</StatusBadge>
      {tool.repair.note && (
        <div className="text-critical-ink max-w-56 text-xs whitespace-normal">
          {tool.repair.note}
        </div>
      )}
      <div className="text-muted-foreground text-xs">
        {formatDate(tool.repair.flaggedAt)}
        {tool.repair.flaggedBy && ` by ${tool.repair.flaggedBy}`}
      </div>
      {onRepaired && (
        <Button
          variant="outline"
          size="sm"
          className="mt-1 h-6 px-2 text-xs"
          aria-label={`${tool.number} repaired`}
          onClick={(e) => {
            e.stopPropagation();
            onRepaired();
          }}
        >
          Repaired
        </Button>
      )}
    </div>
  );
}

/** Flag a die or plate set as needing repair, or change what the flag says is wrong. */
export function FlagRepairDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {tool && <FlagBody tool={tool} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function FlagBody({ tool, onDone }: { readonly tool: Tooling; readonly onDone: () => void }) {
  const flag = useAtomSet(flagToolingRepairAtom, { mode: "promiseExit" });
  const [note, setNote] = useState(tool.repair?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const submit = async () => {
    if (note.trim() === "") return setServerError("Say what needs repairing.");
    setBusy(true);
    setServerError(null);
    const exit = await flag({
      payload: { id: tool.id, note: note.trim() },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${tool.number} flagged as needing repair`, {
        description: "Orders and jobs that use it now warn about it.",
      });
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>{toolName(tool)} needs repair</DialogTitle>
        <DialogDescription>
          Every open order and job whose item uses it shows a warning, and it goes on Tooling to
          order and the dashboard, until it is marked repaired.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="repair-note">What needs repairing</Label>
        <Textarea
          id="repair-note"
          rows={2}
          maxLength={500}
          value={note}
          placeholder="e.g. Rule broken on the back panel"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {tool.repair ? "Save" : "Flag for repair"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The tool a Repaired dialog clears: a register row, or a row of Tooling to order's Repairs. */
export interface RepairTarget {
  readonly id: number;
  readonly kind: string;
  readonly number: string;
  readonly repair: { readonly note: string } | null;
}

/** Clear a tool's repair flag: it is fixed. */
export function RepairedDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: RepairTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {tool && <RepairedBody tool={tool} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RepairedBody({
  tool,
  onDone,
}: {
  readonly tool: RepairTarget;
  readonly onDone: () => void;
}) {
  const repaired = useAtomSet(markToolingRepairedAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setServerError(null);
    const exit = await repaired({
      payload: { id: tool.id, ...(note.trim() ? { note: note.trim() } : {}) },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${tool.number} repaired`);
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>{toolName(tool)} repaired?</DialogTitle>
        <DialogDescription>
          {tool.repair?.note ? `It was flagged for: ${tool.repair.note}. ` : ""}Orders and jobs stop
          warning about it. The flag stays in its repair history.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="repaired-note">What was done</Label>
        <Textarea
          id="repaired-note"
          rows={2}
          maxLength={500}
          value={note}
          placeholder="e.g. Rule replaced in-house"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Repaired
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A tool's repair history, newest first, in its edit dialog. */
export function ToolingRepairHistory({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (tool.repairs.length === 0) return null;
  return (
    <section className="grid gap-2 border-t pt-4" aria-label="Repairs">
      <h3 className="text-sm font-medium">Repairs</h3>
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="py-1 text-left font-medium">Flagged</th>
            <th className="py-1 text-left font-medium">What was wrong</th>
            <th className="py-1 text-left font-medium">Repaired</th>
          </tr>
        </thead>
        <tbody>
          {tool.repairs.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="py-1 whitespace-nowrap">
                {formatDate(r.flaggedAt)}
                {r.flaggedBy && <div className="text-muted-foreground text-xs">{r.flaggedBy}</div>}
              </td>
              <td className="py-1">{r.note || "—"}</td>
              <td className="py-1">
                {r.repairedAt === null ? (
                  <span className="text-critical-ink">Not yet</span>
                ) : (
                  <>
                    {formatDate(r.repairedAt)}
                    {r.repairedBy && ` by ${r.repairedBy}`}
                    {(r.repairedNote || r.poNo !== null) && (
                      <div className="text-muted-foreground text-xs">
                        {r.repairedNote}
                        {r.poNo !== null && seesPos && !r.repairedNote.includes(String(r.poNo)) && (
                          <>
                            {" "}
                            <PurchaseOrderLink poNo={r.poNo}>PO {r.poNo}</PurchaseOrderLink>
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** "Order 1234 line 2 · job 5678 · due 03/14/27". */
export function ToolingRepairUseText({
  use,
  showOrder,
}: {
  readonly use: ToolingRepairUse;
  readonly showOrder: boolean;
}) {
  return (
    <>
      {showOrder && use.salesOrderNo !== null && (
        <>
          Order <OrderLink orderNo={use.salesOrderNo} /> line {use.lineNo}
        </>
      )}
      {use.woNo !== null && (
        <>
          {showOrder && use.salesOrderNo !== null ? " · " : ""}Job <JobLink woNo={use.woNo} />
        </>
      )}
      {!showOrder && use.woNo === null && use.lineNo !== null && <>Line {use.lineNo}</>}
      {" · "}
      {use.specNo}
      {use.dueOn && ` · due ${date(use.dueOn)}`}
    </>
  );
}

/**
 * One warning per die or plate set an order's lines or a job need that is flagged as needing
 * repair: "Die ZZ-101 needs repair: Rule broken", with the lines or job, and the PO sending it
 * for repair once there is one. Nothing for staff who can't see it.
 */
export function ToolingRepairNotices({
  filter,
}: {
  readonly filter: { readonly salesOrderNo: number } | { readonly woNo: number };
}) {
  const allowed = useAccess().canCall("listToolingRepairs");
  if (!allowed) return null;
  return <LoadedNotices filter={filter} />;
}

function LoadedNotices({
  filter,
}: {
  readonly filter: { readonly salesOrderNo: number } | { readonly woNo: number };
}) {
  const result = useAtomValue(toolingRepairsAtom(filter));
  const seesPos = useAccess().canCall("getPurchaseOrder");
  const needs = AsyncResult.isSuccess(result) ? result.value : [];
  if (needs.length === 0) return null;
  const onOrder = "salesOrderNo" in filter;
  return (
    <div className="grid gap-2">
      {needs.map((need) => (
        <div
          key={need.toolingId}
          role="alert"
          data-testid="tooling-repair-notice"
          className="bg-critical-soft text-critical-ink flex items-start gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <WrenchIcon className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium">{needsRepairText(need)}</div>
            <div className="text-xs">
              Flagged {formatDate(need.repair.flaggedAt)}
              {need.repair.flaggedBy && ` by ${need.repair.flaggedBy}`}.{" "}
              {need.poNo !== null ? (
                <>
                  On{" "}
                  {seesPos ? (
                    <PurchaseOrderLink poNo={need.poNo}>PO {need.poNo}</PurchaseOrderLink>
                  ) : (
                    `PO ${need.poNo}`
                  )}
                  {need.poDueOn ? `, due back ${date(need.poDueOn)}` : ""}.
                </>
              ) : (
                "Get it repaired before the job runs."
              )}
            </div>
            {onOrder && (
              <ul className="text-xs">
                {need.uses.map((use) => (
                  <li key={`${use.lineNo}-${use.woNo}`}>
                    <ToolingRepairUseText use={use} showOrder={false} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
