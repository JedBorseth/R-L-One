import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { WorkingWeek, WorkingWeekDay } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { useAppForm } from "@/components/form";
import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Badge } from "@/components/ui/badge";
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
import { qty } from "@/lib/format";
import { boardDecisionsKey } from "@/rpc/board-decisions";
import { purchasingKey } from "@/rpc/purchasing";
import {
  calendarKey,
  clearWorkingWeekDayMutation,
  planningSettingsAtom,
  planningSettingsKey,
  setWorkingWeekDayMutation,
  updatePlanningSettingsMutation,
  workingWeekQuery,
} from "@/rpc/setup";

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

const weekdayName = (weekday: number) => WEEKDAY_NAMES[weekday - 1] ?? `Day ${weekday}`;

/** One weekday as the table shows it: the hours that apply and where they come from. */
interface WeekRow {
  readonly weekday: number;
  readonly company: WorkingWeekDay;
  readonly override: WorkingWeekDay | null;
}

const rowsOf = (week: WorkingWeek, machineCode: string | undefined): ReadonlyArray<WeekRow> =>
  week.company.map((company) => ({
    weekday: company.weekday,
    company,
    override:
      machineCode === undefined
        ? null
        : (week.overrides.find(
            (o) => o.machineCode === machineCode && o.weekday === company.weekday,
          ) ?? null),
  }));

function DayKind({ day }: { readonly day: WorkingWeekDay }) {
  if (day.hours <= 0) return <span className="text-muted-foreground">Closed</span>;
  return day.catchUp ? <Badge variant="secondary">Catch-up</Badge> : <span>Normal</span>;
}

/**
 * The working week on the calendar page: the company's hours for each weekday, and with a
 * machine chosen, that machine's own hours where they differ. Catch-up days (Mondays) can be
 * planned onto by hand but suggested dates skip them.
 */
export function WorkingWeekSection({ machineCode }: { readonly machineCode: string | undefined }) {
  const [editing, setEditing] = useState<{ weekday: number; day: WorkingWeekDay } | null>(null);
  return (
    <Section
      title={machineCode ? `Working week: ${machineCode}` : "Working week"}
      description={
        machineCode
          ? `The company week, with ${machineCode}'s own hours where they differ. A dated day below overrides both.`
          : "Every machine works these hours unless it has its own. Catch-up days can be planned by hand; suggested dates skip them. Choose a machine to give it its own hours."
      }
    >
      <WorkingWeekDayDialog
        target={editing}
        machineCode={machineCode}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <QueryView atom={workingWeekQuery(machineCode)}>
        {(week) => (
          <WeekTable
            rows={rowsOf(week, machineCode)}
            machineCode={machineCode}
            onEdit={(weekday, day) => setEditing({ weekday, day })}
          />
        )}
      </QueryView>
    </Section>
  );
}

function WeekTable({
  rows,
  machineCode,
  onEdit,
}: {
  readonly rows: ReadonlyArray<WeekRow>;
  readonly machineCode: string | undefined;
  readonly onEdit: (weekday: number, day: WorkingWeekDay) => void;
}) {
  const access = useAccess();
  const canEdit = access.canCall("setWorkingWeekDay");
  const canClear = access.canCall("clearWorkingWeekDay");
  const columns: Array<Column<WeekRow>> = [
    { header: "Day", cell: (r) => weekdayName(r.weekday) },
    {
      header: "Hours",
      cell: (r) => {
        const day = r.override ?? r.company;
        return day.hours <= 0 ? "—" : qty(day.hours);
      },
      numeric: true,
    },
    { header: "Kind", cell: (r) => <DayKind day={r.override ?? r.company} /> },
  ];
  if (machineCode !== undefined) {
    columns.push({
      header: "From",
      cell: (r) =>
        r.override ? (
          <span className="font-medium">{machineCode}</span>
        ) : (
          <span className="text-muted-foreground">Company</span>
        ),
    });
  }
  if (canEdit)
    columns.push({
      header: "",
      cell: (r) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Change ${weekdayName(r.weekday)}`}
            onClick={() => onEdit(r.weekday, r.override ?? r.company)}
          >
            Change
          </Button>
          {machineCode !== undefined && r.override && canClear && (
            <ClearOverrideButton machineCode={machineCode} weekday={r.weekday} />
          )}
        </div>
      ),
    });
  const normal = rows.filter((r) => {
    const day = r.override ?? r.company;
    return day.hours > 0 && !day.catchUp;
  });
  const normalHours = normal.reduce((s, r) => s + (r.override ?? r.company).hours, 0);
  return (
    <div className="space-y-3">
      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.weekday}
        onRowClick={canEdit ? (r) => onEdit(r.weekday, r.override ?? r.company) : undefined}
      />
      <p className="text-muted-foreground text-xs" data-testid="working-week-total">
        {qty(normalHours)} normal hours a week over {normal.length} day
        {normal.length === 1 ? "" : "s"}.
      </p>
    </div>
  );
}

function ClearOverrideButton({
  machineCode,
  weekday,
}: {
  readonly machineCode: string;
  readonly weekday: number;
}) {
  const clear = useAtomSet(clearWorkingWeekDayMutation, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const exit = await clear({
          payload: { machineCode, weekday },
          reactivityKeys: [calendarKey],
        });
        setPending(false);
        if (Exit.isSuccess(exit)) {
          toast.success(`${machineCode} follows the company's ${weekdayName(weekday)} again`);
        } else {
          toast.error(describeExit(exit) ?? "Couldn't change the day.");
        }
      }}
    >
      Use company hours
    </Button>
  );
}

const WeekDayForm = Schema.Struct({
  hours: Schema.Number.annotate({ message: "Enter the hours (0 for closed)" }).check(
    Schema.isBetween({ minimum: 0, maximum: 24 }, { message: "Use 0 to 24 hours" }),
  ),
  catchUp: Schema.Boolean,
});

function WorkingWeekDayDialog({
  target,
  machineCode,
  onOpenChange,
}: {
  readonly target: { weekday: number; day: WorkingWeekDay } | null;
  readonly machineCode: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {target && (
          <WeekDayFormBody
            weekday={target.weekday}
            day={target.day}
            machineCode={machineCode}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function WeekDayFormBody({
  weekday,
  day,
  machineCode,
  onDone,
}: {
  readonly weekday: number;
  readonly day: WorkingWeekDay;
  readonly machineCode: string | undefined;
  readonly onDone: () => void;
}) {
  const setDay = useAtomSet(setWorkingWeekDayMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { hours: day.hours as number | undefined, catchUp: day.catchUp },
    validators: { onChange: Schema.toStandardSchemaV1(WeekDayForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const hours = value.hours ?? 0;
      const exit = await setDay({
        payload: {
          ...(machineCode ? { machineCode } : {}),
          weekday,
          hours,
          catchUp: hours > 0 && value.catchUp,
        },
        reactivityKeys: [calendarKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`${weekdayName(weekday)} saved for ${machineCode ?? "the company"}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>
          {weekdayName(weekday)}s{machineCode ? ` on ${machineCode}` : ""}
        </DialogTitle>
        <DialogDescription>
          {machineCode
            ? `${machineCode}'s own hours every ${weekdayName(weekday)}, instead of the company's.`
            : `The company's hours every ${weekdayName(weekday)}. Machines with their own hours keep them.`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <form.AppField name="hours">
          {(f) => (
            <f.NumberField
              label="Hours"
              min={0}
              max={24}
              step="any"
              description="Working hours less breaks; 0 closes the day."
            />
          )}
        </form.AppField>
        <form.AppField name="catchUp">
          {(f) => (
            <f.CheckboxField
              label="Catch-up day"
              description="Plannable by hand, but not counted when RL One suggests dates."
            />
          )}
        </form.AppField>
        {serverError && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </div>
        )}
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save {weekdayName(weekday)}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** The planning buffer: working days between a suggested plan's finish and the due date. */
export function PlanningBufferSection() {
  const result = useAtomValue(planningSettingsAtom);
  const current = AsyncResult.isSuccess(result) ? result.value.bufferDays : null;
  const canSave = useAccess().canCall("updatePlanningSettings");
  return (
    <Section
      title="Suggested dates"
      description="When RL One suggests plan dates, it works back from each job's due date through its operations, finishing this many working days early."
    >
      {current === null ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <BufferForm key={current} current={current} canSave={canSave} />
      )}
    </Section>
  );
}

function BufferForm({ current, canSave }: { readonly current: number; readonly canSave: boolean }) {
  const update = useAtomSet(updatePlanningSettingsMutation, { mode: "promiseExit" });
  const [value, setValue] = useState(String(current));
  const [pending, setPending] = useState(false);
  const parsed = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= 30;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setPending(true);
        const exit = await update({
          payload: { bufferDays: parsed },
          reactivityKeys: [planningSettingsKey],
        });
        setPending(false);
        if (Exit.isSuccess(exit)) toast.success("Planning buffer saved");
        else toast.error(describeExit(exit) ?? "Couldn't save the buffer.");
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="planning-buffer">Buffer (working days before due)</Label>
        <Input
          id="planning-buffer"
          type="number"
          min={0}
          max={30}
          step={1}
          className="w-32"
          value={value}
          readOnly={!canSave}
          aria-invalid={!valid}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      {canSave && (
        <Button type="submit" variant="outline" disabled={!valid || pending || parsed === current}>
          Save buffer
        </Button>
      )}
    </form>
  );
}

/**
 * The board lead days: for a job with nothing planned and no board date on its order, Board to
 * order and Board decisions estimate "Board needed by" as this many of the plant's working days
 * before the customer's due date.
 */
export function BoardLeadSection() {
  const result = useAtomValue(planningSettingsAtom);
  const current = AsyncResult.isSuccess(result) ? result.value.boardLeadDays : null;
  const canSave = useAccess().canCall("updatePlanningSettings");
  return (
    <Section
      title="Board needed by"
      description="When a job has nothing planned yet and its order gave no board date, Board to order and Board decisions estimate when its board is needed: this many working days before the customer's due date. Catch-up days and days the plant is closed don't count."
    >
      {current === null ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <BoardLeadForm key={current} current={current} canSave={canSave} />
      )}
    </Section>
  );
}

function BoardLeadForm({
  current,
  canSave,
}: {
  readonly current: number;
  readonly canSave: boolean;
}) {
  const update = useAtomSet(updatePlanningSettingsMutation, { mode: "promiseExit" });
  const [value, setValue] = useState(String(current));
  const [pending, setPending] = useState(false);
  const parsed = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= 30;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setPending(true);
        const exit = await update({
          payload: { boardLeadDays: parsed },
          reactivityKeys: [planningSettingsKey, purchasingKey, boardDecisionsKey],
        });
        setPending(false);
        if (Exit.isSuccess(exit)) toast.success("Board lead days saved");
        else toast.error(describeExit(exit) ?? "Couldn't save the board lead days.");
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="board-lead-days">Board lead (working days before customer due)</Label>
        <Input
          id="board-lead-days"
          type="number"
          min={0}
          max={30}
          step={1}
          className="w-32"
          value={value}
          readOnly={!canSave}
          aria-invalid={!valid}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      {canSave && (
        <Button type="submit" variant="outline" disabled={!valid || pending || parsed === current}>
          Save board lead
        </Button>
      )}
    </form>
  );
}
