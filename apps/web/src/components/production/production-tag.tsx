import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { PrinterReminder } from "@/components/print/printer-reminder";
import { makeProductionTagsPdf } from "@/components/production/production-pdf";
import { type TagRun, tagQuantities } from "@/components/production/production-tag-run";
import { MAX_TAGS } from "@/components/production/tag-limit";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { itemFlagsAtom } from "@/rpc/item-flags";
import { jobSheetQuery } from "@/rpc/production";

/**
 * Production tags (Trello card 103): a tag on each pallet of work in process, so it can be
 * followed from station to station. It is a label only: printing one makes no pallet and moves
 * no stock, and nobody scans it at each move (pallets are tracked only for finished boxes,
 * Trello card 71). It is drawn unlike the finished-goods pallet label, with a striped band
 * saying it is not for shipping, so work in process is never loaded by mistake, and it folds
 * over the product the way a pallet label does (pdf/production-tag-pdf.tsx). The tags are one
 * PDF made in the browser, one tag a letter page.
 */

const whole = (text: string, max: number) => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
};

/** Left blank on purpose, not something the browser can't read as a number. */
const isEmptyBox = (box: HTMLInputElement) => box.value === "" && !box.validity.badInput;

/** The print page: how many pallets and how many on each, then the tags, one to a page. */
export function ProductionTagsPrint({
  woNo,
  run,
  back,
  autoPrint,
  onRunChange,
}: {
  readonly woNo: number;
  readonly run: TagRun;
  readonly back: ReactNode;
  readonly autoPrint: boolean;
  readonly onRunChange: (run: TagRun) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  const flagsResult = useAtomValue(itemFlagsAtom);
  // The boxes that can't be read: the tags still show the last good figures, so none print.
  const [bad, setBad] = useState<ReadonlySet<keyof TagRun>>(new Set());
  const mark = (field: keyof TagRun, isBad: boolean) =>
    setBad((was) => {
      const next = new Set(was);
      if (isBad) next.add(field);
      else next.delete(field);
      return next;
    });
  const title = `Production tags for job ${woNo}`;
  const fileName = `Production tags ${woNo}`;
  const quantitiesKey = tagQuantities(run).join(",");
  // The PDF, once the job and the item flags have loaded (a failed flags load prints none).
  const make = useMemo(() => {
    if (!AsyncResult.isSuccess(result) || AsyncResult.isInitial(flagsResult)) return null;
    const sheet = result.value;
    const ids = sheet.flagIds ?? [];
    const flags = AsyncResult.isSuccess(flagsResult)
      ? flagsResult.value.flags.filter((f) => ids.includes(f.id))
      : [];
    const quantities = tagQuantities(run);
    return () => makeProductionTagsPdf(sheet, flags, quantities, run.seq);
  }, [result, flagsResult, quantitiesKey, run.seq]);
  const pdf = usePdf(make);
  const view = usePdfFrame(pdf);
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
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
  return (
    <PrintShell
      title={title}
      back={back}
      fileName={fileName}
      actions={
        <>
          <Label className="text-sm font-normal">
            Pallets
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_TAGS}
              className="h-9 w-20"
              aria-label="Pallets"
              aria-invalid={bad.has("pallets") || undefined}
              defaultValue={run.pallets}
              onChange={(e) => {
                const pallets = whole(e.target.value, MAX_TAGS);
                mark("pallets", pallets === null);
                if (pallets !== null) onRunChange({ ...run, pallets });
              }}
            />
          </Label>
          <Label className="text-sm font-normal">
            On each
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              className="h-9 w-28"
              aria-label="Quantity on each pallet"
              aria-invalid={bad.has("each") || undefined}
              placeholder="Write in"
              defaultValue={run.each ?? ""}
              onChange={(e) => {
                const each = whole(e.target.value, 10_000_000);
                mark("each", each === null && !isEmptyBox(e.target));
                onRunChange({ ...run, each });
              }}
            />
          </Label>
          <Label className="text-sm font-normal">
            On the last
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              className="h-9 w-28"
              aria-label="Quantity on the last pallet"
              aria-invalid={bad.has("last") || undefined}
              placeholder="Same"
              defaultValue={run.last ?? ""}
              onChange={(e) => {
                const last = whole(e.target.value, 10_000_000);
                mark("last", last === null && !isEmptyBox(e.target));
                onRunChange({ ...run, last });
              }}
            />
          </Label>
          <PrinterReminder use="tag" />
          <DownloadPdf url={view.url} fileName={fileName} />
          <PrintButton
            autoPrint={autoPrint}
            disabled={bad.size > 0 || !view.ready}
            print={view.print}
          />
        </>
      }
    >
      {bad.size > 0 && (
        <p role="alert" className="text-critical-ink text-sm print:hidden">
          {bad.has("pallets")
            ? `Pallets: a whole number from 1 to ${MAX_TAGS}. Print more in another run.`
            : "Quantities are whole numbers above 0, or blank to write in."}
        </p>
      )}
      <p className="text-muted-foreground text-sm print:hidden">
        A label only: printing tags changes no stock. Finished boxes get their pallet labels when
        they are booked to stock.
      </p>
      <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title={`${title} PDF`} />
    </PrintShell>
  );
}
