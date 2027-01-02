import { useAtomValue } from "@effect/atom-react";
import type { Tooling, ToolingRepairNeed, ToolingRepairUse } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { WrenchIcon } from "lucide-react";
import { StatusBadge } from "@/components/app/page";
import { cellWithNote, condensedTable } from "@/components/data-table/condensed";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { useAccess } from "@/lib/access";
import { date, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toolingRepairsAtom } from "@/rpc/tooling";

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

/** The register's Repair column: a badge on a flagged tool, with what is wrong beside it. */
export function RepairFlag({ tool }: { readonly tool: Tooling }) {
  if (tool.repair === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      data-whole=""
      data-testid="tooling-needs-repair"
      className="inline-flex items-center gap-1.5"
      title={tool.repair.note || undefined}
    >
      <StatusBadge tone="critical">Needs repair</StatusBadge>
      <span className="text-critical-ink max-w-56 truncate text-xs">{tool.repair.note}</span>
    </span>
  );
}

/** The tool a Repaired dialog clears: a register row, or a row of Tooling to order's Repairs. */
export interface RepairTarget {
  readonly id: number;
  readonly kind: string;
  readonly number: string;
  readonly repair: { readonly note: string } | null;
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
            <th className="py-1 text-left font-medium">What was done</th>
          </tr>
        </thead>
        <tbody>
          {tool.repairs.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="py-1 whitespace-nowrap">
                <div className={cellWithNote}>
                  {formatDate(r.flaggedAt)}
                  {r.flaggedBy && (
                    <span className="text-muted-foreground text-xs">{r.flaggedBy}</span>
                  )}
                </div>
              </td>
              <td className="py-1">{r.note || "—"}</td>
              <td className="py-1 whitespace-nowrap">
                {r.repairedAt === null ? (
                  <span className="text-critical-ink">Not yet</span>
                ) : (
                  <div className={cellWithNote}>
                    {formatDate(r.repairedAt)}
                    {r.repairedBy && (
                      <span className="text-muted-foreground text-xs">{r.repairedBy}</span>
                    )}
                  </div>
                )}
              </td>
              <td className="py-1">
                {r.repairedNote}
                {r.poNo !== null && seesPos && !r.repairedNote.includes(String(r.poNo)) && (
                  <>
                    {" "}
                    <PurchaseOrderLink poNo={r.poNo}>PO {r.poNo}</PurchaseOrderLink>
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

/** On an order's warning: "Job 5678 · ZZ1234 · due 03/14/27", or the line without a job. */
function RepairUseText({ use }: { readonly use: ToolingRepairUse }) {
  return (
    <>
      {use.woNo !== null ? (
        <>
          Job <JobLink woNo={use.woNo} />
        </>
      ) : (
        use.lineNo !== null && <>Line {use.lineNo}</>
      )}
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
                    <RepairUseText use={use} />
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
