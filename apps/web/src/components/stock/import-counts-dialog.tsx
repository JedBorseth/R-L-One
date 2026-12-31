import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { StocktakeDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { qty } from "@/lib/format";
import { importCountsAtom, stocktakeAtom, stocktakeKey } from "@/rpc/stocktakes";
import { leaveOutCounted, readCountFile, type SkippedRow } from "./count-rows";
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";

/** Rows sent in one save: a few seconds each, so the progress moves. */
const ROWS_AT_A_TIME = 20;

/** Rows as a file again, under the headings they had. */
const asFile = (headings: string | null, rows: ReadonlyArray<{ readonly text: string }>) =>
  [...(headings === null ? [] : [headings]), ...rows.map((r) => r.text)].join("\n");

/** What an import did, shown until the box is changed. */
interface Outcome {
  readonly recorded: number;
  readonly total: number;
  readonly left: ReadonlyArray<SkippedRow>;
  /** What the box holds after it: the rows not imported. */
  readonly input: string;
}

/**
 * Pastes or loads a file of counts into a stocktake. It says how many of the file's rows it
 * read and lists every other one with the reason, before importing and after.
 */
export function ImportCountsDialog({
  stocktake,
  open,
  onClose,
}: {
  readonly stocktake: StocktakeDetail;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const importCounts = useAtomSet(importCountsAtom, { mode: "promiseExit" });
  const refresh = useAtomRefresh(stocktakeAtom(stocktake.id));
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [importing, setImporting] = useState(false);
  const [done, setDone] = useState(0);
  const [sending, setSending] = useState(0);
  const running = useRef(false);
  const { rows, skipped, total, headings } = leaveOutCounted(readCountFile(input), stocktake.lines);

  const change = (next: string) => {
    setInput(next);
    setOutcome(null);
    setError(null);
  };

  const finish = () => {
    running.current = false;
    setImporting(false);
  };

  const submit = async () => {
    // Counts add up, so the same rows must never go in twice.
    if (running.current) return;
    running.current = true;
    setError(null);
    setImporting(true);
    setSending(rows.length);
    setDone(0);
    let recorded = 0;
    const refused: Array<SkippedRow> = [];
    // A part of the file at a time, each saved whole or not at all, so it can say how far it is.
    // Pressing Import again after a part had no answer sends that same part, which saves once.
    for (let at = 0; at < rows.length; at += ROWS_AT_A_TIME) {
      const part = rows.slice(at, at + ROWS_AT_A_TIME);
      const exit = await importCounts({
        payload: { stocktakeId: stocktake.id, rows: part.map((r) => r.values) },
        // The count list is read again once, after the last part.
        reactivityKeys: at + ROWS_AT_A_TIME >= rows.length ? [stocktakeKey] : [],
      });
      if (Exit.isFailure(exit)) {
        refresh();
        finish();
        const left = rows.slice(at);
        setInput(asFile(headings, [...left, ...refused, ...skipped]));
        setOutcome(null);
        setError(
          `${mutationErrorMessage(exit.cause)} ${qty(recorded)} of ${qty(rows.length)} rows are imported. The ones left are above: press Import to carry on.`,
        );
        return;
      }
      recorded += exit.value.recorded;
      for (const r of exit.value.rejected) {
        const row = part[r.row - 1];
        if (row === undefined) continue;
        refused.push({
          row: row.row,
          text: row.text,
          code: row.values.code,
          quantity: qty(row.values.quantity),
          reason: r.message,
        });
      }
      setDone(at + part.length);
    }
    finish();
    const left = [...skipped, ...refused].sort((a, b) => a.row - b.row);
    if (left.length === 0) {
      toast.success(`All ${qty(recorded)} rows imported`);
      change("");
      onClose();
      return;
    }
    // The others are counted: only these are left to correct and import again.
    const rest = asFile(headings, left);
    setInput(rest);
    setOutcome({ recorded, total, left, input: rest });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !importing && onClose()}>
      <DialogContent
        className="sm:max-w-[640px]"
        dirty={input.trim() !== "" && input !== outcome?.input}
      >
        <DialogHeader>
          <DialogTitle>Import counts</DialogTitle>
          <DialogDescription>
            Paste counts from a scanner file or spreadsheet, one per row: part or pallet number,
            quantity, and optionally the location. Or load this count list's own CSV export with its
            Counted column filled in. Each row adds to its line's count.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="import-counts">Counts</Label>
          <Textarea
            id="import-counts"
            rows={8}
            className="max-h-60 font-mono text-sm"
            placeholder={"ZZ-PART-1,120\nP1234,40,WHSE"}
            value={input}
            readOnly={importing}
            onChange={(event) => change(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm" aria-live="polite">
              {importing
                ? ""
                : total === 0
                  ? "No rows yet."
                  : `${qty(rows.length)} of ${qty(total)} ${total === 1 ? "row" : "rows"} read.`}
            </p>
            <Label className="text-sm font-normal">
              <span className="text-muted-foreground">Or load a file:</span>
              <input
                type="file"
                accept=".csv,.txt,.tsv,text/csv,text/plain"
                aria-label="Count file"
                disabled={importing}
                className="file:border-input file:bg-background max-w-56 text-sm file:mr-2 file:rounded-md file:border file:px-2 file:py-1"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) change(await file.text());
                }}
              />
            </Label>
          </div>
        </div>
        {outcome ? (
          <SkippedRows
            title={`${qty(outcome.recorded)} of ${qty(outcome.total)} rows imported. ${notImported(outcome.left.length, "was", "were")}, and ${outcome.left.length === 1 ? "is" : "are"} left above to correct and import again:`}
            rows={outcome.left}
          />
        ) : (
          skipped.length > 0 &&
          !importing && (
            <SkippedRows
              title={`${notImported(skipped.length, "will", "will", "be")}:`}
              rows={skipped}
            />
          )
        )}
        {importing && (
          <div className="grid gap-1.5">
            <p className="text-sm" aria-live="polite">
              Importing {qty(done)} of {qty(sending)} rows. Keep this open until it is done.
            </p>
            <div
              role="progressbar"
              aria-label="Rows imported"
              aria-valuemin={0}
              aria-valuemax={sending}
              aria-valuenow={done}
              className="bg-primary/20 h-2 w-full overflow-hidden rounded-full"
            >
              <div
                className="bg-primary h-full transition-all"
                style={{ width: `${sending === 0 ? 0 : (done / sending) * 100}%` }}
              />
            </div>
          </div>
        )}
        <FormAlert message={error} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={importing}>
            Close
          </Button>
          <Button onClick={() => void submit()} disabled={rows.length === 0 || importing}>
            <UploadIcon />
            {importing
              ? "Importing…"
              : `Import ${qty(rows.length)} ${rows.length === 1 ? "count" : "counts"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const notImported = (count: number, one: string, many: string, verb = "") =>
  count === 1
    ? `1 row ${one} not ${verb ? `${verb} ` : ""}imported`
    : `${qty(count)} rows ${many} not ${verb ? `${verb} ` : ""}imported`;

/** Every row left out, with its number in the file and why. */
function SkippedRows({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: ReadonlyArray<SkippedRow>;
}) {
  return (
    <div role="alert" className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5 text-sm">
      <p className="font-medium">{title}</p>
      <div className="mt-1 max-h-48 overflow-y-auto">
        <table className="w-full text-left" aria-label="Rows not imported">
          <thead>
            <tr>
              <th className="pr-3 font-medium">Row</th>
              <th className="pr-3 font-medium">Part or pallet</th>
              <th className="pr-3 font-medium">Count</th>
              <th className="font-medium">Why</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row} className="align-top">
                <td className="pr-3 tabular-nums">{r.row}</td>
                <td className="pr-3 break-all">{r.code || "—"}</td>
                <td className="pr-3">{r.quantity || "—"}</td>
                <td>{r.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
