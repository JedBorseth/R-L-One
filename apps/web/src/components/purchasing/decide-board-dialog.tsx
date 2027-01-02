import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardDecisionOptions,
  type BoardOtherComponent,
  type BoardProposal,
  bandPrice,
  blanksOnSheet,
  boardLineValue,
  boardMsf,
  boardOrderHints,
  HOME_PRICE_CURRENCY,
  IsoDate,
  otherComponentName,
  partitionsOnSheet,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, InfoIcon, LightbulbIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { PriceInput } from "@/components/price-input";
import { describeFailure } from "@/components/production/status";
import { BoardPricesButton } from "@/components/purchasing/board-prices-button";
import { withMillScoresLabel } from "@/components/purchasing/mill-scores";
import {
  badPriceText,
  dayPassedText,
  isBadPrice,
  manyTimesText,
} from "@/components/purchasing/order-checks";
import {
  ChosenStockSheet,
  type StockBoardJob,
  StockBoardPicker,
  type StockSheetUse,
  StockShortfall,
} from "@/components/purchasing/stock-board-picker";
import { supplierNote } from "@/components/purchasing/supplier-note";
import { Refusal } from "@/components/refusal";
import { lacksPieces } from "@/components/specs/item-gaps-note";
import { PartitionWorking } from "@/components/specs/spec-partition";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { date, formatMoneyIn, formatNumber, moneyUnit, qty } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { describePartNo, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  boardDecisionKeys,
  boardDecisionOptionsAtom,
  decideBoardSourcingAtom,
} from "@/rpc/board-decisions";
import {
  BoardDecisionQuestions,
  decisionText,
  NeededBy,
  questionsAndAnswers,
} from "./board-decisions";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

function ErrorLine({
  message,
  itemNo,
}: {
  readonly message: string;
  /** The item to put it right on. */
  readonly itemNo?: string;
}) {
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>
        {message}
        {itemNo !== undefined && (
          <>
            {" "}
            <Link
              to="/specs/$specNo"
              params={{ specNo: itemNo }}
              className="font-medium underline underline-offset-2"
            >
              Open the item
            </Link>
          </>
        )}
      </span>
    </div>
  );
}

/** The decider's dialog: what the job needs, and stock sheets or an order. */
export function DecideDialog({
  decisionId,
  woNo,
  onClose,
}: {
  readonly decisionId: number;
  readonly woNo: number;
  readonly onClose: () => void;
}) {
  const result = useAtomValue(boardDecisionOptionsAtom(decisionId));
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[860px]">
        <DialogHead title={<>Board for job {woNo}</>}>
          Use stock sheets on hand, or order board for the job. The office then raises the PO or
          prints the job sheet.
        </DialogHead>
        {AsyncResult.isSuccess(result) ? (
          <DecideForm options={result.value} onClose={onClose} />
        ) : AsyncResult.isFailure(result) ? (
          <ErrorLine message="Couldn't load what the job needs. Close and try again." />
        ) : (
          <Skeleton className="h-64 rounded-lg" />
        )}
      </DialogContent>
    </Dialog>
  );
}

const sentenceCase = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/**
 * The job's other components still short of board (a second component, an inner sleeve). The
 * choice above is for the first, so each is named here with what it takes, and one tick orders
 * them when the decision is processed.
 */
function OtherComponents({
  others,
  orderable,
  checked,
  onChange,
}: {
  readonly others: ReadonlyArray<BoardOtherComponent>;
  /** False when none can be ordered here: they are only named. */
  readonly orderable: boolean;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <section
      className="grid gap-2 rounded-lg border px-4 py-3 text-sm"
      aria-label="The job's other components"
    >
      <p className="font-medium">
        This job also needs board for{" "}
        {others.map((o) => otherComponentName(o.component)).join(" and ")}
      </p>
      <ul className="grid gap-1 tabular">
        {others.map((o) => (
          <li key={o.component}>
            {sentenceCase(otherComponentName(o.component))}: {qty(o.neededSheets)} sheets
            {o.sheetDeckle16ths > 0 && ` of ${sheetSizeText(o.sheetDeckle16ths, o.sheetChop16ths)}`}
            , <Code>{o.grade}</Code>
            {o.problem !== null ? (
              <span className="text-critical-ink"> · {o.problem}</span>
            ) : (
              <span className="text-muted-foreground">
                {o.freeSheets > 0 && ` · ${qty(o.freeSheets)} free in stock`}
                {o.sheets > 0 && ` · ${qty(o.sheets)} to order from ${o.supplierName}`}
              </span>
            )}
          </li>
        ))}
      </ul>
      {orderable && (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-others`}
            checked={checked}
            onCheckedChange={(v) => onChange(v === true)}
          />
          <label htmlFor={`${id}-others`}>Order this too when the office processes it</label>
        </div>
      )}
      {!(orderable && checked) && (
        <p className="text-warning-ink">
          Not part of this decision: it is still to order on Board to order.
        </p>
      )}
    </section>
  );
}

/** A stock sheet with how many blanks it takes and the sheets the job needs of it. */
const stockFit = (
  p: BoardProposal,
  blanks: number,
  sheet: BoardProposal["stockSheets"][number],
) => {
  const fit =
    partitionsOnSheet(p.partition, sheet.sheetW, sheet.sheetL) ??
    blanksOnSheet(p.blankW, p.blankL, sheet.sheetW, sheet.sheetL, p.rotate);
  return { ...sheet, up: fit.up, needed: fit.up > 0 ? Math.ceil(blanks / fit.up - 1e-9) : null };
};

function DecideForm({
  options,
  onClose,
}: {
  readonly options: BoardDecisionOptions;
  readonly onClose: () => void;
}) {
  const { decision: d, proposal: p, others, blanks, problem } = options;
  const id = useId();
  const seeCosts = useAccess().can("costs.view");
  const decide = useAtomSet(decideBoardSourcingAtom, { mode: "promiseExit" });
  const firstStock = p
    ? p.stockSheets.map((s) => stockFit(p, blanks, s)).find((s) => s.up > 0)
    : undefined;
  // Tracked trim at $0 that fits and covers the job is suggested before ordering full board.
  const trimFit = p
    ? p.stockSheets
        .filter((s) => s.isTrim)
        .map((s) => stockFit(p, blanks, s))
        .find((s) => s.up > 0 && s.needed !== null && s.needed <= s.onHand)
    : undefined;
  const suggestTrim = d.choice === null && trimFit !== undefined;
  const [choice, setChoice] = useState<"stock" | "order">(
    d.choice ??
      (suggestTrim || (p && (p.problem !== null || p.suppliers.length === 0) && firstStock)
        ? "stock"
        : "order"),
  );
  const [stockPartId, setStockPartId] = useState<number | null>(
    d.stockPartId ?? (suggestTrim ? (trimFit?.partId ?? null) : null),
  );
  const [stockSheets, setStockSheets] = useState<number | undefined>(
    d.choice === "stock"
      ? (d.sheets ?? undefined)
      : suggestTrim
        ? (trimFit?.needed ?? undefined)
        : undefined,
  );
  const [stockUse, setStockUse] = useState<StockSheetUse | undefined>(undefined);
  const pickerJob = useMemo<StockBoardJob | null>(
    () =>
      p
        ? {
            woNo: p.worksOrderNo,
            blankW: p.blankW,
            blankL: p.blankL,
            rotate: p.rotate,
            partition: p.partition,
            blanks,
            board: { grade: p.grade, fluteCode: p.fluteCode },
          }
        : null,
    [p, blanks],
  );
  const [supplierCode, setSupplierCode] = useState(d.supplierCode ?? p?.supplierCode ?? "");
  const [orderSheets, setOrderSheets] = useState<number | undefined>(
    d.choice === "order"
      ? (d.sheets ?? undefined)
      : p
        ? p.sheets || (p.freeSheets > 0 ? undefined : p.neededSheets)
        : undefined,
  );
  const [price, setPrice] = useState<number | undefined>(d.pricePerMsf ?? undefined);
  const [dueOn, setDueOn] = useState<string>(d.dueOn ?? p?.requiredBy ?? "");
  const [withMillScores, setWithMillScores] = useState(d.withMillScores);
  // Every component's board is settled here unless the decider leaves the rest to Board to order.
  const orderable = others.some((o) => o.problem === null);
  const [withOthers, setWithOthers] = useState(
    d.choice === null ? orderable : d.withOtherComponents,
  );
  const [note, setNote] = useState(d.decisionNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // As the dialog opened: the server refuses a decision somebody else has made since.
  const [wasDecidedAt] = useState(d.decidedAt);
  const filled = JSON.stringify([
    choice,
    stockPartId,
    stockSheets,
    supplierCode,
    orderSheets,
    price,
    dueOn,
    withMillScores,
    withOthers,
    note,
  ]);
  const [opened] = useState(filled);
  useDirtyDialog(filled !== opened);

  if (!p) {
    return (
      <div className="grid gap-4">
        <ErrorLine message={problem ?? "This job takes no board to decide on."} />
        <DialogButtons onCancel={onClose} cancel="Close" />
      </div>
    );
  }

  const option = p.suppliers.find((s) => s.supplierCode === supplierCode);
  const listPrice = option ? bandPrice(option.bands, (orderSheets ?? 0) * p.sheetFt2) : null;
  // What raising the PO uses with none on file.
  const lastPaid = listPrice === null ? option?.lastPaid : undefined;
  const linePrice = price ?? listPrice ?? lastPaid?.pricePerMsf ?? null;
  const value =
    linePrice === null || !orderSheets ? null : boardLineValue(orderSheets, p.sheetFt2, linePrice);
  const hints =
    seeCosts && choice === "order" && p.problem === null
      ? boardOrderHints({
          sheets: orderSheets ?? 0,
          sheetFt2: p.sheetFt2,
          jobQuantity: blanks,
          blankW: p.blankW,
          blankL: p.blankL,
          rotate: p.rotate,
          partition: p.partition,
          supplier: option,
          pricePerMsf: price ?? lastPaid?.pricePerMsf ?? null,
          suppliers: p.suppliers,
          stockSheets: p.stockSheets,
        })
      : [];
  const covered = p.orderedSheets + p.heldSheets + p.issuedSheets;
  // The chosen stock sheet's number up; before another is picked, the one decided or suggested.
  const stockUp =
    stockUse?.up ??
    (stockPartId === d.stockPartId
      ? d.numberUp
      : stockPartId === trimFit?.partId
        ? trimFit?.up
        : 0) ??
    0;

  const submit = async () => {
    setError(null);
    const sheets = choice === "stock" ? stockSheets : orderSheets;
    if (!sheets || !Number.isInteger(sheets) || sheets <= 0) {
      return setError("Enter a whole number of sheets.");
    }
    if (choice === "stock" && stockPartId === null) return setError("Choose the stock sheet.");
    if (choice === "order" && !option) return setError("Choose the supplier.");
    if (choice === "order" && isBadPrice(price)) return setError(badPriceText);
    setBusy(true);
    const exit = await decide({
      payload: {
        id: d.id,
        wasDecidedAt,
        choice,
        sheets,
        ...(choice === "stock" && stockPartId !== null ? { stockPartId } : {}),
        ...(choice === "order" ? { supplierCode } : {}),
        ...(choice === "order" && price !== undefined ? { pricePerMsf: price } : {}),
        ...(choice === "order" && dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
        ...(choice === "order" && p.millScores16ths.length > 0 ? { withMillScores } : {}),
        ...(orderable ? { withOtherComponents: withOthers } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: boardDecisionKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Board decided for job ${d.woNo}`, {
        description: decisionText(exit.value, option),
      });
      onClose();
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <div className="grid gap-4">
      <div className="bg-muted/40 grid gap-1 rounded-lg px-4 py-3 text-sm">
        <div className="flex flex-wrap gap-x-3">
          <span className="font-medium">{d.customerName ?? "Stock job"}</span>
          <span className="text-muted-foreground">
            {d.partNo} · {d.description}
          </span>
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 tabular">
          <span>{qty(p.jobQuantity)} off</span>
          <span>
            Board needed by <NeededBy on={p.requiredBy} estimated={p.requiredByEstimated} />
          </span>
          <span>Customer due {date(p.customerDueOn)}</span>
          <span>
            <Code>{p.grade}</Code>
          </span>
          {p.sheetDeckle16ths > 0 && (
            <span>
              Item's sheet {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)}
              {lacksPieces(p)
                ? ": sheets not known"
                : ` (${p.numberUp} up): ${qty(p.neededSheets)} sheets`}
            </span>
          )}
        </div>
        {p.partition && <PartitionWorking partition={p.partition} quantity={p.jobQuantity} />}
        {covered > 0 && (
          <div className="text-warning-ink font-medium">
            Already covered:
            {p.orderedSheets > 0 && ` ${qty(p.orderedSheets)} on order`}
            {p.heldSheets > 0 && ` ${qty(p.heldSheets)} held`}
            {p.issuedSheets > 0 && ` ${qty(p.issuedSheets)} issued`}. Short{" "}
            {qty(p.sheets + p.freeSheets)}.
          </div>
        )}
        {p.freeSheets > 0 && (
          <div className="text-success-ink font-medium" data-testid="own-size-free">
            {qty(p.freeSheets)} free sheets of the item's own size are in stock:{" "}
            {p.sheets > 0
              ? `order ${qty(p.sheets)} and they are held for the job.`
              : "nothing to order. Hold them for the job on Board to order."}
          </div>
        )}
        {questionsAndAnswers(d).length > 0 ? (
          <div className="text-foreground pt-1">
            <BoardDecisionQuestions decision={d} />
          </div>
        ) : (
          d.sendNote && <div className="whitespace-pre-wrap">Office: “{d.sendNote}”</div>
        )}
      </div>

      <RadioGroup
        value={choice}
        onValueChange={(v) => setChoice(v === "stock" ? "stock" : "order")}
        className="grid gap-2 sm:grid-cols-2"
        aria-label="Where the board comes from"
      >
        <Label
          htmlFor={`${id}-stock`}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2.5 font-normal",
            choice === "stock" && "border-primary ring-primary/30 ring-2",
          )}
        >
          <RadioGroupItem id={`${id}-stock`} value="stock" />
          Use stock sheets
        </Label>
        <Label
          htmlFor={`${id}-order`}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2.5 font-normal",
            choice === "order" && "border-primary ring-primary/30 ring-2",
          )}
        >
          <RadioGroupItem id={`${id}-order`} value="order" />
          Order board
        </Label>
      </RadioGroup>

      {choice === "stock" ? (
        <div className="grid gap-3">
          {suggestTrim && trimFit && stockPartId === trimFit.partId && (
            <p className="bg-success-soft text-success-ink rounded-md px-3 py-2 text-sm">
              {describePartNo(trimFit.partNo)} covers this job at $0, so it is picked. Quotes still
              priced the job at full board cost.
            </p>
          )}
          {pickerJob && (
            <StockBoardPicker
              job={pickerJob}
              value={stockPartId}
              label="Stock sheets on hand"
              onChange={(use) => {
                setStockPartId(use.sheet.partId);
                setStockUse(use);
                setStockSheets(use.needed ?? undefined);
              }}
            />
          )}
          <ChosenStockSheet use={stockUse} />
          <FieldBox id={`${id}-stock-sheets`} label="Sheets to use" className="max-w-40 gap-1.5">
            <Input
              id={`${id}-stock-sheets`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="tabular"
              value={stockSheets ?? ""}
              onChange={(e) =>
                setStockSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
              }
            />
          </FieldBox>
          <StockShortfall
            sheets={stockSheets}
            up={stockUp}
            blanks={Math.max(0, blanks - covered * p.numberUp)}
          />
        </div>
      ) : p.problem !== null ? (
        <ErrorLine message={p.problem} itemNo={p.specNo} />
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_7rem_8rem_10rem]">
            <FieldBox id={`${id}-supplier`} label="Supplier" className="gap-1.5">
              <Choice
                value={supplierCode}
                onChange={(code) => {
                  setSupplierCode(code);
                  setPrice(undefined);
                }}
                options={p.suppliers.map((s) => [
                  s.supplierCode,
                  <>
                    {s.supplierName}
                    {supplierNote(s)}
                  </>,
                ])}
                placeholder="Choose a supplier"
                id={`${id}-supplier`}
                className="w-full"
                aria-label="Supplier"
              />
            </FieldBox>
            <FieldBox id={`${id}-order-sheets`} label="Sheets" className="gap-1.5">
              <Input
                id={`${id}-order-sheets`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="tabular"
                value={orderSheets ?? ""}
                onChange={(e) =>
                  setOrderSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
                }
              />
            </FieldBox>
            {seeCosts && (
              <FieldBox
                id={`${id}-price`}
                label={<>{moneyUnit(option?.currencyCode)} / MSF</>}
                className="gap-1.5"
              >
                <PriceInput
                  twin={cadTwin(option ?? HOME_PRICE_CURRENCY)}
                  id={`${id}-price`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  className="tabular"
                  placeholder={
                    (listPrice ?? lastPaid?.pricePerMsf ?? null) === null
                      ? "No price"
                      : String(listPrice ?? lastPaid?.pricePerMsf)
                  }
                  value={price ?? ""}
                  onChange={(e) =>
                    setPrice(e.target.value === "" ? undefined : e.target.valueAsNumber)
                  }
                />
              </FieldBox>
            )}
            <InputField
              id={`${id}-due`}
              label="Due"
              fieldClass="gap-1.5"
              type="date"
              value={dueOn}
              onValue={setDueOn}
            />
          </div>
          {[manyTimesText(orderSheets, p.sheets || p.neededSheets), dayPassedText(dueOn)]
            .filter((text) => text !== null)
            .map((text) => (
              <p key={text} role="status" className="text-warning-ink text-sm">
                {text}
              </p>
            ))}
          <p className="text-muted-foreground text-sm tabular">
            {sheetSizeText(p.sheetDeckle16ths, p.sheetChop16ths)} sheets ·{" "}
            {formatNumber(boardMsf(orderSheets ?? 0, p.sheetFt2))} MSF
            {seeCosts && value !== null
              ? ` · ${formatMoneyIn(value, option ?? HOME_PRICE_CURRENCY)}`
              : ""}
            {seeCosts && lastPaid && price === undefined
              ? ` · at the last price paid, on PO ${lastPaid.poNo}`
              : ""}
          </p>
          {p.millScores16ths.length > 0 && (
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`${id}-mill-scores`}
                checked={withMillScores}
                onCheckedChange={(v) => setWithMillScores(v === true)}
              />
              <label htmlFor={`${id}-mill-scores`}>{withMillScoresLabel(p.millScores16ths)}</label>
              {!withMillScores && (
                <span className="text-muted-foreground">
                  · plain sheets: the PO says "No mill scores"
                </span>
              )}
            </div>
          )}
          {hints.length > 0 && (
            <ul className="grid gap-1.5 text-sm" aria-label="Hints">
              {hints.map((h) => (
                <li key={h.kind} className="text-muted-foreground flex items-start gap-2">
                  {h.kind === "tolerance" ? (
                    <InfoIcon className="mt-0.5 size-4 shrink-0" />
                  ) : (
                    <LightbulbIcon className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span>{h.message}</span>
                  {h.kind === "no_price" && <BoardPricesButton />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {others.length > 0 && (
        <OtherComponents
          others={others}
          orderable={orderable}
          checked={withOthers}
          onChange={setWithOthers}
        />
      )}

      <FieldBox id={`${id}-note`} label="Note for the office (optional)" className="gap-1.5">
        <Textarea
          id={`${id}-note`}
          value={note}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </FieldBox>
      <Refusal message={error} />
      <DialogButtons
        className="bg-background sticky bottom-0 z-10 border-t py-3"
        onCancel={onClose}
        locked={busy}
        cancel="Back"
        save={choice === "stock" ? "Use stock sheets" : "Order board"}
        busy={busy}
        onSave={submit}
      />
    </div>
  );
}
