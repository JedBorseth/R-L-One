import {
  LB_PER_TON,
  linFtToLbs,
  type RollJobDemand,
  type RollOnHand,
  type RollWidthStock,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SettingsIcon, TruckIcon } from "lucide-react";
import { Fragment, useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { JobLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import {
  column,
  figures,
  LabelledInput,
  lastColumn,
  mono,
  oneLine,
} from "@/components/setup/setup-parts";
import { formatLinFt, formatRollWidth, formatTons } from "@/components/stock/roll-figures";
import { some, wide } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, formatInteger, formatPercent, text } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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
  column("Grade", (w) => w.grade, mono),
  figures("Width", (w) => w.widthIn, formatRollWidth),
  figures("Rolls", (w) => w.rolls, formatInteger),
  figures("Tons", (w) => w.tons, formatTons),
  figures("Pounds", (w) => w.lbs, lb, { priority: "phone" }),
  figures("Linear ft", (w) => w.linFt, formatLinFt),
  figures("Square ft", (w) => w.sqFt, sqFt, { priority: "phone" }),
  figures(
    "On order",
    (w) => w.onOrderLbs,
    some((lbs) => formatTons(lbs / LB_PER_TON)),
    {
      csv: (w) => w.onOrderLbs / LB_PER_TON,
    },
  ),
  figures("Held for jobs", (w) => w.heldLinFt, some(formatLinFt), { priority: "phone" }),
  figures("Job demand", (w) => w.demandLinFt, some(formatLinFt)),
  column(
    "Min (rolls)",
    (w) => (w.rollLbs === null ? null : w.minRolls),
    (rolls) => (rolls === null ? "Not set up" : formatInteger(rolls)),
    { numeric: true, priority: "phone" },
  ),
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
  column(
    "Job",
    (d) => d.woNo,
    (woNo) => <JobLink woNo={woNo} />,
  ),
  column("Customer", (d) => d.customerName, oneLine, { priority: 2 }),
  wide("Item", (d) => d.description || d.partNo, { priority: 3 }),
  column("Due", (d) => d.dueOn, date),
  column("Grade", (d) => d.grade, mono),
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
  figures("Sheets", (d) => d.sheets, formatInteger),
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
  figures("Linear ft", (d) => d.linFt, formatLinFt),
  figures("Waste", (d) => d.wastePct, formatPercent, { priority: 3 }),
  column(
    "Roll planned",
    (d) => d.plannedRolls.join(", "),
    (rolls) =>
      rolls ? <OneLine>{rolls}</OneLine> : <span className="text-muted-foreground">Not yet</span>,
    { priority: 1 },
  ),
  figures("Still to use", (d) => (d.problem !== null ? null : d.remainingLinFt), formatLinFt),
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
    column("Grade", (r) => r.grade, mono, { priority: 2 }),
    figures("Width", (r) => r.widthIn, formatRollWidth),
    figures("Tons", (r) => r.tons, formatTons),
    figures("Pounds", (r) => r.lbs, lb, { priority: 3 }),
    figures("Linear ft", (r) => r.linFt, formatLinFt),
    figures("Held", (r) => r.heldLinFt, some(formatLinFt), { priority: "phone" }),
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
    figures("Square ft", (r) => r.sqFt, sqFt, { priority: 3 }),
    column("Location", (r) => r.locationCode, text, { priority: 2 }),
    column("Received", (r) => r.receivedOn, date, { priority: 3 }),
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
    column(
      "Job",
      (r) => r.worksOrderNo,
      (woNo) => (woNo === null ? "Free" : <JobLink woNo={woNo} />),
      { priority: 3 },
    ),
    ...lastColumn<RollOnHand>(
      canIssue,
      (r) => (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Use roll ${r.palletId} on a job`}
          onClick={() => setUsing(r)}
        >
          Use on job
        </Button>
      ),
      { keep: true },
    ),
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
      <DialogFor on={using} onClose={() => setUsing(null)} className="gap-0 p-0 sm:max-w-md">
        {(roll) => <UseRollForm roll={roll} onDone={() => setUsing(null)} />}
      </DialogFor>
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
  const sum = (of: (width: RollWidthStock) => number) => widths.reduce((s, w) => s + of(w), 0);
  const rolls = sum((w) => w.rolls);
  return (
    <p className="text-muted-foreground px-1 pt-3 text-sm tabular" data-testid="roll-totals">
      In all: {formatInteger(rolls)} {rolls === 1 ? "roll" : "rolls"},{" "}
      {formatTons(sum((w) => w.tons))}, {formatLinFt(sum((w) => w.linFt))},{" "}
      {sqFt(sum((w) => w.sqFt))}.
    </p>
  );
}

/** Uses linear feet of one roll on a job: its weight comes off the roll and is costed to the job. */
function UseRollForm({ roll, onDone }: { readonly roll: RollOnHand; readonly onDone: () => void }) {
  const id = useId();
  const issue = useSave(issueMaterialAtom, [...rollStockKeys, productionKey]);
  const [woNo, setWoNo] = useState(roll.worksOrderNo === null ? "" : String(roll.worksOrderNo));
  const [linFt, setLinFt] = useState("");
  const feet = Number(linFt.replace(/,/g, ""));
  const pounds =
    Number.isFinite(feet) && feet > 0 ? linFtToLbs(feet, roll.widthIn, roll.lbPerMsf) : 0;

  const save = async () => {
    const job = Number(woNo);
    if (!Number.isInteger(job) || job <= 0) return issue.refuse("Enter the job number");
    if (!(pounds > 0)) return issue.refuse("Enter the linear feet used");
    if (pounds > roll.lbs + 0.5) {
      return issue.refuse(`The roll has ${formatLinFt(roll.linFt)} left`);
    }
    const saved = await issue.run({
      woNo: job,
      palletId: roll.palletId,
      quantity: Math.min(Math.round(pounds * 100) / 100, roll.lbs),
      notes: `${formatLinFt(feet)} off ${roll.grade} ${formatRollWidth(roll.widthIn)} roll`,
    });
    if (!saved) return;
    toast.success(`${formatLinFt(feet)} used on job ${job}`);
    onDone();
  };

  return (
    <form noValidate onSubmit={submits(save)}>
      <DialogHead framed title="Use roll on a job">
        {roll.grade} {formatRollWidth(roll.widthIn)} roll #{roll.palletId}:{" "}
        {formatLinFt(roll.linFt)} left ({formatTons(roll.tons)}).
      </DialogHead>
      <div className="grid gap-4 px-6 py-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <LabelledInput
            tight
            id={`${id}-job`}
            label="Job"
            reads="text"
            value={woNo}
            inputMode="numeric"
            autoComplete="off"
            onValue={setWoNo}
          />
          <LabelledInput
            tight
            id={`${id}-ft`}
            label="Linear feet used"
            value={linFt}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            onValue={setLinFt}
          />
        </div>
        <p className="text-muted-foreground text-sm" data-testid="use-roll-weight">
          {pounds > 0
            ? `Takes ${lb(pounds)} (${formatTons(pounds / LB_PER_TON)}) off the roll.`
            : "The weight it takes off the roll shows here."}
        </p>
        <Refusal message={issue.error} />
      </div>
      <DialogButtons framed onCancel={onDone} save="Use on job" disabled={issue.busy} />
    </form>
  );
}
