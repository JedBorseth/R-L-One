import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DocketType, JobSheet } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { PrinterReminder } from "@/components/print/printer-reminder";
import { productShape } from "@/components/production/docket-facts";
import { docketLabel, docketTypes } from "@/components/production/job-sheet-document";
import { isDocketType } from "@/components/production/job-sheet-search";
import { makeJobSheetsPdf } from "@/components/production/production-pdf";
import { describeFailure } from "@/components/production/status";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { itemFlagsAtom } from "@/rpc/item-flags";
import { jobSheetQuery, markJobSheetPrintedAtom, productionKey } from "@/rpc/production";

/**
 * The job sheet print page for one job (`/production/$woNo/print`) or several
 * (`/production/print?wos=…`, one page each): the job sheets as one PDF made in the browser
 * (pdf/job-sheet-pdf.tsx), every docket on its own page. Printing records the print on every
 * job not printed before, for users who may; a reprint keeps the first print's date. Before
 * printing, the docket layout can be changed and the drawing of the finished box swapped for
 * SEE CAD, when the CAD is the drawing to work from. Several jobs print grouped by docket type,
 * and one type can be printed on its own, on the card it goes on.
 */

export function BackToJob({ woNo }: { readonly woNo: number | null }) {
  return woNo === null ? (
    <Link
      to="/production"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Production
    </Link>
  ) : (
    <Link
      to="/production/$woNo"
      params={{ woNo: String(woNo) }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Job {woNo}
    </Link>
  );
}

/** Back to the machine's tablet, for a page the shop floor opened. */
export function BackToFloor() {
  return (
    <Link
      to="/floor"
      className="text-muted-foreground hover:text-foreground inline-flex min-h-10 items-center gap-1 text-base"
    >
      <ArrowLeftIcon className="size-4" />
      Back to the machine
    </Link>
  );
}

/** Sheets of one docket type print together, in the order picked, so its coloured card goes in once. */
const byDocket = (a: JobSheet, b: JobSheet) =>
  docketTypes.indexOf(a.docketType) - docketTypes.indexOf(b.docketType);

export function JobSheetsPrint({
  woNos,
  docket,
  floor = false,
  only,
  onOnlyChange,
  onDocketChange,
}: {
  readonly woNos: ReadonlyArray<number>;
  /**
   * Opened from the shop floor (Trello card 102): prints at once, goes back to the machine,
   * and prints only a job already released, unless the user may release it.
   */
  readonly floor?: boolean;
  /** Override every sheet's docket layout; omit to use each job's own. */
  readonly docket: DocketType | undefined;
  readonly onDocketChange: (docket: DocketType | undefined) => void;
  /** Several jobs: print only those whose own docket is this one, for its coloured card. */
  readonly only?: DocketType | undefined;
  readonly onOnlyChange?: (only: DocketType | undefined) => void;
}) {
  const single = woNos.length === 1 ? (woNos[0] ?? null) : null;
  const title =
    single !== null
      ? `Job sheet ${single}`
      : only === undefined
        ? `${woNos.length} job sheets`
        : `${docketLabel[only]}s`;
  const back = floor ? <BackToFloor /> : <BackToJob woNo={single} />;
  const key = woNos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ woNo: n, result: get(jobSheetQuery(n)) })));
  }, [key]);
  const results = useAtomValue(atom);
  const flagsResult = useAtomValue(itemFlagsAtom);
  const markPrinted = useAtomSet(markJobSheetPrintedAtom, { mode: "promiseExit" });
  const canMarkPrinted = useAccess().canCall("markJobSheetPrinted");
  const [seeCad, setSeeCad] = useState(false);
  // The PDF, once every job and the item flags have loaded (a failed flags load prints none).
  const make = useMemo(() => {
    if (!results.every((r) => AsyncResult.isSuccess(r.result))) return null;
    if (AsyncResult.isInitial(flagsResult)) return null;
    const allFlags = AsyncResult.isSuccess(flagsResult) ? flagsResult.value.flags : [];
    const dockets = results
      .map((r) => (r.result as AsyncResult.Success<JobSheet, unknown>).value)
      .filter((s) => s.status !== "cancelled" && (only === undefined || s.docketType === only))
      .sort(byDocket)
      .map((s) => ({
        sheet: s,
        docket: docket ?? s.docketType,
        seeCad,
        flags: allFlags.filter((f) => (s.flagIds ?? []).includes(f.id)),
      }));
    if (dockets.length === 0) return null;
    return () => makeJobSheetsPdf(dockets, title);
  }, [results, flagsResult, docket, only, seeCad, title]);
  const pdf = usePdf(make);
  const view = usePdfFrame(pdf);

  const failed = results.find((r) => AsyncResult.isFailure(r.result));
  if (failed) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`Job ${failed.woNo} was not found, or couldn't be loaded.`]}
        />
      </PrintShell>
    );
  }
  if (results.some((r) => !AsyncResult.isSuccess(r.result))) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const sheets = results.map((r) => (r.result as AsyncResult.Success<JobSheet, unknown>).value);
  const cancelled = sheets.filter((s) => s.status === "cancelled");
  const live = sheets.filter((s) => s.status !== "cancelled");
  // The jobs' own dockets, in the order they print, with how many of each there are.
  const groups = docketTypes
    .map((type) => ({ type, count: live.filter((s) => s.docketType === type).length }))
    .filter((g) => g.count > 0 || g.type === only);
  const printable = live.filter((s) => only === undefined || s.docketType === only);
  // The first print releases a job to the floor, which only planning may do (Trello card 89):
  // the floor reprints a released job and nothing else.
  const unreleased =
    floor && !canMarkPrinted ? printable.filter((s) => s.jobSheetPrintedAt === null) : [];
  if (unreleased.length > 0) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Not released to the floor yet"
          reasons={unreleased.map(
            (s) =>
              `Job ${s.woNo}'s sheet has not been printed yet. Its first print releases the job, which Production / Planning, a manager or an admin does: ask planning.`,
          )}
        />
      </PrintShell>
    );
  }
  const drawsProduct = printable.some((s) => {
    const shape = productShape(s, docket ?? s.docketType);
    return shape === "box" || shape === "tray";
  });

  /** Users who can't release jobs to the floor (`markJobSheetPrinted`) print without recording it. */
  const recordPrint = async () => {
    if (!canMarkPrinted) return;
    const toMark = printable.filter((s) => s.jobSheetPrintedAt === null);
    const errors: Array<string> = [];
    for (const s of toMark) {
      const exit = await markPrinted({
        payload: { woNo: s.woNo },
        reactivityKeys: [productionKey],
      });
      if (Exit.isFailure(exit)) errors.push(`Job ${s.woNo}: ${describeFailure(exit)}`);
    }
    if (errors.length > 0) {
      toast.error("Couldn't record every job sheet as printed", {
        description: errors.join("\n"),
      });
    } else if (toMark.length > 0) {
      toast.success(
        toMark.length === 1
          ? `Job sheet for job ${toMark[0]?.woNo} marked printed`
          : `${toMark.length} job sheets marked printed`,
      );
    }
  };

  return (
    <PrintShell
      title={title}
      back={back}
      fileName={title}
      actions={
        live.length > 0 && (
          <>
            {onOnlyChange && (groups.length > 1 || only !== undefined) && (
              <Select
                value={only ?? "all"}
                onValueChange={(v) => onOnlyChange(isDocketType(v) ? v : undefined)}
              >
                <SelectTrigger className="w-60" aria-label="Dockets to print">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All dockets, grouped by type</SelectItem>
                  {groups.map((g) => (
                    <SelectItem key={g.type} value={g.type}>
                      {docketLabel[g.type]}s ({g.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select
              value={docket ?? "own"}
              onValueChange={(v) => onDocketChange(isDocketType(v) ? v : undefined)}
            >
              <SelectTrigger className="w-56" aria-label="Docket layout">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="own">
                  {single !== null && sheets[0]
                    ? `${docketLabel[sheets[0].docketType]} (from the item)`
                    : "Each job's own docket"}
                </SelectItem>
                {docketTypes.map((t) => (
                  <SelectItem key={t} value={t}>
                    {docketLabel[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {drawsProduct && (
              <Label className="h-9 rounded-md border px-3 font-normal">
                <Checkbox checked={seeCad} onCheckedChange={(v) => setSeeCad(v === true)} />
                SEE CAD instead of the box drawing
              </Label>
            )}
            <PrinterReminder use="jobSheet" />
            <DownloadPdf url={view.url} fileName={title} />
            <PrintButton
              onPrint={recordPrint}
              autoPrint={floor}
              disabled={!view.ready}
              print={view.print}
            />
          </>
        )
      }
    >
      {cancelled.length > 0 && (
        <PrintNotice
          title={printable.length > 0 ? "Some jobs are left out" : "Nothing to print"}
          reasons={cancelled.map((s) => `Job ${s.woNo} is cancelled.`)}
        />
      )}
      {printable.length > 0 && (
        <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title={`${title} PDF`} />
      )}
    </PrintShell>
  );
}
