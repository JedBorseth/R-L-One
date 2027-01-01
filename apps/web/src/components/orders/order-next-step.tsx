import { useAtomValue } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FileCheckIcon, FileWarningIcon, PrinterIcon, ReceiptTextIcon } from "lucide-react";
import { NextStep } from "@/components/app/next-step";
import { ReadyToShipStep, useReadyToShip } from "@/components/despatch/ready-to-ship";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { daysBetween } from "@/lib/format";
import { useToday } from "@/lib/today";
import { queryIf } from "@/rpc/allowed";
import { orderAcknowledgementQuery, orderInvoicesQuery } from "@/rpc/orders";
import { orderLineJobsQuery } from "@/rpc/production";
import { changeTexts } from "./acknowledgement-wording";

/**
 * How long after an order is entered its acknowledgement and job sheets are offered. An older
 * order without them, such as one brought over from OrderlineBOX, had them some other way.
 */
const NEW_FOR_DAYS = 14;

/**
 * What usually comes next for an order, of what this user can do: ship what is ready, send its
 * acknowledgement, print its job sheets, or issue the invoice its shipping raised.
 */
export function OrderNextStep({ order }: { readonly order: SalesOrder }) {
  return (
    <>
      {order.status === "open" && order.ackChangedSinceSent && <ChangedSinceSent order={order} />}
      <UsualNextStep order={order} />
    </>
  );
}

/** The customer holds an acknowledgement that no longer says what the order does. */
function ChangedSinceSent({ order }: { readonly order: SalesOrder }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("getOrderAcknowledgement"), () => orderAcknowledgementQuery(order.orderNo)),
  );
  const ack = AsyncResult.isSuccess(result) ? result.value : null;
  const changes = ack ? changeTexts(ack) : [];
  return (
    <section
      aria-label="Changed since the acknowledgement"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <FileWarningIcon className="size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p>
          The order changed after its acknowledgement was sent, so the customer has the old one.
        </p>
        {changes.length > 0 && (
          <ul className="list-disc pl-5">
            {changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        )}
      </div>
      {canCall("markOrderAcknowledgementSent") && (
        <Button size="sm" asChild>
          <Link to="/orders/$orderNo/acknowledgement" params={{ orderNo: String(order.orderNo) }}>
            Send revised acknowledgement
          </Link>
        </Button>
      )}
    </section>
  );
}

function UsualNextStep({ order }: { readonly order: SalesOrder }) {
  const { canCall } = useAccess();
  const today = useToday();
  const open = order.status === "open";
  const isNew = open && daysBetween(order.orderDate, today) <= NEW_FOR_DAYS;
  const ready = useReadyToShip(open ? order.orderNo : null);
  const canPrint = isNew && canCall("markJobSheetPrinted") && canCall("listOrderLineJobs");
  const jobsResult = useAtomValue(
    queryIf(canPrint, () => orderLineJobsQuery(order.orderNo, today)),
  );
  const canIssue = canCall("issueInvoices") && canCall("listInvoices");
  const invoicesResult = useAtomValue(queryIf(canIssue, () => orderInvoicesQuery(order.orderNo)));

  if (ready && ready.quantity > 0) return <ReadyToShipStep ready={ready} />;

  if (isNew && order.ackSentAt === null && canCall("markOrderAcknowledgementSent")) {
    return (
      <NextStep
        icon={FileCheckIcon}
        action={
          <Button size="sm" asChild>
            <Link to="/orders/$orderNo/acknowledgement" params={{ orderNo: String(order.orderNo) }}>
              Send acknowledgement
            </Link>
          </Button>
        }
      >
        The customer hasn't been sent an acknowledgement yet.
      </NextStep>
    );
  }

  const unprinted = (AsyncResult.isSuccess(jobsResult) ? (jobsResult.value ?? []) : [])
    .filter((job) => job.status === "open" && job.jobSheetPrintedAt === null)
    .map((job) => job.woNo);
  if (unprinted.length > 0) {
    const one = unprinted.length === 1;
    return (
      <NextStep
        icon={PrinterIcon}
        action={
          <Button size="sm" asChild>
            <Link to="/production/print" search={{ wos: unprinted.join(",") }}>
              {one ? "Print job sheet" : `Print ${unprinted.length} job sheets`}
            </Link>
          </Button>
        }
      >
        {one
          ? `Job ${unprinted[0]} can't start until its sheet is printed.`
          : `${unprinted.length} jobs can't start until their sheets are printed.`}
      </NextStep>
    );
  }

  const [toIssue] = (
    AsyncResult.isSuccess(invoicesResult) ? (invoicesResult.value ?? []) : []
  ).filter((invoice) => invoice.status === "pending");
  if (toIssue !== undefined) {
    return (
      <NextStep
        icon={ReceiptTextIcon}
        action={
          <Button size="sm" asChild>
            <Link to="/invoices/$invoiceNo" params={{ invoiceNo: String(toIssue.invoiceNo) }}>
              {toIssue.type === "credit_note" ? "Open credit note" : "Open invoice"}
            </Link>
          </Button>
        }
      >
        {toIssue.type === "credit_note" ? "Credit note" : "Invoice"} {toIssue.invoiceNo} is waiting
        to be issued.
      </NextStep>
    );
  }
  return ready && <ReadyToShipStep ready={ready} />;
}
