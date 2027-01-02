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
import { queryIf } from "@/rpc/allowed";
import { toolingRepairsAtom } from "@/rpc/tooling";

/**
 * Dies and plates that need repair (Trello card 105): every open order and job that uses one warns
 * until it is repaired.
 */

/** "Die ZZ-101" or "Plates ZZ-P1", as warnings name a tool. */
export const toolName = (tool: { readonly kind: string; readonly number: string }) =>
  `${tool.kind === "die" ? "Die" : "Plates"} ${tool.number}`;

export const needsRepairText = (need: ToolingRepairNeed) =>
  `${toolName(need)} need${need.kind === "die" ? "s" : ""} repair${need.repair.note ? `: ${need.repair.note}` : ""}`;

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

export interface RepairTarget {
  readonly id: number;
  readonly kind: string;
  readonly number: string;
  readonly repair: { readonly note: string } | null;
}

const DoneBy = ({ at, by }: { readonly at: Date; readonly by: string | null }) => (
  <div className={cellWithNote}>
    {formatDate(at)}
    {by && <span className="text-muted-foreground text-xs">{by}</span>}
  </div>
);

export function ToolingRepairHistory({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (tool.repairs.length === 0) return null;
  return (
    <section className="grid gap-2 border-t pt-4" aria-label="Repairs">
      <h3 className="text-sm font-medium">Repairs</h3>
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead>
          <tr className="text-muted-foreground text-xs">
            {["Flagged", "What was wrong", "Repaired", "What was done"].map((heading) => (
              <th key={heading} className="py-1 text-left font-medium">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tool.repairs.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="py-1 whitespace-nowrap">
                <DoneBy at={r.flaggedAt} by={r.flaggedBy} />
              </td>
              <td className="py-1">{r.note || "—"}</td>
              <td className="py-1 whitespace-nowrap">
                {r.repairedAt === null ? (
                  <span className="text-critical-ink">Not yet</span>
                ) : (
                  <DoneBy at={r.repairedAt} by={r.repairedBy} />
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

/** One warning for each tool an order or a job needs that is flagged as needing repair. */
export function ToolingRepairNotices({
  filter,
}: {
  readonly filter: { readonly salesOrderNo: number } | { readonly woNo: number };
}) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listToolingRepairs"), () => toolingRepairsAtom(filter)),
  );
  const seesPos = canCall("getPurchaseOrder");
  const needs = AsyncResult.isSuccess(result) && result.value;
  if (!needs || needs.length === 0) return null;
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
            {"salesOrderNo" in filter && (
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
