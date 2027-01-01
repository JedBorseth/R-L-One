import { useAtomValue } from "@effect/atom-react";
import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturn,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import {
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
  SectionHeading,
} from "@/components/print/print-page";
import { formatDate, formatNumber } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { customerReturnAtom } from "@/rpc/customer-returns";

/**
 * A customer return's returns note, then one label per pallet the goods went back into stock
 * on, so the pallets can be told apart in the warehouse. Printing records nothing.
 */
export const Route = createFileRoute("/_staff/returns/$returnNo_/print")({
  component: ReturnsNotePrintPage,
});

function BackToReturn({ returnNo }: { readonly returnNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return returnNo === null ? (
    <Link to="/returns" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Customer returns
    </Link>
  ) : (
    <Link to="/returns/$returnNo" params={{ returnNo: String(returnNo) }} className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Return {returnNo}
    </Link>
  );
}

function ReturnsNotePrintPage() {
  const { returnNo } = Route.useParams();
  const no = recordNo(returnNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Returns note" back={<BackToReturn returnNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${returnNo}" is not a return number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Return ${no}`} back={<BackToReturn returnNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <ReturnsNotePrint returnNo={no} />
    </ClientOnly>
  );
}

function ReturnsNotePrint({ returnNo }: { readonly returnNo: number }) {
  const result = useAtomValue(customerReturnAtom(returnNo));
  const title = `Return ${returnNo}`;
  const back = <BackToReturn returnNo={returnNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Return ${returnNo} was not found.`]} />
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
  const r = result.value;
  if (r.cancelledAt !== null) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Return ${returnNo} is cancelled.`]} />
      </PrintShell>
    );
  }
  const restocked = r.lines.filter((l) => l.palletId !== null);
  return (
    <PrintShell title={title} back={back} actions={<PrintButton />}>
      <ReturnsNote ret={r} />
      {restocked.map((line, index) => (
        <PrintSheet key={line.id} label={`Pallet label ${index + 1}`} className="break-before-page">
          <div className="flex min-h-[6in] flex-col justify-between gap-6 border-4 border-foreground p-6">
            <div className="text-2xl font-bold tracking-[0.08em] uppercase">Returned goods</div>
            <div className="space-y-2">
              <div className="font-mono text-4xl font-bold">{line.partNo}</div>
              <div className="text-lg">{line.description}</div>
            </div>
            <div className="text-5xl font-bold tabular-nums">{formatNumber(line.quantity)}</div>
            <FactList
              className="text-base"
              facts={[
                ["Pallet", `#${line.palletId}`],
                ["Return", String(r.returnNo)],
                ["Customer", r.customerCode],
                ["Order", `${line.orderNo}/${line.lineNo}`],
                ["Returned on", formatDate(r.returnedOn)],
                ["Location", r.locationCode ?? "—"],
              ]}
            />
            <div className="text-muted-foreground text-xs">
              Label {index + 1} of {restocked.length}
            </div>
          </div>
        </PrintSheet>
      ))}
    </PrintShell>
  );
}

function ReturnsNote({ ret: r }: { readonly ret: CustomerReturn }) {
  return (
    <PrintSheet label="Returns note">
      <Letterhead title="Returns note" subtitle="Goods returned by the customer">
        <FactList
          facts={[
            ["Return", String(r.returnNo)],
            ["Returned on", formatDate(r.returnedOn)],
            ["BOL", String(r.despatchNo)],
            ...(r.invoiceNo ? [["Invoice", String(r.invoiceNo)] as const] : []),
            ...(r.creditNoteNo && r.creditNoteStatus !== "void"
              ? [["Credit note", String(r.creditNoteNo)] as const]
              : []),
          ]}
        />
      </Letterhead>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 print:grid-cols-2">
        <div>
          <SectionHeading>Customer</SectionHeading>
          <p className="font-medium">{r.customerName}</p>
          <p className="text-muted-foreground font-mono text-xs">{r.customerCode}</p>
        </div>
        <div>
          <SectionHeading>Reason</SectionHeading>
          <p className="font-medium">{CUSTOMER_RETURN_REASON_LABELS[r.reason]}</p>
          {r.notes && <p className="whitespace-pre-line">{r.notes}</p>}
        </div>
      </div>
      <table className="mt-5 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-foreground text-left text-xs uppercase">
            <th className="py-1.5 pr-2">Order</th>
            <th className="py-1.5 pr-2">Item</th>
            <th className="py-1.5 pr-2">Description</th>
            <th className="py-1.5 pr-2 text-right">Quantity</th>
            <th className="py-1.5 pr-2">Goods</th>
            <th className="py-1.5">Pallet</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id} className="border-b align-top">
              <td className="py-1.5 pr-2 font-mono">
                {l.orderNo}/{l.lineNo}
              </td>
              <td className="py-1.5 pr-2 font-mono">{l.partNo}</td>
              <td className="py-1.5 pr-2">{l.description}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatNumber(l.quantity)}</td>
              <td className="py-1.5 pr-2">{CUSTOMER_RETURN_DISPOSITION_LABELS[l.disposition]}</td>
              <td className="py-1.5 font-mono">{l.palletId ? `#${l.palletId}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-4 text-sm">
        {r.reopenLines
          ? "The order lines reopened: the goods will be shipped again."
          : "The order lines stay as they were."}
        {r.locationCode ? ` Restocked to ${r.locationCode}.` : ""}
      </p>
      <div className="mt-10 grid grid-cols-2 gap-8 text-sm">
        <div className="border-t pt-1">Received by</div>
        <div className="border-t pt-1">Date</div>
      </div>
    </PrintSheet>
  );
}
