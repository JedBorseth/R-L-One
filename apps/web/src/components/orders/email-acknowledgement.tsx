import { useAtomSet } from "@effect/atom-react";
import type { OrderAcknowledgement } from "@rl-one/domain";
import { MailIcon } from "lucide-react";
import { useState } from "react";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import type { PdfState } from "@/components/pdf/kit/pdf-frame";
import { Button } from "@/components/ui/button";
import { documentEmailKeys, emailAcknowledgementMutation } from "@/rpc/document-emails";
import { acknowledgementText } from "./acknowledgement-wording";

/** Email an order's acknowledgement to the customer; once it has gone it is marked sent. */
export function EmailAcknowledgementButton({
  ack,
  pdf,
}: {
  readonly ack: OrderAcknowledgement;
  /** The acknowledgement as the page shows it. */
  readonly pdf: PdfState;
}) {
  const mayEmail = useMayEmail("acknowledgement");
  const send = useAtomSet(emailAcknowledgementMutation, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  if (!mayEmail || ack.status === "cancelled") return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        Email it
      </Button>
      <DocumentEmailDialog
        open={open}
        onOpenChange={setOpen}
        title={`Email acknowledgement ${ack.orderNo}`}
        description="Look it over: nothing goes until you press Send email. Once it has gone, the acknowledgement is marked sent."
        document="acknowledgement"
        numbers={[ack.orderNo]}
        name={`acknowledgement ${ack.orderNo}`}
        subject={`Order acknowledgement ${ack.orderNo}${ack.customerPo ? `, PO ${ack.customerPo}` : ""}`}
        body={acknowledgementText(ack)}
        pdf={pdf}
        pdfName={`Order acknowledgement ${ack.orderNo}`}
        send={(message) =>
          send({
            payload: { orderNo: ack.orderNo, ...message },
            reactivityKeys: documentEmailKeys("acknowledgement", [ack.orderNo]),
          })
        }
      />
    </>
  );
}
