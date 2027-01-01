import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, OrderAcknowledgement } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, PrinterIcon, SendIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { EmailAcknowledgementsButton } from "@/components/orders/email-acknowledgement";
import { acknowledgementsTitle } from "@/components/orders/pdf/make-acknowledgement-pdf";
import { useAcknowledgementPdf } from "@/components/orders/pdf/use-acknowledgement-pdf";
import { PdfView } from "@/components/pdf/document-view";
import { CustomerCopyOnly } from "@/components/print/customer-copy";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { day, onlyParams } from "@/lib/search-params";
import {
  acknowledgementBatchQuery,
  markAcknowledgementsSentAtom,
  salesOrdersKey,
} from "@/rpc/orders";

/**
 * Order acknowledgements in one print run (OrderlineBOX's Order Acknowledgements, `PCKp033`):
 * the orders in a number range and an order date range (`?fromNo=&toNo=&from=&to=`) as one
 * PDF, each from a new page, lowest number first; `awaiting=1` keeps those never sent or changed since. "Mark all
 * sent" records that they went to the customers, and "Email customers" emails each theirs.
 */
interface AcknowledgementsSearch {
  readonly fromNo?: number;
  readonly toNo?: number;
  readonly from?: string;
  readonly to?: string;
  readonly awaiting?: boolean;
}

const isDate = (v: unknown): v is string => day(v) !== undefined;
const positive = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export const Route = createFileRoute("/_staff/orders/acknowledgements")({
  validateSearch: onlyParams((search: Record<string, unknown>): AcknowledgementsSearch => {
    const fromNo = positive(search.fromNo);
    const toNo = positive(search.toNo);
    return {
      ...(fromNo === undefined ? {} : { fromNo }),
      ...(toNo === undefined ? {} : { toNo }),
      ...(isDate(search.from) ? { from: search.from } : {}),
      ...(isDate(search.to) ? { to: search.to } : {}),
      ...(search.awaiting === true || search.awaiting === "1" || search.awaiting === 1
        ? { awaiting: true }
        : {}),
    };
  }),
  component: AcknowledgementsPage,
});

const TITLE = "Print acknowledgements";

function BackToOrders() {
  return (
    <Link
      to="/orders"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Order book
    </Link>
  );
}

function AcknowledgementsPage() {
  const search = Route.useSearch();
  const ranged =
    search.fromNo !== undefined ||
    search.toNo !== undefined ||
    search.from !== undefined ||
    search.to !== undefined;
  return (
    <CustomerCopyOnly title={TITLE} back={<BackToOrders />}>
      <ClientOnly
        fallback={
          <PrintShell title={TITLE} back={<BackToOrders />}>
            <DocumentSkeleton />
          </PrintShell>
        }
      >
        {ranged ? (
          <BatchPrint search={search} />
        ) : (
          <PrintShell title={TITLE} back={<BackToOrders />}>
            <RangeForm search={search} />
          </PrintShell>
        )}
      </ClientOnly>
    </CustomerCopyOnly>
  );
}

function BatchPrint({ search }: { readonly search: AcknowledgementsSearch }) {
  const result = useAtomValue(
    acknowledgementBatchQuery({
      ...(search.fromNo === undefined ? {} : { fromOrderNo: search.fromNo }),
      ...(search.toNo === undefined ? {} : { toOrderNo: search.toNo }),
      ...(search.from === undefined ? {} : { fromDate: search.from as IsoDate }),
      ...(search.to === undefined ? {} : { toDate: search.to as IsoDate }),
      ...(search.awaiting ? { awaitingOnly: true } : {}),
    }),
  );
  const form = <RangeForm search={search} />;
  const back = <BackToOrders />;
  if (AsyncResult.isFailure(result)) {
    const error = AsyncResult.error(result);
    const message =
      error._tag === "Some" && error.value._tag === "ValidationFailed"
        ? `${error.value.message}.`
        : "The acknowledgements couldn't be loaded.";
    return (
      <PrintShell title={TITLE} back={back}>
        {form}
        <PrintNotice title="Can't print" reasons={[message]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={TITLE} back={back}>
        {form}
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const acks = result.value;
  if (acks.length === 0) {
    return (
      <PrintShell title={TITLE} back={back}>
        {form}
        <PrintNotice title="Nothing to print" reasons={["No orders are in this range."]} />
      </PrintShell>
    );
  }
  return <BatchPdf acks={acks} form={form} back={back} />;
}

function BatchPdf({
  acks,
  form,
  back,
}: {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
  readonly form: ReactNode;
  readonly back: ReactNode;
}) {
  const pdf = useAcknowledgementPdf(acks);
  const unsent = acks.filter((a) => a.ackSentAt === null || a.changedSinceSent).length;
  const missingPo = acks.filter((a) => !a.customerPo).length;
  return (
    <PdfView
      pdf={pdf}
      fileName={acknowledgementsTitle(acks)}
      frameTitle="Order acknowledgements PDF"
      title={`${acks.length} ${acks.length === 1 ? "acknowledgement" : "acknowledgements"} to print`}
      back={back}
      actions={
        <>
          <EmailAcknowledgementsButton acks={acks} />
          <MarkAllSentButton acks={acks} />
        </>
      }
    >
      {form}
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {unsent === 0
          ? "All of these have been marked sent."
          : `${unsent} not sent yet, or changed since they were.`}
        {missingPo > 0 && ` ${missingPo} ask the customer for their PO.`}
      </p>
    </PdfView>
  );
}

function MarkAllSentButton({ acks }: { readonly acks: ReadonlyArray<OrderAcknowledgement> }) {
  const mark = useAtomSet(markAcknowledgementsSentAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const { canCall } = useAccess();
  const orderNos = acks.map((a) => a.orderNo);
  const [first, ...rest] = orderNos;
  if (first === undefined || !canCall("markOrderAcknowledgementsSent")) return null;
  return (
    <Button
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const exit = await mark({
          payload: { orderNos: [first, ...rest] },
          reactivityKeys: [salesOrdersKey],
        });
        setPending(false);
        if (Exit.isSuccess(exit)) {
          toast.success(
            `${orderNos.length} ${orderNos.length === 1 ? "acknowledgement" : "acknowledgements"} marked sent`,
          );
          return;
        }
        toast.error("Couldn't mark them sent", { description: describeExit(exit) });
      }}
    >
      <SendIcon />
      Mark all sent
    </Button>
  );
}

/** Order numbers from/to and order dates from/to; any may be left blank, not all. */
function RangeForm({ search }: { readonly search: AcknowledgementsSearch }) {
  const navigate = Route.useNavigate();
  const [fromNo, setFromNo] = useState(search.fromNo?.toString() ?? "");
  const [toNo, setToNo] = useState(search.toNo?.toString() ?? "");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [awaiting, setAwaiting] = useState(search.awaiting === true);
  const empty = fromNo === "" && toNo === "" && from === "" && to === "";
  return (
    <form
      className="bg-card grid gap-4 rounded-xl border p-4 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        const a = positive(fromNo);
        const b = positive(toNo);
        navigate({
          search: {
            ...(a === undefined ? {} : { fromNo: a }),
            ...(b === undefined ? {} : { toNo: b }),
            ...(isDate(from) ? { from } : {}),
            ...(isDate(to) ? { to } : {}),
            ...(awaiting ? { awaiting: true } : {}),
          },
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="ack-from-no">From order no.</Label>
        <Input
          reads="text"
          id="ack-from-no"
          inputMode="numeric"
          value={fromNo}
          onChange={(e) => setFromNo(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="ack-to-no">To order no.</Label>
        <Input
          reads="text"
          id="ack-to-no"
          inputMode="numeric"
          value={toNo}
          onChange={(e) => setToNo(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="ack-from-date">Ordered from</Label>
        <Input
          id="ack-from-date"
          type="date"
          data-shows-only
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="ack-to-date">Ordered to</Label>
        <Input
          id="ack-to-date"
          type="date"
          data-shows-only
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      <div className="flex items-center gap-2 sm:col-span-3">
        <Checkbox
          id="ack-awaiting"
          checked={awaiting}
          onCheckedChange={(checked) => setAwaiting(checked === true)}
        />
        <Label htmlFor="ack-awaiting" className="font-normal">
          Only those not sent yet, or changed since
        </Label>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={empty}>
          <PrinterIcon />
          Show acknowledgements
        </Button>
      </div>
    </form>
  );
}
