import { useAtomSet } from "@effect/atom-react";
import {
  type AccountingCalendar,
  type AccountingPeriod,
  type AccountingPeriodEvent,
  type AccountingYear,
  type AccountYearStructure,
  type IsoDate,
  type PlannedPeriod,
  periodName,
  periodSpan,
  planPeriods,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  CalendarPlusIcon,
  LockIcon,
  LockOpenIcon,
  PencilIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge as Badge, type Tone } from "@/components/app/page";
import { ConfirmDialog, useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { WhenOpen } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { ReasonDialog } from "@/components/reason-dialog";
import { Refusal } from "@/components/refusal";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatInteger, todayIso } from "@/lib/format";
import {
  accountingCalendarAtom,
  calendarKey,
  closeAccountingPeriodMutation,
  createAccountingYearMutation,
  createNextAccountingYearMutation,
  periodLabel,
  reopenAccountingPeriodMutation,
  updateAccountingYearMutation,
} from "@/rpc/finance";

export const Route = createFileRoute("/_staff/finance/calendar")({ component: CalendarPage });

const statusMeta: Record<AccountingPeriod["status"], { label: string; tone: Tone }> = {
  closed: { label: "Closed", tone: "neutral" },
  current: { label: "Current", tone: "info" },
  future: { label: "Future", tone: "warning" },
};

const periodColumns: ReadonlyArray<Column<AccountingPeriod>> = [
  {
    header: "Period",
    cell: (p) => (
      <>
        <span className="font-mono">{periodLabel(p.yearNo, p.periodNo)}</span>
        {p.weeks === null && <span className="text-muted-foreground ml-2">{periodName(p)}</span>}
      </>
    ),
  },
  { header: "From", cell: (p) => date(p.startsOn) },
  { header: "To", cell: (p) => date(p.endsOn) },
  { header: "Weeks", cell: (p) => (p.weeks === null ? "Month" : p.weeks), numeric: true },
  {
    header: "Status",
    cell: (p) => <Badge tone={statusMeta[p.status].tone}>{statusMeta[p.status].label}</Badge>,
  },
  { header: "Issued, not posted", cell: (p) => formatInteger(p.unposted), numeric: true },
  {
    header: "Supplier invoices, not posted",
    cell: (p) => formatInteger(p.supplierUnposted),
    numeric: true,
  },
  {
    header: "Closed",
    cell: (p) =>
      p.closedAt === null
        ? p.status === "closed"
          ? "When the calendar was made"
          : "—"
        : dateTime(p.closedAt),
  },
  { header: "Closed by", priority: 1, cell: (p) => p.closedBy || "—" },
];

function CalendarPage() {
  return (
    <Page
      title="Accounting periods"
      history="accounting"
      description="The account years and their periods. Invoices are issued into the current period; period end closes it, so its figures stay as they are, and moves on to the next."
    >
      <QueryView atom={accountingCalendarAtom}>
        {(calendar) => <CalendarView calendar={calendar} />}
      </QueryView>
    </Page>
  );
}

const eventColumns: ReadonlyArray<Column<AccountingPeriodEvent>> = [
  { header: "When", cell: (e) => dateTime(e.at) },
  {
    header: "Period",
    cell: (e) => <span className="font-mono">{periodLabel(e.yearNo, e.periodNo)}</span>,
  },
  {
    header: "What",
    cell: (e) =>
      e.kind === "closed" ? (
        <Badge tone="neutral">Closed</Badge>
      ) : (
        <Badge tone="info">Reopened</Badge>
      ),
  },
  { header: "By", cell: (e) => e.by ?? "—" },
  { header: "Why", cell: (e) => e.reason || "—", className: "w-full" },
];

type Editing =
  | { readonly mode: "create" }
  | { readonly mode: "edit"; readonly year: AccountingYear };

function CalendarView({ calendar }: { readonly calendar: AccountingCalendar }) {
  const { canCall } = useAccess();
  const [editing, setEditing] = useState<Editing | null>(null);
  // The period (and the one after it) as they were when Close was pressed: if a colleague
  // closes it meanwhile, confirming is refused instead of closing the next one too.
  const [closing, setClosing] = useState<AccountingCalendar | null>(null);
  // The period as it was when Reopen was pressed, for the same reason.
  const [reopening, setReopening] = useState<AccountingPeriod | null>(null);
  const reopen = useAtomSet(reopenAccountingPeriodMutation, { mode: "promiseExit" });
  // The year as it was named when the button was pressed: confirming can't make the one after it.
  const [adding, setAdding] = useState<NonNullable<AccountingCalendar["nextYear"]> | null>(null);
  const createNext = useAtomSet(createNextAccountingYearMutation, { mode: "promiseExit" });
  const current = calendar.current;
  const canChange = canCall("createAccountingYear");

  const nextYear = calendar.nextYear ?? null;
  const addNext = async (yearNo: number) => {
    const exit = await createNext({ payload: { yearNo }, reactivityKeys: [calendarKey] });
    if (Exit.isSuccess(exit)) toast.success(`Account year ${yearNo} created`);
    return exit;
  };

  return (
    <>
      <Section
        title="Current period"
        actions={
          <>
            {canChange && calendar.years.length === 0 && (
              <Button onClick={() => setEditing({ mode: "create" })}>
                <PlusIcon />
                Create the first year
              </Button>
            )}
            {canChange && nextYear !== null && (
              <Button variant="outline" onClick={() => setAdding(nextYear)}>
                <CalendarPlusIcon />
                Create next year ({nextYear.yearNo})
              </Button>
            )}
            {canCall("reopenAccountingPeriod") && calendar.lastClosed && (
              <Button variant="outline" onClick={() => setReopening(calendar.lastClosed)}>
                <LockOpenIcon />
                Reopen {periodName(calendar.lastClosed)}
              </Button>
            )}
            {canCall("closeAccountingPeriod") && current && (
              <Button onClick={() => setClosing(calendar)} disabled={calendar.next === null}>
                <LockIcon />
                Close {periodName(current)}
              </Button>
            )}
          </>
        }
      >
        {current ? (
          <div className="grid gap-1 text-sm" data-testid="current-period">
            <p className="text-base font-medium">
              Period{" "}
              <span className="font-mono">{periodLabel(current.yearNo, current.periodNo)}</span>,{" "}
              {periodName(current)}
              {current.weeks === null && `, ${date(current.startsOn)} to ${date(current.endsOn)}`}
            </p>
            <p className="text-muted-foreground">
              {calendar.next
                ? `Period end moves on to ${periodName(calendar.next)} (${periodLabel(calendar.next.yearNo, calendar.next.periodNo)}).`
                : "It is the last period in the calendar: create next year before closing it."}
            </p>
            {calendar.lastClosed && (
              <p className="text-muted-foreground">
                Everything before {date(current.startsOn)} is closed: no sale, credit, stock
                movement or supplier's bill can be put there, or changed there.
              </p>
            )}
            <MonthEndList calendar={calendar} period={current} />
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            No accounting calendar yet. Until there is one, invoices are issued without a period.
          </p>
        )}
      </Section>

      {[...calendar.years].reverse().map((year) => (
        <Section
          key={year.yearNo}
          title={`Account year ${year.yearNo}`}
          description={`${date(year.beginsOn)} to ${date(year.endsOn)} · ${
            year.structure === "months"
              ? "calendar months"
              : `${year.periods.reduce((sum, p) => sum + (p.weeks ?? 0), 0)} weeks`
          }${year.week1Year !== null && year.week1No !== null ? ` · week 1 is ${year.week1Year}/${year.week1No}` : ""}`}
          actions={
            canCall("updateAccountingYear") &&
            year.editable && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Edit year ${year.yearNo}`}
                onClick={() => setEditing({ mode: "edit", year })}
              >
                <PencilIcon />
                Edit
              </Button>
            )
          }
        >
          <DataTable
            rows={year.periods}
            columns={periodColumns}
            rowKey={(p) => `${p.yearNo}-${p.periodNo}`}
          />
        </Section>
      ))}

      {calendar.events.length > 0 && (
        <Section
          title="Closed and reopened"
          description="Each period end, and each time an Admin opened one again and why"
        >
          <DataTable
            rows={calendar.events}
            columns={eventColumns}
            rowKey={(e) => `${e.kind}-${e.yearNo}-${e.periodNo}-${e.at.getTime()}`}
          />
        </Section>
      )}

      {reopening && (
        <ReasonDialog
          title={`Reopen ${periodName(reopening)}?`}
          description={`It becomes the current period again, so sales, credits, stock movements and supplier's bills can be dated in it and its figures can change. ${
            current ? `${periodName(current)} waits until it is closed again. ` : ""
          }If accounting was given its figures already, tell them. Your name and the reason stay in the list below.`}
          label="Why it is opened again"
          placeholder="e.g. A November freight bill was keyed on the wrong job"
          missing="Say why the period is opened again."
          action="Reopen period"
          open
          onOpenChange={(open) => !open && setReopening(null)}
          onSave={async (reason) => {
            const exit = await reopen({
              payload: { yearNo: reopening.yearNo, periodNo: reopening.periodNo, reason },
              reactivityKeys: [calendarKey],
            });
            if (Exit.isFailure(exit)) return describeExit(exit) ?? "Could not reopen it";
            toast.success(`${periodName(reopening)} is open again`);
            return null;
          }}
        />
      )}
      {adding && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setAdding(null)}
          title={`Create account year ${adding.yearNo}?`}
          description={`It runs from ${date(adding.beginsOn)} to ${date(adding.endsOn)}, with periods shaped like the year before it. A year can't be deleted once it is made. Its dates can still be changed until one of its periods is closed.`}
          confirmLabel={`Create year ${adding.yearNo}`}
          destructive={false}
          onConfirm={() => addNext(adding.yearNo)}
        />
      )}
      <YearDialog editing={editing} onClose={() => setEditing(null)} />
      {closing?.current && (
        <ClosePeriodDialog
          period={closing.current}
          next={closing.next}
          pending={closing.pendingInCurrent}
          unposted={closing.unpostedInCurrent}
          supplierUnposted={closing.supplierUnpostedInCurrent}
          onClose={() => setClosing(null)}
        />
      )}
    </>
  );
}

/** What to finish before period end, each with where it is done. */
function MonthEndList({
  calendar,
  period,
}: {
  readonly calendar: AccountingCalendar;
  readonly period: AccountingPeriod;
}) {
  const { canCall } = useAccess();
  const link = "font-medium underline underline-offset-2";
  return (
    <div className="mt-3 grid gap-1.5" data-testid="month-end-list">
      <h3 className="font-medium">Before closing it</h3>
      <ul className="grid list-disc gap-1 pl-5">
        <li>
          <Link to="/invoices" search={{ view: "issue", to: period.endsOn }} className={link}>
            {counted(calendar.pendingInCurrent, "pending sales invoice")}
          </Link>{" "}
          dated up to {date(period.endsOn)}: issue {calendar.pendingInCurrent === 1 ? "it" : "them"}{" "}
          first, or {calendar.pendingInCurrent === 1 ? "it goes" : "they go"} into the next period.
        </li>
        <li>
          <Link to="/invoices" search={{ view: "post", to: period.endsOn }} className={link}>
            {counted(calendar.unpostedInCurrent, "issued invoice")}
          </Link>{" "}
          dated up to {date(period.endsOn)} not marked posted.
        </li>
        {canCall("listPurchaseInvoices") && (
          <li>
            <WhenOpen
              to="/supplier-invoices"
              otherwise={counted(calendar.supplierUnpostedInCurrent, "supplier invoice")}
            >
              <Link
                to="/supplier-invoices"
                search={{ status: "entered", to: period.endsOn }}
                className={link}
              >
                {counted(calendar.supplierUnpostedInCurrent, "supplier invoice")}
              </Link>
            </WhenOpen>{" "}
            dated up to {date(period.endsOn)} not marked posted.
          </li>
        )}
        {canCall("listUnallocatedReceipts") && (
          <li>
            <WhenOpen
              to="/reports/unallocated-purchase-receipts"
              otherwise="Goods received and not invoiced"
            >
              <Link
                to="/reports/unallocated-purchase-receipts"
                search={{ asOf: period.endsOn }}
                className={link}
              >
                Goods received and not invoiced
              </Link>
            </WhenOpen>{" "}
            at {date(period.endsOn)}, to accrue.
          </li>
        )}
      </ul>
    </div>
  );
}

const counted = (n: number, one: string) => `${formatInteger(n)} ${one}${n === 1 ? "" : "s"}`;

function ClosePeriodDialog({
  period,
  next,
  pending,
  unposted,
  supplierUnposted,
  onClose,
}: {
  readonly period: AccountingPeriod;
  readonly next: AccountingPeriod | null;
  readonly pending: number;
  readonly unposted: number;
  readonly supplierUnposted: number;
  readonly onClose: () => void;
}) {
  const close = useAtomSet(closeAccountingPeriodMutation, { mode: "promiseExit" });
  const name = periodName(period);
  const label = periodLabel(period.yearNo, period.periodNo);
  const nextName = next ? periodName(next) : "the next period";
  const early = period.endsOn > todayIso();
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Close ${name}?`}
      description={
        <>
          Its sales, tax and stock figures stay as they are now: nothing can be issued, credited,
          moved or changed in period {label} afterwards. A supplier's bill or credit for it that
          comes in later keeps its own date and counts in {nextName}. Only an Admin can open it
          again.
          {early && (
            <strong className="text-warning-ink mt-2 block font-medium" data-testid="early-warning">
              {name} runs until {date(period.endsOn)}. Closed now, what is invoiced and shipped in
              the days left of it goes into {nextName}.
            </strong>
          )}
          {pending > 0 && (
            <strong
              className="text-warning-ink mt-2 block font-medium"
              data-testid="pending-warning"
            >
              {counted(pending, "sales invoice")} dated up to {date(period.endsOn)}{" "}
              {pending === 1 ? "is" : "are"} still pending. Close now and{" "}
              {pending === 1 ? "it is dated in and goes" : "they are dated in and go"} into{" "}
              {nextName} when issued: to keep {pending === 1 ? "it" : "them"} in this one, cancel
              and issue {pending === 1 ? "it" : "them"} first.
            </strong>
          )}
          {unposted > 0 &&
            ` ${counted(unposted, "issued invoice")} dated in it or before ${unposted === 1 ? "is" : "are"} not posted yet; ${unposted === 1 ? "it keeps" : "they keep"} ${unposted === 1 ? "its" : "their"} period.`}
          {supplierUnposted > 0 &&
            ` ${counted(supplierUnposted, "supplier invoice")} dated in it or before ${supplierUnposted === 1 ? "is" : "are"} not posted yet.`}
        </>
      }
      confirmLabel="Close period"
      onConfirm={async () => {
        const exit = await close({
          payload: { yearNo: period.yearNo, periodNo: period.periodNo },
          reactivityKeys: [calendarKey],
        });
        if (Exit.isSuccess(exit)) toast.success(`${name} closed`);
        return exit;
      }}
    />
  );
}

/** What making the calendar closes, named before it is saved, and the word that agrees to it. */
function FirstPeriodNote({
  opens,
  closes,
  agreed,
  setAgreed,
}: {
  readonly opens: PlannedPeriod;
  readonly closes: ReadonlyArray<PlannedPeriod>;
  readonly agreed: string;
  readonly setAgreed: (typed: string) => void;
}) {
  if (closes.length === 0) {
    return (
      <p className="text-muted-foreground text-sm" data-testid="closes-nothing">
        No period is closed. Nothing dated before {date(opens.startsOn)} can be issued or changed
        once the calendar is made: close each month from here when it is finished.
      </p>
    );
  }
  return (
    <div
      role="alert"
      aria-label="Periods this closes"
      className="bg-warning-soft text-warning-ink grid gap-3 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex items-start gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="grid gap-1.5">
          <p className="font-medium">
            Saving this closes {closes.length === 1 ? "a period" : `${closes.length} periods`}:{" "}
            {closes.map(periodName).join(", ")}.
          </p>
          <p>
            No invoice, credit note, BOL, receipt or stock movement can be dated before{" "}
            {date(opens.startsOn)} afterwards, and none dated there can be amended or voided.
            Invoices still to issue for {closes.length === 1 ? "it" : "them"} take today's date, and
            a supplier's bill dated there counts from {date(opens.startsOn)}. To keep{" "}
            {closes.length === 1 ? "it" : "some of them"} open, choose an earlier first open period.
          </p>
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="year-agree">Type CLOSE to agree</Label>
        <Input
          reads="text"
          id="year-agree"
          autoComplete="off"
          className="bg-card max-w-40"
          value={agreed}
          onChange={(e) => setAgreed(e.target.value)}
        />
      </div>
    </div>
  );
}

const FOUR_FOUR_FIVE = "4,4,5,4,4,5,4,4,5,4,4,5";

function YearDialog({
  editing,
  onClose,
}: {
  readonly editing: Editing | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing?.mode === "edit"
              ? `Edit account year ${editing.year.yearNo}`
              : "New account year"}
          </DialogTitle>
          <DialogDescription>
            Up to 13 periods of whole weeks (4-4-5, or 13 of 4), or twelve calendar months.
          </DialogDescription>
        </DialogHeader>
        {editing && <YearForm editing={editing} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function YearForm({ editing, onDone }: { readonly editing: Editing; readonly onDone: () => void }) {
  const year = editing.mode === "edit" ? editing.year : null;
  const create = useAtomSet(createAccountingYearMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateAccountingYearMutation, { mode: "promiseExit" });
  // The April the account year today is in began in.
  const began = Number(todayIso().slice(0, 4)) - (todayIso().slice(5) < "04-01" ? 1 : 0);
  const [yearNo, setYearNo] = useState(
    String(year?.yearNo ?? (began % 100) * 100 + ((began + 1) % 100)),
  );
  const [structure, setStructure] = useState<AccountYearStructure>(year?.structure ?? "months");
  const [beginsOn, setBeginsOn] = useState<string>(year?.beginsOn ?? `${began}-04-01`);
  // The first year alone chooses it; every period is open unless the person closes some.
  const [firstOpen, setFirstOpen] = useState("1");
  const [agreed, setAgreed] = useState("");
  const [weeks, setWeeks] = useState(
    year && year.structure === "weeks"
      ? year.periods.map((p) => p.weeks).join(",")
      : FOUR_FOUR_FIVE,
  );
  const [week1Year, setWeek1Year] = useState(
    year?.week1Year === null || year === null ? "" : String(year.week1Year),
  );
  const [week1No, setWeek1No] = useState(
    year?.week1No === null || year === null ? "" : String(year.week1No),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = [yearNo, structure, beginsOn, weeks, week1Year, week1No, firstOpen].join("|");
  const [opened] = useState(typed);
  useDirtyDialog(typed !== opened);

  const periodWeeks = weeks
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const totalWeeks = periodWeeks.reduce((sum, w) => sum + w, 0);

  const planned = /^\d{4}-\d{2}-\d{2}$/.test(beginsOn)
    ? planPeriods(structure, beginsOn, structure === "weeks" ? periodWeeks : undefined)
    : [];
  const periods = editing.mode === "create" && typeof planned !== "string" ? planned : [];
  const opens = periods.find((p) => p.periodNo === Number(firstOpen)) ?? periods[0];
  const closes = opens === undefined ? [] : periods.filter((p) => p.periodNo < opens.periodNo);

  const submit = async () => {
    setError(null);
    const no = Number(yearNo);
    if (!Number.isInteger(no) || no < 1000 || no > 9999) {
      setError("The year number has four digits, e.g. 2627 for 2026-27.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(beginsOn)) {
      setError("Enter the day the year begins.");
      return;
    }
    if (
      structure === "weeks" &&
      (periodWeeks.length === 0 ||
        periodWeeks.length > 13 ||
        periodWeeks.some((w) => !Number.isInteger(w) || w < 1))
    ) {
      setError("Give 1 to 13 periods, each a whole number of weeks, separated by commas.");
      return;
    }
    const payload = {
      yearNo: no,
      structure,
      beginsOn: beginsOn as IsoDate,
      ...(structure === "weeks"
        ? {
            periodWeeks,
            ...(week1Year.trim() ? { week1Year: Number(week1Year) } : {}),
            ...(week1No.trim() ? { week1No: Number(week1No) } : {}),
          }
        : {}),
    };
    if (closes.length > 0 && agreed.trim().toUpperCase() !== "CLOSE") {
      setError(`Type CLOSE to agree to closing ${periodSpan(closes)}.`);
      return;
    }
    setBusy(true);
    const exit =
      editing.mode === "edit"
        ? await update({ payload, reactivityKeys: [calendarKey] })
        : await create({
            payload: {
              ...payload,
              ...(opens === undefined ? {} : { firstOpenPeriodNo: opens.periodNo }),
              closes: closes.length,
            },
            reactivityKeys: [calendarKey],
          });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Account year ${no} saved`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="year-no">Account year number</Label>
          <Input
            id="year-no"
            inputMode="numeric"
            value={yearNo}
            disabled={editing.mode === "edit"}
            onChange={(e) => setYearNo(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="year-structure">Periods</Label>
          <Select value={structure} onValueChange={(v) => setStructure(v as AccountYearStructure)}>
            <SelectTrigger id="year-structure" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="months">Calendar months</SelectItem>
              <SelectItem value="weeks">Weeks</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="year-begins">Begins</Label>
          <Input
            id="year-begins"
            type="date"
            value={beginsOn}
            onChange={(e) => setBeginsOn(e.target.value)}
          />
        </div>
        {opens !== undefined && (
          <div className="grid gap-2">
            <Label htmlFor="year-first-open">First open period</Label>
            <Select
              value={String(opens.periodNo)}
              onValueChange={(v) => {
                setFirstOpen(v);
                setAgreed("");
              }}
            >
              <SelectTrigger id="year-first-open" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={p.periodNo} value={String(p.periodNo)}>
                    {periodName(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {structure === "weeks" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-2 sm:col-span-3">
            <Label htmlFor="year-weeks">Weeks in each period</Label>
            <Input id="year-weeks" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
            <p className="text-muted-foreground text-xs">
              {periodWeeks.length} periods, {totalWeeks} weeks in the year.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="year-week1-year">Week 1: calendar year</Label>
            <Input
              id="year-week1-year"
              inputMode="numeric"
              value={week1Year}
              onChange={(e) => setWeek1Year(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="year-week1-no">Week 1: week number</Label>
            <Input
              id="year-week1-no"
              inputMode="numeric"
              value={week1No}
              onChange={(e) => setWeek1No(e.target.value)}
            />
          </div>
        </div>
      )}
      {opens !== undefined && (
        <FirstPeriodNote opens={opens} closes={closes} agreed={agreed} setAgreed={setAgreed} />
      )}
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {closes.length > 0
            ? `Save and close ${closes.length} period${closes.length === 1 ? "" : "s"}`
            : "Save year"}
        </Button>
      </DialogFooter>
    </form>
  );
}
