import { useAtomValue } from "@effect/atom-react";
import type {
  BoardOnOrder,
  CancelLineBoardPo,
  CancelLineMadeStock,
  LinkedPurchaseLine,
  SalesOrderLine,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import type * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead, dialogWhen } from "@/components/dialog-parts";
import { OtherLines, repricedText } from "@/components/orders/other-lines";
import { capital, RadioRow } from "@/components/orders/parts";
import { useCancelPurchases } from "@/components/orders/purchase-lines";
import { RadioGroup } from "@/components/ui/radio-group";
import { type ContractError, describeCause } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { given } from "@/lib/given";
import { useSave } from "@/lib/use-save";
import { kitsKey } from "@/rpc/kits";
import { cancelOrderLineAtom, orderLineCancelPreviewQuery, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";

/** What cancelling lines changes besides the order: their jobs, stock and POs. */
export const cancelOrderKeys = [
  salesOrdersKey,
  specsKey,
  kitsKey,
  purchasingKey,
  productionKey,
  stockKey,
];

/** "PO 5001 line 2, PO 5002 line 1". */
export const poLinesText = (lines: ReadonlyArray<Pick<LinkedPurchaseLine, "poNo" | "lineNo">>) =>
  lines.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ");

/** Where the finished stock a line's job made goes. */
export function MadeStockChoice({
  title,
  madeQty,
  value,
  onChange,
}: {
  readonly title: string;
  readonly madeQty: number;
  readonly value: CancelLineMadeStock | null;
  readonly onChange: (value: CancelLineMadeStock) => void;
}) {
  return (
    <fieldset className="grid gap-3 rounded-lg border px-4 py-3 text-sm">
      <legend className="px-1 font-medium">{title}</legend>
      <RadioGroup
        aria-label={`Where the ${formatInteger(madeQty)} made go`}
        value={value ?? ""}
        onValueChange={(next) => onChange(next as CancelLineMadeStock)}
      >
        <RadioRow value="waste">Write them off to waste</RadioRow>
        <RadioRow value="stock">Keep them as free stock</RadioRow>
      </RadioGroup>
    </fieldset>
  );
}

interface Answers {
  readonly boardPo?: CancelLineBoardPo;
  readonly madeStock?: CancelLineMadeStock;
}

/**
 * Ends order lines early: asks where what their jobs made goes, and sends that with the answer
 * about board on order. Board nobody answered for, which the server found, is said (`board`), and
 * the next try keeps it. `refused` says any other refusal.
 */
export function useEndLines<P extends Answers, A, E>(
  atom: Parameters<typeof useSave<P, A, E>>[0],
  {
    madeQty,
    boardPo,
    refused,
  }: {
    readonly madeQty: number;
    readonly boardPo: CancelLineBoardPo | undefined;
    readonly refused: (
      error: ContractError | undefined,
      exit: Exit.Failure<unknown, unknown>,
    ) => void;
  },
) {
  const [onOrder, setOnOrder] = useState<BoardOnOrder | null>(null);
  const [madeStock, setMadeStock] = useState<CancelLineMadeStock | null>(null);
  const { run, busy } = useSave(atom, cancelOrderKeys, (exit) => {
    const failure = exit as Exit.Failure<unknown, ContractError>;
    const error = Option.getOrUndefined(Cause.findErrorOption(failure.cause));
    if (error?._tag === "BoardOnOrder") setOnOrder(error);
    else refused(error, failure);
    return null;
  });
  return {
    busy,
    onOrder: onOrder !== null,
    unanswered: madeQty > 0 && madeStock === null,
    end: (payload: Omit<P, keyof Answers>) =>
      run({
        ...payload,
        ...given({
          boardPo: onOrder ? "keep" : boardPo,
          madeStock: madeStock ?? undefined,
        }),
      } as P),
    made: (title: string): ReactNode =>
      madeQty > 0 && (
        <MadeStockChoice
          title={title}
          madeQty={madeQty}
          value={madeStock}
          onChange={setMadeStock}
        />
      ),
    board: (what: "line" | "order"): ReactNode =>
      onOrder && (
        <p role="alert" className="bg-muted/40 rounded-lg border px-4 py-3 text-sm">
          Board for job {onOrder.worksOrderNo} is on order: {poLinesText(onOrder.lines)}. Purchasing
          can cancel it; or cancel the {what} and let the board come in as free stock.
        </p>
      ),
  };
}

function CancelLine({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const result = useAtomValue(orderLineCancelPreviewQuery(line.id));
  const preview = AsyncResult.isSuccess(result) ? result.value : undefined;
  const madeQty = preview?.jobMadeQty ?? 0;
  const purchases = useCancelPurchases(preview?.purchaseLines);
  const otherLines = preview?.otherLines ?? [];
  const [repriceOthers, setRepriceOthers] = useState(true);
  const ending = useEndLines(cancelOrderLineAtom, {
    madeQty,
    boardPo: purchases.boardPo,
    refused: (error, { cause }) => {
      const cant = `Line ${line.lineNo} can't be cancelled`;
      if (error?._tag === "InvalidState" || error?._tag === "ValidationFailed") {
        toast.error(cant, { description: `${capital(error.message)}.` });
      } else if (error?._tag === "Forbidden") {
        toast.error(cant, {
          description: "Cancelling a PO line with it needs purchasing permission.",
        });
      } else if (error?._tag === "NotFound") {
        toast.error("That line no longer exists", {
          description: "Reload the order and try again.",
        });
      } else {
        toast.error("Couldn't cancel the line", { description: describeCause(cause) });
      }
    },
  });

  const confirm = async () => {
    const done = await ending.end({
      lineId: line.id,
      ...given({ boughtInPo: purchases.boughtInPo }),
      // Only lines that were shown: none is re-priced unseen.
      ...(otherLines.length > 0 ? { repriceOtherLines: repriceOthers } : {}),
    });
    if (!done) return;
    const said = [
      purchases.cancels.length > 0 && `Cancelled with it: ${poLinesText(purchases.cancels)}.`,
      otherLines.length > 0 && repriceOthers && repricedText(otherLines),
    ].filter(Boolean);
    toast.success(`Line ${line.lineNo} cancelled`, { description: said.join(" ") || undefined });
    onDone();
  };

  // What is on order for the line is shown before anything is cancelled; if it can't be
  // loaded, the server still refuses what needs a decision.
  const loading = preview === undefined && !AsyncResult.isFailure(result);

  return (
    <>
      <DialogHead title={<>Cancel line {line.lineNo}?</>}>
        {formatInteger(line.quantity)} × <Code>{line.partNo}</Code>{" "}
        {line.description && <>({line.description}) </>}
        will no longer be made or shipped.
        {line.worksOrderNo !== null &&
          (preview?.jobStarted ? (
            <>
              {" "}
              Job {line.worksOrderNo} has started, so it is completed as it stands: what was booked
              and issued stays on it, and board not yet used is freed.
            </>
          ) : (
            <> Job {line.worksOrderNo} is cancelled with it and its board freed.</>
          ))}{" "}
        This can't be undone.
      </DialogHead>
      {ending.made(`The ${formatInteger(madeQty)} job ${line.worksOrderNo} made`)}
      <OtherLines
        currency={line}
        lines={otherLines}
        reprice={repriceOthers}
        onReprice={setRepriceOthers}
      />
      {purchases.element}
      {purchases.blocked && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {purchases.blocked}
        </p>
      )}
      {ending.board("line")}
      <DialogButtons
        onCancel={onDone}
        locked={ending.busy}
        cancel="Keep line"
        save={
          ending.busy
            ? "Cancelling…"
            : ending.onOrder
              ? "Cancel line, keep board"
              : purchases.cancels.length > 0
                ? "Cancel line and PO lines"
                : "Cancel line"
        }
        destructive
        disabled={
          ending.busy ||
          ending.unanswered ||
          (!ending.onOrder && (loading || purchases.blocked !== null))
        }
        onSave={confirm}
      />
    </>
  );
}

/**
 * Confirm, then cancel one order line. Its job is cancelled with it, or completed as it stands
 * once anything is booked, issued or made on it. A PO line its item is bought on is cancelled with
 * it, and board on order for its job is cancelled or kept, as staff who may change POs tick.
 */
export const CancelLineDialog = dialogWhen("sm:max-w-md", CancelLine);
