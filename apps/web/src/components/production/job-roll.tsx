import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type JobRollChoice,
  type JobRollPlan,
  type JobRollProblem,
  type JobRolls,
  planJobRolls,
  type WorksOrderStatus,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, CylinderIcon, TriangleAlertIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { isOutstanding } from "@/components/production/status";
import { formatLinFt, formatRollWidth } from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger, text } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  jobRollKeys,
  jobRollsAtom,
  planJobRollAtom,
  removeJobRollAtom,
  setJobRollWasteAtom,
} from "@/rpc/roll-stock";

/**
 * The roll a job is sheeted off (Trello card 99, docs/roll-stock.md "Planning a job's roll").
 * The planner picks a roll of the job's grade in stock, starting with the width that wastes
 * least, and the linear feet fill in from the sheet size and quantity. The feet are held on the
 * roll until the run is booked, which takes them off. Nothing for a job not on a roll grade.
 */

const problemText: Record<JobRollProblem, string> = {
  not_roll: "The job's board is not a roll grade.",
  no_sheet_size: "The item has no sheet size, so the feet can't be worked out.",
  does_not_fit: "The sheet does not fit across any roll of the grade in stock.",
  no_rolls: "No roll of the grade is in stock.",
};

const feet = (v: number) => formatLinFt(v);
const parseFeet = (v: string) => Number(v.replace(/,/g, "").trim());
const r1 = (v: number) => Math.round(v * 10) / 10;

/** "2 across, 500 cuts × 30"" for a planned roll. */
const layoutText = (p: Pick<JobRollPlan, "across" | "turned" | "cuts" | "cutIn">) =>
  p.across === null || p.cutIn === null
    ? "Sheet does not fit"
    : `${p.across} across${p.turned ? " (turned)" : ""}, ${formatInteger(p.cuts)} cuts × ${formatRollWidth(p.cutIn)}`;

const rowButton = "h-7 compact:h-6 compact:px-2 compact:text-xs";

/** Where a roll's planned feet come from: typed by the planner, or worked out from the sheets. */
const feetFrom = (p: JobRollPlan) =>
  p.typed
    ? `typed (works out at ${formatInteger(p.calculatedLinFt)})`
    : p.wasteLinFt > 0
      ? `incl. ${formatInteger(p.wasteLinFt)} set-up waste`
      : "worked out";

const planColumns: ReadonlyArray<Column<JobRollPlan>> = [
  {
    header: "Roll",
    cell: (p) => (
      <span data-whole="" className="font-medium">
        {formatRollWidth(p.widthIn)} roll #{p.palletId}
      </span>
    ),
  },
  { header: "Part", priority: 3, cell: (p) => p.partNo },
  { header: "Location", priority: 2, cell: (p) => p.locationCode || "—" },
  { header: "Layout", priority: 1, cell: (p) => <span data-whole="">{layoutText(p)}</span> },
  {
    header: "Trim",
    numeric: true,
    priority: 3,
    cell: (p) => (p.trimIn !== null && p.trimIn > 0 ? formatRollWidth(p.trimIn) : "—"),
  },
  {
    header: "Linear ft",
    numeric: true,
    cell: (p) => <span data-testid="planned-feet">{feet(p.linFt)}</span>,
  },
  { header: "Feet from", priority: 1, cell: (p) => <span data-whole="">{feetFrom(p)}</span> },
  {
    header: "State",
    cell: (p) =>
      p.short ? (
        <StatusBadge tone="warning">
          Only {feet(Math.max(0, p.rollLinFt - p.heldElsewhereLinFt))} free
        </StatusBadge>
      ) : (
        <StatusBadge tone="info">Held</StatusBadge>
      ),
  },
];

export function JobRollPanel({
  woNo,
  status,
}: {
  readonly woNo: number;
  readonly status: WorksOrderStatus;
}) {
  if (!useAccess().canCall("jobRolls")) return null;
  return <LoadedJobRoll woNo={woNo} status={status} />;
}

function LoadedJobRoll({
  woNo,
  status,
}: {
  readonly woNo: number;
  readonly status: WorksOrderStatus;
}) {
  const result = useAtomValue(jobRollsAtom(woNo));
  const canPlan = useAccess().canCall("planJobRoll") && isOutstanding(status);
  const remove = useAtomSet(removeJobRollAtom, { mode: "promiseExit" });
  /** The dialog: a plan to change, "add" for another roll, or closed. */
  const [picking, setPicking] = useState<JobRollPlan | "add" | null>(null);
  if (!AsyncResult.isSuccess(result)) return null;
  const job = result.value;
  if (!job.onRoll && job.used.length === 0) return null;

  const shortPlan = job.plans.find((p) => p.short);
  const action =
    canPlan && job.grade !== null && job.choices.length > 0 ? (
      <Button variant="outline" size="sm" onClick={() => setPicking("add")}>
        <CylinderIcon />
        {job.plans.length === 0 ? "Pick roll" : "Add a roll"}
      </Button>
    ) : null;

  return (
    <Panel
      title="Roll"
      description={
        job.grade === null
          ? "The rolls planned for this job"
          : `Sheeted off ${job.grade}${
              job.sheetWidthIn && job.sheetLengthIn
                ? `: ${formatInteger(job.sheets)} sheets ${formatRollWidth(job.sheetWidthIn)} × ${formatRollWidth(job.sheetLengthIn)}`
                : ""
            }`
      }
      action={action}
      // Its rolls need the page's width to stay on one line each, after the narrow panels.
      className={job.plans.length > 0 ? "order-last md:col-span-2 xl:col-span-3" : ""}
    >
      <div className="grid grid-cols-1 gap-3 text-sm" data-testid="job-roll">
        {job.plans.length === 0 && job.used.length === 0 && (
          <p className="text-muted-foreground">
            {job.problem !== null
              ? problemText[job.problem]
              : "No roll picked yet. Pick the roll it runs off: its feet are held for the job until the run is booked."}
          </p>
        )}
        {job.plans.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a table.
          <div role="group" aria-label="Rolls planned">
            <DataTable
              rows={job.plans}
              rowKey={(p) => p.id}
              columns={[
                ...planColumns,
                ...(canPlan
                  ? [
                      {
                        header: <span className="sr-only">Actions</span>,
                        cell: (p: JobRollPlan) => (
                          <span className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className={rowButton}
                              aria-label={`Change roll #${p.palletId}`}
                              onClick={() => setPicking(p)}
                            >
                              Change
                            </Button>
                            <ConfirmButton
                              variant="ghost"
                              size="sm"
                              className={rowButton}
                              aria-label={`Remove roll #${p.palletId}`}
                              title={`Take roll #${p.palletId} off job ${woNo}?`}
                              description="Its feet are no longer held for the job."
                              confirmLabel="Remove roll"
                              onConfirm={async () => {
                                const exit = await remove({
                                  payload: { planId: p.id },
                                  reactivityKeys: jobRollKeys,
                                });
                                if (Exit.isSuccess(exit)) {
                                  toast.success(`Roll #${p.palletId} removed`);
                                }
                                return exit;
                              }}
                            >
                              Remove
                            </ConfirmButton>
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )}
        {shortPlan && (
          <p
            role="status"
            className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2"
          >
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Roll #{shortPlan.palletId} is too short for the feet planned off it.
              {canPlan && " Add a second roll for the rest."}
            </span>
          </p>
        )}
        {!shortPlan && job.shortSheets > 0 && (
          <p role="status" className="text-warning-ink">
            The feet planned cover {formatInteger(job.shortSheets)} sheets fewer than the job needs.
          </p>
        )}
        {job.plans.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Booking the run takes the feet off the roll; the booking shows them to confirm or
            change.
          </p>
        )}
        {job.used.length > 0 && (
          <ul className="text-muted-foreground grid gap-1" aria-label="Rolls used">
            {job.used.map((u) => (
              <li key={u.id}>
                Used {u.usedLinFt === null ? "" : feet(u.usedLinFt)} off{" "}
                {formatRollWidth(u.widthIn)} roll #{u.palletId} on {date(u.usedOn)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={picking !== null} onOpenChange={(open) => !open && setPicking(null)}>
        <DialogContent className="gap-0 p-0 sm:max-w-5xl">
          {picking !== null && (
            <PickRollForm
              job={job}
              plan={picking === "add" ? null : picking}
              onDone={() => setPicking(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** Pick a job's roll, or change one, with the feet worked out and the set-up waste. */
function PickRollForm({
  job,
  plan,
  onDone,
}: {
  readonly job: JobRolls;
  /** Changing this plan; null adds a roll. */
  readonly plan: JobRollPlan | null;
  readonly onDone: () => void;
}) {
  const id = useId();
  const planRoll = useAtomSet(planJobRollAtom, { mode: "promiseExit" });
  const setWaste = useAtomSet(setJobRollWasteAtom, { mode: "promiseExit" });
  const others = job.plans.filter((p) => p.id !== plan?.id);
  const planned = new Set(others.map((p) => p.palletId));
  const choices = job.choices.filter((c) => !planned.has(c.palletId));
  const firstPick =
    plan?.palletId ??
    (others.length === 0
      ? job.suggestedPalletId
      : (choices.find((c) => c.freeLinFt > 0 && c.across !== null)?.palletId ?? null));
  const [palletId, setPalletId] = useState<number | null>(firstPick);
  const [waste, setWasteText] = useState(String(job.wasteLinFt));
  /** The feet typed; null follows the worked-out feet. */
  const [typed, setTyped] = useState<string | null>(plan?.typed ? String(plan.linFt) : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wasteFt = parseFeet(waste);
  const chosen = choices.find((c) => c.palletId === palletId) ?? null;

  // The feet worked out for the roll chosen, after the other rolls planned (as the server
  // works them out: rolls already used come first, the first carries the set-up waste, the last
  // takes the rest).
  const worked = useMemo(() => {
    if (!chosen || !job.sheetWidthIn || !job.sheetLengthIn) return null;
    const rolls = [
      ...job.plans.map((p) =>
        p.id === plan?.id
          ? { roll: chosen, linFt: null }
          : {
              roll: {
                widthIn: p.widthIn,
                freeLinFt: Math.max(0, p.rollLinFt - p.heldElsewhereLinFt),
              },
              linFt: p.typed ? p.linFt : null,
            },
      ),
      ...(plan === null ? [{ roll: chosen, linFt: null }] : []),
    ];
    const at = plan === null ? rolls.length - 1 : job.plans.findIndex((p) => p.id === plan.id);
    const result = planJobRolls({
      sheetWidthIn: job.sheetWidthIn,
      sheetLengthIn: job.sheetLengthIn,
      sheets: job.sheets,
      directional: job.directional,
      wasteLinFt: Number.isFinite(wasteFt) && wasteFt >= 0 ? wasteFt : 0,
      used: job.issued,
      rolls: rolls.map((r) => ({
        widthIn: r.roll.widthIn,
        availableLinFt: r.roll.freeLinFt,
        linFt: r.linFt,
      })),
    });
    return result.rolls[at] ?? null;
  }, [chosen, job, plan, wasteFt]);
  const workedFeet = worked ? r1(worked.calculatedLinFt) : null;
  const feetText = typed ?? (workedFeet === null ? "" : String(workedFeet));

  const save = async () => {
    setError(null);
    if (!chosen) return setError("Choose the roll");
    if (!(Number.isFinite(wasteFt) && wasteFt >= 0)) {
      return setError("Enter the set-up waste in linear feet, or 0");
    }
    const linFt = parseFeet(feetText);
    if (!(Number.isFinite(linFt) && linFt > 0)) return setError("Enter the linear feet");
    setBusy(true);
    if (r1(wasteFt) !== job.wasteLinFt) {
      const exit = await setWaste({
        payload: { woNo: job.woNo, wasteLinFt: r1(wasteFt) },
        reactivityKeys: jobRollKeys,
      });
      if (Exit.isFailure(exit)) {
        setBusy(false);
        return setError(describeExit(exit));
      }
    }
    // Feet left as worked out stay worked out, so a change of quantity recalculates them.
    const keepWorked = workedFeet !== null && Math.abs(linFt - workedFeet) < 0.05;
    const exit = await planRoll({
      payload: {
        woNo: job.woNo,
        palletId: chosen.palletId,
        ...(plan ? { planId: plan.id } : {}),
        linFt: keepWorked ? null : r1(linFt),
      },
      reactivityKeys: jobRollKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Roll #${chosen.palletId} planned for job ${job.woNo}: ${feet(linFt)}`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>
          {plan ? `Change roll #${plan.palletId}` : "Pick the roll"} for job {job.woNo}
        </DialogTitle>
        <DialogDescription>
          {job.grade} rolls in stock. {formatInteger(job.sheets)} sheets
          {job.sheetWidthIn && job.sheetLengthIn
            ? ` ${formatRollWidth(job.sheetWidthIn)} × ${formatRollWidth(job.sheetLengthIn)}`
            : ""}
          , tried both ways across the roll{job.directional ? " (directional: never turned)" : ""}.
          The width that wastes least comes first.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 px-6 py-5">
        <div className="max-h-72 overflow-auto rounded-lg border">
          <table className="w-full text-sm sm:whitespace-nowrap" aria-label="Rolls in stock">
            <thead className="bg-muted/50 text-muted-foreground sticky top-0 text-xs">
              <tr className="text-left">
                <th className="w-8 px-2 py-1.5" />
                <th className="py-1.5 pr-3 font-medium">Roll</th>
                <th className="hidden py-1.5 pr-3 font-medium md:table-cell">Part</th>
                <th className="py-1.5 pr-3 text-right font-medium">Free</th>
                <th className="hidden py-1.5 pr-3 font-medium sm:table-cell">Layout</th>
                <th className="py-1.5 pr-3 text-right font-medium">Job takes</th>
                <th className="hidden py-1.5 pr-3 font-medium md:table-cell">Location</th>
                <th className="hidden py-1.5 pr-3 font-medium md:table-cell">Received</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {choices.map((c) => (
                <ChoiceRow
                  key={c.palletId}
                  choice={c}
                  name={`${id}-roll`}
                  suggested={c.palletId === job.suggestedPalletId}
                  checked={c.palletId === palletId}
                  onPick={() => setPalletId(c.palletId)}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-ft`}>Linear feet</Label>
            <Input
              id={`${id}-ft`}
              value={feetText}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
            <p className="text-muted-foreground text-xs" data-testid="worked-feet">
              {worked && worked.across !== null && worked.cutIn !== null
                ? `Works out at ${feet(worked.calculatedLinFt)}: ${worked.across} across${worked.turned ? " (turned)" : ""}, ${formatInteger(worked.cuts)} cuts × ${formatRollWidth(worked.cutIn)}${worked.wasteLinFt > 0 ? ` + ${formatInteger(worked.wasteLinFt)} set-up waste` : ""}.`
                : "Choose a roll the sheet fits across."}
              {typed !== null && workedFeet !== null && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="text-foreground underline"
                    onClick={() => setTyped(null)}
                  >
                    Use worked-out feet
                  </button>
                </>
              )}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-waste`}>Set-up waste (lin ft)</Label>
            <Input
              id={`${id}-waste`}
              value={waste}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setWasteText(e.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              Added to the job's first roll, for setting up the sheeter.
            </p>
          </div>
        </div>
        {chosen && worked?.short && (
          <p role="status" className="text-warning-ink text-sm">
            Roll #{chosen.palletId} has only {feet(chosen.freeLinFt)} free. Plan it, then add a
            second roll for the rest.
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !chosen}>
          {plan ? "Save roll" : "Plan roll"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ChoiceRow({
  choice: c,
  name,
  suggested,
  checked,
  onPick,
}: {
  readonly choice: JobRollChoice;
  readonly name: string;
  readonly suggested: boolean;
  readonly checked: boolean;
  readonly onPick: () => void;
}) {
  const fits = c.across !== null;
  return (
    <tr
      className={cn(
        "border-t first:border-0",
        fits ? "hover:bg-muted/40 cursor-pointer" : "text-muted-foreground",
        checked && "bg-muted/60",
      )}
      onClick={fits ? onPick : undefined}
    >
      <td className="px-2 py-1.5">
        <input
          type="radio"
          name={name}
          aria-label={`Roll #${c.palletId}`}
          checked={checked}
          disabled={!fits}
          onChange={onPick}
        />
      </td>
      <td className="py-1.5 pr-3">
        <span className="font-medium">
          {formatRollWidth(c.widthIn)} roll #{c.palletId}
        </span>
        {suggested && (
          <StatusBadge tone="success" className="ml-2">
            Least waste
          </StatusBadge>
        )}
      </td>
      <td className="text-muted-foreground hidden py-1.5 pr-3 md:table-cell">
        <OneLine className="max-w-40">{c.partNo}</OneLine>
      </td>
      <td className="py-1.5 pr-3 text-right">
        <span className={cn(!c.enough && fits && "text-warning-ink")}>{feet(c.freeLinFt)}</span>
        {c.freeLinFt < c.rollLinFt - 0.05 && (
          <span className="text-muted-foreground text-xs"> of {feet(c.rollLinFt)}</span>
        )}
      </td>
      <td className="text-muted-foreground hidden py-1.5 pr-3 sm:table-cell">
        {fits
          ? `${c.across} across${c.turned ? " (turned)" : ""}${c.trimIn ? `, ${formatRollWidth(c.trimIn)} trim` : ""}`
          : "Sheet does not fit"}
      </td>
      <td className="py-1.5 pr-3 text-right">{c.linFt === null ? "—" : feet(c.linFt)}</td>
      <td className="hidden py-1.5 pr-3 md:table-cell">{text(c.locationCode)}</td>
      <td className="hidden py-1.5 pr-3 md:table-cell">{date(c.receivedOn)}</td>
    </tr>
  );
}
