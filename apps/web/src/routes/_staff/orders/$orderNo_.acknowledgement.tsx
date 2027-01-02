import { useAtomValue } from "@effect/atom-react";
import type { OrderAcknowledgement } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, CheckIcon, CopyIcon, PlusIcon, SendIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { acknowledgementText, changeTexts } from "@/components/orders/acknowledgement-wording";
import { EmailAcknowledgementsButton } from "@/components/orders/email-acknowledgement";
import { acknowledgementsTitle } from "@/components/orders/pdf/make-acknowledgement-pdf";
import { useAcknowledgementPdf } from "@/components/orders/pdf/use-acknowledgement-pdf";
import { PdfView } from "@/components/pdf/pdf-view";
import { BackLink } from "@/components/print/back-link";
import { CustomerCopyOnly } from "@/components/print/customer-copy";
import { NoDocument } from "@/components/print/no-document";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import {
  markAcknowledgementSentAtom,
  orderAcknowledgementQuery,
  salesOrdersKey,
} from "@/rpc/orders";

/**
 * The order acknowledgement for a sales order as the customer's PDF, made in the browser, to
 * email from orders@ (which marks it sent), print or download, or as text to copy into an email of
 * one's own, with "Mark sent" to record when it went to the customer. Refused without `prices.view`.
 */
export const Route = createFileRoute("/_staff/orders/$orderNo_/acknowledgement")({
  component: AcknowledgementPage,
});

function BackToOrder({ orderNo }: { readonly orderNo: number | null }) {
  return orderNo === null ? (
    <BackLink to="/orders">Order book</BackLink>
  ) : (
    <BackLink to="/orders/$orderNo" params={{ orderNo: String(orderNo) }}>
      Order {orderNo}
    </BackLink>
  );
}

function AcknowledgementPage() {
  const { orderNo } = Route.useParams();
  const no = recordNo(orderNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <NoDocument
        title="Order acknowledgement"
        back={<BackToOrder orderNo={null} />}
        why={`"${orderNo}" is not an order number.`}
      />
    );
  }
  const title = `Order acknowledgement ${no}`;
  const back = <BackToOrder orderNo={no} />;
  return (
    <CustomerCopyOnly title={title} back={back}>
      <ClientOnly fallback={<NoDocument title={title} back={back} />}>
        <AcknowledgementPrint orderNo={no} title={title} back={back} />
      </ClientOnly>
    </CustomerCopyOnly>
  );
}

function AcknowledgementPrint({
  orderNo,
  ...page
}: {
  readonly orderNo: number;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const result = useAtomValue(orderAcknowledgementQuery(orderNo));
  if (AsyncResult.isSuccess(result)) return <AcknowledgementLoaded ack={result.value} {...page} />;
  const why = `Order ${orderNo} was not found, or couldn't be loaded.`;
  return <NoDocument {...page} why={AsyncResult.isFailure(result) ? why : undefined} />;
}

function AcknowledgementLoaded({
  ack,
  title,
  back,
}: {
  readonly ack: OrderAcknowledgement;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const acks = useMemo(() => [ack], [ack]);
  const pdf = useAcknowledgementPdf(acks);
  const changes = changeTexts(ack);
  const emails = useDocumentEmails("acknowledgement", ack.orderNo);
  return (
    <PdfView
      pdf={pdf}
      fileName={acknowledgementsTitle(acks)}
      frameTitle="Order acknowledgement PDF"
      title={title}
      back={back}
      actions={
        <>
          <EmailAcknowledgementsButton acks={acks} />
          <CopyTextButton ack={ack} />
          <MarkSentButton ack={ack} />
        </>
      }
    >
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {ack.ackSentAt
          ? endOn(`Sent ${dateTime(ack.ackSentAt)}${ack.ackSentBy ? ` by ${ack.ackSentBy}` : ""}`)
          : "Not sent yet. Email it from here, or send it yourself (print, download or copy the text) and mark it sent."}
        {ack.changedSinceSent && " The order has changed since: send the customer this one."}
        {!ack.customerPo && " The customer's PO is missing: it asks them for it."}
      </p>
      {ack.changedSinceSent && changes.length > 0 && (
        <ul aria-label="Changed since sent" className="list-disc pl-5 text-sm">
          {changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      )}
      {ack.ackSentAt && !ack.changedSinceSent && <AfterSent orderNo={ack.orderNo} />}
      <SendWithIt ack={ack} />
      {emails.length > 0 && <EmailLog emails={emails} />}
    </PdfView>
  );
}

/** Where to go once the acknowledgement has gone out: the order again, or the next one. */
function AfterSent({ orderNo }: { readonly orderNo: number }) {
  const canEnter = useAccess().canCall("enterSalesOrder");
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" asChild>
        <Link to="/orders/$orderNo" params={{ orderNo: String(orderNo) }}>
          <ArrowLeftIcon />
          Back to order
        </Link>
      </Button>
      {canEnter && (
        <Button variant="outline" size="sm" asChild>
          <Link to="/orders/new">
            <PlusIcon />
            New order
          </Link>
        </Button>
      )}
    </div>
  );
}

/**
 * The spec documents marked "remind on acknowledgement" (PCKt001g): staff send them with it.
 * The acknowledgement prints their references as enclosed.
 */
function SendWithIt({ ack }: { readonly ack: OrderAcknowledgement }) {
  if (ack.documents.length === 0) return null;
  return (
    <section
      aria-label="Send with this acknowledgement"
      className="bg-warning-soft rounded-lg px-4 py-3 text-sm"
    >
      <h2 className="font-medium">Send with this acknowledgement</h2>
      <ul className="mt-1 space-y-1">
        {ack.documents.map((d) => (
          <li key={`${d.reference}-${d.lineNos.join(",")}`}>
            {/* A web link, as on the spec's Documents card; anything else is shown as text. */}
            {d.url && /^https?:\/\//.test(d.url) ? (
              <a href={d.url} target="_blank" rel="noreferrer" className="font-medium underline">
                {d.reference}
              </a>
            ) : (
              <span className="font-medium">{d.reference}</span>
            )}
            <span className="text-muted-foreground">
              {" "}
              · {d.lineNos.length === 1 ? "line" : "lines"} {d.lineNos.join(", ")}
              {d.notes ? ` · ${d.notes}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CopyTextButton({ ack }: { readonly ack: OrderAcknowledgement }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(acknowledgementText(ack));
          setCopied(true);
          toast.success("Acknowledgement copied");
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Couldn't copy", { description: "The browser blocked the clipboard." });
        }
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      Copy text
    </Button>
  );
}

function MarkSentButton({ ack }: { readonly ack: OrderAcknowledgement }) {
  const mark = useSave(markAcknowledgementSentAtom, [salesOrdersKey], (exit) => {
    toast.error("Couldn't mark it sent", { description: describeExit(exit) });
    return null;
  });
  const { canCall } = useAccess();
  if (!canCall("markOrderAcknowledgementSent")) return null;
  return (
    <Button
      variant={ack.ackSentAt ? "outline" : "default"}
      disabled={mark.busy}
      onClick={async () => {
        if (await mark.run({ orderNo: ack.orderNo }))
          toast.success(`Acknowledgement for order ${ack.orderNo} marked sent`);
      }}
    >
      <SendIcon />
      {ack.ackSentAt ? "Mark sent again" : "Mark sent"}
    </Button>
  );
}
