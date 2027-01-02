import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { PrinterReminder } from "@/components/print/printer-reminder";
import { MAX_ON_PALLET, wholeUpTo } from "@/components/production/pallet-label-run";
import { makeProductionTagsPdf } from "@/components/production/production-pdf";
import { type TagRun, tagQuantities } from "@/components/production/production-tag-run";
import { MAX_TAGS } from "@/components/production/tag-limit";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { itemFlagsAtom } from "@/rpc/item-flags";
import { jobSheetQuery } from "@/rpc/production";

/**
 * Production tags (Trello card 103), so a pallet of work in process can be followed from station
 * to station. A label only: printing one makes no pallet and moves no stock.
 */

function NumberBox({
  label,
  invalid,
  ...input
}: { readonly label: string; readonly invalid: boolean } & ComponentProps<typeof Input>) {
  return (
    <Label className="text-sm font-normal">
      {label}
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        aria-invalid={invalid || undefined}
        {...input}
      />
    </Label>
  );
}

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
  const quantityTyped = (field: "each" | "last", text: string) => {
    const quantity = wholeUpTo(MAX_ON_PALLET, text);
    mark(field, quantity === null && text !== "");
    onRunChange({ ...run, [field]: quantity });
  };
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
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        {AsyncResult.isFailure(result) ? (
          <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
        ) : (
          <DocumentSkeleton />
        )}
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
          <NumberBox
            label="Pallets"
            aria-label="Pallets"
            invalid={bad.has("pallets")}
            max={MAX_TAGS}
            className="h-9 w-20"
            defaultValue={run.pallets}
            onChange={(e) => {
              const pallets = wholeUpTo(MAX_TAGS, e.target.value);
              mark("pallets", pallets === null);
              if (pallets !== null) onRunChange({ ...run, pallets });
            }}
          />
          <NumberBox
            label="On each"
            aria-label="Quantity on each pallet"
            invalid={bad.has("each")}
            className="h-9 w-28"
            placeholder="Write in"
            defaultValue={run.each ?? ""}
            onChange={(e) => quantityTyped("each", e.target.value)}
          />
          <NumberBox
            label="On the last"
            aria-label="Quantity on the last pallet"
            invalid={bad.has("last")}
            className="h-9 w-28"
            placeholder="Same"
            defaultValue={run.last ?? ""}
            onChange={(e) => quantityTyped("last", e.target.value)}
          />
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
