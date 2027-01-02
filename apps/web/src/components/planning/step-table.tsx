import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { StepLine } from "@/components/production/job-step";
import { stepSentence } from "@/components/production/job-step-text";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { date, formatInteger } from "@/lib/format";
import type { PlanItem } from "./model";
import type { useSeenSteps } from "./seen-steps";
import { SeenTag } from "./seen-tag";

type Listed = Pick<
  PlanItem,
  | "operationId"
  | "woNo"
  | "seq"
  | "plannedOn"
  | "machineCode"
  | "dateLocked"
  | "customerName"
  | "jobDueOn"
  | "remainingQty"
  | "step"
>;

/** Steps to move, each with a tick: `goesTo` says where one would run, when they have a choice. */
export function StepTable<T extends Listed>({
  name,
  tickAll,
  steps,
  seen,
  picked,
  pickable = steps,
  goesTo,
}: {
  readonly name: string;
  readonly tickAll: string;
  readonly steps: ReadonlyArray<T>;
  readonly seen: ReturnType<typeof useSeenSteps>;
  /** The ones ticked. */
  readonly picked: ReadonlyArray<T>;
  /** The ones that can be. */
  readonly pickable?: ReadonlyArray<T>;
  /** Left out for overdue steps, which stay on their machine and say what they do instead. */
  readonly goesTo?: (step: T) => ReactNode;
}) {
  return (
    <Table aria-label={name} className={condensedTable}>
      <TableHeader>
        <TableRow>
          <TableHead>
            <Checkbox
              aria-label={tickAll}
              disabled={pickable.length === 0}
              checked={picked.length > 0 && (picked.length === pickable.length || "indeterminate")}
              onCheckedChange={(v) => seen.tick(pickable, v === true)}
            />
          </TableHead>
          <TableHead>Planned</TableHead>
          <TableHead>Job</TableHead>
          <TableHead className="text-right">Seq</TableHead>
          <TableHead>Machine</TableHead>
          {!goesTo && <TableHead>Step</TableHead>}
          <TableHead>Customer</TableHead>
          <TableHead>Due</TableHead>
          <TableHead className="text-right">Left</TableHead>
          {goesTo && <TableHead>Goes to</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {steps.map((step) => (
          <TableRow key={step.operationId}>
            <TableCell>
              <Checkbox
                aria-label={`Tick job ${step.woNo} step ${step.seq}`}
                disabled={!pickable.includes(step)}
                checked={picked.includes(step)}
                onCheckedChange={(v) => seen.tick([step], v === true)}
              />
            </TableCell>
            {goesTo ? (
              <TableCell>
                <span data-whole="" className="inline-flex items-center gap-1">
                  {date(step.plannedOn)}
                  {step.dateLocked && (
                    <LockIcon className="text-muted-foreground size-3" aria-label="Date locked" />
                  )}
                </span>
              </TableCell>
            ) : (
              <TableCell className="text-critical-ink">{date(step.plannedOn)}</TableCell>
            )}
            <TableCell>
              <span className="inline-flex items-center gap-1.5">
                <JobLink woNo={step.woNo} />
                <SeenTag as={seen.seenAs(step)} />
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{step.seq}</TableCell>
            <TableCell>{step.machineCode}</TableCell>
            {!goesTo && (
              <TableCell>
                <div data-whole="" className="max-w-44">
                  <StepLine
                    step={step.step}
                    title={stepSentence(step.step)}
                    className="text-[11px]"
                  />
                </div>
              </TableCell>
            )}
            <TableCell>
              <OneLine>{step.customerName ?? (goesTo && "Stock job")}</OneLine>
            </TableCell>
            <TableCell>{date(step.jobDueOn)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatInteger(step.remainingQty)}
            </TableCell>
            {goesTo && <TableCell>{goesTo(step)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
