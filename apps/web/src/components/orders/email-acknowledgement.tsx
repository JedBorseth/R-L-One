import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CompanySettings,
  emailedAcknowledgementsName,
  MAX_ACKNOWLEDGEMENT_BATCH,
  MAX_EMAILED_TOGETHER,
  type OrderAcknowledgement,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MailIcon } from "lucide-react";
import { useState } from "react";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { type EmailStep, EmailSteps, emailsByAccount } from "@/components/email/email-steps";
import { PickedBar, PickedNotice } from "@/components/email/picked";
import { signOff } from "@/components/email/sign-off";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { endOn } from "@/lib/sentence";
import { documentEmailKeys, emailAcknowledgementsMutation } from "@/rpc/document-emails";
import { companySettingsAtom } from "@/rpc/invoices";
import { acknowledgementBatchQuery } from "@/rpc/orders";
import { acknowledgementText, isCancelled, shipDateText } from "./acknowledgement-wording";
import { acknowledgementsTitle } from "./pdf/make-acknowledgement-pdf";
import { useAcknowledgementPdf } from "./pdf/use-acknowledgement-pdf";

/**
 * Email acknowledgements to their customers, from an order's own page or a print run: one email
 * for each customer, with theirs. Once it has gone each is marked sent.
 */
export function EmailAcknowledgementsButton({
  acks,
}: {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
}) {
  const mayEmail = useMayEmail("acknowledgement");
  const [open, setOpen] = useState(false);
  if (!mayEmail || acks.length === 0) return null;
  const customers = new Set(acks.map((a) => a.customerCode)).size;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        {acks.length === 1 ? "Email it" : customers === 1 ? "Email customer" : "Email customers"}
      </Button>
      {open && <EmailAcknowledgementBatch acks={acks} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Each customer's email in turn, looked over and sent or skipped. */
function EmailAcknowledgementBatch({
  acks,
  onClose,
}: {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
  readonly onClose: (finished: boolean) => void;
}) {
  return (
    <EmailSteps
      items={emailsByAccount(acks, (a) => a.customerCode, MAX_EMAILED_TOGETHER)}
      onClose={onClose}
    >
      {(group, step, stop) => (
        <EmailAcknowledgements key={step.at} acks={group} step={step} onClose={stop} />
      )}
    </EmailSteps>
  );
}

/** The floating bar over the order book once some are ticked: email their acknowledgements. */
export function OrderBatchBar({
  orderNos,
  onClear,
}: {
  readonly orderNos: ReadonlyArray<number>;
  readonly onClear: () => void;
}) {
  return (
    <PickedBar
      label="Selected orders"
      count={orderNos.length}
      most={MAX_ACKNOWLEDGEMENT_BATCH}
      action="Email acknowledgements"
      onClear={onClear}
    >
      {(onClose) => <EmailPickedOrders orderNos={orderNos} onClose={onClose} />}
    </PickedBar>
  );
}

/** The orders picked in the list, their acknowledgements loaded, then emailed one by one. */
function EmailPickedOrders({
  orderNos,
  onClose,
}: {
  readonly orderNos: ReadonlyArray<number>;
  readonly onClose: (finished: boolean) => void;
}) {
  const result = useAtomValue(acknowledgementBatchQuery({ orderNos }));
  if (AsyncResult.isSuccess(result) && result.value.length > 0) {
    return <EmailAcknowledgementBatch acks={result.value} onClose={onClose} />;
  }
  return (
    <PickedNotice title="Email acknowledgements" onClose={() => onClose(false)}>
      {AsyncResult.isInitial(result)
        ? "Loading the acknowledgements…"
        : "The acknowledgements couldn't be loaded. Close this and try again."}
    </PickedNotice>
  );
}

/** What an email of several says: each order, its PO and when it ships, or that it is cancelled. */
export const acknowledgementsEmailText = (
  acks: ReadonlyArray<OrderAcknowledgement>,
  senderName: string,
  company: CompanySettings | null,
): string =>
  [
    "Hello,",
    "",
    `Attached are the acknowledgements of ${acks.length} orders, in one PDF:`,
    ...acks.map((a) =>
      [
        `- Order ${a.orderNo}`,
        a.customerPo.trim() === "" ? "please send your PO number" : `your PO ${a.customerPo}`,
        isCancelled(a) ? "cancelled" : `ship date ${shipDateText(a).toLowerCase()}`,
      ].join(", "),
    ),
    "",
    "Please check the details and tell us within one business day if anything needs to change.",
    "",
    signOff(senderName, company),
  ].join("\n");

/** One email of a customer's acknowledgements, in one PDF. */
function EmailAcknowledgements({
  acks,
  step,
  onClose,
}: {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
  readonly step: EmailStep;
  readonly onClose: () => void;
}) {
  const { user } = useAccess();
  const send = useAtomSet(emailAcknowledgementsMutation, { mode: "promiseExit" });
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const pdf = useAcknowledgementPdf(acks);
  const numbers = acks.map((a) => a.orderNo);
  const [only] = acks;
  if (only === undefined) return null;
  const several = acks.length > 1;
  const name = several ? `${acks.length} acknowledgements` : `acknowledgement ${only.orderNo}`;
  const po = several || !only.customerPo ? "" : `, PO ${only.customerPo}`;
  return (
    <DocumentEmailDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={several ? `Email ${only.customerName}` : `Email ${name}`}
      description={`To ${endOn(only.customerName)} Look it over: nothing goes until you press Send email. Once it has gone, ${several ? "each acknowledgement" : "the acknowledgement"} is marked sent.`}
      document="acknowledgement"
      numbers={numbers}
      name={name}
      subject={`${emailedAcknowledgementsName(numbers)}${po}`}
      body={
        several ? acknowledgementsEmailText(acks, user.name, company) : acknowledgementText(only)
      }
      pdf={pdf}
      pdfName={acknowledgementsTitle(acks)}
      options={<SendWithThem acks={acks} />}
      step={step}
      send={(message) =>
        send({
          payload: { orderNos: numbers, ...message },
          reactivityKeys: documentEmailKeys("acknowledgement", numbers),
        })
      }
    />
  );
}

/** The item documents the acknowledgements list as enclosed: they are not attached. */
function SendWithThem({ acks }: { readonly acks: ReadonlyArray<OrderAcknowledgement> }) {
  const references = [...new Set(acks.flatMap((a) => a.documents.map((d) => d.reference)))];
  if (references.length === 0) return null;
  return (
    <p className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5 text-sm">
      Listed as enclosed but not attached, so send separately: {references.join(", ")}.
    </p>
  );
}
