import { useAtomValue } from "@effect/atom-react";
import type { GoodsReceiptTag, GoodsReceiptTags } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/pdf-view";
import { BackLink } from "@/components/print/back-link";
import { NoDocument } from "@/components/print/no-document";
import { PrintButton, PrintNotice, PrintShell } from "@/components/print/print-page";
import type { LabelPallet, LabelSheet } from "@/components/production/pallet-label-run";
import { makeReceiptTagsPdf } from "@/components/production/production-pdf";
import { TickLabel } from "@/components/tick-box";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNumber } from "@/lib/format";
import { describePartNo } from "@/lib/units";
import { goodsReceiptTagsAtom } from "@/rpc/purchasing";

/** Load tags are for a goods received note; back to it, or to the list. */
export function BackToReceipt({ grnNo }: { readonly grnNo: number | null }) {
  return grnNo === null ? (
    <BackLink to="/goods-in">Goods in</BackLink>
  ) : (
    <BackLink to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }}>
      Goods received note {grnNo}
    </BackLink>
  );
}

/** What came in: board by its grade and size in inches, never the sixteenths in its part number. */
const goodsOf = (line: GoodsReceiptTag) =>
  line.sheets == null
    ? [line.partNo, line.description].filter(Boolean).join(" · ")
    : describePartNo(line.partNo);

/** What a line's tags say, as a finished pallet's label takes it from its job sheet. */
const sheetOf = (line: GoodsReceiptTag): LabelSheet => ({
  partNo: line.partNo,
  description: line.sheets == null ? line.description : describePartNo(line.partNo),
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
  sheets: line.sheets != null,
});

/** The most tags one line of board prints. */
const MAX_STACKS = 99;

/** The stacks `sheets` came in at `each` a stack, the last with the rest; one stack when unsaid. */
export const stacksOf = (sheets: number, each: number | null): ReadonlyArray<number> => {
  if (each === null || each <= 0 || each >= sheets) return [sheets];
  const stacks = Math.ceil(sheets / each);
  return stacks > MAX_STACKS
    ? [sheets]
    : Array.from({ length: stacks }, (_, i) => (i < stacks - 1 ? each : sheets - each * i));
};

/**
 * The load tags of what a goods receipt put into stock, one a letter page: for each pallet still in
 * stock, and for each stack of board.
 */
export function ReceiptTagsPrint({ grnNo }: { readonly grnNo: number }) {
  const result = useAtomValue(goodsReceiptTagsAtom(grnNo));
  const title = `Load tags for goods received note ${grnNo}`;
  const back = <BackToReceipt grnNo={grnNo} />;
  if (AsyncResult.isSuccess(result)) {
    return <LoadedTags receipt={result.value} title={title} back={back} />;
  }
  const why = AsyncResult.isFailure(result)
    ? `Goods received note ${grnNo} was not found.`
    : undefined;
  return <NoDocument title={title} back={back} why={why} />;
}

/** The ids left out, and how to leave one out or put it back. */
function useLeftOut() {
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  const include = (id: number, on: boolean) =>
    setIds((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  return [ids, include] as const;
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
  const [skipped, tagPallet] = useLeftOut();
  /** Sheets in a stack by receipt line, as typed; a line not in it came in one stack. */
  const [stacked, setStacked] = useState<Readonly<Record<number, string>>>({});
  const [leftOut, tagLine] = useLeftOut();

  const createdAt = new Date(`${receipt.receivedOn}T12:00:00Z`);
  const lines = receipt.lines.map((line) => {
    const sheet = sheetOf(line);
    if (line.sheets != null) {
      const each = Number(stacked[line.grnLineId] ?? "");
      const all = stacksOf(line.sheets, Number.isInteger(each) && each > 0 ? each : null).map(
        (quantity): LabelPallet => ({
          palletId: null,
          partNo: line.forPartNo ?? "Stock board",
          quantity,
          createdAt,
        }),
      );
      return { sheet, all, pallets: leftOut.has(line.grnLineId) ? [] : all };
    }
    const all = line.pallets.map(({ palletId, quantity }) => ({
      palletId,
      partNo: line.partNo,
      quantity,
      createdAt,
    }));
    return { sheet, all, pallets: all.filter((p) => !skipped.has(p.palletId)) };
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
      <NoDocument
        title={title}
        back={back}
        heading="Nothing to print"
        why="Nothing from this receipt is in stock. Rolls and goods that aren't stocked get no load tag."
      />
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
            <span className="font-medium">{goodsOf(line)}</span>
            {line.sheets != null && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <TickLabel
                  className=""
                  checked={!leftOut.has(line.grnLineId)}
                  onChange={(on) => tagLine(line.grnLineId, on)}
                >
                  {formatNumber(line.sheets)} sheets
                  {line.woNo !== null && ` for job ${line.woNo}`}
                </TickLabel>
                <Label className="font-normal">
                  Sheets in a stack
                  <Input
                    inputMode="numeric"
                    className="h-8 w-24 text-right tabular"
                    aria-label={`Sheets in a stack of ${goodsOf(line)}`}
                    placeholder={String(line.sheets)}
                    value={stacked[line.grnLineId] ?? ""}
                    onChange={(e) =>
                      setStacked((prev) => ({ ...prev, [line.grnLineId]: e.target.value }))
                    }
                  />
                </Label>
                {line.sheets / Number(stacked[line.grnLineId] || line.sheets) > MAX_STACKS && (
                  <span className="text-warning-ink">
                    That is more than {MAX_STACKS} stacks: check the count.
                  </span>
                )}
              </div>
            )}
            {line.pallets.length > 0 && (
              <ul className="flex flex-wrap gap-x-6 gap-y-2">
                {line.pallets.map((p) => (
                  <li key={p.palletId}>
                    <TickLabel
                      className=""
                      checked={!skipped.has(p.palletId)}
                      onChange={(on) => tagPallet(p.palletId, on)}
                    >
                      Pallet {p.palletId}
                      <span className="text-muted-foreground tabular">
                        {formatNumber(p.quantity)}
                      </span>
                    </TickLabel>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </fieldset>
      {count === 0 ? (
        <PrintNotice title="Nothing to print" reasons={["Tick what to tag."]} />
      ) : (
        <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title={`${title} PDF`} />
      )}
    </PrintShell>
  );
}
