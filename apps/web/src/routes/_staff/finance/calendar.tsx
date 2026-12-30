import { useAtomSet } from "@effect/atom-react";
import type {
  AccountingCalendar,
  AccountingPeriod,
  AccountingYear,
  AccountYearStructure,
  IsoDate,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CalendarPlusIcon, LockIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge as Badge, type Tone } from "@/components/app/page";
import { ConfirmDialog, useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FormAlert } from "@/components/stock/form-alert";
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
    cell: (p) => <span className="font-mono">{periodLabel(p.yearNo, p.periodNo)}</span>,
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
          ? "Before the calendar"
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
      description="The account years and their periods. Invoices are issued into the current period; period end closes it and moves on to the next."
    >
      <QueryView atom={accountingCalendarAtom}>
        {(calendar) => <CalendarView calendar={calendar} />}
      </QueryView>
    </Page>
  );
}

type Closing = Pick<
  AccountingCalendar,
  "current" | "next" | "pendingInCurrent" | "supplierUnpostedInCurrent"
>;

type Editing =
  | { readonly mode: "create" }
  | { readonly mode: "edit"; readonly year: AccountingYear };

function CalendarView({ calendar }: { readonly calendar: AccountingCalendar }) {
  const { canCall } = useAccess();
  const [editing, setEditing] = useState<Editing | null>(null);
  // The period (and the one after it) as they were when Close was pressed: if a colleague
  // closes it meanwhile, confirming is refused instead of closing the next one too.
  const [closing, setClosing] = useState<Closing | null>(null);
  const [adding, setAdding] = useState(false);
  const createNext = useAtomSet(createNextAccountingYearMutation, { mode: "promiseExit" });
  const current = calendar.current;
  const canChange = canCall("createAccountingYear");

  const addNext = async () => {
    if (calendar.nextYearNo === null) return;
    setAdding(true);
    // Names the year on the button, so a second click can't make the one after it.
    const exit = await createNext({
      payload: { yearNo: calendar.nextYearNo },
      reactivityKeys: [calendarKey],
    });
    setAdding(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Account year ${exit.value.years.at(-1)?.yearNo} created`);
    } else {
      toast.error(describeExit(exit));
    }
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
            {canChange && calendar.nextYearNo !== null && (
              <Button variant="outline" onClick={addNext} disabled={adding}>
                <CalendarPlusIcon />
                Create next year ({calendar.nextYearNo})
              </Button>
            )}
            {canCall("closeAccountingPeriod") && current && (
              <Button onClick={() => setClosing(calendar)} disabled={calendar.next === null}>
                <LockIcon />
                Close period {periodLabel(current.yearNo, current.periodNo)}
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
              {date(current.startsOn)} to {date(current.endsOn)}
            </p>
            <p className="text-muted-foreground">
              {calendar.next
                ? `Period end moves on to ${periodLabel(calendar.next.yearNo, calendar.next.periodNo)}.`
                : "It is the last period in the calendar: create next year before closing it."}
            </p>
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

      <YearDialog editing={editing} onClose={() => setEditing(null)} />
      {closing?.current && (
        <ClosePeriodDialog
          period={closing.current}
          next={closing.next}
          pending={closing.pendingInCurrent}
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
          <Link to="/invoices" search={{ view: "issue" }} className={link}>
            {counted(calendar.pendingInCurrent, "pending sales invoice")}
          </Link>{" "}
          dated up to {date(period.endsOn)}: issue {calendar.pendingInCurrent === 1 ? "it" : "them"}{" "}
          first, or {calendar.pendingInCurrent === 1 ? "it goes" : "they go"} into the next period.
        </li>
        <li>
          <Link to="/invoices" search={{ view: "post" }} className={link}>
            {counted(period.unposted, "issued invoice")}
          </Link>{" "}
          in the period not marked posted.
        </li>
        {canCall("listPurchaseInvoices") && (
          <li>
            <Link
              to="/supplier-invoices"
              search={{ status: "entered", to: period.endsOn }}
              className={link}
            >
              {counted(calendar.supplierUnpostedInCurrent, "supplier invoice")}
            </Link>{" "}
            dated up to {date(period.endsOn)} not marked posted.
          </li>
        )}
        {canCall("listUnallocatedReceipts") && (
          <li>
            <Link
              to="/reports/unallocated-purchase-receipts"
              search={{ asOf: period.endsOn }}
              className={link}
            >
              Goods received and not invoiced
            </Link>{" "}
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
  supplierUnposted,
  onClose,
}: {
  readonly period: AccountingPeriod;
  readonly next: AccountingPeriod | null;
  readonly pending: number;
  readonly supplierUnposted: number;
  readonly onClose: () => void;
}) {
  const close = useAtomSet(closeAccountingPeriodMutation, { mode: "promiseExit" });
  const label = periodLabel(period.yearNo, period.periodNo);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Close period ${label}?`}
      description={
        <>
          Are you sure you wish to close the current period? Invoices issued from now on go into{" "}
          {next ? periodLabel(next.yearNo, next.periodNo) : "the next period"}. This cannot be
          undone.
          {pending > 0 && (
            <strong
              className="text-warning-ink mt-2 block font-medium"
              data-testid="pending-warning"
            >
              {counted(pending, "sales invoice")} dated up to {date(period.endsOn)}{" "}
              {pending === 1 ? "is" : "are"} still pending. Close now and{" "}
              {pending === 1 ? "it goes" : "they go"} into{" "}
              {next ? periodLabel(next.yearNo, next.periodNo) : "the next period"} when issued: to
              keep {pending === 1 ? "it" : "them"} in this one, cancel and issue{" "}
              {pending === 1 ? "it" : "them"} first.
            </strong>
          )}
          {period.unposted > 0 &&
            ` ${formatInteger(period.unposted)} invoices issued in it are not posted yet; they keep this period.`}
          {supplierUnposted > 0 &&
            ` ${counted(supplierUnposted, "supplier invoice")} dated in it or before ${supplierUnposted === 1 ? "is" : "are"} not posted yet.`}
          {period.endsOn > todayIso() && ` The period runs until ${date(period.endsOn)}.`}
        </>
      }
      confirmLabel="Close period"
      onConfirm={async () => {
        const exit = await close({
          payload: { yearNo: period.yearNo, periodNo: period.periodNo },
          reactivityKeys: [calendarKey],
        });
        if (Exit.isSuccess(exit)) toast.success(`Period ${label} closed`);
        return exit;
      }}
    />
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
  const thisYear = Number(todayIso().slice(2, 4));
  const [yearNo, setYearNo] = useState(String(year?.yearNo ?? thisYear * 100 + thisYear + 1));
  const [structure, setStructure] = useState<AccountYearStructure>(year?.structure ?? "months");
  const [beginsOn, setBeginsOn] = useState<string>(
    year?.beginsOn ?? `${todayIso().slice(0, 4)}-04-01`,
  );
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
  const typed = [yearNo, structure, beginsOn, weeks, week1Year, week1No].join("|");
  const [opened] = useState(typed);
  useDirtyDialog(typed !== opened);

  const periodWeeks = weeks
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const totalWeeks = periodWeeks.reduce((sum, w) => sum + w, 0);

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
    setBusy(true);
    const exit =
      editing.mode === "edit"
        ? await update({ payload, reactivityKeys: [calendarKey] })
        : await create({ payload, reactivityKeys: [calendarKey] });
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
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save year
        </Button>
      </DialogFooter>
    </form>
  );
}
