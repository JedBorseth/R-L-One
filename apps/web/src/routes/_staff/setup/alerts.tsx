import { useAtomSet } from "@effect/atom-react";
import {
  STAFF_ALERT_MAX_LENGTH,
  type StaffAlert,
  type StaffAlertFrom,
  SYSTEM_SENDER,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { MegaphoneIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { dateTime, formatInteger } from "@/lib/format";
import {
  notificationsKey,
  sendStaffAlertMutation,
  staffAlertsKey,
  staffAlertsQuery,
} from "@/rpc/notifications";

/** Where an admin tells everybody something (docs/notifications.md, "Alerts to everyone"). */
export const Route = createFileRoute("/_staff/setup/alerts")({ component: AlertsPage });

const people = (count: number) => `${formatInteger(count)} ${count === 1 ? "person" : "people"}`;

function AlertsPage() {
  return (
    <Page
      title="Alerts to everyone"
      description="Tell everybody who uses RL One something. It shows on their bell until they read it, and on the phones and computers where they turned notifications on."
    >
      <Section title="New alert">
        <SendForm />
      </Section>
      <Section title="Sent">
        <QueryView atom={staffAlertsQuery}>{(alerts) => <SentTable alerts={alerts} />}</QueryView>
      </Section>
    </Page>
  );
}

function SendForm() {
  const { user } = useAccess();
  const myName = user.name || user.email;
  const send = useAtomSet(sendStaffAlertMutation, { mode: "promiseExit" });
  const [message, setMessage] = useState("");
  const [from, setFrom] = useState<StaffAlertFrom>("me");
  const text = message.trim();

  const submit = async () => {
    const exit = await send({
      payload: { message: text, from },
      reactivityKeys: [staffAlertsKey, notificationsKey],
    });
    if (Exit.isSuccess(exit)) {
      setMessage("");
      toast.success(`Sent to ${people(exit.value.sentTo)}`);
    }
    return exit;
  };

  return (
    <div className="grid max-w-2xl gap-5">
      <Field>
        <FieldLabel htmlFor="alert-message">Message</FieldLabel>
        <Textarea
          id="alert-message"
          value={message}
          maxLength={STAFF_ALERT_MAX_LENGTH}
          rows={4}
          placeholder="e.g. The office closes at noon on Friday."
          onChange={(event) => setMessage(event.target.value)}
        />
        <FieldDescription>
          {formatInteger(message.length)} of {formatInteger(STAFF_ALERT_MAX_LENGTH)} characters
        </FieldDescription>
      </Field>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">From</legend>
        <RadioGroup value={from} onValueChange={(next) => setFrom(next as StaffAlertFrom)}>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-from-me" value="me" />
            <Label htmlFor="alert-from-me">{myName}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-from-system" value="system" />
            <Label htmlFor="alert-from-system">{SYSTEM_SENDER}</Label>
          </div>
        </RadioGroup>
        <p className="text-muted-foreground mt-2 text-sm">
          From {SYSTEM_SENDER}, your name isn't shown. Admins can still see below who sent it.
        </p>
      </fieldset>
      <div>
        <ConfirmButton
          disabled={text === ""}
          title="Send this alert to everyone?"
          description={
            <>
              <span className="text-foreground mb-2 block break-words whitespace-pre-wrap">
                {text}
              </span>
              From {from === "system" ? SYSTEM_SENDER : myName}. It can't be taken back.
            </>
          }
          confirmLabel="Send to everyone"
          destructive={false}
          onConfirm={submit}
        >
          <MegaphoneIcon />
          Send alert
        </ConfirmButton>
      </div>
    </div>
  );
}

function SentTable({ alerts }: { readonly alerts: ReadonlyArray<StaffAlert> }) {
  const columns: ReadonlyArray<Column<StaffAlert>> = [
    { header: "Sent", cell: (a) => dateTime(a.sentAt), sort: (a) => a.sentAt.getTime() },
    {
      header: "Message",
      cell: (a) => <span className="whitespace-pre-wrap">{a.message}</span>,
      wrap: true,
      keep: true,
    },
    {
      header: "From",
      cell: (a) => (a.from === "system" ? SYSTEM_SENDER : a.sentBy),
      sort: (a) => (a.from === "system" ? SYSTEM_SENDER : a.sentBy),
    },
    { header: "Sent by", cell: (a) => a.sentBy, sort: (a) => a.sentBy, priority: 2 },
    {
      header: "Read by",
      cell: (a) => `${formatInteger(a.sentTo - a.unread)} of ${formatInteger(a.sentTo)}`,
      sort: (a) => a.sentTo - a.unread,
      priority: 1,
    },
  ];
  return (
    <DataTable
      rows={alerts}
      columns={columns}
      rowKey={(a) => a.id}
      empty="No alerts have been sent."
    />
  );
}
