import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { CountedImportRow, StocktakeDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Refusal } from "@/components/refusal";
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
import { dateTime, qty } from "@/lib/format";
import { importCountsAtom, stocktakeAtom, stocktakeKey } from "@/rpc/stocktakes";
import { type CountRow, leaveOutCounted, readCountFile, type SkippedRow } from "./count-rows";
import { mutationErrorMessage } from "./rpc-errors";

/** Rows as a file again, under the headings they had. */
const asFile = (headings: string | null, rows: ReadonlyArray<{ readonly text: string }>) =>
  [...(headings === null ? [] : [headings]), ...rows.map((r) => r.text)].join("\n");

/** A row for stock that had a count before this import, waiting to be told what to do with it. */
interface WaitingRow {
  readonly row: CountRow;
  readonly counted: CountedImportRow;
}

/** What an import did, shown until the box is changed. */
interface Outcome {
  readonly recorded: number;
  readonly total: number;
  readonly left: ReadonlyArray<SkippedRow>;
  /** Rows not saved until somebody says what to do with them. */
  readonly waiting: ReadonlyArray<WaitingRow>;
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
  const running = useRef(false);
  const { rows, skipped, total, headings } = leaveOutCounted(readCountFile(input), stocktake.lines);

  const change = (next: string) => {
    setInput(next);
    setOutcome(null);
    setError(null);
  };

  /**
   * Sends rows in one save, all or nothing: with no answer, Import sends the same ones again,
   * which saves them once. With `choice`, the rows for stock already counted.
   */
  const send = async (
    part: ReadonlyArray<CountRow>,
    before: Pick<Outcome, "recorded" | "total" | "left">,
    choice?: { readonly ifCounted: "replace" | "add"; readonly asked: ReadonlyArray<WaitingRow> },
  ) => {
    // Pressed twice, the same rows must not go in twice.
    if (running.current) return;
    running.current = true;
    setError(null);
    setImporting(true);
    const exit = await importCounts({
      payload: {
        stocktakeId: stocktake.id,
        rows: part.map((r, i) => {
          const asked = choice?.asked[i]?.counted;
          return asked ? { ...r.values, countsSeen: asked.earlier.map((c) => c.id) } : r.values;
        }),
        ...(choice ? { ifCounted: choice.ifCounted } : {}),
      },
      reactivityKeys: [stocktakeKey],
    });
    running.current = false;
    setImporting(false);
    if (Exit.isFailure(exit)) {
      refresh();
      setError(mutationErrorMessage(exit.cause));
      return;
    }
    const recorded = before.recorded + exit.value.recorded;
    const refused = exit.value.rejected.flatMap((r): ReadonlyArray<SkippedRow> => {
      const row = part[r.row - 1];
      return row === undefined
        ? []
        : [
            {
              row: row.row,
              text: row.text,
              code: row.values.code,
              quantity: qty(row.values.quantity),
              reason: r.message,
            },
          ];
    });
    const waiting = exit.value.counted.flatMap((counted) => {
      const row = part[counted.row - 1];
      return row === undefined ? [] : [{ row, counted }];
    });
    settle({
      recorded,
      total: before.total,
      left: [...before.left, ...refused].sort((a, b) => a.row - b.row),
      waiting,
    });
  };

  /** Shows what is left to do, or closes when nothing is. */
  const settle = ({ recorded, total, left, waiting }: Omit<Outcome, "input">) => {
    if (left.length === 0 && waiting.length === 0) {
      if (recorded === 0) toast.info("Nothing imported: every row was counted already");
      else toast.success(`${recorded === total ? "All " : ""}${qty(recorded)} rows imported`);
      change("");
      onClose();
      return;
    }
    // The others are counted: only these are left to correct and import again.
    const rest = asFile(headings, left);
    setInput(left.length === 0 ? "" : rest);
    setOutcome({ recorded, total, left, waiting, input: left.length === 0 ? "" : rest });
  };

  // Closed without choosing, the rows for stock already counted are left out.
  const close = () => {
    if (waiting.length > 0) change(outcome?.input ?? "");
    onClose();
  };
  const waiting = outcome?.waiting ?? [];
  const choose = (ifCounted: "replace" | "add") => {
    if (outcome)
      void send(
        waiting.map((w) => w.row),
        outcome,
        { ifCounted, asked: waiting },
      );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !importing && close()}>
      <DialogContent
        className="sm:max-w-[640px]"
        dirty={waiting.length > 0 || (input.trim() !== "" && input !== outcome?.input)}
      >
        <DialogHeader>
          <DialogTitle>Import counts</DialogTitle>
          <DialogDescription>
            Paste counts from a scanner file or spreadsheet, one per row: part or pallet number,
            quantity, and optionally the location. Or load this count list's own CSV export with its
            Counted column filled in. Rows for the same part in one file add up; it asks about stock
            that is already counted.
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
            readOnly={importing || waiting.length > 0}
            onChange={(event) => change(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm" aria-live="polite">
              {importing || waiting.length > 0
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
                disabled={importing || waiting.length > 0}
                className="file:border-input file:bg-background max-w-56 text-sm file:mr-2 file:rounded-md file:border file:px-2 file:py-1"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) change(await file.text());
                }}
              />
            </Label>
          </div>
        </div>
        {waiting.length > 0 && (
          <CountedRows
            rows={waiting}
            recorded={outcome?.recorded ?? 0}
            busy={importing}
            onLeave={() => outcome && settle({ ...outcome, waiting: [] })}
            onChoose={choose}
          />
        )}
        {outcome
          ? outcome.left.length > 0 && (
              <SkippedRows
                title={`${qty(outcome.recorded)} of ${qty(outcome.total)} rows imported. ${notImported(outcome.left.length, "was", "were")}, and ${outcome.left.length === 1 ? "is" : "are"} left above to correct and import again:`}
                rows={outcome.left}
              />
            )
          : skipped.length > 0 &&
            !importing && (
              <SkippedRows
                title={`${notImported(skipped.length, "will", "will", "be")}:`}
                rows={skipped}
              />
            )}
        {importing && (
          <p className="text-sm" aria-live="polite">
            Saving the counts. Keep this open until it is done.
          </p>
        )}
        <Refusal message={error} />
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={importing}>
            Close
          </Button>
          {waiting.length === 0 && (
            <Button
              onClick={() => void send(rows, { recorded: 0, total, left: skipped })}
              disabled={rows.length === 0 || importing}
            >
              <UploadIcon />
              {importing
                ? "Importing…"
                : `Import ${qty(rows.length)} ${rows.length === 1 ? "count" : "counts"}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The rows for stock counted before this import, with what it was counted as: none is saved
 * until it is said what to do with them. A file imported a second time ends up here.
 */
function CountedRows({
  rows,
  recorded,
  busy,
  onLeave,
  onChoose,
}: {
  readonly rows: ReadonlyArray<WaitingRow>;
  readonly recorded: number;
  readonly busy: boolean;
  readonly onLeave: () => void;
  readonly onChoose: (ifCounted: "replace" | "add") => void;
}) {
  const same = rows.filter((r) => r.counted.sameRow).length;
  return (
    <section
      aria-label="Already counted"
      className="bg-warning-soft text-warning-ink space-y-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <p className="font-medium">
        {qty(rows.length)} {rows.length === 1 ? "row is" : "rows are"} for stock that is already
        counted, and {rows.length === 1 ? "is" : "are"} not saved yet.
        {recorded > 0 && ` The other ${qty(recorded)} ${recorded === 1 ? "is" : "are"} imported.`}
      </p>
      {same > 0 && (
        <p>
          {same === rows.length
            ? `${same === 1 ? "It is" : "All of them are"} already in this stocktake with the same quantity: this file was most likely imported before.`
            : `${qty(same)} of them ${same === 1 ? "is" : "are"} already in this stocktake with the same quantity, as if imported before.`}
        </p>
      )}
      <div className="max-h-48 overflow-y-auto">
        <table className="w-full text-left" aria-label="Rows already counted">
          <thead>
            <tr>
              <th className="pr-3 font-medium">Row</th>
              <th className="pr-3 font-medium">Part or pallet</th>
              <th className="pr-3 font-medium">In the file</th>
              <th className="font-medium">Already counted</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, counted }) => {
              const last = counted.earlier.at(-1);
              const total = counted.earlier.reduce((sum, c) => sum + c.quantity, 0);
              return (
                <tr key={row.row} className="align-top">
                  <td className="pr-3 tabular-nums">{row.row}</td>
                  <td className="pr-3 break-all">
                    {counted.code}
                    {counted.code.toUpperCase() === counted.partNo.toUpperCase()
                      ? ""
                      : ` (${counted.partNo})`}
                  </td>
                  <td className="pr-3">{qty(counted.quantity)}</td>
                  <td>
                    {qty(total)}
                    {last?.countedBy ? ` by ${last.countedBy}` : ""}
                    {last ? `, ${dateTime(last.countedAt)}` : ""}
                    {counted.sameRow ? " · same row" : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="text-foreground flex flex-wrap gap-2 pt-1">
        <Button size="sm" onClick={onLeave} disabled={busy}>
          Leave {rows.length === 1 ? "it" : "them"} out
        </Button>
        <Button size="sm" variant="outline" onClick={() => onChoose("replace")} disabled={busy}>
          Replace the earlier counts
        </Button>
        <Button size="sm" variant="outline" onClick={() => onChoose("add")} disabled={busy}>
          Add to them (other stock)
        </Button>
      </div>
    </section>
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
