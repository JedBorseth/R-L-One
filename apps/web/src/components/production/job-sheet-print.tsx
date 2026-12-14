import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DocketType, JobSheet } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { productShape } from "@/components/production/docket-drawings";
import {
  docketLabel,
  docketTypes,
  JobSheetDocument,
} from "@/components/production/job-sheet-document";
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
import { jobSheetQuery, markJobSheetPrintedAtom, productionKey } from "@/rpc/production";

/**
 * The job sheet print page for one job (`/production/$woNo/print`) or several
 * (`/production/print?wos=…`, one page each). Printing records the print on every job not
 * printed before; a reprint keeps the first print's date. Before printing, the docket layout
 * can be changed and the drawing of the finished box swapped for SEE CAD, when the CAD is
 * the drawing to work from.
 */

/** At most this many job sheets in one print run. */
export const MAX_JOB_SHEETS = 50;

/** "30014601,30014602" → [30014601, 30014602]: positive whole numbers, no repeats. */
export const parseWoNos = (raw: unknown): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/);
  const out: Array<number> = [];
  for (const p of parts) {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, MAX_JOB_SHEETS);
};

export const isDocketType = (v: unknown): v is DocketType =>
  typeof v === "string" && (docketTypes as ReadonlyArray<string>).includes(v);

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

export function JobSheetsPrint({
  woNos,
  docket,
  onDocketChange,
}: {
  readonly woNos: ReadonlyArray<number>;
  /** Override every sheet's docket layout; omit to use each job's own. */
  readonly docket: DocketType | undefined;
  readonly onDocketChange: (docket: DocketType | undefined) => void;
}) {
  const single = woNos.length === 1 ? (woNos[0] ?? null) : null;
  const title = single !== null ? `Job sheet ${single}` : `${woNos.length} job sheets`;
  const back = <BackToJob woNo={single} />;
  const key = woNos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ woNo: n, result: get(jobSheetQuery(n)) })));
  }, [key]);
  const results = useAtomValue(atom);
  const markPrinted = useAtomSet(markJobSheetPrintedAtom, { mode: "promiseExit" });
  const [seeCad, setSeeCad] = useState(false);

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
  const printable = sheets.filter((s) => s.status !== "cancelled");
  const drawsProduct = printable.some((s) => {
    const shape = productShape(s, docket ?? s.docketType);
    return shape === "box" || shape === "tray";
  });

  const recordPrint = async () => {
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
      actions={
        printable.length > 0 && (
          <>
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
                    ? `${docketLabel[sheets[0].docketType]} (from the spec)`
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
            <PrintButton onPrint={recordPrint} />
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
      {printable.map((s, i) => (
        <Fragment key={s.woNo}>
          <JobSheetDocument sheet={s} docket={docket ?? s.docketType} seeCad={seeCad} />
          {i < printable.length - 1 && <div className="print-page-break" />}
        </Fragment>
      ))}
    </PrintShell>
  );
}
