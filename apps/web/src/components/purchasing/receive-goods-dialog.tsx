import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  IsoDate,
  isBeyondOverReceiptTolerance,
  isOverReceived,
  isShortBeyondTolerance,
  itemNumber,
  LB_PER_TON,
  maxReceivableQty,
  type PurchaseOrder,
  type PurchaseOrderBookLine,
  type PurchaseOrderLine,
  poLineItemCode,
  receiptPallets,
  refusesBeyondOverReceiptTolerance,
  supplierPoRef,
} from "@rl-one/domain";
import type * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { useAppForm, useFormDirty } from "@/components/form";
import {
  PalletQuantities,
  type PalletRow,
  palletSplitOf,
  palletsText,
  palletRows as rowsOfPallets,
} from "@/components/production/pallet-quantities";
import { useGoodsReceived } from "@/components/purchasing/goods-received-toast";
import { takesPallets, typedPallets } from "@/components/purchasing/receipt-pallets";
import {
  ReceivingLocationField,
  takesLocation,
  useReceivingLocation,
} from "@/components/purchasing/receiving-location";
import {
  type ToolCheck,
  ToolingReceiptFields,
  toolCheckInput,
  toolCheckOf,
  toolCheckProblem,
} from "@/components/purchasing/tooling-receipt";
import { PartNo } from "@/components/stock/part-no";
import {
  formatTons,
  isRoll,
  type RollSpec,
  rollQuantityText,
} from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, formatNumber, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { readTyped } from "@/lib/typed-number";
import { describePartNo, purchaseLineText, purchaseUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { outworkKeys } from "@/rpc/outwork";
import { issueMaterialAtom, productionKey } from "@/rpc/production";
import { purchaseOrderBookLinesAtom, receiveGoodsAtom } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";

/**
 * Goods in against one purchase order: how much of each open line arrived, and whether to
 * close a line short. The server books the receipt (GRN) and puts stocked lines into stock.
 * A stocked line that is not board or rolls can be split over the pallets it came on
 * (OrderlineBOX `PCKt006a`'s "Qty Of Pallets"); left alone an item goes in on pallets of its
 * own pallet quantity, and anything else as one pallet.
 */

const ReceiveLine = Schema.Struct({
  poLineId: Schema.Number,
  quantity: Schema.UndefinedOr(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" })),
    ),
  ),
  markComplete: Schema.Boolean,
  /** Roll lines: each roll's weight in pounds, separated by spaces. */
  rollWeights: Schema.String,
  /** How much of what arrived is damaged, and what was wrong. */
  damagedQty: Schema.UndefinedOr(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" })),
    ),
  ),
  damageNote: Schema.String,
  /** Board lines: what came, when it is not what was ordered. */
  notAsOrdered: Schema.String,
});

const ReceiveGoodsForm = Schema.Struct({
  supplierAdviceNo: Schema.String,
  receivedOn: Schema.String.pipe(
    Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the date it arrived" })),
  ),
  lines: Schema.Array(ReceiveLine),
});
type ReceiveGoodsForm = typeof ReceiveGoodsForm.Type;

const validator = Schema.toStandardSchemaV1(ReceiveGoodsForm);

/**
 * Roll weights typed as "1,480 1470 + 1500": pounds, one per roll, separated by spaces, "+"
 * or ";" (commas are thousands separators). `null` when any is not a positive number.
 */
export const parseRollWeights = (text: string): ReadonlyArray<number> | null => {
  const weights = text
    .split(/[\s+;]+/)
    .filter((p) => p !== "")
    .map((p) => readTyped(p, "number")?.value ?? 0);
  return weights.every((w) => w > 0) ? weights : null;
};

/** What one form line books: a quantity, and for a roll line one pallet per roll. */
const lineReceipt = (
  line: ReceiveGoodsForm["lines"][number],
  roll: boolean,
): { quantity: number; pallets?: ReadonlyArray<{ quantity: number }> } | null => {
  if (!roll) return (line.quantity ?? 0) > 0 ? { quantity: line.quantity ?? 0 } : null;
  const weights = parseRollWeights(line.rollWeights);
  if (!weights || weights.length === 0) return null;
  return {
    quantity: weights.reduce((a, b) => a + b, 0),
    pallets: weights.map((quantity) => ({ quantity })),
  };
};
const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** A quantity in the line's terms: tons for a roll line, else the number and unit. */
const lineQuantityText = (line: PurchaseOrderLine, quantity: number) =>
  isRoll(line)
    ? formatTons(quantity / LB_PER_TON)
    : `${formatNumber(quantity)} ${purchaseUnit(line)}`.trim();

/** How a line's receipt compares with what was ordered, before it is booked. */
type LineCheck =
  | { readonly kind: "ok" }
  | {
      readonly kind: "over";
      readonly extra: number;
      /** A roll line beyond the tolerance: received once confirmed, never refused. */
      readonly beyondTolerance: boolean;
    }
  | { readonly kind: "refused"; readonly mostMore: number }
  | { readonly kind: "short"; readonly missing: number };

const checkLine = (
  line: PurchaseOrderLine,
  receiving: number,
  markComplete: boolean,
  tolerancePct: number,
): LineCheck => {
  const total = line.receivedQty + receiving;
  const beyondTolerance = isBeyondOverReceiptTolerance(line.quantity, total, tolerancePct);
  if (beyondTolerance && refusesBeyondOverReceiptTolerance(line.priceBasis)) {
    return {
      kind: "refused",
      mostMore: Math.max(maxReceivableQty(line.quantity, tolerancePct) - line.receivedQty, 0),
    };
  }
  if (isOverReceived(line.quantity, total)) {
    return {
      kind: "over",
      extra: total - Math.max(line.quantity, line.receivedQty),
      beyondTolerance,
    };
  }
  if (markComplete && isShortBeyondTolerance(line.quantity, total, tolerancePct)) {
    return { kind: "short", missing: line.quantity - total };
  }
  return { kind: "ok" };
};

/**
 * What tells one line from the next on the receipt form. OrderlineBOX's shows the job, the
 * item (Spec Ref) and the customer a line is for, what was ordered and when it is due; the
 * order line is RL One's addition, since a job no longer shares its order's number.
 */
const lineFacts = (
  line: PurchaseOrderLine,
  bought: PurchaseOrderBookLine | undefined,
): ReadonlyArray<string> => [
  // As the load tag shows it: the PO number with the item's code (Trello card 120).
  ...(poLineItemCode(line) === null
    ? []
    : [`Load tag ${supplierPoRef(line.poNo, poLineItemCode(line))}`]),
  ...(line.worksOrderNo === null ? [] : [`Job ${line.worksOrderNo}`]),
  ...(bought?.linkedOrderNo == null
    ? []
    : [
        bought.linkedOrderLineNo === null
          ? `Order ${bought.linkedOrderNo}`
          : `Order ${bought.linkedOrderNo}/${bought.linkedOrderLineNo}`,
      ]),
  ...(bought?.customerName ? [bought.customerName] : []),
  // The item the goods are for, where the line's own part is not it (board for a job).
  ...(bought?.specNo == null ||
  [bought.specNo, itemNumber(bought.specNo, bought.specVersionNo)].includes(line.partNo ?? "")
    ? []
    : [`Item ${itemNumber(bought.specNo, bought.specVersionNo)}`]),
  `Ordered ${
    isRoll(line)
      ? formatTons(line.quantity / LB_PER_TON)
      : `${formatNumber(line.quantity)} ${purchaseUnit(line)}`
  }`,
  ...(line.dueOn === null ? [] : [`Due ${formatDate(line.dueOn)}`]),
];

const failureMessage = (cause: Cause.Cause<unknown>) =>
  describeCause(cause, {
    OverReceiptRefused: (e) => `Refused: ${e.message}.`,
    NotFound: () => "This purchase order or one of its lines no longer exists. Reload the page.",
    UnknownReference: (e) =>
      e.field === "locationCode"
        ? "That stock location isn't set up."
        : "A code on the receipt isn't set up.",
    unknown: () => "Something went wrong booking the receipt. Try again.",
  });

/** Whether whoever receives here issues a job's board as it comes in, as they last chose. */
const ISSUE_ON_RECEIPT = "rl-one:issue-on-receipt";
const issuesOnReceipt = () => {
  try {
    return localStorage.getItem(ISSUE_ON_RECEIPT) === "yes";
  } catch {
    return false;
  }
};
const keepIssuesOnReceipt = (on: boolean) => {
  try {
    localStorage.setItem(ISSUE_ON_RECEIPT, on ? "yes" : "no");
  } catch {
    // Storage is off: it is asked again next time.
  }
};

export function ReceiveGoodsDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  // Complete lines join the form only when asked: receiving on one needs a confirmation.
  const [includeComplete, setIncludeComplete] = useState(false);
  // With nothing still to come, the complete lines are all there is to receive against.
  const allComplete = !order.lines.some((l) => l.status === "open" || l.status === "part_received");
  const withComplete = includeComplete || allComplete;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setIncludeComplete(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        {open && (
          <ReceiveGoodsBody
            order={order}
            includeComplete={withComplete}
            allComplete={allComplete}
            onIncludeCompleteChange={setIncludeComplete}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReceiveGoodsBody({
  order,
  includeComplete,
  allComplete,
  onIncludeCompleteChange,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly includeComplete: boolean;
  /** No line is still to come: the complete lines show without being asked for. */
  readonly allComplete: boolean;
  readonly onIncludeCompleteChange: (include: boolean) => void;
  readonly onDone: () => void;
}) {
  const receiveGoods = useAtomSet(receiveGoodsAtom, { mode: "promiseExit" });
  // What each line is for, as the PO's page says it: the order line and the customer.
  const { can, canCall } = useAccess();
  const booked = useAtomValue(
    queryIf(canCall("listPurchaseOrderLines"), () => purchaseOrderBookLinesAtom(order.poNo)),
  );
  const lineFor = new Map(
    (AsyncResult.isSuccess(booked) ? (booked.value ?? []) : []).map((l) => [l.id, l]),
  );
  const tolerancePct = order.receiptTolerancePct;
  const [serverError, setServerError] = useState<string | null>(null);
  // Lines over the outstanding quantity wait for a second click before they are booked.
  const [overWarning, setOverWarning] = useState<ReadonlyArray<string> | null>(null);
  const overConfirmed = useRef(false);
  // One key per dialog: a double submit returns the GRN already made instead of a second one.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  // The lines as the dialog opened, so what is typed stays with its line when somebody else
  // receives, completes or cancels one meanwhile. Complete ones show only when asked for.
  const [opened] = useState(() => order.lines.filter((l) => l.status !== "cancelled"));
  const latest = new Map(order.lines.map((l) => [l.id, l]));
  const formLines = opened.map((l) => ({
    line: latest.get(l.id) ?? l,
    shown: l.status !== "complete" || includeComplete,
    cancelled: !latest.has(l.id) || latest.get(l.id)?.status === "cancelled",
  }));
  const shownCount = formLines.filter((l) => l.shown).length;
  const hasComplete = opened.some((l) => l.status === "complete");

  // The pallet breakdown typed for a line, by PO line id. A line with none goes in as the
  // server fills it: on pallets of the item's own quantity, or one pallet.
  const [palletRows, setPalletRows] = useState<Readonly<Record<number, ReadonlyArray<PalletRow>>>>(
    {},
  );
  // A PO that delivers to the customer: the supplier takes the goods straight there, so the
  // receipt closes the PO and waits for the supplier's bill without adding stock (D-19).
  const toCustomer = order.deliverTo === "customer";
  const [wentDirect, setWentDirect] = useState(toCustomer);
  // Putting goods into stock takes `goods.receive`: without it, this is the only receipt to make.
  const onlyDirect = toCustomer && !can("goods.receive");
  const direct = toCustomer && (wentDirect || onlyDirect);
  const splits = (line: PurchaseOrderLine) => !direct && takesPallets(order.type, line);
  // Where the goods are put (board goes to no location).
  const putIn = useReceivingLocation();
  const located = (line: PurchaseOrderLine) => !direct && takesLocation(order.type, line);
  /** Sheets of board put into stock: they can come as another size or grade than was ordered. */
  const isStockedBoard = (line: PurchaseOrderLine) =>
    !direct && order.type === "board" && line.partId !== null && !isRoll(line);
  // What the receiver checked on each die or plate line (Trello card 114), by PO line id.
  const [toolChecks, setToolChecks] = useState<Readonly<Record<number, ToolCheck>>>(() =>
    Object.fromEntries(opened.filter((l) => l.tooling !== null).map((l) => [l.id, toolCheckOf(l)])),
  );
  const setToolCheck = (lineId: number, check: ToolCheck) => {
    setServerError(null);
    setToolChecks((all) => ({ ...all, [lineId]: check }));
  };
  // The line whose breakdown was just put away: its "Split into pallets" takes the focus back.
  const unsplitLine = useRef<number | null>(null);
  const setLinePallets = (lineId: number, rows: ReadonlyArray<PalletRow> | null) => {
    // The breakdown's buttons change it without a change event on the form.
    setServerError(null);
    setOverWarning(null);
    overConfirmed.current = false;
    unsplitLine.current = rows === null ? lineId : null;
    setPalletRows((all) => {
      const { [lineId]: _dropped, ...rest } = all;
      return rows === null ? rest : { ...rest, [lineId]: rows };
    });
  };

  // Once only: a "Split into pallets" that shows again later must not take the focus.
  useEffect(() => {
    unsplitLine.current = null;
  });

  const goodsReceived = useGoodsReceived();
  // Board bought for a job can go to it in the same press; the choice is kept for the next PO.
  const issueMaterial = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const forJobs =
    canCall("issueMaterial") &&
    formLines.some((l) => l.shown && isStockedBoard(l.line) && l.line.worksOrderNo !== null);
  const [issueNow, setIssueNow] = useState(issuesOnReceipt);
  const form = useAppForm({
    defaultValues: {
      supplierAdviceNo: "",
      receivedOn: todayIso(),
      lines: opened.map((l) => ({
        poLineId: l.id,
        // Blank until somebody types what arrived, or presses Receive all.
        quantity: undefined,
        markComplete: false,
        rollWeights: "",
        damagedQty: undefined,
        damageNote: "",
        notAsOrdered: "",
      })),
    } satisfies ReceiveGoodsForm as ReceiveGoodsForm,
    validators: { onChange: validator },
    onSubmit: async ({ value }) => {
      setServerError(null);
      if (value.receivedOn > todayIso()) {
        setServerError("Goods can't be received on a date still to come.");
        return;
      }
      const lines = [];
      const overs: Array<string> = [];
      // Every die and plate line's missing checks, said together.
      const toolProblems: Array<string> = [];
      let refused = false;
      for (const [index, l] of value.lines.entries()) {
        const { line: poLine, shown, cancelled } = formLines[index]!;
        if (!shown) continue;
        const roll = isRoll(poLine);
        const receipt = lineReceipt(l, roll);
        if (cancelled) {
          if (!receipt && l.rollWeights.trim() === "") continue;
          setServerError(
            `Line ${poLine.lineNo} has been cancelled by somebody else: clear its quantity to book the rest.`,
          );
          return;
        }
        if (roll && l.rollWeights.trim() !== "" && receipt === null) {
          setServerError(
            `Enter each roll's weight on line ${poLine.lineNo} in pounds, separated by spaces.`,
          );
          return;
        }
        const damagedQty = l.damagedQty ?? 0;
        if (!receipt && (damagedQty > 0 || l.damageNote.trim() !== "")) {
          setServerError(`Enter what arrived on line ${poLine.lineNo} as well as the damage.`);
          return;
        }
        if (!receipt && l.notAsOrdered.trim() !== "") {
          setServerError(`Enter how many came on line ${poLine.lineNo} as well as what came.`);
          return;
        }
        if (!receipt && l.markComplete) {
          setServerError(
            `Line ${poLine.lineNo}: nothing is received on it, so this receipt can't close it. Untick “Close” and choose Complete in the line's menu on the purchase order.`,
          );
          return;
        }
        if (receipt) {
          if (damagedQty > receipt.quantity) {
            setServerError(
              `Line ${poLine.lineNo}: the damaged quantity is more than the quantity received.`,
            );
            return;
          }
          if (l.damageNote.trim() !== "" && damagedQty <= 0) {
            setServerError(`Line ${poLine.lineNo}: enter how much is damaged.`);
            return;
          }
          const cameInstead = isStockedBoard(poLine) ? l.notAsOrdered.trim() : "";
          const rows = splits(poLine) ? palletRows[poLine.id] : undefined;
          let pallets: ReadonlyArray<{ quantity: number }> | undefined;
          if (rows !== undefined) {
            const typed = typedPallets(receipt.quantity, rows);
            if ("problem" in typed) {
              setServerError(`Line ${poLine.lineNo}: ${typed.problem}`);
              return;
            }
            pallets = typed.pallets;
          }
          const toolCheck = toolChecks[poLine.id];
          const damaged = damagedQty >= receipt.quantity;
          if (poLine.tooling !== null && toolCheck && !damaged) {
            const problem = toolCheckProblem(poLine, toolCheck);
            if (problem) toolProblems.push(problem);
          }
          const check = checkLine(poLine, receipt.quantity, l.markComplete, tolerancePct);
          if (check.kind === "refused") refused = true;
          // OrderlineBOX: "ITEM ALREADY COMPLETE - RECEIVE ARE YOU SURE?"
          const wasComplete = poLine.status === "complete";
          if (wasComplete) overs.push(`Line ${poLine.lineNo} is already complete`);
          if (check.kind === "over") {
            overs.push(
              `Line ${poLine.lineNo}: ${lineQuantityText(poLine, check.extra)} over the order` +
                (check.beyondTolerance ? `, more than ${tolerancePct}%` : ""),
            );
          }
          lines.push({
            poLineId: l.poLineId,
            markComplete: l.markComplete,
            // Goods that never came here go on no pallets, rolls included.
            ...(direct ? { quantity: receipt.quantity } : receipt),
            ...(pallets ? { pallets } : {}),
            ...(putIn.code && located(poLine) ? { locationCode: putIn.code } : {}),
            ...(check.kind === "over" ? { acceptOverReceipt: true } : {}),
            ...(wasComplete ? { acceptCompleteLine: true } : {}),
            ...(damagedQty > 0 ? { damagedQty } : {}),
            ...(damagedQty > 0 && l.damageNote.trim() ? { damageNote: l.damageNote.trim() } : {}),
            ...(cameInstead ? { notAsOrdered: cameInstead } : {}),
            ...(poLine.tooling !== null && toolCheck && !damaged
              ? { tooling: toolCheckInput(poLine, toolCheck) }
              : {}),
          });
        }
      }
      if (toolProblems.length > 0) {
        setServerError(toolProblems.join(" "));
        return;
      }
      if (lines.length === 0) {
        setServerError("Enter the quantity received on at least one line.");
        return;
      }
      // A line beyond the tolerance goes to the server, which refuses the receipt and says why.
      if (!refused && overs.length > 0 && !overConfirmed.current) {
        setOverWarning(overs);
        return;
      }
      const exit = await receiveGoods({
        payload: {
          poNo: order.poNo,
          receivedOn: toIsoDate(value.receivedOn),
          idempotencyKey,
          lines,
          ...(direct ? { directToCustomer: true } : {}),
          ...(value.supplierAdviceNo.trim()
            ? { supplierAdviceNo: value.supplierAdviceNo.trim() }
            : {}),
        },
        // Work back from a supplier books its job's step.
        reactivityKeys: outworkKeys,
      });
      if (Exit.isSuccess(exit)) {
        goodsReceived(
          order.supplierCode,
          [exit.value.grnNo],
          `${lines.length} ${lines.length === 1 ? "line" : "lines"} on PO ${order.poNo}`,
        );
        onDone();
        if (!forJobs || !issueNow) return;
        for (const line of lines) {
          const poLine = opened.find((l) => l.id === line.poLineId);
          if (!poLine || !isStockedBoard(poLine) || poLine.worksOrderNo === null) continue;
          // Damaged board, or board that isn't what was ordered, waits for somebody to look at it.
          if (line.damagedQty !== undefined || line.notAsOrdered !== undefined) continue;
          const issued = await issueMaterial({
            payload: {
              woNo: poLine.worksOrderNo,
              partId: poLine.partId!,
              quantity: line.quantity,
              idempotencyKey: `${idempotencyKey}:${line.poLineId}`,
            },
            reactivityKeys: [productionKey, stockKey],
          });
          if (Exit.isSuccess(issued)) {
            toast.success(
              `${formatNumber(line.quantity)} sheets issued to job ${poLine.worksOrderNo}`,
            );
          } else {
            toast.error(`Received, but not issued to job ${poLine.worksOrderNo}`, {
              description: `${describeCause(issued.cause, {})} Issue it from the job.`,
            });
          }
        }
      } else {
        overConfirmed.current = false;
        setOverWarning(null);
        setServerError(failureMessage(exit.cause));
      }
    },
  });

  const clearMessages = () => {
    if (serverError) setServerError(null);
    if (overWarning) setOverWarning(null);
    overConfirmed.current = false;
  };
  /** The lines "Receive all" fills: still to come, and not rolls, which are weighed. */
  const fillable = formLines.flatMap(({ line, cancelled }, index) =>
    !cancelled && line.status !== "complete" && !isRoll(line) && line.outstandingQty > 0
      ? [{ index, quantity: line.outstandingQty }]
      : [],
  );
  const receiveAll = () => {
    clearMessages();
    for (const { index, quantity } of fillable) {
      form.setFieldValue(`lines[${index}].quantity`, quantity);
    }
  };

  useDirtyDialog(
    useFormDirty(form) ||
      Object.keys(palletRows).length > 0 ||
      Object.values(toolChecks).some((c) => c.matches !== ""),
  );
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      onChange={clearMessages}
      className="grid min-w-0 gap-6"
    >
      <DialogHeader>
        <DialogTitle>Receive goods</DialogTitle>
        <DialogDescription>
          PO <span className="font-mono">{order.poNo}</span> from {endOn(order.supplierName)} Enter
          what arrived, or press “Receive all” if everything did; tick “Close” to finish a line that
          came in short. Up to {tolerancePct}% over the ordered quantity can be received; whole
          rolls can go over once you confirm.
          {formLines.some((l) => l.shown && splits(l.line)) &&
            " An item goes in on pallets of its usual quantity, anything else stocked as one pallet; you can change that under the line."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="supplierAdviceNo">
          {(f) => (
            <f.TextField
              label="Supplier advice note"
              placeholder="Delivery note no."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="receivedOn">
          {(f) => (
            <div className="grid content-start gap-1.5">
              <f.TextField label="Received on" type="date" max={todayIso()} />
              <form.Subscribe selector={(s) => s.values.receivedOn}>
                {(day) => <ClosedDateNote date={day} />}
              </form.Subscribe>
            </div>
          )}
        </form.AppField>
        {formLines.some((l) => l.shown && located(l.line)) && (
          <ReceivingLocationField id="receive-put-in" location={putIn} />
        )}
      </div>

      {toCustomer && (
        <div className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm">
          <Checkbox
            id="receive-direct"
            className="mt-0.5"
            checked={direct}
            disabled={onlyDirect}
            onCheckedChange={(v) => {
              clearMessages();
              setWentDirect(v === true);
            }}
          />
          <label htmlFor="receive-direct" className="grid gap-0.5">
            <span className="font-medium">Delivered straight to the customer</span>
            <span className="text-muted-foreground text-xs">
              {onlyDirect && "If they came here instead, someone who receives goods books them. "}
              {direct
                ? "Nothing goes into stock. The receipt closes the lines and is matched to the supplier's invoice. Enter what the customer was sent."
                : "The goods came here first, so they go into stock."}
            </span>
          </label>
        </div>
      )}

      {forJobs && (
        <div className="flex items-start gap-2 text-sm">
          <Checkbox
            id="receive-issue"
            className="mt-0.5"
            checked={issueNow}
            onCheckedChange={(v) => {
              setIssueNow(v === true);
              keepIssuesOnReceipt(v === true);
            }}
          />
          <label htmlFor="receive-issue" className="grid gap-0.5">
            <span className="font-medium">Issue the board to its job now</span>
            <span className="text-muted-foreground text-xs">
              It counts as used by the job, not as stock. Damaged board, and board that isn't what
              was ordered, stays to issue.
            </span>
          </label>
        </div>
      )}

      {allComplete && (
        <p className="text-muted-foreground text-sm">
          Every line is complete. You can still receive against one: it asks you to confirm.
        </p>
      )}
      {hasComplete && !allComplete && (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Checkbox
            id="receive-include-complete"
            checked={includeComplete}
            onCheckedChange={(v) => onIncludeCompleteChange(v === true)}
          />
          <label htmlFor="receive-include-complete">
            Show complete lines, to receive against one again
          </label>
        </div>
      )}

      {fillable.length > 0 && (
        <div className="-mb-3 flex justify-end">
          <Button type="button" variant="outline" size="sm" onClick={receiveAll}>
            Receive all
          </Button>
        </div>
      )}

      <div className="-mx-1 overflow-x-auto px-1">
        <div className="min-w-[520px] overflow-hidden rounded-lg border">
          <div className="bg-muted/40 text-muted-foreground grid grid-cols-[2.25rem_1fr_7rem_8rem_3.5rem] items-center gap-3 border-b px-3 py-2 text-xs font-medium">
            <span>#</span>
            <span>Item</span>
            <span className="text-right">Outstanding</span>
            <span className="text-right">Receive</span>
            <span className="text-center">Close</span>
          </div>
          {formLines.map(
            ({ line, shown, cancelled }, index) =>
              shown && (
                <div
                  key={line.id}
                  className="grid grid-cols-[2.25rem_1fr_7rem_8rem_3.5rem] items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
                >
                  <span className="text-muted-foreground font-mono text-xs">{line.lineNo}</span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium" title={line.partNo ?? undefined}>
                      {purchaseLineText(line) || "—"}
                    </div>
                    {/* Board named by its size already: the part number is in the tooltip. */}
                    {line.partNo && purchaseLineText(line) !== describePartNo(line.partNo) && (
                      <PartNo
                        partNo={line.partNo}
                        inline
                        className="text-muted-foreground text-[11.5px]"
                      />
                    )}
                    <div className="text-muted-foreground text-[11.5px]">
                      {lineFacts(line, lineFor.get(line.id)).join(" · ")}
                    </div>
                    {cancelled && (
                      <div className="text-critical-ink text-xs">Cancelled by somebody else</div>
                    )}
                  </div>
                  <span className="text-muted-foreground text-right text-sm tabular">
                    {isRoll(line) ? (
                      formatTons(line.outstandingQty / LB_PER_TON)
                    ) : (
                      <>
                        {formatNumber(line.outstandingQty)}{" "}
                        <span className="text-xs">{purchaseUnit(line)}</span>
                      </>
                    )}
                  </span>
                  {isRoll(line) ? (
                    <form.Subscribe selector={(s) => s.values.lines[index]?.rollWeights ?? ""}>
                      {(text) => {
                        const weights = parseRollWeights(text);
                        const lbs = weights?.reduce((a, b) => a + b, 0) ?? 0;
                        return (
                          <span className="text-right text-sm font-medium tabular">
                            {lbs > 0 ? formatTons(lbs / LB_PER_TON) : "—"}
                          </span>
                        );
                      }}
                    </form.Subscribe>
                  ) : (
                    <form.Field name={`lines[${index}].quantity`}>
                      {(field) => {
                        const invalid = field.state.meta.errors.length > 0;
                        return (
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            placeholder="0"
                            aria-label={`Quantity received for line ${line.lineNo}`}
                            aria-invalid={invalid || undefined}
                            value={field.state.value ?? ""}
                            onBlur={field.handleBlur}
                            onChange={(e) =>
                              field.handleChange(
                                e.target.value === "" ? undefined : e.target.valueAsNumber,
                              )
                            }
                            className={cn(
                              "h-8 text-right tabular",
                              invalid && "border-destructive",
                            )}
                          />
                        );
                      }}
                    </form.Field>
                  )}
                  <form.Field name={`lines[${index}].markComplete`}>
                    {(field) => (
                      <div className="flex justify-center">
                        <Checkbox
                          aria-label={`Close line ${line.lineNo}`}
                          checked={field.state.value}
                          onCheckedChange={(v) => field.handleChange(v === true)}
                        />
                      </div>
                    )}
                  </form.Field>
                  {isRoll(line) && (
                    <form.Field name={`lines[${index}].rollWeights`}>
                      {(field) => (
                        <RollWeightsInput
                          line={line}
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={field.handleChange}
                        />
                      )}
                    </form.Field>
                  )}
                  <div className="col-span-full -mt-1 flex gap-2 pl-[3rem]">
                    <form.Field name={`lines[${index}].damagedQty`}>
                      {(field) => (
                        <Input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          aria-label={`Damaged quantity on line ${line.lineNo}`}
                          placeholder={isRoll(line) ? "Damaged lb" : "Damaged"}
                          value={field.state.value ?? ""}
                          onBlur={field.handleBlur}
                          onChange={(e) =>
                            field.handleChange(
                              e.target.value === "" ? undefined : e.target.valueAsNumber,
                            )
                          }
                          className="h-8 w-28 text-right tabular"
                        />
                      )}
                    </form.Field>
                    <form.Field name={`lines[${index}].damageNote`}>
                      {(field) => (
                        <Input
                          aria-label={`Damage note for line ${line.lineNo}`}
                          placeholder="What was damaged (flags the line to ask for credit)"
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value)}
                          className="h-8 min-w-0 flex-1"
                        />
                      )}
                    </form.Field>
                  </div>
                  {isStockedBoard(line) && (
                    <div className="col-span-full -mt-1 pl-[3rem]">
                      <form.Field name={`lines[${index}].notAsOrdered`}>
                        {(field) => (
                          <Input
                            aria-label={`Not what was ordered on line ${line.lineNo}`}
                            placeholder="Wrong size or grade? Write what came: it is set aside until accepted"
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                            className="h-8"
                          />
                        )}
                      </form.Field>
                    </div>
                  )}
                  {line.tooling !== null && toolChecks[line.id] && (
                    <ToolingReceiptFields
                      poNo={order.poNo}
                      line={line}
                      check={toolChecks[line.id]!}
                      onChange={(check) => setToolCheck(line.id, check)}
                    />
                  )}
                  {splits(line) && (
                    <form.Subscribe selector={(s) => s.values.lines[index]?.quantity ?? 0}>
                      {(quantity) => {
                        const rows = palletRows[line.id];
                        if (rows === undefined) {
                          const fill = receiptPallets(quantity, line.palletQty ?? 0);
                          return quantity > 0 ? (
                            <div className="text-muted-foreground col-span-full -mt-1 flex flex-wrap gap-x-2 pl-[3rem] text-xs">
                              {(line.palletQty ?? 0) > 0 && (
                                <span data-testid="pallet-fill">
                                  Goes in as {palletsText(fill)}
                                </span>
                              )}
                              <Button
                                type="button"
                                variant="link"
                                size="sm"
                                className="h-auto p-0 text-xs"
                                aria-label={
                                  (line.palletQty ?? 0) > 0
                                    ? `Change the pallets of line ${line.lineNo}`
                                    : `Split line ${line.lineNo} into pallets`
                                }
                                // Back from a breakdown: keep the keyboard's place on this line.
                                autoFocus={unsplitLine.current === line.id}
                                onClick={() => setLinePallets(line.id, rowsOfPallets(fill))}
                              >
                                {(line.palletQty ?? 0) > 0
                                  ? "Change pallets"
                                  : "Split into pallets"}
                              </Button>
                            </div>
                          ) : null;
                        }
                        return (
                          // biome-ignore lint/a11y/useSemanticElements: the breakdown is a fieldset of its own; this names whose it is
                          <div
                            role="group"
                            aria-label={`Pallets for line ${line.lineNo}`}
                            className="col-span-full pl-[3rem]"
                          >
                            <PalletQuantities
                              autoFocus
                              split={palletSplitOf(quantity, line.palletQty ?? 0, rows, (next) =>
                                setLinePallets(line.id, next),
                              )}
                            />
                          </div>
                        );
                      }}
                    </form.Subscribe>
                  )}
                  <form.Subscribe selector={(s) => s.values.lines[index]}>
                    {(value) => {
                      const receipt = value ? lineReceipt(value, isRoll(line)) : null;
                      if (!value || !receipt) return null;
                      return (
                        <LineWarning
                          line={line}
                          tolerancePct={tolerancePct}
                          check={checkLine(
                            line,
                            receipt.quantity,
                            value.markComplete,
                            tolerancePct,
                          )}
                          damaged={(value.damagedQty ?? 0) > 0}
                        />
                      );
                    }}
                  </form.Subscribe>
                </div>
              ),
          )}
        </div>
      </div>

      {overWarning && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <div className="flex items-start gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <div className="grid gap-1">
              <span className="font-medium">
                {overWarning.some((w) => w.endsWith("already complete"))
                  ? "Receiving against a complete line: it stays complete. "
                  : ""}
                More than ordered. Up to {tolerancePct}% over is allowed (whole rolls can go over),
                and the line is flagged to ask the supplier for credit.
              </span>
              <ul className="list-disc pl-4">
                {overWarning.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                overConfirmed.current = true;
                setOverWarning(null);
                form.handleSubmit();
              }}
            >
              {overWarning.some((w) => w.endsWith("already complete"))
                ? "Receive anyway"
                : "Receive the extra"}
            </Button>
          </div>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{serverError}</span>
        </div>
      )}

      <DialogFooter className="items-center sm:justify-between">
        <form.Subscribe
          selector={(s) =>
            s.values.lines.filter((l, i) => {
              const at = formLines[i]!;
              return at.shown && lineReceipt(l, isRoll(at.line)) !== null;
            }).length
          }
        >
          {(count) => (
            <span className="text-muted-foreground text-sm">
              {count === 0
                ? "Nothing to receive yet"
                : `${count} of ${shownCount} ${shownCount === 1 ? "line" : "lines"} on this receipt`}
            </span>
          )}
        </form.Subscribe>
        <div className="flex gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <form.AppForm>
            <form.SubmitButton>Book receipt</form.SubmitButton>
          </form.AppForm>
        </div>
      </DialogFooter>
    </form>
  );
}

/** A roll line's weights: one per roll, as weighed at goods in; each roll becomes a pallet. */
function RollWeightsInput({
  line,
  value,
  onBlur,
  onChange,
}: {
  readonly line: PurchaseOrderLine & RollSpec;
  readonly value: string;
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
}) {
  const weights = parseRollWeights(value);
  const lbs = weights?.reduce((a, b) => a + b, 0) ?? 0;
  return (
    <div className="col-span-full -mt-1 grid gap-1 pl-[3rem]">
      <Input
        reads="text"
        inputMode="decimal"
        aria-label={`Roll weights for line ${line.lineNo}`}
        placeholder="Each roll's weight in lb, e.g. 1480 1470"
        value={value}
        onBlur={onBlur}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={(value.trim() !== "" && weights === null) || undefined}
        className="h-8 tabular"
      />
      <span className="text-muted-foreground text-xs tabular">
        {weights === null
          ? "Type each roll's weight in pounds, separated by spaces."
          : weights.length === 0
            ? "Weigh each roll as it comes in; each one goes into stock on its own."
            : `${weights.length} ${weights.length === 1 ? "roll" : "rolls"}: ${rollQuantityText(lbs, line)}`}
      </span>
    </div>
  );
}

/** What booking this line will do beyond a plain receipt: warn, refuse or flag it. */
function LineWarning({
  line,
  tolerancePct,
  check,
  damaged,
}: {
  readonly line: PurchaseOrderLine;
  readonly tolerancePct: number;
  readonly check: LineCheck;
  readonly damaged: boolean;
}) {
  const messages: Array<{ readonly tone: "warning" | "critical"; readonly text: string }> = [];
  if (check.kind === "refused") {
    messages.push({
      tone: "critical",
      text: `More than ${tolerancePct}% over the ${lineQuantityText(line, line.quantity)} ordered: this will be refused. At most ${lineQuantityText(line, check.mostMore)} more can be received.`,
    });
  } else if (check.kind === "over") {
    messages.push({
      tone: "warning",
      text: check.beyondTolerance
        ? `${lineQuantityText(line, check.extra)} over the order, more than ${tolerancePct}%. Whole rolls are taken in over the tolerance once you confirm; the line is flagged to ask the supplier for credit.`
        : `${lineQuantityText(line, check.extra)} over the order. Allowed up to ${tolerancePct}% over; the line is flagged to ask the supplier for credit.`,
    });
  } else if (check.kind === "short") {
    messages.push({
      tone: "warning",
      text: `Closing ${lineQuantityText(line, check.missing)} short, more than ${tolerancePct}%: the line is flagged to ask the supplier to send the rest.`,
    });
  }
  if (damaged) {
    messages.push({
      tone: "warning",
      text: "Damage is recorded and the line is flagged to ask the supplier for credit.",
    });
  }
  if (messages.length === 0) return null;
  return (
    <div className="col-span-full grid gap-1 pl-[3rem]">
      {messages.map((m) => (
        <p
          key={m.text}
          className={cn(
            "flex items-start gap-1.5 text-xs",
            m.tone === "critical" ? "text-critical-ink" : "text-warning-ink",
          )}
        >
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
          {m.text}
        </p>
      ))}
    </div>
  );
}
