import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  boardUse,
  type CloseOutCheck,
  closeOutFigures,
  closeOutWarnings,
  type JobCheckFacts,
  type JobCloseOut,
  normalisePoRef,
  palletsFor,
  poRefText,
  TrimSettings,
  trimBelowCutOff,
  type WorksOrder,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, ScaleIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { fillColumn, OneLine } from "@/components/one-line";
import { PartPicker, type PickablePart } from "@/components/stock/part-picker";
import { inchesTo16ths } from "@/components/stock/trim-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { describePart, describePartNo } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { closeOutJobAtom, jobCheckFactsQuery, jobCloseOutsQuery } from "@/rpc/close-out";
import { operatorsAtom, productionKey } from "@/rpc/production";
import { partsOfKindAtom, stockKey, trimSettingsAtom } from "@/rpc/stock";
import { plannedAndBookedHours } from "./job-hours";
import { jobBoardPos } from "./job-trim-panel";
import { CheckWarnings, LastOffCheck } from "./last-off-check";
import { describeFailure } from "./status";

/**
 * Reconcile job (docs/departures.md, "Close-out checks"): the office puts what a job planned
 * against what really happened (board, number up, sheets, good, scrap, pallets) and saving makes
 * every move that puts stock and the job's cost right, in one step.
 */
export function ReconcileJobDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>Reconcile job</DialogTitle>
          <DialogDescription>
            What job {job.woNo} planned against what really happened. Saving issues or returns
            board, books scrap and corrects the stock count in one step, and keeps it all on the
            job's History.
          </DialogDescription>
        </DialogHeader>
        {open && <ReconcileLoader job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ReconcileLoader({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const factsResult = useAtomValue(jobCheckFactsQuery(job.woNo));
  if (AsyncResult.isSuccess(factsResult)) {
    return <ReconcileForm job={job} facts={factsResult.value} onDone={onDone} />;
  }
  if (AsyncResult.isFailure(factsResult)) {
    return <p className="text-destructive text-sm">Couldn't read the job's figures.</p>;
  }
  return <p className="text-muted-foreground text-sm">Reading the job's figures…</p>;
}

/**
 * The hours the steps were planned to take against the hours booked. Only read here: an hour is put right on its booking. Hand work is booked by
 * crew, without hours, and a supplier's step has none, so both are left out.
 */
function HoursRow({ job }: { readonly job: WorksOrder }) {
  const steps = job.operations.filter((o) => !o.handWork && o.outsideProcessCode === null);
  if (steps.length === 0) return null;
  const { planned, booked, noSpeed } = plannedAndBookedHours(steps);
  return (
    <Row
      label="Machine hours"
      planned={formatNumber(planned)}
      sofar={`${formatNumber(booked)} booked`}
    >
      <span className="text-muted-foreground text-xs" data-testid="reconcile-hours">
        {noSpeed.length > 0
          ? `Planned is setup only on ${noSpeed.join(", ")}: no run speed set.`
          : "Put an hour right on its booking, on the job's Bookings tab."}
      </span>
    </Row>
  );
}

/** A board the job could have run on, with its sheet size and grade. */
interface BoardOption extends PickablePart {
  readonly width16ths: number | null;
  readonly length16ths: number | null;
  readonly materialId: number | null;
}

const UNKNOWN_PO = "unknown";

const toNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
const valid = (n: number) => Number.isFinite(n) && n >= 0;

function ReconcileForm({
  job,
  facts,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly facts: JobCheckFacts;
  readonly onDone: () => void;
}) {
  const { canCall } = useAccess();
  const partsResult = useAtomValue(queryIf(canCall("pageParts"), () => partsOfKindAtom("board")));
  const stockParts = AsyncResult.getOrElse(partsResult, () => null) ?? [];
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const closeOut = useAtomSet(closeOutJobAtom, { mode: "promiseExit" });

  // Board the job was issued, then board in stock to change to.
  const options: Array<BoardOption> = facts.boards.map((b) => ({
    id: b.partId,
    partNo: b.partNo,
    description: "",
    detail: `${formatNumber(b.sheets)} issued to the job`,
    deckle16ths: b.width16ths,
    chop16ths: b.length16ths,
    width16ths: b.width16ths,
    length16ths: b.length16ths,
    materialId: null,
  }));
  for (const p of stockParts) {
    const issued = options.findIndex((o) => o.id === p.id);
    const option: BoardOption = {
      id: p.id,
      partNo: p.partNo,
      grade: p.grade,
      isTrim: p.isTrim,
      deckle16ths: p.deckle16ths,
      chop16ths: p.chop16ths,
      description: p.description,
      physical: p.free,
      width16ths: p.deckle16ths,
      length16ths: p.chop16ths,
      materialId: p.materialId,
      ...(issued >= 0
        ? { detail: `${formatNumber(facts.boards[issued]?.sheets ?? 0)} issued to the job` }
        : {}),
    };
    if (issued >= 0) options[issued] = option;
    else if (p.free > 0 || p.id === facts.plannedBoardPartId) options.push(option);
  }

  const issuedTotal = facts.boards.reduce((sum, b) => sum + b.sheets, 0);
  const defaultBoard =
    facts.plannedBoardPartId ??
    facts.boards.find((b) => b.own)?.partId ??
    facts.boards[0]?.partId ??
    null;
  const [boardId, setBoardId] = useState<number | null>(facts.needsBoard ? defaultBoard : null);
  const [changing, setChanging] = useState(false);
  const [numberUpText, setNumberUpText] = useState("");
  const [sheetsText, setSheetsText] = useState(String(issuedTotal));
  const goodBefore = facts.sample ? facts.madeQty : facts.bookedToStockQty;
  const [goodText, setGoodText] = useState(String(goodBefore));
  const [scrapText, setScrapText] = useState(String(facts.scrapQty));
  const [palletsText, setPalletsText] = useState(String(facts.palletsBooked));
  const [initials, setInitials] = useState(facts.lastOffInitials);
  const [operatorCode, setOperatorCode] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Leftovers moved to trim (not a return) and uncounted rack trim the job ran on.
  const trimSettings = AsyncResult.getOrElse(
    useAtomValue(trimSettingsAtom),
    () => new TrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null }),
  );
  const jobPos = jobBoardPos(job);
  const [trimText, setTrimText] = useState("");
  const [trimWidth, setTrimWidth] = useState("");
  const [trimLength, setTrimLength] = useState("");
  const [trimPo, setTrimPo] = useState(jobPos[0] ?? UNKNOWN_PO);
  const [trimAnyway, setTrimAnyway] = useState(false);
  const [usedRack, setUsedRack] = useState(false);
  const [rackPo, setRackPo] = useState("");
  const filled = JSON.stringify([
    boardId,
    numberUpText,
    sheetsText,
    goodText,
    scrapText,
    palletsText,
    initials,
    operatorCode,
    reason,
    trimText,
    trimWidth,
    trimLength,
    trimPo,
    trimAnyway,
    usedRack,
    rackPo,
  ]);
  const [opened] = useState(filled);
  useDirtyDialog(filled !== opened);

  const chosen = options.find((o) => o.id === boardId);
  const issuedBoard = facts.boards.find((b) => b.partId === boardId);
  const own =
    boardId !== null &&
    (boardId === facts.plannedBoardPartId ||
      issuedBoard?.own === true ||
      (facts.plannedMaterialId !== null && chosen?.materialId === facts.plannedMaterialId));
  const switched = boardId !== null && !own;
  // What a sheet of the board run gives: the job's own number up, else what its size works out.
  const workedOut =
    boardId === null
      ? null
      : own
        ? facts.plannedNumberUp
        : (issuedBoard?.numberUp ??
          (facts.layout !== null && chosen
            ? boardUse(facts.layout, facts.plannedSheets ?? 0, chosen, false).up
            : null));
  const typedUp = toNumber(numberUpText);
  const numberUp = numberUpText.trim() !== "" && typedUp > 0 ? typedUp : workedOut;

  const sheets = toNumber(sheetsText);
  const good = toNumber(goodText);
  const scrap = toNumber(scrapText);
  const pallets = toNumber(palletsText);
  const numbersOk =
    valid(sheets) &&
    valid(good) &&
    valid(scrap) &&
    valid(pallets) &&
    Number.isInteger(pallets) &&
    (numberUpText.trim() === "" || typedUp > 0);

  const check: CloseOutCheck = {
    boardPartId: boardId,
    switched,
    sheets: valid(sheets) ? sheets : 0,
    numberUp,
    goodQty: valid(good) ? good : 0,
    scrapQty: valid(scrap) ? scrap : 0,
    pallets: valid(pallets) ? pallets : 0,
    lastOffInitials: initials,
  };
  const figures = closeOutFigures(facts, check);
  const warnings = numbersOk ? closeOutWarnings(facts, check) : [];
  // Good or scrap going on a last step nothing was booked on needs whoever ran it.
  const needsOperator =
    facts.lastStepUnbooked &&
    numbersOk &&
    ((facts.sample ? good !== facts.madeQty : good > facts.madeQty) || scrap !== facts.scrapQty);

  const trimSheets = trimText.trim() === "" ? 0 : Number(trimText);
  const trimW = inchesTo16ths(trimWidth);
  const trimL = inchesTo16ths(trimLength);
  const trimBelow =
    trimSheets > 0 && Number.isInteger(trimSheets) && trimW !== null && trimL !== null
      ? trimBelowCutOff(trimSettings, {
          quantity: trimSheets,
          width16ths: trimW,
          length16ths: trimL,
        })
      : [];
  const trimPoRef = trimPo === UNKNOWN_PO ? null : trimPo;
  const rackPoRef = normalisePoRef(rackPo);

  const moves = numbersOk
    ? [...describeMoves(facts, { boardId, chosen, sheets, good, scrap, trimSheets })]
    : [];
  if (trimSheets > 0 && trimW !== null && trimL !== null) {
    moves.push(
      `Moves ${formatInteger(trimSheets)} leftover sheets to trim at $0 (${poRefText(trimPoRef)}), not counted as a return`,
    );
  }
  if (usedRack) moves.push(`Marks the job as run on rack trim (${poRefText(rackPoRef)})`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!numbersOk) {
      setError("Enter whole, non-negative figures.");
      return;
    }
    if (facts.needsBoard && boardId === null && (sheets > 0 || facts.boards.length > 0)) {
      setError("Choose the board the job ran on.");
      return;
    }
    if (trimText.trim() !== "") {
      if (!Number.isInteger(trimSheets) || trimSheets <= 0) {
        setError("Enter the leftover sheets moved to trim as a whole number.");
        return;
      }
      if (trimW === null || trimL === null) {
        setError("Enter the trimmed sheets' Width and Length in inches.");
        return;
      }
      if (chosen?.materialId == null) {
        setError("Choose the board the job ran on, so the trim gets its grade.");
        return;
      }
      if (trimBelow.length > 0 && !trimAnyway) {
        setError("The trim is under the cut-off: tick Track it anyway, or leave it off.");
        return;
      }
    }
    if (needsOperator && operatorCode === "") {
      setError("Nothing is booked on the last step yet: say who ran it.");
      return;
    }
    if (warnings.length > 0 && reason.trim() === "") {
      setError("Say why, or put the figures right.");
      return;
    }
    setError(null);
    setBusy(true);
    const exit = await closeOut({
      payload: {
        woNo: job.woNo,
        boardPartId: boardId,
        sheets: boardId === null ? 0 : sheets,
        ...(numberUpText.trim() !== "" && typedUp > 0 ? { numberUp: typedUp } : {}),
        goodQty: good,
        scrapQty: scrap,
        pallets,
        ...(initials.trim() ? { lastOffInitials: initials.trim() } : {}),
        ...(needsOperator && operatorCode ? { operatorCode } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(trimSheets > 0 && trimW !== null && trimL !== null && chosen?.materialId != null
          ? {
              toTrim: {
                materialId: chosen.materialId,
                width16ths: trimW,
                length16ths: trimL,
                quantity: trimSheets,
                poRef: trimPoRef,
                ...(trimBelow.length > 0 ? { acceptBelowCutOff: true } : {}),
              },
            }
          : {}),
        ...(usedRack ? { rackTrim: { poRef: rackPoRef } } : {}),
      },
      reactivityKeys: [productionKey, stockKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Job ${job.woNo} reconciled`);
    onDone();
  };

  const plannedPallets = palletsFor(facts.jobQty, facts.palletQty);
  const dash = <span className="text-muted-foreground">—</span>;

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead />
            <TableHead className="text-right">Planned</TableHead>
            <TableHead className="text-right">So far</TableHead>
            <TableHead className="w-40">Actual</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {facts.needsBoard && (
            <>
              <Row
                label="Board used"
                planned={
                  facts.plannedBoardText === null ? dash : describePartNo(facts.plannedBoardText)
                }
                sofar={null}
              >
                <div className="grid gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm" data-testid="board-run">
                      {chosen ? describePart(chosen) : "None"}
                    </span>
                    {switched && <Badge variant="outline">Substitute</Badge>}
                  </div>
                  {changing ? (
                    <PartPicker
                      id="reconcile-board"
                      parts={options}
                      value={boardId ?? 0}
                      onChange={(id) => {
                        setBoardId(id);
                        setNumberUpText("");
                        setChanging(false);
                      }}
                      placeholder="Choose the board run…"
                      searchPlaceholder="Search size or grade, e.g. 48 x 96…"
                    />
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-fit"
                      onClick={() => setChanging(true)}
                    >
                      Change
                    </Button>
                  )}
                </div>
              </Row>
              <Row
                label="Number up"
                planned={formatNumber(facts.plannedNumberUp)}
                sofar={issuedBoard?.numberUp != null ? formatNumber(issuedBoard.numberUp) : null}
              >
                <Input
                  aria-label="Number up"
                  inputMode="decimal"
                  placeholder={workedOut !== null ? formatNumber(workedOut) : "Out of a sheet"}
                  value={numberUpText}
                  onChange={(e) => setNumberUpText(e.target.value)}
                />
              </Row>
              <Row
                label="Sheets"
                planned={facts.plannedSheets !== null ? formatNumber(facts.plannedSheets) : dash}
                sofar={`${formatNumber(issuedTotal)} issued`}
              >
                <Input
                  aria-label="Sheets used"
                  inputMode="decimal"
                  value={sheetsText}
                  onChange={(e) => setSheetsText(e.target.value)}
                />
              </Row>
            </>
          )}
          <Row
            label="Good boxes"
            planned={formatInteger(facts.jobQty)}
            sofar={
              facts.sample
                ? `${formatInteger(facts.madeQty)} made`
                : `${formatInteger(facts.bookedToStockQty)} in stock`
            }
          >
            <Input
              aria-label="Good boxes"
              inputMode="numeric"
              value={goodText}
              onChange={(e) => setGoodText(e.target.value)}
            />
          </Row>
          <Row label="Scrap" planned={dash} sofar={formatInteger(facts.scrapQty)}>
            <Input
              aria-label="Scrap"
              inputMode="numeric"
              value={scrapText}
              onChange={(e) => setScrapText(e.target.value)}
            />
          </Row>
          <Row
            label="Pallets"
            planned={plannedPallets !== null ? formatInteger(plannedPallets) : dash}
            sofar={formatInteger(facts.palletsBooked)}
          >
            <Input
              aria-label="Pallets"
              inputMode="numeric"
              value={palletsText}
              onChange={(e) => setPalletsText(e.target.value)}
            />
          </Row>
          <HoursRow job={job} />
          <Row label="Unaccounted" planned={dash} sofar={null}>
            <span
              data-testid="unaccounted"
              className={cn(
                "text-sm tabular-nums",
                figures.variancePct !== null &&
                  figures.variancePct > facts.tolerancePct &&
                  "text-warning-ink font-medium",
              )}
            >
              {figures.unaccounted === null
                ? "Not known"
                : `${formatInteger(figures.unaccounted)}${
                    figures.variancePct !== null ? ` (${formatNumber(figures.variancePct)}%)` : ""
                  }`}
            </span>
          </Row>
        </TableBody>
      </Table>
      {figures.expected !== null && (
        <p className="text-muted-foreground text-sm">
          The board gives {formatInteger(figures.expected)}; up to{" "}
          {formatNumber(facts.tolerancePct)}% either way needs no reason (Setup › Company).
        </p>
      )}

      {facts.needsBoard && (
        <div className="grid gap-3 rounded-lg border p-3" data-testid="reconcile-trim">
          <p className="text-sm font-medium">Trim</p>
          <div className="grid gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))]">
            <Field>
              <FieldLabel htmlFor="reconcile-trim-sheets">Leftovers to trim</FieldLabel>
              <Input
                id="reconcile-trim-sheets"
                inputMode="numeric"
                placeholder="Sheets"
                value={trimText}
                onChange={(e) => setTrimText(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reconcile-trim-width">Width (in)</FieldLabel>
              <Input
                id="reconcile-trim-width"
                reads="size"
                value={trimWidth}
                onChange={(e) => setTrimWidth(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reconcile-trim-length">Length (in)</FieldLabel>
              <Input
                id="reconcile-trim-length"
                reads="size"
                value={trimLength}
                onChange={(e) => setTrimLength(e.target.value)}
              />
            </Field>
          </div>
          {trimText.trim() !== "" && jobPos.length > 1 && (
            <Field>
              <FieldLabel htmlFor="reconcile-trim-po">From PO</FieldLabel>
              <Select value={trimPo} onValueChange={setTrimPo}>
                <SelectTrigger id="reconcile-trim-po" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {jobPos.map((po) => (
                    <SelectItem key={po ?? UNKNOWN_PO} value={po ?? UNKNOWN_PO}>
                      {poRefText(po)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {trimBelow.length > 0 && (
            <div className="text-warning-ink grid gap-1.5 text-sm">
              <p>Under the cut-off: {trimBelow.join("; ")}. Usually this goes to the rack.</p>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="reconcile-trim-anyway"
                  checked={trimAnyway}
                  onCheckedChange={(v) => setTrimAnyway(v === true)}
                />
                <label htmlFor="reconcile-trim-anyway">Track it anyway</label>
              </div>
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            Moved to trim, leftovers are not a return: the job keeps the board's cost and the trim
            goes into stock at $0 with its PO.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Checkbox
              id="reconcile-rack"
              checked={usedRack}
              onCheckedChange={(v) => setUsedRack(v === true)}
            />
            <label htmlFor="reconcile-rack">Ran on rack trim</label>
            {usedRack && (
              <Input
                aria-label="Rack trim PO"
                className="h-8 w-44"
                placeholder="PO, blank if unknown"
                value={rackPo}
                onChange={(e) => setRackPo(e.target.value)}
              />
            )}
          </div>
        </div>
      )}

      {moves.length > 0 && (
        <div className="grid gap-1 text-sm">
          <p className="font-medium">On save</p>
          <ul className="text-muted-foreground list-disc pl-5" data-testid="reconcile-moves">
            {moves.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}

      {needsOperator && (
        <Field>
          <FieldLabel htmlFor="reconcile-operator">Run by</FieldLabel>
          <Select value={operatorCode} onValueChange={setOperatorCode}>
            <SelectTrigger id="reconcile-operator" aria-label="Run by" className="w-64">
              <SelectValue placeholder="Who ran the last step" />
            </SelectTrigger>
            <SelectContent>
              {operators.map((o) => (
                <SelectItem key={o.code} value={o.code}>
                  {o.description || o.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <LastOffCheck
        facts={facts}
        initials={initials}
        onInitials={setInitials}
        idPrefix="reconcile"
      />

      <CheckWarnings
        warnings={warnings}
        reason={reason}
        onReason={setReason}
        id="reconcile-reason"
        placeholder="Why the job came out as it did"
      />

      {error && (
        <p role="alert" className="text-destructive flex items-start gap-2 text-sm">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          <ScaleIcon />
          Save reconciliation
        </Button>
      </DialogFooter>
    </form>
  );
}

function Row({
  label,
  planned,
  sofar,
  children,
}: {
  readonly label: string;
  readonly planned: ReactNode;
  readonly sofar: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <TableRow>
      <TableCell className="font-medium">{label}</TableCell>
      <TableCell className="text-right tabular-nums">{planned}</TableCell>
      <TableCell className="text-muted-foreground text-right tabular-nums">{sofar}</TableCell>
      <TableCell>{children}</TableCell>
    </TableRow>
  );
}

/** What saving will do, in words, so nobody is surprised by a stock move. */
const describeMoves = (
  facts: JobCheckFacts,
  input: {
    readonly boardId: number | null;
    readonly chosen: BoardOption | undefined;
    readonly sheets: number;
    readonly good: number;
    readonly scrap: number;
    /** Leftovers moved to trim, which come off the return. */
    readonly trimSheets: number;
  },
): ReadonlyArray<string> => {
  const moves: Array<string> = [];
  if (input.boardId !== null) {
    for (const b of facts.boards) {
      if (b.partId !== input.boardId && b.sheets > 0) {
        moves.push(
          `Returns the ${formatNumber(b.sheets)} sheets of ${describePart({ partNo: b.partNo, deckle16ths: b.width16ths, chop16ths: b.length16ths })} issued`,
        );
      }
    }
    const issued = facts.boards.find((b) => b.partId === input.boardId)?.sheets ?? 0;
    const delta = input.sheets - issued;
    const board = input.chosen ? describePart(input.chosen) : "the board";
    if (delta > 0) moves.push(`Issues ${formatNumber(delta)} more sheets of ${board}`);
    const back = -delta - (Number.isFinite(input.trimSheets) ? input.trimSheets : 0);
    if (delta < 0 && back > 0)
      moves.push(`Returns ${formatNumber(back)} unused sheets of ${board}`);
  }
  if (input.scrap !== facts.scrapQty) {
    moves.push(
      `Books scrap from ${formatInteger(facts.scrapQty)} to ${formatInteger(input.scrap)}`,
    );
  }
  if (facts.sample) {
    if (input.good !== facts.madeQty) {
      moves.push(
        `Books the samples made from ${formatInteger(facts.madeQty)} to ${formatInteger(input.good)}`,
      );
    }
  } else if (input.good !== facts.bookedToStockQty) {
    moves.push(
      `Corrects the stock from the job from ${formatInteger(facts.bookedToStockQty)} to ${formatInteger(input.good)}`,
    );
  }
  return moves;
};

/** The job's reconciliations, newest first; nothing when it has none. */
export function ReconciliationsPanel({ woNo }: { readonly woNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listJobCloseOuts"), () => jobCloseOutsQuery(woNo)));
  const rows = AsyncResult.getOrElse(result, () => null) ?? [];
  if (rows.length === 0) return null;
  return (
    <Panel title="Reconciliations" description="Planned against what really happened, as saved">
      <Table className={condensedTable}>
        <TableHeader>
          <TableRow>
            <TableHead>On</TableHead>
            <TableHead>By</TableHead>
            <TableHead>Board</TableHead>
            <TableHead className="text-right">Sheets</TableHead>
            <TableHead className="text-right">Good</TableHead>
            <TableHead className="text-right">Scrap</TableHead>
            <TableHead className="text-right">Pallets</TableHead>
            <TableHead className="text-right">Unaccounted</TableHead>
            <TableHead>Reason</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <ReconciliationRow key={r.id} row={r} />
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

const fromTo = (before: number, after: number) =>
  before === after ? formatNumber(after) : `${formatNumber(before)} → ${formatNumber(after)}`;

function ReconciliationRow({ row }: { readonly row: JobCloseOut }) {
  return (
    <TableRow>
      <TableCell className="tabular">{formatDate(row.createdAt)}</TableCell>
      <TableCell>
        <OneLine className="max-w-36">{row.createdBy}</OneLine>
      </TableCell>
      <TableCell>
        <span data-whole="">
          {row.actualBoardPartNo === null ? "—" : describePartNo(row.actualBoardPartNo)}
        </span>
        {row.boardSwitched && (
          <Badge variant="outline" className="ml-2">
            Substitute
          </Badge>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {fromTo(row.issuedSheets, row.actualSheets)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {fromTo(row.bookedGood, row.actualGood)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {fromTo(row.bookedScrap, row.actualScrap)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {fromTo(row.bookedPallets, row.actualPallets)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {row.unaccounted === null
          ? "—"
          : `${formatInteger(row.unaccounted)}${row.variancePct !== null ? ` (${formatNumber(row.variancePct)}%)` : ""}`}
      </TableCell>
      <TableCell className={fillColumn}>
        <OneLine fill>{row.reason}</OneLine>
      </TableCell>
    </TableRow>
  );
}
