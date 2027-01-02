import { type CustomerCode, LogCustomerActivityInput } from "@rl-one/domain";
import { useRouteContext } from "@tanstack/react-router";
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
import { todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import {
  contactsAtom,
  crmTasksKey,
  customerKeys,
  logCustomerActivityMutation,
  outcomeCodesAtom,
} from "@/rpc/customers";
import { NO_CODE, namedOptions, useListed } from "./code-choices";
import { sayCustomerError } from "./customer-meta";
import { FormDialog, openButton } from "./record-dialogs";
import { boxesFor, DialogForm } from "./record-form";

const ActivityForm = Schema.Struct({
  occurredOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter the date of the contact" }),
  ),
  contactId: Schema.String,
  outcomeCode: Schema.String,
  notes: Schema.String,
});
const { Text, Area, Select } = boxesFor<typeof ActivityForm.Type>();

const decodeInput = Schema.decodeUnknownSync(LogCustomerActivityInput);

/** "Log activity" on a customer's record: a call, visit, email or meeting with the account. */
export function LogActivityDialog({
  customerCode,
  customerName,
}: {
  readonly customerCode: CustomerCode;
  readonly customerName: string;
}) {
  return (
    <FormDialog
      trigger={openButton(MessageSquarePlusIcon, "Log activity")}
      className="sm:max-w-lg"
      title="Log activity"
      hint={<>A call, visit, email or meeting with {endOn(customerName)}</>}
    >
      {(close) => <ActivityFields customerCode={customerCode} onDone={close} />}
    </FormDialog>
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
  const contacts = useListed(contactsAtom(customerCode));
  const outcomes = useListed(outcomeCodesAtom);
  const [followUp, setFollowUp] = useState(() =>
    emptyFollowUp({ assignedTo: user.email.toLowerCase() }),
  );
  const keys = customerKeys(customerCode);
  const log = useSave(
    logCustomerActivityMutation,
    [keys.activities, keys.record, ...(followUp.enabled ? [keys.tasks, crmTasksKey] : [])],
    sayCustomerError,
  );
  const form = useAppForm({
    defaultValues: { occurredOn: todayIso(), contactId: NO_CODE, outcomeCode: NO_CODE, notes: "" },
    validators: { onChange: Schema.toStandardSchemaV1(ActivityForm) },
    onSubmit: async ({ value }) => {
      const problem = followUpProblem(followUp);
      if (problem) return log.refuse(problem);
      const saved = await log.run(
        decodeInput({
          customerCode,
          occurredOn: value.occurredOn,
          ...(value.contactId !== NO_CODE ? { contactId: Number(value.contactId) } : {}),
          ...(value.outcomeCode !== NO_CODE ? { outcomeCode: value.outcomeCode } : {}),
          notes: value.notes.trim(),
          ...followUpPayload(followUp, value.notes),
        }),
      );
      if (!saved) return;
      toast.success(
        saved.value.followUp ? "Activity logged and follow-up raised" : "Activity logged",
      );
      onDone();
    },
  });

  return (
    <DialogForm form={form} error={log.error} onCancel={onDone} save="Log activity">
      <div className="grid gap-4 sm:grid-cols-2">
        <Text name="occurredOn" label="Date" type="date" max={todayIso()} />
        <Select
          name="outcomeCode"
          label="Outcome"
          options={[{ value: NO_CODE, label: "No outcome" }, ...namedOptions(outcomes)]}
        />
        <Select
          name="contactId"
          label="Spoke to"
          className="sm:col-span-2"
          options={[
            { value: NO_CODE, label: "Nobody in particular" },
            ...contacts.map((c) => ({
              value: String(c.id),
              label:
                [c.forename, c.surname].filter((p) => p.trim()).join(" ") +
                (c.jobTitle ? ` · ${c.jobTitle}` : ""),
            })),
          ]}
        />
        <Area
          name="notes"
          label="Notes"
          rows={3}
          autoFocus
          placeholder="What was discussed"
          className="sm:col-span-2"
        />
      </div>
      <FollowUpFields value={followUp} onChange={setFollowUp} />
    </DialogForm>
  );
}
