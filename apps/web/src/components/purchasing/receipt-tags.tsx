import { useAtomValue } from "@effect/atom-react";
import type { GoodsReceiptTag, GoodsReceiptTags } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import type { LabelPallet, LabelSheet } from "@/components/production/pallet-label-run";
import { makeReceiptTagsPdf } from "@/components/production/production-pdf";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatNumber } from "@/lib/format";
import { goodsReceiptTagsAtom } from "@/rpc/purchasing";

/** Load tags are for a goods received note; back to it, or to the list. */
export function BackToReceipt({ grnNo }: { readonly grnNo: number | null }) {
  const look = "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return grnNo === null ? (
    <Link to="/goods-in" className={look}>
      <ArrowLeftIcon className="size-3.5" />
      Goods in
    </Link>
  ) : (
    <Link to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }} className={look}>
      <ArrowLeftIcon className="size-3.5" />
      Goods received note {grnNo}
    </Link>
  );
}

/** What a line's tags say, as a finished pallet's label takes it from its job sheet. */
const sheetOf = (line: GoodsReceiptTag): LabelSheet => ({
  partNo: line.partNo,
  description: line.description,
  customerName: line.customerName,
  customerRef: line.customerRef,
  customerPo: line.customerPo,
  orderNo: line.orderNo,
  lineNo: line.orderLineNo,
  sample: null,
  deliveryAddress: null,
  invoiceAddress: null,
  length16ths: line.length16ths,
  width16ths: line.width16ths,
  depth16ths: line.depth16ths,
  bundled: line.bundled,
  bundleQty: line.bundleQty,
  woNo: line.woNo,
  received: true,
});

/**
 * The load tags of the pallets a goods receipt put into stock: one a letter page, as a finished
 * pallet's label looks, with the supplier and our PO, and the day the goods came in. Every
 * pallet still in stock is ticked.
 */
export function ReceiptTagsPrint({ grnNo }: { readonly grnNo: number }) {
  const result = useAtomValue(goodsReceiptTagsAtom(grnNo));
  const title = `Load tags for goods received note ${grnNo}`;
  const back = <BackToReceipt grnNo={grnNo} />;
  if (AsyncResult.isSuccess(result)) {
    return <LoadedTags receipt={result.value} title={title} back={back} />;
  }
  return (
    <PrintShell title={title} back={back}>
      {AsyncResult.isFailure(result) ? (
        <PrintNotice
          title="Can't print"
          reasons={[`Goods received note ${grnNo} was not found.`]}
        />
      ) : (
        <DocumentSkeleton />
      )}
    </PrintShell>
  );
}

function LoadedTags({
  receipt,
  title,
  back,
}: {
  readonly receipt: GoodsReceiptTags;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number, on: boolean) =>
    setSkipped((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });

  const lines = receipt.lines.map((line) => {
    const all = line.pallets.map(
      ({ palletId, quantity }): LabelPallet => ({
        palletId,
        partNo: line.partNo,
        quantity,
        createdAt: new Date(`${receipt.receivedOn}T12:00:00Z`),
      }),
    );
    return {
      sheet: sheetOf(line),
      all,
      pallets: all.filter((p) => p.palletId !== null && !skipped.has(p.palletId)),
    };
  });
  const count = lines.reduce((sum, line) => sum + line.pallets.length, 0);
  const printKey = JSON.stringify(lines);
  const make = useMemo(
    () =>
      count === 0
        ? null
        : () =>
            makeReceiptTagsPdf(title, lines, {
              supplier: { poNo: receipt.poNo, supplierName: receipt.supplierName },
            }),
    [title, printKey, receipt.poNo, receipt.supplierName],
  );
  const pdf = usePdf(make);
  const view = usePdfFrame(pdf);
  if (receipt.lines.length === 0) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={[
            "No pallet from this receipt is in stock. Board, rolls and goods that aren't stocked get no load tag.",
          ]}
        />
      </PrintShell>
    );
  }
  return (
    <PrintShell
      title={title}
      back={back}
      fileName={title}
      actions={
        <>
          <DownloadPdf url={view.url} fileName={title} />
          <PrintButton
            disabled={count === 0 || !view.ready}
            print={view.print}
            label={count === 1 ? "Print 1 tag" : `Print ${count} tags`}
          />
        </>
      }
    >
      <fieldset className="bg-card shadow-card grid gap-3 rounded-xl p-4 text-sm print:hidden">
        <legend className="sr-only">Pallets to tag</legend>
        {receipt.lines.map((line) => (
          <div key={line.grnLineId} className="grid gap-1.5">
            <span className="font-medium">
              {line.partNo}
              {line.description ? ` · ${line.description}` : ""}
            </span>
            <ul className="flex flex-wrap gap-x-6 gap-y-2">
              {line.pallets.map((p) => (
                <li key={p.palletId}>
                  <Label className="font-normal">
                    <Checkbox
                      checked={!skipped.has(p.palletId)}
                      onCheckedChange={(v) => toggle(p.palletId, v === true)}
                    />
                    Pallet {p.palletId}
                    <span className="text-muted-foreground tabular">
                      {formatNumber(p.quantity)}
                    </span>
                  </Label>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </fieldset>
      {count === 0 ? (
        <PrintNotice title="Nothing to print" reasons={["Tick a pallet to tag."]} />
      ) : (
        <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title={`${title} PDF`} />
      )}
    </PrintShell>
  );
}
