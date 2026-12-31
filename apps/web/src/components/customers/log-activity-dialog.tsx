import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type CustomerCode, LogCustomerActivityInput } from "@rl-one/domain";
import { useRouteContext } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { MessageSquarePlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  emptyFollowUp,
  FollowUpFields,
  followUpPayload,
  followUpProblem,
} from "@/components/crm/crm-task-dialogs";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import {
  contactsAtom,
  crmTasksKey,
  customerKeys,
  logCustomerActivityMutation,
  outcomeCodesAtom,
} from "@/rpc/customers";
import { describeCustomerError, failureOf } from "./customer-meta";

const NONE = "__none";

const ActivityForm = Schema.Struct({
  occurredOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter the date of the contact" }),
  ),
  contactId: Schema.String,
  outcomeCode: Schema.String,
  notes: Schema.String,
});

const decodeInput = Schema.decodeUnknownSync(LogCustomerActivityInput);

/** "Log activity" on a customer's record: a call, visit, email or meeting with the account. */
export function LogActivityDialog({
  customerCode,
  customerName,
}: {
  readonly customerCode: CustomerCode;
  readonly customerName: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <MessageSquarePlusIcon />
          Log activity
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Log activity</DialogTitle>
          <DialogDescription>
            A call, visit, email or meeting with {endOn(customerName)}
          </DialogDescription>
        </DialogHeader>
        {open && <ActivityFields customerCode={customerCode} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ActivityFields({
  customerCode,
  onDone,
}: {
  readonly customerCode: CustomerCode;
  readonly onDone: () => void;
}) {
  const { user } = useRouteContext({ from: "/_staff" });
  const contacts = AsyncResult.getOrElse(useAtomValue(contactsAtom(customerCode)), () => []);
  const outcomes = AsyncResult.getOrElse(useAtomValue(outcomeCodesAtom), () => []);
  const logActivity = useAtomSet(logCustomerActivityMutation, { mode: "promiseExit" });
  const [followUp, setFollowUp] = useState(() =>
    emptyFollowUp({ assignedTo: user.email.toLowerCase() }),
  );
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { occurredOn: todayIso(), contactId: NONE, outcomeCode: NONE, notes: "" },
    validators: { onChange: Schema.toStandardSchemaV1(ActivityForm) },
    onSubmit: async ({ value }) => {
      const problem = followUpProblem(followUp);
      if (problem) {
        setFormError(problem);
        return;
      }
      setFormError(null);
      const payload = decodeInput({
        customerCode,
        occurredOn: value.occurredOn,
        ...(value.contactId !== NONE ? { contactId: Number(value.contactId) } : {}),
        ...(value.outcomeCode !== NONE ? { outcomeCode: value.outcomeCode } : {}),
        notes: value.notes.trim(),
        ...followUpPayload(followUp, value.notes),
      });
      const keys = customerKeys(customerCode);
      const exit = await logActivity({
        payload,
        reactivityKeys: [
          keys.activities,
          keys.record,
          ...(followUp.enabled ? [keys.tasks, crmTasksKey] : []),
        ],
      });
      if (exit._tag === "Success") {
        toast.success(
          exit.value.followUp ? "Activity logged and follow-up raised" : "Activity logged",
        );
        onDone();
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
    },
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
        <form.AppField name="occurredOn">
          {(f) => <f.TextField label="Date" type="date" max={todayIso()} />}
        </form.AppField>
        <form.AppField name="outcomeCode">
          {(f) => (
            <f.SelectField
              label="Outcome"
              options={[
                { value: NONE, label: "No outcome" },
                ...outcomes.map((o) => ({
                  value: o.code,
                  label: o.description ? `${o.description} (${o.code})` : o.code,
                })),
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="contactId">
          {(f) => (
            <f.SelectField
              label="Spoke to"
              className="sm:col-span-2"
              options={[
                { value: NONE, label: "Nobody in particular" },
                ...contacts.map((c) => ({
                  value: String(c.id),
                  label:
                    [c.forename, c.surname].filter((p) => p.trim()).join(" ") +
                    (c.jobTitle ? ` · ${c.jobTitle}` : ""),
                })),
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={3}
              autoFocus
              placeholder="What was discussed"
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
      </div>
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
        <form.AppForm>
          <form.SubmitButton>Log activity</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
