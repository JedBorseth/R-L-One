import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type ApplyItemRebuildInput,
  type ConversionBoard,
  type ConvertQuoteResult,
  type ItemRebuildPreview,
  type ItemRebuildRow,
  itemNumber,
  type Quote,
  type QuoteConversionPreview,
} from "@rl-one/domain";
import { storedOtherPrice } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, useId, useState } from "react";
import { toast } from "sonner";
import { Refusal } from "@/components/refusal";
import { belowCostText, breaksBelowCost } from "@/components/specs/spec-readiness";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stylesAtom } from "@/rpc/estimating";
import {
  applyItemRebuildAtom,
  applyItemRebuildKeys,
  itemRebuildPreviewQuery,
  type RebuildKept,
  rebuildKeptAtom,
} from "@/rpc/item-rebuild";
import { conversionPreviewQuery } from "@/rpc/quote-workflow";
import {
  innerBoardDifference,
  itemBoardDifference,
  matchOf,
  pieceBoardDifference,
  pricedOnText,
} from "./convert-board";
import {
  BoardDifference,
  BoardPicker,
  boardKey,
  choiceOf,
  MissingBoard,
  StylePicker,
} from "./convert-pickers";
import { unfinishedSave } from "./lost-answer";
import { PricesAgainstCost } from "./prices-against-cost";
import { StepMachines, stepsWithoutMachine } from "./step-machines";

type Rebuild = NonNullable<Quote["rebuild"]>;

/** Yes or no, or not answered yet. */
type Answer = "yes" | "no" | null;

/**
 * Puts a rebuild quote on its item (docs/quoting.md, "Rebuild an item from a quote"): what the
 * quote leaves open, whether the item's prices and stock stay, and the item now against the
 * version it would get, so nothing on it goes quietly.
 */
export function ApplyRebuildForm({
  quote,
  rebuild,
  onClose,
  onApplied,
}: {
  readonly quote: Quote;
  readonly rebuild: Rebuild;
  readonly onClose: () => void;
  readonly onApplied: (result: Pick<ConvertQuoteResult, "quote">) => void;
}) {
  // A partition priced assembled and not: how the item is made follows the one picked.
  const twoPrices = storedOtherPrice(quote.results);
  const [otherPicked, setOther] = useState<boolean>();
  const otherPrice = twoPrices !== null && (otherPicked ?? quote.copy.prices === "other");
  const result = useAtomValue(conversionPreviewQuery(quote.quoteNo, otherPrice));
  const id = useId();
  return (
    <div className="grid gap-5">
      {twoPrices !== null && (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>Which way the item is made</Label>
          <Select
            value={otherPrice ? "other" : "own"}
            onValueChange={(v) => setOther(v === "other")}
          >
            <SelectTrigger id={id} className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="own">{twoPrices.ownLabel}</SelectItem>
              <SelectItem value="other">{twoPrices.label}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      {AsyncResult.isSuccess(result) ? (
        <ApplyForm
          quote={quote}
          rebuild={rebuild}
          about={result.value}
          otherPrice={twoPrices === null ? undefined : otherPrice}
          onClose={onClose}
          onApplied={onApplied}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {AsyncResult.isFailure(result) ? "Couldn't read the quote. Reload the page." : "Loading…"}
        </p>
      )}
    </div>
  );
}

const suggested = (board: { readonly kind: string; readonly id: number } | null | undefined) =>
  board ? boardKey(board) : null;

function ApplyForm({
  quote,
  rebuild,
  about,
  otherPrice,
  onClose,
  onApplied,
}: {
  readonly quote: Quote;
  readonly rebuild: Rebuild;
  readonly about: QuoteConversionPreview;
  /** Made at the quote's second price; undefined when it has one. */
  readonly otherPrice: boolean | undefined;
  readonly onClose: () => void;
  readonly onApplied: (result: Pick<ConvertQuoteResult, "quote">) => void;
}) {
  const access = useAccess();
  const mayApprove = access.can("quotes.approve");
  const mayMoveStock = access.can("stock.edit");
  const apply = useAtomSet(applyItemRebuildAtom, { mode: "promiseExit" });
  const styles = AsyncResult.getOrElse(useAtomValue(stylesAtom({})), () => []);
  const [prices, setPrices] = useState<"item" | "quote">("item");
  const [approve, setApprove] = useState(mayApprove);
  const [stock, setStock] = useState<Answer>(null);
  // The prices below cost that were agreed to: others have to be agreed to again.
  const [acceptedBelow, setAcceptedBelow] = useState<string | null>(null);
  const [boardPicked, setBoard] = useState<string | null>();
  const [innerPicked, setInner] = useState<string | null>();
  const [piecePicked, setPiece] = useState<Readonly<Record<string, string | null>>>({});
  const [stylePicked, setStyle] = useState<number | null>();
  const [diePicked, setDie] = useState<string>();
  const [machines, setMachines] = useState<Readonly<Record<string, string | null>>>({});
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // What was sent when no answer came. It may be on the item by now, and then the preview refuses
  // the quote as used, but pressing again still gets the first press's answer.
  const [unanswered, setUnanswered] = useState<string | null>(null);
  const [kept, setKept] = useAtom(rebuildKeptAtom(quote.quoteNo));
  const id = useId();

  const find = (key: string | null): ConversionBoard | null =>
    about.boards.find((b) => boardKey(b) === key) ?? null;
  const boardChoice = boardPicked === undefined ? suggested(about.suggestedBoard) : boardPicked;
  const board = find(boardChoice);
  const inner = find(
    innerPicked === undefined ? suggested(about.innerBoard?.suggestedBoard) : innerPicked,
  );
  const pieces = about.pieces.map((piece) => {
    const picked = piecePicked[piece.key];
    return { piece, board: find(picked === undefined ? suggested(piece.suggestedBoard) : picked) };
  });
  const made = pieces.length === 0;
  const toPick = stepsWithoutMachine(about.steps);
  const pickedMachines = toPick.flatMap(({ step }) => {
    const machineCode = machines[step];
    return machineCode ? [{ step, machineCode }] : [];
  });

  const input: ApplyItemRebuildInput = {
    quoteNo: quote.quoteNo,
    prices,
    approve,
    moveStock: approve && stock === "yes",
    ...(otherPrice === undefined ? {} : { otherPrice }),
    ...(made && board !== null ? choiceOf(board) : {}),
    ...(made ? {} : { pieceBoards: pieces.map((p) => choiceOf(p.board)) }),
    ...(inner === null ? {} : { innerBoard: choiceOf(inner)! }),
    ...(stylePicked === undefined ? {} : { styleId: stylePicked }),
    ...(diePicked === undefined ? {} : { dieRef: diePicked.trim() }),
    ...(pickedMachines.length > 0 ? { machines: pickedMachines } : {}),
    ...kept,
  };
  const sendsAgain = unanswered === JSON.stringify(input);
  const settled = useSettled(input);
  const previewResult = useAtomValue(itemRebuildPreviewQuery(settled));
  const preview = AsyncResult.isSuccess(previewResult) ? previewResult.value : null;
  // What the table shows is what the button does.
  const current =
    sendsAgain || (JSON.stringify(settled) === JSON.stringify(input) && !previewResult.waiting);

  const stockOn = itemNumber(
    rebuild.specNo,
    preview === null ? rebuild.versionNo : preview.stockVersionNo,
  );
  const asksStock = approve && mayMoveStock && (preview?.freeStock ?? 0) > 0;
  const from = itemNumber(rebuild.specNo, rebuild.versionNo);
  const below = breaksBelowCost(preview?.breaks ?? []);
  const agreed = below.length === 0 || acceptedBelow === belowCostText(below);
  const problem = sendsAgain
    ? null
    : preview === null
      ? AsyncResult.isFailure(previewResult)
        ? "Couldn't work out what it would change. Reload the page."
        : "Working out what it would change…"
      : (preview.refusal ??
        (agreed
          ? asksStock && stock === null
            ? "Say what happens to the stock on hand."
            : null
          : prices === "item"
            ? "The item's prices are below the new cost: use the quote's, or tick to apply it at them anyway."
            : "The quote's prices are below their cost: tick to apply it at them anyway, or price the quote again."));

  const go = async () => {
    if (problem !== null || !current) return;
    setRefusal(null);
    setPending(true);
    const exit = await apply({
      payload: input,
      reactivityKeys: applyItemRebuildKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const { specNo, versionNo, jobsToStart } = exit.value;
      toast.success(`Item ${itemNumber(specNo, versionNo)} is rebuilt`, {
        description: (
          <span className="flex flex-wrap gap-x-3">
            <Link to="/specs/$specNo" params={{ specNo }} className="underline underline-offset-4">
              Open the item
            </Link>
            {!approve && <span>waits for approval before it can be ordered</span>}
            {jobsToStart.length > 0 && (
              <span>
                {jobsToStart.length === 1 ? "job" : "jobs"} {jobsToStart.join(", ")} can be switched
                to it on the item page
              </span>
            )}
          </span>
        ),
        duration: 10_000,
      });
      onApplied(exit.value);
      onClose();
      return;
    }
    const { lost, message } = unfinishedSave(exit);
    setUnanswered(lost ? JSON.stringify(input) : null);
    setRefusal(message);
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {made && (
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${id}-board`}>Board</Label>
            <BoardPicker
              id={`${id}-board`}
              boards={about.boards}
              isMatch={(b) => b.matches}
              required={about.boardRequired}
              value={boardChoice}
              invalid={about.boardRequired && board === null}
              onChange={setBoard}
            />
            {about.boardLabel && (
              <p className="text-muted-foreground text-xs">
                Quoted on {about.boardLabel}.{pricedOnText(about.pricedBy[0])}
              </p>
            )}
            <BoardDifference text={itemBoardDifference(about, board)} />
            {about.boardRequired && board === null && about.board && (
              <MissingBoard board={about.board} named={about.boardLabel} onAdded={setBoard} />
            )}
          </div>
        )}
        {pieces.map(({ piece, board: picked }) => (
          <div key={piece.key} className="grid content-start gap-1.5">
            <Label htmlFor={`${id}-${piece.key}`}>{piece.label} board</Label>
            <BoardPicker
              id={`${id}-${piece.key}`}
              boards={about.boards}
              isMatch={matchOf(piece.matchingBoards)}
              required={piece.boardRequired}
              value={picked === null ? null : boardKey(picked)}
              invalid={piece.boardRequired && picked === null}
              onChange={(key) => setPiece({ ...piecePicked, [piece.key]: key })}
            />
            <BoardDifference text={pieceBoardDifference(piece, picked)} />
          </div>
        ))}
        {about.innerBoard && (
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${id}-inner`}>Inner sleeve board</Label>
            <BoardPicker
              id={`${id}-inner`}
              boards={about.boards}
              isMatch={matchOf(about.innerBoard.matchingBoards)}
              required
              value={inner === null ? null : boardKey(inner)}
              invalid={inner === null}
              onChange={setInner}
            />
            <BoardDifference text={innerBoardDifference(about.innerBoard, inner)} />
          </div>
        )}
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-style`}>Style</Label>
          <StylePicker
            id={`${id}-style`}
            styles={styles}
            value={stylePicked === undefined ? (about.suggestedStyle?.id ?? null) : stylePicked}
            quoted={stylePicked === undefined ? about.suggestedStyle : null}
            quoteStyle={about.style}
            onChange={setStyle}
          />
        </div>
        {about.dieCut && (
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${id}-die`}>Die number</Label>
            <Input
              id={`${id}-die`}
              value={diePicked ?? about.dieRef}
              onChange={(e) => setDie(e.target.value)}
            />
          </div>
        )}
      </div>
      {toPick.length > 0 && (
        <StepMachines
          steps={toPick}
          picked={machines}
          onPick={(step, code) => setMachines({ ...machines, [step]: code })}
        />
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Prices</legend>
        <RadioGroup
          value={prices}
          onValueChange={(v) => setPrices(v === "quote" ? "quote" : "item")}
        >
          <Choice id={`${id}-own`} value="item">
            Keep the item's prices and charges
          </Choice>
          <Choice id={`${id}-quoted`} value="quote">
            Use the quote's prices
          </Choice>
        </RadioGroup>
        {preview !== null && preview.breaks.length > 0 && (
          <PricesAgainstCost
            breaks={preview.breaks}
            below={below}
            accepted={agreed}
            onAccept={(yes) => setAcceptedBelow(yes ? belowCostText(below) : null)}
          />
        )}
      </fieldset>

      {mayApprove && (
        <div className="flex items-center gap-3">
          <Checkbox
            id={`${id}-approve`}
            checked={approve}
            onCheckedChange={(v) => setApprove(v === true)}
          />
          <Label htmlFor={`${id}-approve`} className="cursor-pointer">
            Approve the new version, so new orders use it
          </Label>
        </div>
      )}

      {asksStock && preview !== null && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">
            {formatInteger(preview.freeStock)} in stock on {stockOn}
          </legend>
          {preview.sizeChanged && (
            <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
              The size is written differently on the new version. Move the stock only if what is on
              the shelf is the same product.
            </p>
          )}
          <RadioGroup
            value={stock ?? ""}
            onValueChange={(v) => setStock(v === "yes" ? "yes" : "no")}
          >
            <Choice id={`${id}-move`} value="yes">
              Move it to the new version
            </Choice>
            <Choice id={`${id}-leave`} value="no">
              Leave it on {stockOn}
            </Choice>
          </RadioGroup>
        </fieldset>
      )}

      {!asksStock && preview !== null && preview.refusal === null && preview.freeStock > 0 && (
        <p className="text-muted-foreground text-sm">
          The {formatInteger(preview.freeStock)} in stock stay on {stockOn}.{" "}
          {approve
            ? "Someone who may change stock can move them on the item page."
            : "They can be moved on the item page once the new version is approved."}
        </p>
      )}

      {preview !== null && preview.refusal === null && (
        <OldAgainstNew preview={preview} from={from} kept={kept} onKept={setKept} />
      )}

      <Refusal message={refusal} />
      {problem !== null && (
        <p
          role="alert"
          className={cn(
            "rounded-md px-3 py-2 text-sm",
            preview?.refusal
              ? "bg-critical-soft text-critical-ink"
              : "bg-muted text-muted-foreground",
          )}
        >
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || problem !== null || !current}>
          {pending ? "Applying…" : `Apply to item ${rebuild.specNo}`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Choice({
  id,
  value,
  children,
}: {
  readonly id: string;
  readonly value: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <RadioGroupItem id={id} value={value} />
      <Label htmlFor={id} className="cursor-pointer font-normal">
        {children}
      </Label>
    </div>
  );
}

/** The words for what stays the item's, in the order the item page has them. */
const KEEP_WORDS = {
  blank: "blank and scores",
  sheet: "sheet, trim, die size and number out",
} as const;

const alsoKept = (kept: RebuildKept, row: ItemRebuildRow): RebuildKept =>
  row.keepStep !== null
    ? { ...kept, keepSteps: [...kept.keepSteps, row.keepStep] }
    : row.keep !== null
      ? { ...kept, keep: [...kept.keep, row.keep] }
      : kept;

/** Leaves a row's figure as the item has it. */
function KeepButton({
  row,
  from,
  kept,
  onKept,
}: {
  readonly row: ItemRebuildRow;
  readonly from: string;
  readonly kept: RebuildKept;
  readonly onKept: (kept: RebuildKept) => void;
}) {
  if (row.keep === null && row.keepStep === null) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      aria-label={`Keep ${from}'s ${row.keep === null ? row.label : KEEP_WORDS[row.keep]}`}
      title={
        row.keep === null
          ? "The step stays on the route, as it is on the item"
          : `The item keeps its ${KEEP_WORDS[row.keep]}`
      }
      onClick={() => onKept(alsoKept(kept, row))}
    >
      Keep {from}'s
    </Button>
  );
}

/** What was asked to stay as it is, each with a way back to the quote's. */
function KeptList({
  from,
  kept,
  onKept,
}: {
  readonly from: string;
  readonly kept: RebuildKept;
  readonly onKept: (kept: RebuildKept) => void;
}) {
  if (kept.keep.length === 0 && kept.keepSteps.length === 0) return null;
  const undo = (what: string, next: RebuildKept) => (
    <li key={what} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        Kept as on {from}: {what}
      </span>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-label={`Use the quote's instead of the ${what}`}
        onClick={() => onKept(next)}
      >
        Undo
      </Button>
    </li>
  );
  return (
    <ul className="grid gap-1 text-sm">
      {kept.keep.map((k) =>
        undo(KEEP_WORDS[k], { ...kept, keep: kept.keep.filter((x) => x !== k) }),
      )}
      {kept.keepSteps.map((code) =>
        undo(`${code} step`, { ...kept, keepSteps: kept.keepSteps.filter((x) => x !== code) }),
      )}
    </ul>
  );
}

/** The item now beside the version it would get: what differs, and all of it on request. */
function OldAgainstNew({
  preview,
  from,
  kept,
  onKept,
}: {
  readonly preview: ItemRebuildPreview;
  readonly from: string;
  readonly kept: RebuildKept;
  readonly onKept: (kept: RebuildKept) => void;
}) {
  const [all, setAll] = useState(false);
  const id = useId();
  const lost = preview.rows.filter((r) => r.state === "lost");
  const same = preview.rows.filter((r) => r.state === "same").length;
  const groups = new Map<string, Array<ItemRebuildRow>>();
  for (const row of preview.rows) {
    if (!all && row.state === "same") continue;
    groups.set(row.group, [...(groups.get(row.group) ?? []), row]);
  }
  return (
    <section aria-label="Old against new" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-medium">Old against new</h3>
        {same > 0 && (
          <div className="flex items-center gap-2">
            <Checkbox id={id} checked={all} onCheckedChange={(v) => setAll(v === true)} />
            <Label htmlFor={id} className="text-muted-foreground cursor-pointer font-normal">
              Show the {same} that stay the same
            </Label>
          </div>
        )}
      </div>
      {lost.length > 0 && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          The new version would not have: {lost.map((r) => r.label).join(", ")}. If one is still
          needed, keep it below, close this and add it to the quote, or add it on the item
          afterwards.
        </p>
      )}
      <KeptList from={from} kept={kept} onKept={onKept} />
      {preview.stepsOff !== "" && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          Not on the route, for want of a machine: {preview.stepsOff}.
        </p>
      )}
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="w-1/5" />
            <TableHead>{from} now</TableHead>
            <TableHead>
              {preview.toVersionNo === null
                ? "New"
                : `${itemNumber(preview.specNo, preview.toVersionNo)} (new)`}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...groups].map(([group, rows]) => (
            <Fragment key={group}>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={3} className="text-muted-foreground pt-4 text-xs font-medium">
                  {group}
                </TableCell>
              </TableRow>
              {rows.map((row) => (
                <TableRow key={row.label} data-state-of={row.state}>
                  <TableHead scope="row" className="h-auto py-2 align-top whitespace-normal">
                    {row.label}
                  </TableHead>
                  <TableCell className="align-top break-words whitespace-pre-line">
                    {row.before || <span className="text-muted-foreground">None</span>}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "align-top break-words whitespace-pre-line",
                      row.state === "lost" && "text-warning-ink",
                      (row.state === "changed" || row.state === "added") && "font-medium",
                    )}
                  >
                    <span className="flex flex-wrap items-start justify-between gap-2">
                      {row.after || "None"}
                      <KeepButton row={row} from={from} kept={kept} onKept={onKept} />
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground text-xs">
        Files, orders and history belong to the item, so they stay. {from} is kept as it is.
      </p>
    </section>
  );
}

/** What the quote is about: its papers, prices and references are asked about when applying. */
const ON_THE_QUOTE: ReadonlyArray<string> = [
  "Box",
  "Board and sheet",
  "Tools and print",
  "Machine steps",
  "Packing",
];
/** Said by another row already: the steps one by one, the sheets by the number out. */
const SAID_TWICE: ReadonlyArray<string> = ["Steps, set-up and speed", "Sheets for 1,000"];

/**
 * On the quote, before anyone goes to apply it: each thing of the item's that the quote as last
 * saved would change or drop, old → new, and a way to leave it as the item has it.
 */
function WouldChange({ quoteNo, from }: { readonly quoteNo: number; readonly from: string }) {
  const [kept, setKept] = useAtom(rebuildKeptAtom(quoteNo));
  const result = useAtomValue(
    itemRebuildPreviewQuery({
      quoteNo,
      prices: "item",
      approve: false,
      moveStock: false,
      ...kept,
    }),
  );
  if (!AsyncResult.isSuccess(result)) {
    return AsyncResult.isFailure(result) ? null : (
      <p className="opacity-80">Comparing the quote with the item…</p>
    );
  }
  const { refusal, rows } = result.value;
  if (refusal !== null) {
    return <p>What would change on the item can't be shown until this is put right: {refusal}.</p>;
  }
  const changes = rows.filter(
    (r) =>
      (r.state === "changed" || r.state === "lost") &&
      ON_THE_QUOTE.includes(r.group) &&
      !SAID_TWICE.includes(r.label),
  );
  return (
    <section
      aria-label="Would change on the item"
      className="grid gap-1.5"
      aria-busy={result.waiting}
    >
      <h3 className="font-medium">
        {changes.length === 0
          ? "Applying the quote as saved changes none of the item's sizes, board or steps."
          : "Applying the quote as saved would change on the item:"}
      </h3>
      {changes.length > 0 && (
        <ul className="grid gap-1">
          {changes.map((row) => (
            <li key={row.label} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 break-words">
                <span className="font-medium">{row.label}</span>:{" "}
                {row.before.replaceAll("\n", ", ")} →{" "}
                {row.after === "" ? "none" : row.after.replaceAll("\n", ", ")}
              </span>
              <KeepButton row={row} from={from} kept={kept} onKept={setKept} />
            </li>
          ))}
        </ul>
      )}
      <KeptList from={from} kept={kept} onKept={setKept} />
    </section>
  );
}

/** On the quote: whose item it rebuilds, what the item could not say, and what would change. */
export function RebuildNotice({
  quoteNo,
  rebuild,
  applying = false,
}: {
  readonly quoteNo: number;
  readonly rebuild: Rebuild;
  /** The dialog that applies it is open and says the same, so the server isn't asked twice. */
  readonly applying?: boolean | undefined;
}) {
  const mayApply = useAccess().canCall("previewItemRebuild");
  return (
    <section
      aria-label="Rebuilds an item"
      className="bg-info-soft text-info-ink grid gap-2 rounded-xl px-4 py-3 text-sm"
    >
      <p>
        Filled in from{" "}
        <Link
          to="/specs/$specNo"
          params={{ specNo: rebuild.specNo }}
          search={{ v: rebuild.versionNo }}
          className="font-medium underline underline-offset-4"
        >
          item {itemNumber(rebuild.specNo, rebuild.versionNo)}
        </Link>
        . Check it and correct it, then apply it: nothing on the item changes until you do.
      </p>
      {rebuild.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5">
          {rebuild.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {mayApply && !applying && (
        <WouldChange quoteNo={quoteNo} from={itemNumber(rebuild.specNo, rebuild.versionNo)} />
      )}
    </section>
  );
}
