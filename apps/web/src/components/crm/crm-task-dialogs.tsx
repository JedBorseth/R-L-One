import { useAtomSet } from "@effect/atom-react";
import {
  CompleteCrmTaskInput,
  CreateCrmTaskInput,
  type CrmTask,
  type CustomerCode,
  STAFF_EMAIL_DOMAIN,
  UpdateCrmTaskInput,
} from "@rl-one/domain";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { ConfirmDialog, useSavingDialog } from "@/components/confirm";
import { NO_CODE, namedOptions, useListed } from "@/components/customers/code-choices";
import { sayCustomerError } from "@/components/customers/customer-meta";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { FormDialog, openButton, RowMenu } from "@/components/customers/record-dialogs";
import { boxesFor, RecordForm, useForm, useValue } from "@/components/customers/record-form";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { useFieldContext } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { StaffInput } from "@/components/staff-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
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

/** New tasks and follow-ups fall due this many days ahead unless changed. */
const DEFAULT_TASK_DAYS = 5;

/** Chance of winning a spec task, in percent. */
const RATINGS = [0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100];

const ratingOptions = [
  { value: NO_CODE, label: "Not rated" },
  ...RATINGS.map((r) => ({ value: String(r), label: `${r}%` })),
];

const staffEmailPattern = new RegExp(
  `^$|^[a-z0-9._%+'-]+@${STAFF_EMAIL_DOMAIN.replace(".", "\\.")}$`,
);
const staffEmailMessage = `Enter an @${STAFF_EMAIL_DOMAIN} email, or leave it blank`;
const isAssignee = (value: string) => staffEmailPattern.test(value.trim());
const useTaskTypes = () => useListed(crmTaskTypesAtom);

/** The signed-in member of staff's email: who new tasks go to unless changed. */
const useMyEmail = () => useRouteContext({ from: "/_staff" }).user.email.toLowerCase();

const refreshKeys = (customerCode: string) => [crmTasksKey, customerKeys(customerCode).tasks];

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
          <FieldBox id={`${id}-type`} label="Follow-up type">
            <Choice
              value={value.taskTypeCode}
              onChange={(v) => set({ taskTypeCode: v })}
              options={namedOptions(types, value.taskTypeCode).map((o) => [o.value, o.label])}
              placeholder="Choose a type"
              id={`${id}-type`}
              className="w-full"
            />
          </FieldBox>
          <InputField
            id={`${id}-due`}
            label="Follow-up due"
            type="date"
            value={value.dueOn}
            onValue={(value) => set({ dueOn: value })}
          />
          <FieldBox id={`${id}-assignee`} label="Follow-up assigned to" className="sm:col-span-2">
            <StaffInput
              id={`${id}-assignee`}
              fill="email"
              placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
              value={value.assignedTo}
              onChange={(assignedTo) => set({ assignedTo })}
            />
          </FieldBox>
          <FieldBox id={`${id}-notes`} label="Follow-up notes" className="sm:col-span-2">
            <Textarea
              id={`${id}-notes`}
              rows={2}
              value={value.notes}
              placeholder="Blank: what you wrote above"
              onChange={(e) => set({ notes: e.target.value })}
            />
          </FieldBox>
        </div>
      )}
    </fieldset>
  );
}

const TaskForm = Schema.Struct({
  customerCode: Schema.String.check(Schema.isNonEmpty({ message: "Choose a customer" })),
  specNo: Schema.String,
  taskTypeCode: Schema.String.check(Schema.isNonEmpty({ message: "Choose a task type" })),
  dueOn: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter a date" })),
  assignedTo: Schema.String.check(
    Schema.isPattern(staffEmailPattern, { message: staffEmailMessage }),
  ),
  notes: Schema.String,
  rating: Schema.String,
});
type TaskFormValues = typeof TaskForm.Type;
const { Text, Area, Select, Staff, Box } = boxesFor<TaskFormValues>();

const decodeCreate = Schema.decodeUnknownSync(CreateCrmTaskInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateCrmTaskInput);
const decodeComplete = Schema.decodeUnknownSync(CompleteCrmTaskInput);

interface TaskCustomer {
  readonly code: CustomerCode;
  readonly name: string;
}

/** "New task" and the dialog it opens: on the CRM screen, or on an account with it fixed. */
export function NewCrmTaskButton({ customer }: { readonly customer?: TaskCustomer | undefined }) {
  return <NewCrmTaskDialog customer={customer} trigger={openButton(PlusIcon, "New task")} />;
}

/** Raises a follow-up on `customer`, or without one on a customer to pick. */
export function NewCrmTaskDialog({
  open,
  onOpenChange,
  customer,
  trigger,
}: {
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly customer?: TaskCustomer | undefined;
  /** The button that opens it, which takes the focus back when it closes. */
  readonly trigger?: ReactNode;
}) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      className="sm:max-w-lg"
      title="New task"
      hint={
        customer
          ? `A follow-up on ${endOn(customer.name)}`
          : "A follow-up on an account, or on one of its items."
      }
    >
      {(close) => <TaskFields customer={customer} onDone={close} />}
    </FormDialog>
  );
}

/** What a task is about besides its account, and its customer's name. */
const taskOn = (task: CrmTask) =>
  `${task.customerName}${task.specNo ? ` · item ${task.specNo}` : ""}${
    task.quoteReference ? ` · quote ${task.quoteReference}` : ""
  }`;

/** What both add and change send. */
const taskFields = (value: TaskFormValues) => ({
  taskTypeCode: value.taskTypeCode,
  dueOn: value.dueOn,
  assignedTo: value.assignedTo.trim() || null,
  notes: value.notes.trim(),
  ...(value.specNo !== NO_CODE
    ? { ratingPct: value.rating === NO_CODE ? null : Number(value.rating) }
    : {}),
});

/** Whose task it is; another customer's has none of this one's items. */
function CustomerField({ onPick }: { readonly onPick: (code: string) => void }) {
  const form = useForm();
  const field = useFieldContext<string>();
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
          form.setFieldValue("specNo", NO_CODE);
          form.setFieldValue("rating", NO_CODE);
          onPick(code ?? "");
        }}
      />
      {invalid && <FieldError>Choose a customer</FieldError>}
    </Field>
  );
}

const specBox = (specs: ReadonlyArray<{ readonly value: string; readonly label: string }>) => (
  <Select
    name="specNo"
    label="Item"
    className="sm:col-span-2"
    options={[{ value: NO_CODE, label: "The account, not an item" }, ...specs]}
  />
);

/** The item a task is on, of those of the account chosen; none until one is. */
function SpecBox({ customerCode }: { readonly customerCode: string }) {
  const { canCall } = useAccess();
  return customerCode && canCall("listSpecs") ? (
    <LoadedSpecBox customerCode={customerCode as CustomerCode} />
  ) : (
    specBox([])
  );
}

function LoadedSpecBox({ customerCode }: { readonly customerCode: CustomerCode }) {
  const specs = useListed(customerSpecsAtom(customerCode));
  return specBox(
    specs
      .filter((s) => !s.archived)
      .map((s) => ({
        value: String(s.specNo),
        label: [String(s.specNo), s.description || s.customerRef].filter(Boolean).join(" · "),
      })),
  );
}

function RatingBox() {
  if (useValue("specNo") === NO_CODE) return null;
  return (
    <Select
      name="rating"
      label="Chance of winning"
      className="sm:col-span-2"
      options={ratingOptions}
    />
  );
}

/** A new task, or an open one: its account and spec stay as they are. */
function TaskFields({
  customer,
  task,
  onDone,
}: {
  readonly customer?: TaskCustomer | undefined;
  readonly task?: CrmTask | undefined;
  readonly onDone: () => void;
}) {
  const myEmail = useMyEmail();
  const types = useTaskTypes();
  const [customerCode, setCustomerCode] = useState<string>(
    task?.customerCode ?? customer?.code ?? "",
  );
  const keys = refreshKeys(customerCode);
  const create = useSave(createCrmTaskMutation, keys, sayCustomerError);
  const update = useSave(updateCrmTaskMutation, keys, sayCustomerError);
  return (
    <RecordForm
      record={task}
      valuesOf={(from: CrmTask | undefined): TaskFormValues => ({
        customerCode: from?.customerCode ?? customer?.code ?? "",
        specNo: from?.specNo ? String(from.specNo) : NO_CODE,
        taskTypeCode: from?.taskTypeCode ?? "",
        dueOn: from?.dueOn ?? addDays(todayIso(), DEFAULT_TASK_DAYS),
        assignedTo: from ? (from.assignedTo ?? "") : myEmail,
        notes: from?.notes ?? "",
        rating: from?.ratingPct == null ? NO_CODE : String(from.ratingPct),
      })}
      schema={TaskForm}
      names={{ taskTypeCode: "Type", dueOn: "Due", assignedTo: "For" }}
      onSave={(value, { changes }) =>
        task
          ? update.run(decodeUpdate({ id: task.id, ...changes(taskFields) }))
          : create.run(
              decodeCreate({
                customerCode: value.customerCode,
                ...(value.specNo !== NO_CODE ? { specNo: value.specNo } : {}),
                ...taskFields(value),
              }),
            )
      }
      onSaved={() => {
        toast.success(task ? "Task saved" : "Task added");
        onDone();
      }}
      error={create.error ?? update.error}
      onCancel={onDone}
      save={task ? "Save task" : "Add task"}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!task && !customer && (
          <Box name="customerCode">
            <CustomerField onPick={setCustomerCode} />
          </Box>
        )}
        {!task && <SpecBox customerCode={customerCode} />}
        <Select
          name="taskTypeCode"
          label="Type"
          placeholder="Choose a type"
          options={namedOptions(types, task?.taskTypeCode)}
        />
        <Text name="dueOn" label="Due" type="date" />
        <Staff
          name="assignedTo"
          label="Assigned to"
          fill="email"
          placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
          description="Leave blank to leave the task unassigned."
          className="sm:col-span-2"
        />
        <RatingBox />
        <Area name="notes" label="Notes" rows={3} className="sm:col-span-2" />
      </div>
    </RecordForm>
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

/** An open task's closing note and, optionally, the next task to raise. */
function CompleteFields({ task, onDone }: { readonly task: CrmTask; readonly onDone: () => void }) {
  const navigate = useNavigate();
  const { canCall } = useAccess();
  const reasons = useListed(lostReasonsAtom);
  const may = (rpc: Parameters<typeof canCall>[0], ...actions: ReadonlyArray<ThenAction>) =>
    canCall(rpc) ? actions : [];
  const thenOptions: ReadonlyArray<ThenAction> = task.specNo
    ? ["none", ...may("setSpecStatus", "live", "dead"), ...may("enterSalesOrder", "order")]
    : task.quoteNo !== null
      ? [
          "none",
          ...may("setQuoteStatus", "lost"),
          ...may("requoteQuote", "requote"),
          ...may("setQuoteStatus", "won"),
          ...may("convertQuote", "convert"),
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
  const specStatus = then === "live" || then === "dead" ? then : undefined;
  const complete = useSave(
    completeCrmTaskMutation,
    [
      ...refreshKeys(task.customerCode),
      ...(specStatus ? [specsKey] : []),
      ...(task.quoteNo === null ? [] : quoteKeys(task.quoteNo)),
    ],
    sayCustomerError,
  );
  useSavingDialog(complete.busy);
  const id = useId();

  const submit = async () => {
    const problem = followUpProblem(followUp);
    if (problem) return complete.refuse(problem);
    if (reasonNeeded && !lostReason) {
      return complete.refuse(`Choose why the ${then === "dead" ? "item" : "quote"} was lost`);
    }
    const saved = await complete.run(
      decodeComplete({
        id: task.id,
        completionNote: note.trim(),
        ...followUpPayload(followUp, note),
        ...(specStatus ? { specStatus } : {}),
        ...(then === "lost" ? { quoteStatus: "lost" } : {}),
        ...(reasonNeeded ? { lostReasonCode: lostReason } : {}),
      }),
    );
    if (!saved) return;
    const done = saved.value;
    toast.success(
      [
        "Task completed",
        done.followUp && "follow-up raised",
        done.specStatus && `item ${task.specNo} is now ${done.specStatus}`,
        done.quoteStatus && `quote ${task.quoteReference} marked ${done.quoteStatus}`,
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
  };

  return (
    <form noValidate onSubmit={submits(submit)} className="grid gap-5">
      <FieldBox id={`${id}-note`} label="Outcome">
        <Textarea
          id={`${id}-note`}
          rows={3}
          autoFocus
          placeholder="What happened"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </FieldBox>
      {thenOptions.length > 1 && (
        <FieldBox id={`${id}-then`} label="Then">
          <Choice
            value={then}
            onChange={setThen}
            options={thenOptions.map((o) => [
              o,
              o === "none" && task.quoteNo !== null ? STILL_OPEN : thenLabels[o],
            ])}
            id={`${id}-then`}
            className="w-full"
          />
        </FieldBox>
      )}
      {reasonNeeded && (
        <FieldBox id={`${id}-lost`} label="Lost reason">
          <Choice
            value={lostReason}
            onChange={setLostReason}
            options={reasons.map((r) => [r.code, r.description || r.code])}
            placeholder="Choose a reason"
            id={`${id}-lost`}
            className="w-full"
          />
        </FieldBox>
      )}
      <FollowUpFields value={followUp} onChange={setFollowUp} />
      <Refusal message={complete.error} plain />
      <DialogButtons onCancel={onDone} save="Complete task" disabled={complete.busy} />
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
  const opens = (which: "edit" | "complete" | "delete") => ({
    open: dialog === which,
    onOpenChange: (open: boolean) => setDialog(open ? which : null),
  });
  const canEdit = canCall("updateCrmTask");
  const canComplete = canCall("completeCrmTask");
  const canDelete = canCall("deleteCrmTask") && task.quoteNo === null;
  if (task.completedAt || (!canEdit && !canComplete && !canDelete)) return null;
  return (
    <>
      <RowMenu
        label="Task actions"
        title="Task actions"
        className="w-40"
        rows={[
          canEdit && [PencilIcon, "Edit", () => setDialog("edit")],
          canComplete && [CheckIcon, "Complete", () => setDialog("complete")],
          canDelete && [Trash2Icon, "Delete", () => setDialog("delete"), "destructive"],
        ]}
      />
      <FormDialog
        {...opens("edit")}
        className="sm:max-w-lg"
        title="Edit task"
        hint={`${taskOn(task)} · raised ${formatDate(task.createdAt)}`}
      >
        {(close) => <TaskFields task={task} onDone={close} />}
      </FormDialog>
      <FormDialog
        {...opens("complete")}
        className="sm:max-w-lg"
        title="Complete task"
        hint={`${task.taskType} for ${taskOn(task)}, due ${formatDate(task.dueOn)}. A completed task can no longer be changed.`}
      >
        {(close) => <CompleteFields task={task} onDone={close} />}
      </FormDialog>
      <ConfirmDialog
        {...opens("delete")}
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
