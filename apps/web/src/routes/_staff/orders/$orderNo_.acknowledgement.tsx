import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { OrderAcknowledgement } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, CheckIcon, CopyIcon, PlusIcon, SendIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AcknowledgementDocument,
  acknowledgementText,
} from "@/components/orders/acknowledgement-document";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import {
  markAcknowledgementSentAtom,
  orderAcknowledgementQuery,
  salesOrdersKey,
} from "@/rpc/orders";

/**
 * The order acknowledgement for a sales order, ready to print or copy into an email, with
 * "Mark sent" to record when it went to the customer. Staff without `prices.view` see it
 * without prices.
 */
export const Route = createFileRoute("/_staff/orders/$orderNo_/acknowledgement")({
  component: AcknowledgementPage,
});

function BackToOrder({ orderNo }: { readonly orderNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return orderNo === null ? (
    <Link to="/orders" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Order book
    </Link>
  ) : (
    <Link to="/orders/$orderNo" params={{ orderNo: String(orderNo) }} className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Order {orderNo}
    </Link>
  );
}

function AcknowledgementPage() {
  const { orderNo } = Route.useParams();
  const no = Number(orderNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Order acknowledgement" back={<BackToOrder orderNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${orderNo}" is not an order number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Order acknowledgement ${no}`} back={<BackToOrder orderNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <AcknowledgementPrint orderNo={no} />
    </ClientOnly>
  );
}

function AcknowledgementPrint({ orderNo }: { readonly orderNo: number }) {
  const result = useAtomValue(orderAcknowledgementQuery(orderNo));
  const title = `Order acknowledgement ${orderNo}`;
  const back = <BackToOrder orderNo={orderNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`Order ${orderNo} was not found, or couldn't be loaded.`]}
        />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const ack = result.value;
  return (
    <PrintShell
      title={title}
      back={back}
      actions={
        <>
          <CopyTextButton ack={ack} />
          <PrintButton />
          <MarkSentButton ack={ack} />
        </>
      }
    >
      <p className="text-muted-foreground text-sm print:hidden" aria-live="polite">
        {ack.ackSentAt
          ? `Sent ${dateTime(ack.ackSentAt)}${ack.ackSentBy ? ` by ${ack.ackSentBy}` : ""}.`
          : "Not sent yet. Print it or copy the text into an email, then mark it sent."}
        {ack.changedSinceSent &&
          " The order has changed since: send the customer this one and mark it sent again."}
        {!ack.customerPo && " The customer's PO is missing: it asks them for it."}
      </p>
      {ack.ackSentAt && !ack.changedSinceSent && <AfterSent orderNo={orderNo} />}
      <SendWithIt ack={ack} />
      <AcknowledgementDocument ack={ack} />
    </PrintShell>
  );
}

/** Where to go once the acknowledgement has gone out: the order again, or the next one. */
function AfterSent({ orderNo }: { readonly orderNo: number }) {
  const canEnter = useAccess().canCall("enterSalesOrder");
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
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
      className="bg-warning-soft rounded-lg px-4 py-3 text-sm print:hidden"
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
  const mark = useAtomSet(markAcknowledgementSentAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const { canCall } = useAccess();
  if (ack.status === "cancelled" || !canCall("markOrderAcknowledgementSent")) return null;
  return (
    <Button
      variant={ack.ackSentAt ? "outline" : "default"}
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const exit = await mark({
          payload: { orderNo: ack.orderNo },
          reactivityKeys: [salesOrdersKey],
        });
        setPending(false);
        if (Exit.isSuccess(exit)) {
          toast.success(`Acknowledgement for order ${ack.orderNo} marked sent`);
          return;
        }
        const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        toast.error("Couldn't mark it sent", {
          description: error?._tag === "InvalidState" ? `The ${error.message}.` : undefined,
        });
      }}
    >
      <SendIcon />
      {ack.ackSentAt ? "Mark sent again" : "Mark sent"}
    </Button>
  );
}
