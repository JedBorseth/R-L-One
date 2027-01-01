import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  CompleteCrmTaskInput,
  CreateCrmTaskInput,
  type CrmTask,
  type CustomerCode,
  type ReferenceCode,
  STAFF_EMAIL_DOMAIN,
  UpdateCrmTaskInput,
} from "@rl-one/domain";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import type * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CheckIcon, EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm";
import { describeCustomerError, failureOf } from "@/components/customers/customer-meta";
import { useAppForm } from "@/components/form";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { useSharedForm } from "@/components/shared-edit";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import {
  completeCrmTaskMutation,
  createCrmTaskMutation,
  crmTasksKey,
  crmTaskTypesAtom,
  customerKeys,
  customerSpecsAtom,
  deleteCrmTaskMutation,
  updateCrmTaskMutation,
} from "@/rpc/customers";
import { lostReasonsAtom } from "@/rpc/quote-workflow";
import { quoteKeys } from "@/rpc/quotes";
import { specsKey } from "@/rpc/specs";

/* -------------------------------------------------------------------------------------------- */
/* Shared                                                                                       */
/* -------------------------------------------------------------------------------------------- */

/** New tasks and follow-ups fall due this many days ahead unless changed. */
export const DEFAULT_TASK_DAYS = 5;

const NO_SPEC = "__none";
const NO_RATING = "__none";

/** Chance of winning a spec task, in percent. */
const RATINGS = [0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100];

const ratingOptions = [
  { value: NO_RATING, label: "Not rated" },
  ...RATINGS.map((r) => ({ value: String(r), label: `${r}%` })),
];

const staffEmailPattern = new RegExp(
  `^$|^[a-z0-9._%+'-]+@${STAFF_EMAIL_DOMAIN.replace(".", "\\.")}$`,
);
const staffEmailMessage = `Enter an @${STAFF_EMAIL_DOMAIN} email, or leave it blank`;
const AssigneeField = Schema.String.check(
  Schema.isPattern(staffEmailPattern, { message: staffEmailMessage }),
);
const isAssignee = (value: string) => staffEmailPattern.test(value.trim());
const IsoDateField = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter a date" }),
);

/** Task type codes as select options, keeping a retired code a task still uses. */
const typeOptions = (types: ReadonlyArray<ReferenceCode>, current?: string) => [
  ...types.map((t) => ({
    value: t.code,
    label: t.description ? `${t.description} (${t.code})` : t.code,
  })),
  ...(current && !types.some((t) => t.code === current)
    ? [{ value: current, label: current }]
    : []),
];

const useTaskTypes = () => AsyncResult.getOrElse(useAtomValue(crmTaskTypesAtom), () => []);

/** The signed-in member of staff's email: who new tasks go to unless changed. */
const useMyEmail = () => useRouteContext({ from: "/_staff" }).user.email.toLowerCase();

const refreshKeys = (customerCode: string) => [crmTasksKey, customerKeys(customerCode).tasks];

/* -------------------------------------------------------------------------------------------- */
/* Follow-up                                                                                    */
/* -------------------------------------------------------------------------------------------- */

/** The next task to raise, as the follow-up fields draft it. */
export interface FollowUpDraft {
  readonly enabled: boolean;
  readonly taskTypeCode: string;
  readonly dueOn: string;
  readonly assignedTo: string;
  readonly notes: string;
}

export const emptyFollowUp = (patch: Partial<FollowUpDraft> = {}): FollowUpDraft => ({
  enabled: false,
  taskTypeCode: "",
  dueOn: addDays(todayIso(), DEFAULT_TASK_DAYS),
  assignedTo: "",
  notes: "",
  ...patch,
});

/** Why the follow-up can't be raised as drafted, or null. */
export const followUpProblem = (f: FollowUpDraft): string | null => {
  if (!f.enabled) return null;
  if (!f.taskTypeCode) return "Choose a type for the follow-up task";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.dueOn)) return "Enter a due date for the follow-up task";
  if (!isAssignee(f.assignedTo)) return staffEmailMessage;
  return null;
};

/**
 * The `followUp` payload for a drafted follow-up (decoded by the caller's input schema). With no
 * notes of its own it takes `said`, what the call or the last task came to, so whoever picks it
 * up knows what it is about.
 */
export const followUpPayload = (f: FollowUpDraft, said: string) =>
  f.enabled
    ? {
        followUp: {
          taskTypeCode: f.taskTypeCode,
          dueOn: f.dueOn,
          assignedTo: f.assignedTo.trim() || null,
          notes: f.notes.trim() || said.trim(),
        },
      }
    : {};

/** "Raise a follow-up task" and, once ticked, its type, due date, assignee and notes. */
export function FollowUpFields({
  value,
  onChange,
  label = "Raise a follow-up task",
}: {
  readonly value: FollowUpDraft;
  readonly onChange: (value: FollowUpDraft) => void;
  readonly label?: string;
}) {
  const id = useId();
  const types = useTaskTypes();
  const set = (patch: Partial<FollowUpDraft>) => onChange({ ...value, ...patch });
  return (
    <fieldset className="grid gap-4 rounded-lg border p-4">
      <div className="flex items-center gap-2.5">
        <Checkbox
          id={`${id}-enabled`}
          checked={value.enabled}
          onCheckedChange={(checked) => set({ enabled: checked === true })}
        />
        <FieldLabel htmlFor={`${id}-enabled`} className="font-medium">
          {label}
        </FieldLabel>
      </div>
      {value.enabled && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-type`}>Follow-up type</FieldLabel>
            <Select value={value.taskTypeCode} onValueChange={(v) => set({ taskTypeCode: v })}>
              <SelectTrigger id={`${id}-type`} className="w-full">
                <SelectValue placeholder="Choose a type" />
              </SelectTrigger>
              <SelectContent>
                {typeOptions(types, value.taskTypeCode).map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-due`}>Follow-up due</FieldLabel>
            <Input
              id={`${id}-due`}
              type="date"
              value={value.dueOn}
              onChange={(e) => set({ dueOn: e.target.value })}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={`${id}-assignee`}>Follow-up assigned to</FieldLabel>
            <StaffInput
              id={`${id}-assignee`}
              fill="email"
              placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
              value={value.assignedTo}
              onChange={(assignedTo) => set({ assignedTo })}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={`${id}-notes`}>Follow-up notes</FieldLabel>
            <Textarea
              id={`${id}-notes`}
              rows={2}
              value={value.notes}
              placeholder="Blank: what you wrote above"
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>
        </div>
      )}
    </fieldset>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* New and edit                                                                                 */
/* -------------------------------------------------------------------------------------------- */

const TaskForm = Schema.Struct({
  customerCode: Schema.String.check(Schema.isNonEmpty({ message: "Choose a customer" })),
  specNo: Schema.String,
  taskTypeCode: Schema.String.check(Schema.isNonEmpty({ message: "Choose a task type" })),
  dueOn: IsoDateField,
  assignedTo: AssigneeField,
  notes: Schema.String,
  rating: Schema.String,
});
type TaskFormValues = typeof TaskForm.Type;

const decodeCreate = Schema.decodeUnknownSync(CreateCrmTaskInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateCrmTaskInput);
const decodeComplete = Schema.decodeUnknownSync(CompleteCrmTaskInput);

interface TaskCustomer {
  readonly code: CustomerCode;
  readonly name: string;
}

/** "New task" and the dialog it opens: on the CRM screen, or on an account with it fixed. */
export function NewCrmTaskButton({ customer }: { readonly customer?: TaskCustomer | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <NewCrmTaskDialog
      open={open}
      onOpenChange={setOpen}
      customer={customer}
      trigger={
        <Button variant="outline" size="sm" className="h-8">
          <PlusIcon />
          New task
        </Button>
      }
    />
  );
}

/** Raises a follow-up on `customer`, or without one on a customer to pick. */
export function NewCrmTaskDialog({
  open,
  onOpenChange,
  customer,
  trigger,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly customer?: TaskCustomer | undefined;
  /** The button that opens it, which takes the focus back when it closes. */
  readonly trigger?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>
            {customer
              ? `A follow-up on ${endOn(customer.name)}`
              : "A follow-up on an account, or on one of its items."}
          </DialogDescription>
        </DialogHeader>
        {open && <TaskFields customer={customer} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** "Edit" on an open task. Its account and spec stay as they are. */
function EditCrmTaskDialog({
  task,
  open,
  setOpen,
}: {
  readonly task: CrmTask;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit task</DialogTitle>
          <DialogDescription>
            {task.customerName}
            {task.specNo ? ` · item ${task.specNo}` : ""}
            {task.quoteReference ? ` · quote ${task.quoteReference}` : ""} · raised{" "}
            {formatDate(task.createdAt)}
          </DialogDescription>
        </DialogHeader>
        {open && <TaskFields task={task} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** What both add and change send. */
const taskFields = (value: TaskFormValues) => ({
  taskTypeCode: value.taskTypeCode,
  dueOn: value.dueOn,
  assignedTo: value.assignedTo.trim() || null,
  notes: value.notes.trim(),
  ...(value.specNo !== NO_SPEC
    ? { ratingPct: value.rating === NO_RATING ? null : Number(value.rating) }
    : {}),
});

function TaskFields({
  customer,
  task,
  onDone,
}: {
  readonly customer?: { readonly code: CustomerCode; readonly name: string } | undefined;
  readonly task?: CrmTask | undefined;
  readonly onDone: () => void;
}) {
  const myEmail = useMyEmail();
  const types = useTaskTypes();
  const createTask = useAtomSet(createCrmTaskMutation, { mode: "promiseExit" });
  const updateTask = useAtomSet(updateCrmTaskMutation, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  const editing = task !== undefined;

  const valuesOf = (from: CrmTask | undefined): TaskFormValues =>
    from
      ? {
          customerCode: from.customerCode,
          specNo: from.specNo ? String(from.specNo) : NO_SPEC,
          taskTypeCode: from.taskTypeCode,
          dueOn: from.dueOn,
          assignedTo: from.assignedTo ?? "",
          notes: from.notes,
          rating: from.ratingPct == null ? NO_RATING : String(from.ratingPct),
        }
      : {
          customerCode: customer?.code ?? "",
          specNo: NO_SPEC,
          taskTypeCode: "",
          dueOn: addDays(todayIso(), DEFAULT_TASK_DAYS),
          assignedTo: myEmail,
          notes: "",
          rating: NO_RATING,
        };
  const [defaultValues] = useState(() => valuesOf(task));

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(TaskForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const specTask = value.specNo !== NO_SPEC;
      const exit: Exit.Exit<CrmTask, unknown> = task
        ? await updateTask({
            payload: decodeUpdate({ id: task.id, ...shared.changes(taskFields) }),
            reactivityKeys: refreshKeys(task.customerCode),
          })
        : await createTask({
            payload: decodeCreate({
              customerCode: value.customerCode,
              ...(specTask ? { specNo: value.specNo } : {}),
              ...taskFields(value),
            }),
            reactivityKeys: refreshKeys(value.customerCode),
          });
      if (exit._tag === "Success") {
        toast.success(editing ? "Task saved" : "Task added");
        onDone();
        return;
      }
      shared.refused();
      setFormError(describeCustomerError(failureOf(exit)));
    },
  });
  const shared = useSharedForm(form, {
    record: task,
    valuesOf,
    names: { taskTypeCode: "Type", dueOn: "Due", assignedTo: "For" },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!editing && !customer && (
          <form.Field name="customerCode">
            {(field) => {
              const invalid = field.state.meta.isTouched && field.state.meta.errors.length > 0;
              return (
                <Field data-invalid={invalid || undefined} className="sm:col-span-2">
                  <FieldLabel htmlFor="customerCode">Customer</FieldLabel>
                  <CustomerPicker
                    id="customerCode"
                    value={field.state.value || null}
                    allowNone={false}
                    placeholder="Choose a customer"
                    invalid={invalid}
                    onChange={(code) => {
                      field.handleChange(code ?? "");
                      field.handleBlur();
                      form.setFieldValue("specNo", NO_SPEC);
                      form.setFieldValue("rating", NO_RATING);
                    }}
                  />
                  {invalid && <FieldError>Choose a customer</FieldError>}
                </Field>
              );
            }}
          </form.Field>
        )}
        {!editing && (
          <form.Subscribe selector={(s) => s.values.customerCode}>
            {(code) => (
              <SpecOptions customerCode={code}>
                {(options) => (
                  <form.AppField name="specNo">
                    {(f) => (
                      <f.SelectField
                        label="Item"
                        className="sm:col-span-2"
                        options={[
                          { value: NO_SPEC, label: "The account, not an item" },
                          ...options,
                        ]}
                      />
                    )}
                  </form.AppField>
                )}
              </SpecOptions>
            )}
          </form.Subscribe>
        )}
        <form.AppField name="taskTypeCode">
          {(f) => (
            <f.SelectField
              label="Type"
              placeholder="Choose a type"
              options={typeOptions(types, task?.taskTypeCode)}
            />
          )}
        </form.AppField>
        <form.AppField name="dueOn">{(f) => <f.TextField label="Due" type="date" />}</form.AppField>
        <form.AppField name="assignedTo">
          {(f) => (
            <f.StaffField
              label="Assigned to"
              fill="email"
              placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
              description="Leave blank to leave the task unassigned."
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values.specNo !== NO_SPEC}>
          {(specTask) =>
            specTask && (
              <form.AppField name="rating">
                {(f) => (
                  <f.SelectField
                    label="Chance of winning"
                    className="sm:col-span-2"
                    options={ratingOptions}
                  />
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={3} className="sm:col-span-2" />}
        </form.AppField>
      </div>
      {shared.notice}
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{editing ? "Save task" : "Add task"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** The account's specs as select options; none until an account is chosen. */
function SpecOptions({
  customerCode,
  children,
}: {
  readonly customerCode: string;
  readonly children: (
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  ) => ReactNode;
}) {
  const { canCall } = useAccess();
  if (!customerCode || !canCall("listSpecs")) return children([]);
  return (
    <LoadedSpecOptions customerCode={customerCode as CustomerCode}>{children}</LoadedSpecOptions>
  );
}

function LoadedSpecOptions({
  customerCode,
  children,
}: {
  readonly customerCode: CustomerCode;
  readonly children: (
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  ) => ReactNode;
}) {
  const specs = AsyncResult.getOrElse(useAtomValue(customerSpecsAtom(customerCode)), () => []);
  return children(
    specs
      .filter((s) => !s.archived)
      .map((s) => ({
        value: String(s.specNo),
        label: [String(s.specNo), s.description || s.customerRef].filter(Boolean).join(" · "),
      })),
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Complete                                                                                     */
/* -------------------------------------------------------------------------------------------- */

/** "Complete" on an open task: a closing note and, optionally, the next task to raise. */
function CompleteCrmTaskDialog({
  task,
  open,
  setOpen,
}: {
  readonly task: CrmTask;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Complete task</DialogTitle>
          <DialogDescription>
            {task.taskType} for {task.customerName}
            {task.specNo ? ` · item ${task.specNo}` : ""}
            {task.quoteReference ? ` · quote ${task.quoteReference}` : ""}, due{" "}
            {formatDate(task.dueOn)}. A completed task can no longer be changed.
          </DialogDescription>
        </DialogHeader>
        {open && <CompleteFields task={task} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * What else completing a task does. On an item (OrderlineBOX's completion actions): set the
 * item live or dead, or go on to enter an order for it. On a quote's follow-up: mark the quote
 * lost, or go on to requote it, convert it, or mark it won for whoever converts it.
 */
type ThenAction = "none" | "live" | "dead" | "order" | "lost" | "requote" | "won" | "convert";

const thenLabels: Record<ThenAction, string> = {
  none: "Nothing else",
  live: "Set the item live",
  dead: "Set the item dead (lost)",
  order: "Start an order for the item",
  lost: "Mark the quote lost",
  requote: "Requote it",
  won: "Won: leave it to be converted",
  convert: "Won: convert it to an order",
};
const STILL_OPEN = "Still open: leave the quote as it is";

function CompleteFields({ task, onDone }: { readonly task: CrmTask; readonly onDone: () => void }) {
  const completeTask = useAtomSet(completeCrmTaskMutation, { mode: "promiseExit" });
  const navigate = useNavigate();
  const { canCall } = useAccess();
  const reasons = AsyncResult.getOrElse(useAtomValue(lostReasonsAtom), () => []);
  const thenOptions: ReadonlyArray<ThenAction> = task.specNo
    ? [
        "none",
        ...(canCall("setSpecStatus") ? (["live", "dead"] as const) : []),
        ...(canCall("enterSalesOrder") ? (["order"] as const) : []),
      ]
    : task.quoteNo !== null
      ? [
          "none",
          ...(canCall("setQuoteStatus") ? (["lost"] as const) : []),
          ...(canCall("requoteQuote") ? (["requote"] as const) : []),
          ...(canCall("setQuoteStatus") ? (["won"] as const) : []),
          ...(canCall("convertQuote") ? (["convert"] as const) : []),
        ]
      : ["none"];
  const [then, setThen] = useState<ThenAction>("none");
  /** An item always gives one; a quote does once lost reasons are set up. */
  const reasonNeeded = then === "dead" || (then === "lost" && reasons.length > 0);
  const [lostReason, setLostReason] = useState("");
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState(() =>
    emptyFollowUp({ taskTypeCode: task.taskTypeCode, assignedTo: task.assignedTo ?? "" }),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const id = useId();

  const submit = async () => {
    const problem = followUpProblem(followUp);
    if (problem) {
      setFormError(problem);
      return;
    }
    if (reasonNeeded && !lostReason) {
      setFormError(`Choose why the ${then === "dead" ? "item" : "quote"} was lost`);
      return;
    }
    setFormError(null);
    setSaving(true);
    const specStatus = then === "live" || then === "dead" ? then : undefined;
    const exit = await completeTask({
      payload: decodeComplete({
        id: task.id,
        completionNote: note.trim(),
        ...followUpPayload(followUp, note),
        ...(specStatus ? { specStatus } : {}),
        ...(then === "lost" ? { quoteStatus: "lost" } : {}),
        ...(reasonNeeded ? { lostReasonCode: lostReason } : {}),
      }),
      reactivityKeys: [
        ...refreshKeys(task.customerCode),
        ...(specStatus ? [specsKey] : []),
        ...(task.quoteNo === null ? [] : quoteKeys(task.quoteNo)),
      ],
    });
    setSaving(false);
    if (exit._tag === "Success") {
      const done = exit.value;
      toast.success(
        [
          "Task completed",
          done.followUp ? "follow-up raised" : null,
          done.specStatus ? `item ${task.specNo} is now ${done.specStatus}` : null,
          done.quoteStatus ? `quote ${task.quoteReference} marked ${done.quoteStatus}` : null,
        ]
          .filter(Boolean)
          .join(", "),
      );
      onDone();
      if (then === "order" && task.specNo) {
        void navigate({
          to: "/orders/new",
          search: { customer: task.customerCode, spec: task.specNo },
        });
      }
      // The quote opens with its Requote, Won or Convert dialog, which does the rest.
      if ((then === "requote" || then === "won" || then === "convert") && task.quoteNo !== null) {
        void navigate({
          to: "/quotes/$quoteNo",
          params: { quoteNo: String(task.quoteNo) },
          search: { do: then },
        });
      }
      return;
    }
    setFormError(describeCustomerError(failureOf(exit)));
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="grid gap-5"
    >
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>Outcome</FieldLabel>
        <Textarea
          id={`${id}-note`}
          rows={3}
          autoFocus
          placeholder="What happened"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {thenOptions.length > 1 && (
        <Field>
          <FieldLabel htmlFor={`${id}-then`}>Then</FieldLabel>
          <Select value={then} onValueChange={(v) => setThen(v as ThenAction)}>
            <SelectTrigger id={`${id}-then`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {thenOptions.map((o) => (
                <SelectItem key={o} value={o}>
                  {o === "none" && task.quoteNo !== null ? STILL_OPEN : thenLabels[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {reasonNeeded && (
        <Field>
          <FieldLabel htmlFor={`${id}-lost`}>Lost reason</FieldLabel>
          <Select value={lostReason} onValueChange={setLostReason}>
            <SelectTrigger id={`${id}-lost`} className="w-full">
              <SelectValue placeholder="Choose a reason" />
            </SelectTrigger>
            <SelectContent>
              {reasons.map((r) => (
                <SelectItem key={r.code} value={r.code}>
                  {r.description || r.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <FollowUpFields value={followUp} onChange={setFollowUp} />
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Complete task
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Edit, Complete and Delete for an open task, each when the user may make that call; nothing
 * for a completed one. A quote's follow-up is not deleted: it closes with its quote.
 */
export function CrmTaskActions({ task }: { readonly task: CrmTask }) {
  const [dialog, setDialog] = useState<"edit" | "complete" | "delete" | null>(null);
  const { canCall } = useAccess();
  const remove = useAtomSet(deleteCrmTaskMutation, { mode: "promiseExit" });
  const setOpen = (which: "edit" | "complete" | "delete") => (open: boolean) =>
    setDialog(open ? which : null);
  const canEdit = canCall("updateCrmTask");
  const canComplete = canCall("completeCrmTask");
  const canDelete = canCall("deleteCrmTask") && task.quoteNo === null;
  if (task.completedAt || (!canEdit && !canComplete && !canDelete)) return null;
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Task actions"
            title="Task actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          {canEdit && (
            <DropdownMenuItem onSelect={() => setDialog("edit")}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {canComplete && (
            <DropdownMenuItem onSelect={() => setDialog("complete")}>
              <CheckIcon />
              Complete
            </DropdownMenuItem>
          )}
          {canDelete && (
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <EditCrmTaskDialog task={task} open={dialog === "edit"} setOpen={setOpen("edit")} />
      <CompleteCrmTaskDialog
        task={task}
        open={dialog === "complete"}
        setOpen={setOpen("complete")}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={setOpen("delete")}
        title="Delete this task?"
        description={`For a task raised by mistake: it leaves ${task.customerName}'s record altogether. To close a task that was done, complete it instead.`}
        confirmLabel="Delete task"
        onConfirm={async () => {
          const exit = await remove({
            payload: { id: task.id },
            reactivityKeys: refreshKeys(task.customerCode),
          });
          if (exit._tag === "Success") toast.success("Task deleted");
          return exit;
        }}
      />
    </>
  );
}
