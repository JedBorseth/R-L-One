import { useAtomSet } from "@effect/atom-react";
import {
  LB_PER_TON,
  linFtToLbs,
  type RollJobDemand,
  type RollOnHand,
  type RollWidthStock,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, SettingsIcon, TruckIcon } from "lucide-react";
import { Fragment, useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { JobLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { formatLinFt, formatRollWidth, formatTons } from "@/components/stock/roll-figures";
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
import { date, formatInteger, formatPercent, text } from "@/lib/format";
import { issueMaterialAtom, productionKey } from "@/rpc/production";
import { rollJobDemandAtom, rollStockAtom, rollStockKeys } from "@/rpc/roll-stock";

/**
 * Roll stock (Trello card 72): Masonite and chipboard rolls in stock, one row per roll as weighed
 * at goods in, and per grade and width the totals in tons (what purchasing buys in), linear feet
 * and square feet (what jobs use), against the minimum on hand and open job demand. Each roll can
 * be used on a job in linear feet, which takes its weight off stock and costs it to the job.
 */
export const Route = createFileRoute("/_staff/stock/rolls")({ component: RollStockPage });

const sqFt = (v: number) => `${formatInteger(v)} sq ft`;
const lb = (v: number) => `${formatInteger(v)} lb`;

/** Where a stocked width stands: too little for its jobs, below its minimum, or fine. */
const widthStatus = (w: RollWidthStock): { readonly tone: Tone; readonly label: string } =>
  w.demandOverStock
    ? { tone: "critical", label: "Demand over stock" }
    : w.belowMin
      ? { tone: "warning", label: "Below min" }
      : { tone: "success", label: "OK" };

const widthColumns: ReadonlyArray<Column<RollWidthStock>> = [
  {
    header: "Grade",
    cell: (w) => <span className="font-mono">{w.grade}</span>,
    sort: (w) => w.grade,
  },
  {
    header: "Width",
    cell: (w) => formatRollWidth(w.widthIn),
    numeric: true,
    sort: (w) => w.widthIn,
  },
  { header: "Rolls", cell: (w) => formatInteger(w.rolls), numeric: true, sort: (w) => w.rolls },
  { header: "Tons", cell: (w) => formatTons(w.tons), numeric: true, sort: (w) => w.tons },
  { header: "Pounds", cell: (w) => lb(w.lbs), numeric: true, sort: (w) => w.lbs, priority: 3 },
  { header: "Linear ft", cell: (w) => formatLinFt(w.linFt), numeric: true, sort: (w) => w.linFt },
  {
    header: "Square ft",
    cell: (w) => sqFt(w.sqFt),
    numeric: true,
    sort: (w) => w.sqFt,
    priority: 3,
  },
  {
    header: "On order",
    cell: (w) => (w.onOrderLbs > 0 ? formatTons(w.onOrderLbs / LB_PER_TON) : "—"),
    numeric: true,
    sort: (w) => w.onOrderLbs,
    csv: (w) => w.onOrderLbs / LB_PER_TON,
  },
  {
    header: "Held for jobs",
    cell: (w) => (w.heldLinFt > 0 ? formatLinFt(w.heldLinFt) : "—"),
    numeric: true,
    sort: (w) => w.heldLinFt,
    priority: 1,
  },
  {
    header: "Job demand",
    cell: (w) => (w.demandLinFt > 0 ? formatLinFt(w.demandLinFt) : "—"),
    numeric: true,
    sort: (w) => w.demandLinFt,
  },
  {
    header: "Min (rolls)",
    cell: (w) => (w.rollLbs === null ? "Not set up" : formatInteger(w.minRolls)),
    numeric: true,
    sort: (w) => (w.rollLbs === null ? null : w.minRolls),
    priority: 2,
  },
  {
    header: "Status",
    cell: (w) => {
      const s = widthStatus(w);
      return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
    },
    sort: (w) => widthStatus(w).label,
  },
];

const problemText: Record<NonNullable<RollJobDemand["problem"]>, string> = {
  no_sheet_size: "The item has no sheet size",
  no_widths: "No widths set up for the grade",
  does_not_fit: "The sheet fits no stocked width",
};

const demandColumns: ReadonlyArray<Column<RollJobDemand>> = [
  { header: "Job", cell: (d) => <JobLink woNo={d.woNo} />, sort: (d) => d.woNo },
  {
    header: "Customer",
    cell: (d) => <OneLine>{d.customerName}</OneLine>,
    sort: (d) => d.customerName,
    priority: 2,
  },
  {
    header: "Item",
    cell: (d) => <OneLine fill>{d.description || d.partNo}</OneLine>,
    sort: (d) => d.description || d.partNo,
    className: "w-full",
    priority: 3,
  },
  { header: "Due", cell: (d) => date(d.dueOn), sort: (d) => d.dueOn },
  {
    header: "Grade",
    cell: (d) => <span className="font-mono">{d.grade}</span>,
    sort: (d) => d.grade,
  },
  {
    header: "Sheet (W × L)",
    cell: (d) =>
      d.sheetWidthIn && d.sheetLengthIn
        ? `${formatRollWidth(d.sheetWidthIn)} × ${formatRollWidth(d.sheetLengthIn)}`
        : "—",
    sort: (d) => d.sheetWidthIn,
    csv: [
      { header: "Sheet width", value: (d) => d.sheetWidthIn },
      { header: "Sheet length", value: (d) => d.sheetLengthIn },
    ],
    priority: 2,
  },
  { header: "Sheets", cell: (d) => formatInteger(d.sheets), numeric: true, sort: (d) => d.sheets },
  {
    header: "Best roll",
    cell: (d) =>
      d.problem !== null ? (
        <span className="text-warning-ink">{problemText[d.problem]}</span>
      ) : (
        formatRollWidth(d.widthIn ?? 0)
      ),
    sort: (d) => (d.problem !== null ? null : d.widthIn),
    csv: (d) => (d.problem !== null ? problemText[d.problem] : d.widthIn),
  },
  {
    header: "Across",
    cell: (d) =>
      d.problem !== null ? (
        "—"
      ) : (
        <span>
          {d.across}
          {d.turned && <span className="text-muted-foreground"> (turned)</span>}
        </span>
      ),
    sort: (d) => (d.problem !== null ? null : d.across),
    priority: 2,
  },
  {
    header: "Linear ft",
    cell: (d) => (d.linFt === null ? "—" : formatLinFt(d.linFt)),
    numeric: true,
    sort: (d) => d.linFt,
  },
  {
    header: "Waste",
    cell: (d) => (d.wastePct === null ? "—" : formatPercent(d.wastePct)),
    numeric: true,
    sort: (d) => d.wastePct,
    priority: 3,
  },
  {
    header: "Roll planned",
    cell: (d) =>
      d.plannedRolls.length > 0 ? (
        <OneLine>{d.plannedRolls.join(", ")}</OneLine>
      ) : (
        <span className="text-muted-foreground">Not yet</span>
      ),
    sort: (d) => d.plannedRolls.join(", "),
    priority: 1,
  },
  {
    header: "Still to use",
    cell: (d) => (d.problem !== null ? "—" : formatLinFt(d.remainingLinFt)),
    numeric: true,
    sort: (d) => (d.problem !== null ? null : d.remainingLinFt),
  },
];

function RollStockPage() {
  const canIssue = useAccess().canCall("issueMaterial");
  const canOrder = useAccess().canCall("rollStockToOrder");
  const [using, setUsing] = useState<RollOnHand | null>(null);

  const rollColumns: ReadonlyArray<Column<RollOnHand>> = [
    {
      header: "Roll",
      cell: (r) => <PartLink partId={r.partId}>{`${r.partNo} #${r.palletId}`}</PartLink>,
      sort: (r) => `${r.partNo} #${r.palletId}`,
    },
    {
      header: "Grade",
      cell: (r) => <span className="font-mono">{r.grade}</span>,
      sort: (r) => r.grade,
      priority: 2,
    },
    {
      header: "Width",
      cell: (r) => formatRollWidth(r.widthIn),
      numeric: true,
      sort: (r) => r.widthIn,
    },
    { header: "Tons", cell: (r) => formatTons(r.tons), numeric: true, sort: (r) => r.tons },
    { header: "Pounds", cell: (r) => lb(r.lbs), numeric: true, sort: (r) => r.lbs, priority: 3 },
    { header: "Linear ft", cell: (r) => formatLinFt(r.linFt), numeric: true, sort: (r) => r.linFt },
    {
      header: "Held",
      cell: (r) => (r.heldLinFt > 0 ? formatLinFt(r.heldLinFt) : "—"),
      numeric: true,
      sort: (r) => r.heldLinFt,
      priority: 1,
    },
    {
      header: "Held for",
      cell: (r) =>
        r.heldFor.length === 0
          ? "—"
          : r.heldFor.map((woNo, i) => (
              <Fragment key={woNo}>
                {i > 0 && ", "}
                <JobLink woNo={woNo} />
              </Fragment>
            )),
      sort: (r) => r.heldFor[0],
      csv: (r) => r.heldFor.join(", "),
      priority: 1,
    },
    {
      header: "Square ft",
      cell: (r) => sqFt(r.sqFt),
      numeric: true,
      sort: (r) => r.sqFt,
      priority: 3,
    },
    {
      header: "Location",
      cell: (r) => text(r.locationCode),
      sort: (r) => r.locationCode,
      priority: 2,
    },
    { header: "Received", cell: (r) => date(r.receivedOn), sort: (r) => r.receivedOn, priority: 3 },
    {
      header: "PO",
      cell: (r) =>
        r.poRef === null ? (
          "—"
        ) : (
          <PurchaseOrderLink poNo={Number(r.poRef)}>{r.poRef}</PurchaseOrderLink>
        ),
      sort: (r) => (r.poRef === null ? null : Number(r.poRef)),
      priority: 3,
    },
    {
      header: "Job",
      cell: (r) => (r.worksOrderNo === null ? "Free" : <JobLink woNo={r.worksOrderNo} />),
      sort: (r) => r.worksOrderNo,
      priority: 3,
    },
    ...(canIssue
      ? [
          {
            header: "",
            keep: true,
            cell: (r: RollOnHand) => (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Use roll ${r.palletId} on a job`}
                onClick={() => setUsing(r)}
              >
                Use on job
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Roll stock"
      description="Masonite and chipboard rolls: bought in tons, used in linear feet. Tons are short tons of 2,000 lb."
      actions={
        <>
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link to="/setup/roll-grades">
              <SettingsIcon />
              Roll grades
            </Link>
          </Button>
          {canOrder && (
            <Button asChild size="sm" className="h-8">
              <Link to="/stock/rolls-to-order">
                <TruckIcon />
                Roll stock to order
              </Link>
            </Button>
          )}
        </>
      }
    >
      <UseRollDialog roll={using} onClose={() => setUsing(null)} />
      <QueryView atom={rollStockAtom}>
        {(stock) => (
          <>
            <Section
              title="By grade and width"
              description="On hand against the minimum and what open jobs still need, counting what is on order. Feet held for a planned job count once, as held, not again as demand."
            >
              <DataTable
                rows={stock.widths}
                exportAs="roll-stock"
                columns={widthColumns}
                rowKey={(w) => `${w.grade}|${w.widthIn}`}
                empty="No roll stock yet. Set up the grades and widths you buy in Setup, Roll grades; rolls come in at goods in on a roll PO."
              />
              {stock.widths.length > 0 && <Totals widths={stock.widths} />}
            </Section>
            <Section title="Rolls on hand" description="One row per roll, as weighed at goods in.">
              <DataTable
                rows={stock.rolls}
                exportAs="rolls"
                columns={rollColumns}
                rowKey={(r) => r.palletId}
                empty="No rolls in stock."
              />
            </Section>
          </>
        )}
      </QueryView>
      <Section
        title="Job demand"
        description="Open jobs on a roll grade: the stocked width each sheet comes off with least waste (tried both ways round unless the grade is directional), the roll planned on the job, and the linear feet still to use after what has been issued and what a planned roll holds. Pick a job's roll on its page."
      >
        <QueryView atom={rollJobDemandAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              exportAs="roll-demand"
              columns={demandColumns}
              rowKey={(d) => d.woNo}
              empty="No open jobs on a roll grade."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}

function Totals({ widths }: { readonly widths: ReadonlyArray<RollWidthStock> }) {
  const rolls = widths.reduce((s, w) => s + w.rolls, 0);
  const tons = widths.reduce((s, w) => s + w.tons, 0);
  const linFt = widths.reduce((s, w) => s + w.linFt, 0);
  const area = widths.reduce((s, w) => s + w.sqFt, 0);
  return (
    <p className="text-muted-foreground px-1 pt-3 text-sm tabular" data-testid="roll-totals">
      In all: {formatInteger(rolls)} {rolls === 1 ? "roll" : "rolls"}, {formatTons(tons)},{" "}
      {formatLinFt(linFt)}, {sqFt(area)}.
    </p>
  );
}

/** Uses linear feet of one roll on a job: its weight comes off the roll and is costed to the job. */
function UseRollDialog({
  roll,
  onClose,
}: {
  readonly roll: RollOnHand | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={roll !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {roll && <UseRollForm roll={roll} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function UseRollForm({ roll, onDone }: { readonly roll: RollOnHand; readonly onDone: () => void }) {
  const id = useId();
  const issue = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const [woNo, setWoNo] = useState(roll.worksOrderNo === null ? "" : String(roll.worksOrderNo));
  const [linFt, setLinFt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const feet = Number(linFt.replace(/,/g, ""));
  const pounds =
    Number.isFinite(feet) && feet > 0 ? linFtToLbs(feet, roll.widthIn, roll.lbPerMsf) : 0;

  const save = async () => {
    setError(null);
    const job = Number(woNo);
    if (!Number.isInteger(job) || job <= 0) return setError("Enter the job number");
    if (!(pounds > 0)) return setError("Enter the linear feet used");
    if (pounds > roll.lbs + 0.5) {
      return setError(`The roll has ${formatLinFt(roll.linFt)} left`);
    }
    setBusy(true);
    const exit = await issue({
      payload: {
        woNo: job,
        palletId: roll.palletId,
        quantity: Math.min(Math.round(pounds * 100) / 100, roll.lbs),
        notes: `${formatLinFt(feet)} off ${roll.grade} ${formatRollWidth(roll.widthIn)} roll`,
      },
      reactivityKeys: [...rollStockKeys, productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${formatLinFt(feet)} used on job ${job}`);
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
        <DialogTitle>Use roll on a job</DialogTitle>
        <DialogDescription>
          {roll.grade} {formatRollWidth(roll.widthIn)} roll #{roll.palletId}:{" "}
          {formatLinFt(roll.linFt)} left ({formatTons(roll.tons)}).
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 px-6 py-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-job`}>Job</Label>
            <Input
              reads="text"
              id={`${id}-job`}
              value={woNo}
              inputMode="numeric"
              autoComplete="off"
              onChange={(e) => setWoNo(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-ft`}>Linear feet used</Label>
            <Input
              id={`${id}-ft`}
              value={linFt}
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              onChange={(e) => setLinFt(e.target.value)}
            />
          </div>
        </div>
        <p className="text-muted-foreground text-sm" data-testid="use-roll-weight">
          {pounds > 0
            ? `Takes ${lb(pounds)} (${formatTons(pounds / LB_PER_TON)}) off the roll.`
            : "The weight it takes off the roll shows here."}
        </p>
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
        <Button type="submit" disabled={busy}>
          Use on job
        </Button>
      </DialogFooter>
    </form>
  );
}
