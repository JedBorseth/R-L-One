import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings, SupplierReturn } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BackLink } from "@/components/print/back-link";
import { NoDocument } from "@/components/print/no-document";
import {
  AddressBlock,
  type AddressLike,
  FactList,
  Letterhead,
  PrintButton,
  PrintSheet,
  PrintShell,
  SectionHeading,
} from "@/components/print/print-page";
import { companyAddress, orderAddress } from "@/components/purchasing/po-wording";
import { SupplierDetails } from "@/components/purchasing/supplier-details";
import { formatDate, formatNumber } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { returnUnit } from "@/lib/units";
import { useLoaded } from "@/lib/use-loaded";
import { companySettingsAtom } from "@/rpc/invoices";
import { purchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * A returns note (OrderlineBOX `PCKt001err` Return): the sheet that goes back to the supplier with
 * the goods. Printing records nothing.
 */
export const Route = createFileRoute("/_staff/supplier-returns/$returnId/print")({
  component: ReturnsNotePage,
});

const returnAtom = (id: number) =>
  RlOneClient.query("listSupplierReturns", { id, limit: 1 }, { reactivityKeys: [purchasingKey] });

const toReturns = <BackLink to="/reports/supplier-returns">Supplier returns</BackLink>;
const toReceipt = (grnNo: number) => (
  <BackLink to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }}>
    GRN {grnNo}
  </BackLink>
);

function ReturnsNotePage() {
  const { returnId } = Route.useParams();
  const id = recordNo(returnId);
  if (!Number.isInteger(id) || id <= 0) {
    return (
      <NoDocument
        title="Returns note"
        back={toReturns}
        why={`"${returnId}" is not a return number.`}
      />
    );
  }
  return (
    <ClientOnly fallback={<NoDocument title={`Returns note ${id}`} back={toReturns} />}>
      <ReturnsNotePrint id={id} />
    </ClientOnly>
  );
}

function ReturnsNotePrint({ id }: { readonly id: number }) {
  const result = useAtomValue(returnAtom(id));
  const title = `Returns note ${id}`;
  if (!AsyncResult.isSuccess(result)) {
    const why = AsyncResult.isFailure(result) ? `Return ${id} could not be loaded.` : undefined;
    return <NoDocument title={title} back={toReturns} why={why} />;
  }
  const [ret] = result.value;
  if (!ret) {
    return <NoDocument title={title} back={toReturns} why={`Return ${id} was not found.`} />;
  }
  if (ret.cancelledAt !== null) {
    return (
      <NoDocument title={title} back={toReceipt(ret.grnNo)} why={`Return ${id} is cancelled.`} />
    );
  }
  return <ReturnsNoteFor ret={ret} title={title} />;
}

function ReturnsNoteFor({ ret, title }: { readonly ret: SupplierReturn; readonly title: string }) {
  const order = useLoaded(purchaseOrderAtom(ret.poNo));
  const company = useLoaded(companySettingsAtom);
  return (
    <PrintShell title={title} back={toReceipt(ret.grnNo)} actions={<PrintButton />}>
      <SupplierDetails supplierCode={ret.supplierCode}>
        {(supplier, addresses) => (
          <ReturnsNoteDocument
            ret={ret}
            to={
              order
                ? orderAddress(order, supplier, addresses)
                : {
                    name: ret.supplierName,
                    lines: supplier?.addressLines ?? [],
                    city: supplier?.city ?? "",
                    region: supplier?.region ?? "",
                    postcode: supplier?.postcode ?? "",
                    country: supplier?.country ?? "CA",
                  }
            }
            company={company}
          />
        )}
      </SupplierDetails>
    </PrintShell>
  );
}

/** What the supplier is asked to do about the goods. */
const request = (ret: SupplierReturn) =>
  ret.expectReplacement
    ? "Please send a replacement for these goods against the same purchase order."
    : ret.retainStock
      ? "We are keeping these goods. Please issue a credit note for them."
      : "Please issue a credit note for these goods.";

function ReturnsNoteDocument({
  ret,
  to,
  company,
}: {
  readonly ret: SupplierReturn;
  readonly to: AddressLike;
  readonly company: CompanySettings | null;
}) {
  const from = companyAddress(company);
  return (
    <PrintSheet label={`Returns note ${ret.id}`} className="space-y-4 text-[12px]">
      <Letterhead
        title="Returns note"
        from={
          <div className="text-muted-foreground text-[11px] leading-tight">
            <AddressBlock address={from} />
            {company?.email && <div>{company.email}</div>}
          </div>
        }
      >
        <FactList
          className="text-[12px]"
          facts={[
            ["Return no.", <span className="font-mono">{ret.id}</span>],
            ["Date", formatDate(ret.returnedOn)],
            ["Account", ret.supplierCode],
            ["Our PO", `${ret.poNo} line ${ret.lineNo}`],
            ["Our GRN", String(ret.grnNo)],
            ...(ret.supplierAdviceNo
              ? [["Your delivery note", ret.supplierAdviceNo] as const]
              : []),
            ["Received", formatDate(ret.receivedOn)],
          ]}
        />
      </Letterhead>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <SectionHeading>To</SectionHeading>
          <AddressBlock address={to} />
        </div>
        <div>
          <SectionHeading>From</SectionHeading>
          <AddressBlock address={from} />
        </div>
      </div>

      <table className="w-full border-collapse text-[12px]" aria-label="Goods returned">
        <thead>
          <tr className="border-foreground border-b text-left">
            <th className="py-1 pr-2 font-semibold">Item</th>
            <th className="py-1 pr-2 font-semibold">Description</th>
            <th className="py-1 text-right font-semibold">Quantity returned</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b align-top">
            <td className="py-1.5 pr-2 font-mono">{ret.partNo ?? "—"}</td>
            <td className="py-1.5 pr-2">{ret.description}</td>
            <td className="py-1.5 text-right tabular-nums">
              {formatNumber(ret.quantity)} {returnUnit(ret)}
            </td>
          </tr>
        </tbody>
      </table>

      <div>
        <SectionHeading>Reason for return</SectionHeading>
        <p className="whitespace-pre-wrap">{ret.reason}</p>
      </div>
      <p className="font-medium">{request(ret)}</p>

      <div className="grid grid-cols-2 gap-8 pt-8">
        <div className="border-foreground border-t pt-1 text-[11px]">
          Sent by{ret.createdByName ? `: ${ret.createdByName}` : ""}
        </div>
        <div className="border-foreground border-t pt-1 text-[11px]">
          Received by (supplier), date
        </div>
      </div>
    </PrintSheet>
  );
}
