import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { WorkingWeek, WorkingWeekDay } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { qty } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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
import { dayHours } from "./calendar-parts";
import { FormFrame, NumberBox, TickBox } from "./form-parts";
import { buttonsColumn, LabelledInput } from "./setup-parts";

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

interface WeekRow {
  readonly weekday: number;
  readonly day: WorkingWeekDay;
  readonly own: boolean;
}

const rowsOf = (week: WorkingWeek, machineCode: string | undefined): ReadonlyArray<WeekRow> =>
  week.company.map((company) => {
    const own =
      machineCode !== undefined &&
      week.overrides.find((o) => o.machineCode === machineCode && o.weekday === company.weekday);
    return { weekday: company.weekday, day: own || company, own: Boolean(own) };
  });

function DayKind({ day }: { readonly day: WorkingWeekDay }) {
  if (day.hours <= 0) return <span className="text-muted-foreground">Closed</span>;
  return day.catchUp ? <Badge variant="secondary">Catch-up</Badge> : <span>Normal</span>;
}

/**
 * The company's hours for each weekday, and a chosen machine's own. Catch-up days can be planned
 * onto by hand, but suggested dates skip them.
 */
export function WorkingWeekSection({ machineCode }: { readonly machineCode: string | undefined }) {
  const [editing, setEditing] = useState<WeekRow | null>(null);
  const close = () => setEditing(null);
  return (
    <Section
      title={machineCode ? `Working week: ${machineCode}` : "Working week"}
      description={
        machineCode
          ? `The company week, with ${machineCode}'s own hours where they differ. A dated day below overrides both.`
          : "Every machine works these hours unless it has its own. Catch-up days can be planned by hand; suggested dates skip them. Choose a machine to give it its own hours."
      }
    >
      <DialogFor on={editing} onClose={close} className="gap-0 p-0 sm:max-w-md">
        {({ weekday, day }) => (
          <WeekDayForm weekday={weekday} day={day} machineCode={machineCode} onDone={close} />
        )}
      </DialogFor>
      <QueryView atom={workingWeekQuery(machineCode)}>
        {(week) => (
          <WeekTable
            rows={rowsOf(week, machineCode)}
            machineCode={machineCode}
            onEdit={setEditing}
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
  readonly onEdit: (row: WeekRow) => void;
}) {
  const access = useAccess();
  const canEdit = access.canCall("setWorkingWeekDay");
  const canClear = access.canCall("clearWorkingWeekDay");
  const columns: ReadonlyArray<Column<WeekRow>> = [
    { header: "Day", cell: (r) => weekdayName(r.weekday) },
    {
      header: "Hours",
      cell: ({ day }) => (day.hours <= 0 ? "—" : qty(day.hours)),
      numeric: true,
    },
    { header: "Kind", cell: (r) => <DayKind day={r.day} /> },
    ...(machineCode === undefined
      ? []
      : [
          {
            header: "From",
            cell: (r: WeekRow) =>
              r.own ? (
                <span className="font-medium">{machineCode}</span>
              ) : (
                <span className="text-muted-foreground">Company</span>
              ),
          },
        ]),
    ...buttonsColumn<WeekRow>(canEdit, (r) => (
      <>
        <Button
          variant="outline"
          size="sm"
          aria-label={`Change ${weekdayName(r.weekday)}`}
          onClick={() => onEdit(r)}
        >
          Change
        </Button>
        {machineCode !== undefined && r.own && canClear && (
          <ClearOverrideButton machineCode={machineCode} weekday={r.weekday} />
        )}
      </>
    )),
  ];
  const normal = rows.filter(({ day }) => day.hours > 0 && !day.catchUp);
  const normalHours = normal.reduce((sum, r) => sum + r.day.hours, 0);
  return (
    <div className="space-y-3">
      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.weekday}
        onRowClick={canEdit ? onEdit : undefined}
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

const DayHours = Schema.Struct({ hours: dayHours, catchUp: Schema.Boolean });

function WeekDayForm({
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
  const save = useSave(setWorkingWeekDayMutation, [calendarKey]);
  const form = useAppForm({
    defaultValues: { hours: day.hours as number | undefined, catchUp: day.catchUp },
    validators: { onChange: Schema.toStandardSchemaV1(DayHours) },
    onSubmit: async ({ value }) => {
      const hours = value.hours ?? 0;
      const done = await save.run({
        ...(machineCode ? { machineCode } : {}),
        weekday,
        hours,
        catchUp: hours > 0 && value.catchUp,
      });
      if (!done) return;
      toast.success(`${weekdayName(weekday)} saved for ${machineCode ?? "the company"}`);
      onDone();
    },
  });
  return (
    <FormFrame
      noValidate
      framed
      form={form}
      head={
        <DialogHead
          framed
          title={`${weekdayName(weekday)}s${machineCode ? ` on ${machineCode}` : ""}`}
        >
          {machineCode
            ? `${machineCode}'s own hours every ${weekdayName(weekday)}, instead of the company's.`
            : `The company's hours every ${weekdayName(weekday)}. Machines with their own hours keep them.`}
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save={<>Save {weekdayName(weekday)}</>}
    >
      <NumberBox
        of={form}
        name="hours"
        label="Hours"
        min={0}
        max={24}
        step="any"
        description="Working hours less breaks; 0 closes the day."
      />
      <TickBox
        of={form}
        name="catchUp"
        label="Catch-up day"
        description="Plannable by hand, but not counted when RL One suggests dates."
      />
    </FormFrame>
  );
}

/** The planning buffer: working days between a suggested plan's finish and the due date. */
export const PlanningBufferSection = () => (
  <PlanningDays
    field="bufferDays"
    title="Suggested dates"
    description="When RL One suggests plan dates, it works back from each job's due date through its operations, finishing this many working days early."
    id="planning-buffer"
    label="Buffer (working days before due)"
    save="Save buffer"
    saved="Planning buffer saved"
    failed="Couldn't save the buffer."
    refetch={[planningSettingsKey]}
  />
);

/**
 * Jobs with nothing planned and no board date on their order need their board this many working
 * days before the due date.
 */
export const BoardLeadSection = () => (
  <PlanningDays
    field="boardLeadDays"
    title="Board needed by"
    description="When a job has nothing planned yet and its order gave no board date, Board to order and Board decisions estimate when its board is needed: this many working days before the customer's due date. Catch-up days and days the plant is closed don't count."
    id="board-lead-days"
    label="Board lead (working days before customer due)"
    save="Save board lead"
    saved="Board lead days saved"
    failed="Couldn't save the board lead days."
    refetch={[planningSettingsKey, purchasingKey, boardDecisionsKey]}
  />
);

interface PlanningDaysProps {
  readonly field: "bufferDays" | "boardLeadDays";
  readonly id: string;
  readonly label: string;
  readonly save: string;
  readonly saved: string;
  readonly failed: string;
  readonly refetch: ReadonlyArray<string>;
}

function PlanningDays({
  title,
  description,
  ...setting
}: PlanningDaysProps & { readonly title: string; readonly description: string }) {
  const result = useAtomValue(planningSettingsAtom);
  const current = AsyncResult.isSuccess(result) ? result.value[setting.field] : null;
  return (
    <Section title={title} description={description}>
      {current === null ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <PlanningDaysForm key={current} current={current} {...setting} />
      )}
    </Section>
  );
}

function PlanningDaysForm({
  current,
  field,
  id,
  label,
  save,
  saved,
  failed,
  refetch,
}: PlanningDaysProps & { readonly current: number }) {
  const update = useAtomSet(updatePlanningSettingsMutation, { mode: "promiseExit" });
  const canSave = useAccess().canCall("updatePlanningSettings");
  const [value, setValue] = useState(String(current));
  const [pending, setPending] = useState(false);
  const days = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(days) && days >= 0 && days <= 30;
  const submit = async () => {
    if (!valid) return;
    setPending(true);
    const exit = await update({ payload: { [field]: days }, reactivityKeys: refetch });
    setPending(false);
    if (Exit.isSuccess(exit)) toast.success(saved);
    else toast.error(describeExit(exit) ?? failed);
  };
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={submits(submit)}>
      <LabelledInput
        tight
        id={id}
        label={label}
        type="number"
        min={0}
        max={30}
        step={1}
        inputClass="w-32"
        value={value}
        readOnly={!canSave}
        aria-invalid={!valid}
        onValue={setValue}
      />
      {canSave && (
        <Button type="submit" variant="outline" disabled={!valid || pending || days === current}>
          {save}
        </Button>
      )}
    </form>
  );
}
