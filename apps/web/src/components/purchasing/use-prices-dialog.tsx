import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BoardSpec, Quote, SupplierRequest } from "@rl-one/domain";
import {
  boardSpecOf,
  ONE_TIME_LABEL_MAX,
  partitionRates,
  type QuotingContext,
  ratesOfQuote,
} from "@rl-one/domain/quoting";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AddBoardDialog } from "@/components/quotes/add-board-dialog";
import { CheckChip, NumberInput, SelectInput, TextInput } from "@/components/quotes/fields";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatMoney, formatMoneyIn, formatNumber, price as priceText } from "@/lib/format";
import {
  type BoardPlace,
  boardPlaces,
  fieldsToConfirm,
  guessPriceUse,
  type PriceUse,
  perMsf,
  perMsfExact,
  pricedBySheet,
  pricedByWeight,
  type QuoteRoll,
  quoteRoll,
  rollTrimOf,
  type SupplierCost,
  supplierCost,
  supplierCostByQuantity,
  withBoardAt,
  withRollPrice,
  withSupplierCost,
} from "@/lib/supplier-price";
import { perWord } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { quoteKeys, quoteQuery, saveQuoteMutation } from "@/rpc/quotes";
import { supplierAtom } from "@/rpc/suppliers";

const USES: ReadonlyArray<{ readonly value: PriceUse; readonly label: string }> = [
  { value: "board", label: "Board" },
  { value: "roll", label: "Roll stock (chipboard, liner)" },
  { value: "outside", label: "Outside work" },
  { value: "bought_in", label: "A bought-in part" },
  { value: "one_time", label: "A die, plates or tooling" },
];

/** One thing the supplier priced, and what its price is to go on the quote as. */
interface Line {
  readonly itemSeq: number;
  readonly item: string;
  /** The quantity whose price is taken (`breaks[].seq`). */
  readonly seq: number;
  /** Outside work and bought-in parts: every price the supplier gave, each at its own quantity. */
  readonly every: boolean;
  readonly use: PriceUse | "skip";
  /** What the cost is called on the quote. */
  readonly name: string;
  readonly markup: boolean;
  /** The sheet a board price is for, in inches, when it is not per MSF. */
  readonly width: number | null;
  readonly length: number | null;
  /** Which of the quote's boards it prices. */
  readonly place: number;
  /** What the stock weighs, lb per MSF, once typed; the quote's own until then. */
  readonly lbPerMsf: number | null | undefined;
  /** The roll it comes on, inches: blank leaves the trim out. */
  readonly rollWidth: number | null;
}

type Money = "CAD" | "USD";

/** A line per item with a price on the reply. */
const linesOf = (request: SupplierRequest): ReadonlyArray<Line> => {
  let boards = 0;
  return request.items.flatMap((item): ReadonlyArray<Line> => {
    const first = request.breaks.find((b) => b.itemSeq === item.seq && b.price !== null);
    if (first === undefined) return [];
    const use =
      item.board !== null ? "board" : guessPriceUse(item.description, first.priceUnitCode);
    return [
      {
        itemSeq: item.seq,
        item: item.description,
        seq: first.seq,
        every: true,
        use,
        name: item.description.slice(0, ONE_TIME_LABEL_MAX),
        markup: true,
        width: item.board === null ? null : item.board.width16ths / 16,
        length: item.board === null ? null : item.board.length16ths / 16,
        place: use === "board" ? boards++ : 0,
        lbPerMsf: undefined,
        rollWidth: null,
      },
    ];
  });
};

const breakOf = (request: SupplierRequest, line: Line) => {
  const found = request.breaks.find((b) => b.seq === line.seq);
  return {
    price: found?.price ?? 0,
    unitCode: found?.priceUnitCode ?? "",
    quantity: found?.quantity ?? 0,
  };
};

/** The sheet typed on a line; null until both sizes are. */
const sheetOf = (line: Line) =>
  line.width !== null && line.length !== null && line.width > 0 && line.length > 0
    ? { width: line.width, length: line.length }
    : null;

/** What the line's stock weighs: as typed, else as the quote has it. */
const weightOf = (line: Line, roll: QuoteRoll | null) =>
  line.lbPerMsf === undefined ? (roll?.lbPerMsf ?? null) : line.lbPerMsf;

/**
 * How the job comes off the line's roll; null without a width or a sheet, when it can't, or when
 * the quote prices the trim itself.
 */
const fitOf = (line: Line, roll: QuoteRoll | null) => {
  if (roll?.pricesTrim) return null;
  const sheet = sheetOf(line) ?? roll?.sheet ?? null;
  return line.rollWidth !== null && line.rollWidth > 0 && sheet !== null
    ? rollTrimOf(sheet, line.rollWidth)
    : null;
};

/**
 * A board or roll line's price per MSF, in the supplier's currency, with the trim off the roll
 * in it; null until it can be worked out.
 */
const msfOf = (
  request: SupplierRequest,
  line: Line,
  roll: QuoteRoll | null,
  toThe: typeof perMsf = perMsf,
) =>
  toThe(breakOf(request, line), sheetOf(line), {
    lbPerMsf: weightOf(line, roll),
    trim: fitOf(line, roll)?.wastePct ?? 0,
  });

/** Every price the supplier gave for the line's item. */
const pricesOf = (request: SupplierRequest, line: Line) =>
  request.breaks.flatMap((b) =>
    b.itemSeq === line.itemSeq && b.price !== null
      ? [{ price: b.price, unitCode: b.priceUnitCode, quantity: b.quantity }]
      : [],
  );

/** The line at each quantity's own price; null when it has one, or can't take several. */
const everyCostOf = (request: SupplierRequest, line: Line, cadPer: number): SupplierCost | null => {
  if (line.use !== "outside" && line.use !== "bought_in") return null;
  const cost = supplierCostByQuantity(pricesOf(request, line), line.use, cadPer);
  return cost?.costs ? cost : null;
};

/** Any other line's cost in CAD. */
const costOf = (request: SupplierRequest, line: Line, cadPer: number): SupplierCost | null =>
  line.use === "board" || line.use === "roll" || line.use === "skip"
    ? null
    : ((line.every ? everyCostOf(request, line, cadPer) : null) ??
      supplierCost(breakOf(request, line), line.use, cadPer));

/** The board step: the inputs so far, and the board lines still to check. */
interface Boards {
  readonly to: "quote" | "list";
  readonly inputs: unknown;
  readonly left: ReadonlyArray<Line>;
}

/**
 * "Use these prices" on a supplier's reply: puts everything the supplier priced on a draft
 * quote at once, each as a board price, outside work, a bought-in part or a one-time charge. A
 * board price is checked on the quote's own "Add a board" form first, and can go on the board
 * list for everyone instead (staff who may change the list).
 */
export function UsePricesDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const { canCall } = useAccess();
  const mayQuote = canCall("saveQuote") && canCall("getQuote");
  const mayList = canCall("addBoard");
  const save = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
  const setup = useQuotingSetup();
  const ctx = useQuotingContextFor(AsyncResult.isSuccess(setup) ? setup.value : undefined);
  const supplier = useAtomValue(supplierAtom(request.supplierCode));
  const [lines, setLines] = useState(() =>
    // Without quotes to put them on, a price can only go on the board list.
    linesOf(request).map((line) => (mayQuote ? line : { ...line, use: "board" as const })),
  );
  const [typedQuote, setTypedQuote] = useState(request.quoteNo ? String(request.quoteNo) : "");
  const [boards, setBoards] = useState<Boards | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const quoteNo = /^\d+$/.test(typedQuote.trim()) ? Number(typedQuote.trim()) : 0;
  const quoteResult = useAtomValue(queryIf(mayQuote && quoteNo > 0, () => quoteQuery(quoteNo)));
  const quote: Quote | undefined = AsyncResult.isSuccess(quoteResult)
    ? (quoteResult.value ?? undefined)
    : undefined;
  /** The quote is on its way, or the rates are (a chipboard's weight is there), and with them what its stock weighs. */
  const quoteComing =
    mayQuote && quoteNo > 0 && (AsyncResult.isInitial(quoteResult) || AsyncResult.isInitial(setup));
  const roll = quote ? quoteRoll(quote, partitionRates(ctx).chipRoll.lbPerMSF) : null;
  // Pads off a roll keep the board they had, but are not made from it.
  const places = quote && !roll?.pricesTrim ? boardPlaces(quote.inputs) : [];
  const currency: Money =
    AsyncResult.isSuccess(supplier) && supplier.value.currencyCode === "USD" ? "USD" : "CAD";
  // A quote's costs are in CAD: a US$ supplier's price comes in at the quote's buying rate.
  const cadPer = currency === "CAD" ? 1 : quote && ratesOfQuote(quote, ctx.settings).fxUSDCAD;
  const many = lines.length > 1;
  const used = lines.filter((line) => line.use !== "skip");
  const forBoard = used.filter((line) => line.use === "board");

  const change = (itemSeq: number, patch: Partial<Line>) => {
    setProblem(null);
    setLines((now) => now.map((line) => (line.itemSeq === itemSeq ? { ...line, ...patch } : line)));
  };

  /** Why the quote can't take a price now; null when it can. */
  const quoteProblem = () => {
    if (quoteNo === 0) return "Type the quote's number.";
    if (AsyncResult.isFailure(quoteResult)) return `Quote ${quoteNo} was not found.`;
    if (!quote || !AsyncResult.isSuccess(supplier)) {
      return "The quote is still loading. Try again.";
    }
    return quote.status === "draft"
      ? null
      : `Quote ${quote.reference} is ${quote.status}: requote it first, then use the price on the new draft.`;
  };

  /** Why a board or roll line can't be used yet; null when it can. */
  const boardProblem = (line: Line) => {
    const { unitCode } = breakOf(request, line);
    const trimmed = line.rollWidth !== null && line.rollWidth > 0 && !roll?.pricesTrim;
    if (trimmed && fitOf(line, roll) === null) {
      return (sheetOf(line) ?? roll?.sheet)
        ? "The sheet doesn't fit across that roll. Check the roll width."
        : "The quote has no sheet size yet, so the trim off the roll isn't known. Leave the roll width blank.";
    }
    if ((msfOf(request, line, roll) ?? 0) > 0) return null;
    return pricedBySheet(unitCode)
      ? "Type the size of the sheet it is a price for."
      : pricedByWeight(unitCode)
        ? "Type what 1,000 sq ft of it weighs."
        : "That price can't be turned into a price per MSF.";
  };

  const named = (line: Line, text: string) => (many ? `${line.item}: ${text}` : text);

  const saveInputs = async (inputs: unknown) => {
    if (!quote) return;
    setSaving(true);
    const exit = await save({
      payload: {
        quoteNo: quote.quoteNo,
        seenUpdatedAt: quote.updatedAt,
        inputs: inputs as Quote["inputs"],
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    setSaving(false);
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't put the price on the quote", { description: describeExit(exit) });
      return;
    }
    toast.success(
      `Quote ${quote.reference} now uses the ${used.length === 1 ? "price" : `${used.length} prices`}`,
    );
    onClose();
    void navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(quote.quoteNo) } });
  };

  const useOnQuote = () => {
    if (used.length === 0) return setProblem("Pick what at least one price is for.");
    const refused = quoteProblem();
    if (refused !== null || !quote || cadPer === undefined) return setProblem(refused);
    let inputs: unknown = quote.inputs;
    for (const line of used) {
      if (line.use === "board") {
        const wrong = boardProblem(line);
        if (wrong !== null) return setProblem(named(line, wrong));
        if (places.length === 0) {
          return setProblem(
            named(
              line,
              `Quote ${quote.reference} has no board to price: pick what else it is for.`,
            ),
          );
        }
        if (places[line.place] === undefined) {
          return setProblem(
            named(line, "The quote has fewer boards than this: pick what else it is for."),
          );
        }
        if (forBoard.some((other) => other !== line && other.place === line.place)) {
          return setProblem(named(line, "Two prices are for the same board. Pick another."));
        }
        continue;
      }
      const name = line.name.trim();
      if (line.use === "roll") {
        const wrong = boardProblem(line);
        if (wrong !== null) return setProblem(named(line, wrong));
        const weight = weightOf(line, roll);
        if (weight === null || !(weight > 0)) {
          return setProblem(named(line, "Type what 1,000 sq ft of it weighs."));
        }
        if (name === "") return setProblem(named(line, "Say what it is."));
        const cad = (msfOf(request, line, roll, perMsfExact) ?? 0) * cadPer;
        const priced = withRollPrice({ quoteType: quote.quoteType, inputs }, name, cad, weight);
        if (priced === null) {
          return setProblem(
            named(
              line,
              `Quote ${quote.reference} isn't made from roll stock: pick Board, or what else it is for.`,
            ),
          );
        }
        if (used.some((other) => other !== line && other.use === "roll")) {
          return setProblem(named(line, "A quote is made from one roll stock. Leave one out."));
        }
        inputs = priced;
        continue;
      }
      const cost = costOf(request, line, cadPer);
      if (cost === null || line.use === "skip" || !(cost.amount > 0)) {
        return setProblem(
          named(
            line,
            `A price per ${perWord(breakOf(request, line).unitCode)} doesn't say what one piece costs. Type it on the quote yourself.`,
          ),
        );
      }
      if (name === "") return setProblem(named(line, "Say what it is."));
      inputs = withSupplierCost(
        { quoteType: quote.quoteType, inputs },
        line.use,
        name,
        cost,
        line.markup,
      );
      if (inputs === null) {
        return setProblem(
          named(line, `Quote ${quote.reference} has no room for another: remove one first.`),
        );
      }
    }
    setProblem(null);
    if (forBoard.length > 0) setBoards({ to: "quote", inputs, left: forBoard });
    else void saveInputs(inputs);
  };

  const addToList = () => {
    const [line, another] = forBoard;
    if (!line || another) return setProblem("Leave one board price to add to the board list.");
    const wrong = boardProblem(line);
    if (wrong !== null) return setProblem(named(line, wrong));
    setProblem(null);
    setBoards({ to: "list", inputs: null, left: [line] });
  };

  const checking = boards?.left[0];
  if (boards !== null && checking !== undefined) {
    const at = boards.to === "quote" ? places[checking.place] : undefined;
    const board: BoardSpec = {
      ...(at?.board ?? boardSpecOf({ ect: 32, wall: "SW", flute: "C", liner: "kraft" })),
      custom: {
        perMSF: msfOf(request, checking, roll) ?? 0,
        ...(currency === "USD" ? { currency } : {}),
        supplierCode: request.supplierCode as NonNullable<BoardSpec["custom"]>["supplierCode"] &
          string,
        supplierName: request.supplierName,
      },
    };
    const checked = (spec: BoardSpec) => {
      if (at === undefined) return;
      const inputs = withBoardAt(boards.inputs, at.path, spec);
      const left = boards.left.slice(1);
      if (left.length > 0) return setBoards({ ...boards, inputs, left });
      setBoards(null);
      void saveInputs(inputs);
    };
    return (
      <AddBoardDialog
        key={checking.itemSeq}
        open
        onOpenChange={(open) => !open && setBoards(null)}
        board={board}
        ctx={ctx}
        {...(boards.to === "quote"
          ? { onUse: checked }
          : {
              listOnly: (added: { readonly bookName: string }) => {
                toast.success(`Added to ${added.bookName}`);
                onClose();
              },
            })}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Use these prices</DialogTitle>
          <DialogDescription>
            {mayQuote
              ? `Puts ${request.supplierName}'s ${many ? "prices" : "price"} on a quote: for board, work done outside, a bought-in part, or a die or plates.`
              : `Puts ${request.supplierName}'s board price on the board list for everyone.`}
            {mayQuote && mayList && " A board price can go on the board list for everyone instead."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {mayQuote && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-quote`}>Quote number</Label>
              <Input
                reads="text"
                id={`${id}-quote`}
                inputMode="numeric"
                autoComplete="off"
                value={typedQuote}
                onChange={(e) => {
                  setTypedQuote(e.target.value);
                  setProblem(null);
                }}
              />
              {quote && (
                <p className="text-muted-foreground text-xs">
                  {quote.reference}
                  {quote.customerName ? ` for ${quote.customerName}` : ""}: {quote.description}
                </p>
              )}
            </div>
          )}
          {lines.map((line) => (
            <fieldset key={line.itemSeq} className="grid min-w-0 gap-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">{line.item}</legend>
              <LineFields
                request={request}
                line={line}
                many={many}
                mayQuote={mayQuote}
                quote={quote}
                quoteComing={quoteComing}
                places={places}
                roll={roll}
                ctx={ctx}
                currency={currency}
                cadPer={cadPer}
                onChange={(patch) => change(line.itemSeq, patch)}
              />
            </fieldset>
          ))}
          {problem && (
            <p role="alert" className="text-destructive text-sm">
              {problem}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {mayList && forBoard.length === 1 && (
            <Button type="button" variant="outline" onClick={addToList}>
              Add to the board list
            </Button>
          )}
          {mayQuote && (
            <Button type="button" disabled={saving} onClick={useOnQuote}>
              {saving ? "Saving…" : "Use on the quote"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Which of an item's prices is taken, what it is for, and what it comes to. */
function LineFields({
  request,
  line,
  many,
  mayQuote,
  quote,
  quoteComing,
  places,
  roll,
  ctx,
  currency,
  cadPer,
  onChange,
}: {
  readonly request: SupplierRequest;
  readonly line: Line;
  readonly many: boolean;
  readonly mayQuote: boolean;
  readonly quote: Quote | undefined;
  readonly quoteComing: boolean;
  readonly places: ReadonlyArray<BoardPlace>;
  readonly roll: QuoteRoll | null;
  readonly ctx: QuotingContext;
  readonly currency: Money;
  /** The CAD one unit of the supplier's currency costs; undefined until the quote loads. */
  readonly cadPer: number | undefined;
  readonly onChange: (patch: Partial<Line>) => void;
}) {
  const priced = request.breaks.filter((b) => b.itemSeq === line.itemSeq && b.price !== null);
  const supplierIn = { currencyCode: currency, exchangeRate: cadPer ?? null };
  const forBoard = line.use === "board";
  const forRoll = line.use === "roll";
  const { unitCode } = breakOf(request, line);
  const byWeight = (forBoard || forRoll) && pricedByWeight(unitCode);
  const msfPrice = forBoard || forRoll ? msfOf(request, line, roll) : null;
  const fit = byWeight || forRoll ? fitOf(line, roll) : null;
  const cost = cadPer === undefined ? null : costOf(request, line, cadPer);
  const canEvery = everyCostOf(request, line, cadPer ?? 1) !== null;
  const toConfirm = line.use === "one_time" && quote ? fieldsToConfirm(quote.results) : [];
  return (
    <>
      {mayQuote && (
        <SelectInput
          label="What it is for"
          value={line.use}
          onChange={(use) => onChange({ use })}
          options={many ? [...USES, { value: "skip" as const, label: "Leave it out" }] : USES}
        />
      )}
      {line.use !== "skip" && (
        <SelectInput
          label="Price"
          value={canEvery && line.every ? "every" : String(line.seq)}
          onChange={(v) =>
            onChange(v === "every" ? { every: true } : { every: false, seq: Number(v) })
          }
          options={[
            ...(canEvery ? [{ value: "every", label: "Each quantity at its own price" }] : []),
            ...priced.map((b) => ({
              value: String(b.seq),
              label: `${formatMoneyIn(b.price, supplierIn, priceText)} / ${perWord(b.priceUnitCode)} at ${formatNumber(b.quantity)}`,
            })),
          ]}
        />
      )}
      {mayQuote && priced.length > 1 && line.use !== "skip" && !canEvery && (
        <p className="text-muted-foreground text-sm">
          The quote keeps one price for this: the one picked is used at every quantity.
        </p>
      )}
      {(byWeight || forRoll) && (
        <div className="grid grid-cols-2 gap-3">
          <NumberInput
            label="Weight"
            suffix="lb/MSF"
            inputClassName="pr-16"
            hint="What 1,000 sq ft weighs"
            value={weightOf(line, roll)}
            onChange={(lbPerMsf) => onChange({ lbPerMsf })}
            // Shut until the quote's own weight is in it: one landing while somebody types ran
            // the two together, and 110 became 110,110.
            disabled={quoteComing && line.lbPerMsf === undefined}
            allowBlank
            min={0}
          />
          {!roll?.pricesTrim && (
            <NumberInput
              label="Roll width"
              suffix="in"
              hint={
                fit
                  ? `${formatNumber(fit.across)} across, ${(fit.wastePct * 100).toFixed(1)}% trim`
                  : "Adds the trim; blank leaves it out"
              }
              value={line.rollWidth}
              onChange={(rollWidth) => onChange({ rollWidth })}
              allowBlank
              min={0}
            />
          )}
        </div>
      )}
      {(((forBoard || forRoll) && pricedBySheet(unitCode)) ||
        (forBoard && byWeight && line.rollWidth !== null)) && (
        <div className="grid grid-cols-2 gap-3">
          <NumberInput
            label="Sheet width"
            suffix="in"
            value={line.width}
            onChange={(width) => onChange({ width })}
            allowBlank
            min={0}
          />
          <NumberInput
            label="Sheet length"
            suffix="in"
            value={line.length}
            onChange={(length) => onChange({ length })}
            allowBlank
            min={0}
          />
        </div>
      )}
      {msfPrice !== null && (
        <p className="text-sm" aria-live="polite">
          {formatMoneyIn(msfPrice, supplierIn)} per MSF
        </p>
      )}
      {forBoard && places.length > 1 && (
        <SelectInput
          label="Which of its boards"
          value={String(line.place)}
          onChange={(place) => onChange({ place: Number(place) })}
          options={places.map((p, i) => ({ value: String(i), label: ctx.board.label(p.board) }))}
        />
      )}
      {!forBoard && line.use !== "skip" && (
        <>
          <TextInput
            label="What it is"
            value={line.name}
            onChange={(name) => onChange({ name: name.slice(0, ONE_TIME_LABEL_MAX) })}
            hint={
              forRoll
                ? "The quote names its stock this."
                : line.use === "one_time"
                  ? "Prints on the customer's copy. A charge with this name on the quote is replaced."
                  : "Staff see it on the quote. A line with this name on the quote is replaced."
            }
          />
          {line.use !== "one_time" && !forRoll && (
            <CheckChip checked={line.markup} onChange={(markup) => onChange({ markup })}>
              Price it at the quote's margin
            </CheckChip>
          )}
          {cost !== null && (
            <p className="text-sm" aria-live="polite">
              {cost.costs
                ? `${cost.costs.map((c) => `$${priceText(c.cost)} at ${formatNumber(c.quantity)}`).join(", ")}, CAD ${cost.per === "piece" ? "a piece" : "for the order"}`
                : cost.per === "piece"
                  ? `$${priceText(cost.amount)} CAD a piece`
                  : `${formatMoney(cost.amount)} CAD ${cost.per === "order" ? "for the order, whatever the quantity" : "charged once, not in the unit price"}`}
              {currency === "USD" && `, at the quote's rate of ${formatNumber(cadPer ?? 1)}`}
            </p>
          )}
          {toConfirm.length > 0 && (
            <p className="text-warning-ink text-sm">
              This quote's own {toConfirm.join(" and ")} is still to be confirmed. If this price is
              for it, type the price there instead, or the customer sees both.
            </p>
          )}
        </>
      )}
    </>
  );
}
