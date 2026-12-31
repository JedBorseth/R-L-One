import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardDecision,
  type IssueDecidedBoardInput,
  poRefText,
  withOverage,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, Loader2Icon, PrinterIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import {
  OverageField,
  PoLotSelect,
  parseOverage,
  sheetsByPo,
  takenFrom,
} from "@/components/production/issue-parts";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatNumber, qty } from "@/lib/format";
import { boardSizeOf, describePartNo, sheetSizeText } from "@/lib/units";
import { whoCan } from "@/lib/who-can";
import { queryIf } from "@/rpc/allowed";
import { boardDecisionKeys, processBoardDecisionAtom } from "@/rpc/board-decisions";
import { worksOrderQuery } from "@/rpc/production";
import { boardLotsAtom, stockKey } from "@/rpc/stock";

/** The roles that may issue board to a job (`issueMaterial`). */
export const whoIssuesBoard = () => whoCan("production.book", "stock.edit");

/**
 * Processes a board decision: raises its board PO, or marks its stock sheets processed (issuing
 * them too, with `issue`) and opens the job's docket to print. Answers what went wrong, with
 * nothing saved and the docket not opened, or null.
 */
export function useProcessDecision() {
  const { canCall } = useAccess();
  const process = useAtomSet(processBoardDecisionAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  return async (
    d: BoardDecision,
    {
      issue,
      addToPoNo,
    }: { readonly issue?: IssueDecidedBoardInput; readonly addToPoNo?: number } = {},
  ): Promise<string | null> => {
    const exit = await process({
      payload: {
        id: d.id,
        ...(issue ? { issue } : {}),
        ...(addToPoNo !== undefined ? { addToPoNo } : {}),
      },
      reactivityKeys: issue ? [...boardDecisionKeys, stockKey] : boardDecisionKeys,
    });
    if (Exit.isFailure(exit)) return describeFailure(exit);
    const { purchaseOrder: po, otherOrders, issuedSheets } = exit.value;
    const others = otherOrders.map((o) => o.poNo).join(", ");
    const rest = others
      ? { description: `Board PO ${others} raised for the job's other components` }
      : undefined;
    if (po) {
      toast.success(
        po.poNo === addToPoNo
          ? `Job ${d.woNo}'s board added to PO ${po.poNo}`
          : `Board PO ${po.poNo} raised for job ${d.woNo}`,
        rest,
      );
      return null;
    }
    const toIssue =
      issuedSheets > 0 || d.boardIssued > 0
        ? null
        : canCall("issueMaterial")
          ? "Its sheets are still to issue: use Issue material on the job's page."
          : `Its sheets are still to issue. ${whoIssuesBoard()} issues them.`;
    toast.success(
      issuedSheets > 0
        ? `${qty(issuedSheets)} sheets issued to job ${d.woNo}: print its docket`
        : `Job ${d.woNo} is on stock sheets: print its job sheet`,
      toIssue === null
        ? rest
        : { description: [toIssue, rest?.description].filter(Boolean).join(" "), duration: 10_000 },
    );
    void navigate({ to: "/production/$woNo/print", params: { woNo: String(d.woNo) } });
    return null;
  };
}

/**
 * Whether processing `d` asks something first: stock sheets are on hand and the user may issue
 * them, or the supplier has a board PO not sent yet that the order can go on.
 */
export const useAsksFirst = () => {
  const { canCall } = useAccess();
  return (d: BoardDecision) =>
    d.choice === "order" ? d.openPoNo !== null : d.stockPartId !== null && canCall("issueMaterial");
};

/** An order whose supplier has a board PO not sent yet: one PO for both, or another. */
function AddToOpenOrderDialog({
  decision: d,
  openPoNo,
  onClose,
}: {
  readonly decision: BoardDecision;
  readonly openPoNo: number;
  readonly onClose: () => void;
}) {
  const process = useProcessDecision();
  const [busy, setBusy] = useState<"add" | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (how: "add" | "new") => {
    setBusy(how);
    const failed = await process(d, how === "add" ? { addToPoNo: openPoNo } : {});
    setBusy(null);
    setError(failed);
    if (failed === null) onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Order board for job {d.woNo}</DialogTitle>
          <DialogDescription>
            PO <PurchaseOrderLink poNo={openPoNo} /> to {d.supplierName} has not been printed or
            sent. Add the {qty(d.sheets)} sheets to it, so the supplier gets one order for both.
          </DialogDescription>
        </DialogHeader>
        {error && <ErrorLine message={error} />}
        <DialogFooter>
          <Button variant="outline" onClick={() => run("new")} disabled={busy !== null}>
            {busy === "new" && <Loader2Icon className="animate-spin" />}
            Raise a new PO
          </Button>
          <Button onClick={() => run("add")} disabled={busy !== null}>
            {busy === "add" && <Loader2Icon className="animate-spin" />}
            Add to PO {openPoNo}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Processing a stock sheet decision: issue its board to the job first, so the docket prints the
 * sheets issued, or print the docket without. A job with board already issued shows that instead.
 */
export function ProcessDecisionDialog({
  decision: d,
  changed,
  onClose,
}: {
  readonly decision: BoardDecision;
  /** It was decided again since the user opened this. */
  readonly changed: boolean;
  readonly onClose: () => void;
}) {
  // Kept from when it opened: an order just raised or sent closes the offer under the user.
  const [openPoNo] = useState(d.openPoNo);
  if (d.choice === "order" && openPoNo !== null) {
    return <AddToOpenOrderDialog decision={d} openPoNo={openPoNo} onClose={onClose} />;
  }
  const size =
    d.sheetDeckle16ths && d.sheetChop16ths
      ? sheetSizeText(d.sheetDeckle16ths, d.sheetChop16ths)
      : null;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Process job {d.woNo}</DialogTitle>
          <DialogDescription>
            {qty(d.sheets)} stock sheets
            {boardSizeOf(d.stockPartNo) !== null && d.stockPartNo !== null
              ? `: ${describePartNo(d.stockPartNo)}`
              : `${size ? ` of ${size}` : ""} (${d.stockPartNo})`}
            {d.withOtherComponents ? ". The job's other components' board is ordered too." : ""}
          </DialogDescription>
        </DialogHeader>
        {changed && (
          <p
            role="status"
            className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm"
          >
            This decision was just changed. Check the sheets before you go on.
          </p>
        )}
        {d.boardIssued > 0 ? (
          <AlreadyIssued decision={d} onClose={onClose} />
        ) : (
          <IssueThenPrint decision={d} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ErrorLine({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function AlreadyIssued({
  decision: d,
  onClose,
}: {
  readonly decision: BoardDecision;
  readonly onClose: () => void;
}) {
  const process = useProcessDecision();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const print = async () => {
    setBusy(true);
    const failed = await process(d);
    setBusy(false);
    setError(failed);
    if (failed === null) onClose();
  };
  return (
    <div className="grid gap-4">
      <p role="status" className="bg-muted/60 rounded-lg px-3 py-2 text-sm">
        <span className="font-medium tabular">{qty(d.boardIssued)}</span> sheets are already issued
        to this job, and print on its docket. To issue more, use Issue material on the job's page.
      </p>
      {error && <ErrorLine message={error} />}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Back
        </Button>
        <Button onClick={print} disabled={busy}>
          {busy ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
          Print docket
        </Button>
      </DialogFooter>
    </div>
  );
}

function IssueThenPrint({
  decision: d,
  onClose,
}: {
  readonly decision: BoardDecision;
  readonly onClose: () => void;
}) {
  const id = useId();
  const { canCall } = useAccess();
  const process = useProcessDecision();
  const jobResult = useAtomValue(queryIf(canCall("getWorksOrder"), () => worksOrderQuery(d.woNo)));
  const lotsResult = useAtomValue(
    queryIf(canCall("listBoardLots"), () => boardLotsAtom({ woNo: d.woNo })),
  );
  const loaded = AsyncResult.isNotInitial(jobResult) && AsyncResult.isNotInitial(lotsResult);
  const job = AsyncResult.getOrElse(jobResult, () => null);
  // Null when the user can't see stock: the server then says when there is not enough.
  const lots = AsyncResult.getOrElse(lotsResult, () => null);
  const standardPct = job?.stockBoardOveragePct ?? null;

  // What was typed; until then the job's own extra, and the sheets that makes.
  const [typedOverage, setTypedOverage] = useState<string | null>(null);
  const [typedQuantity, setTypedQuantity] = useState<string | null>(null);
  const [fromPoRef, setFromPoRef] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<"issue" | "print" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const overageText = typedOverage ?? String(job?.boardOveragePct ?? 0);
  const typedPct = parseOverage(overageText);
  // While what is typed is not a percent, the sheets stay at the last one that was.
  const [lastPct, setLastPct] = useState<number | null>(null);
  const overagePct = typedPct ?? lastPct ?? job?.boardOveragePct ?? 0;

  const needed = d.sheets ?? 0;
  const toIssue = withOverage(needed, overagePct);
  const pos = lots === null ? null : sheetsByPo(lots, d.stockPartId);
  const available =
    pos === null
      ? null
      : fromPoRef === undefined
        ? pos.reduce((sum, p) => sum + p.sheets, 0)
        : (pos.find((p) => p.poRef === fromPoRef)?.sheets ?? 0);
  const quantity =
    typedQuantity === null
      ? available === null
        ? toIssue
        : Math.min(toIssue, Math.floor(available))
      : Number(typedQuantity);
  const taken = pos === null ? [] : takenFrom(pos, quantity, fromPoRef);
  const none = available !== null && available <= 0 && fromPoRef === undefined;

  const issueAndPrint = async () => {
    setError(null);
    if (standardPct !== null && typedPct === null) return;
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return setError("Enter a whole number of sheets.");
    }
    setBusy("issue");
    const failed = await process(d, {
      issue: {
        quantity,
        wasDecidedAt: d.decidedAt,
        ...(fromPoRef !== undefined ? { fromPoRef } : {}),
        ...(standardPct !== null ? { overagePct } : {}),
      },
    });
    setBusy(null);
    if (failed === null) onClose();
    else setError(failed);
  };
  const printOnly = async () => {
    setError(null);
    setBusy("print");
    const failed = await process(d);
    setBusy(null);
    if (failed === null) onClose();
    else setError(failed);
  };

  if (!loaded) return <Skeleton className="h-40 rounded-lg" />;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!none) void issueAndPrint();
      }}
    >
      {none ? (
        <p role="status" className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm">
          None of this board is free to issue now. Print the docket without issuing, or go back and
          change the decision.
        </p>
      ) : (
        <>
          <p className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs tabular">
            <span className="text-foreground font-medium">{qty(needed)}</span> needed
            {overagePct > 0 && (
              <>
                {" "}
                + {formatNumber(overagePct)}% ={" "}
                <span className="text-foreground font-medium">{qty(toIssue)}</span> sheets to issue
              </>
            )}
          </p>
          {standardPct !== null && (
            <OverageField
              standardPct={standardPct}
              text={overageText}
              overagePct={overagePct}
              needed={needed}
              required={toIssue}
              onChange={(text) => {
                if (typedPct !== null) setLastPct(typedPct);
                setTypedOverage(text);
              }}
            />
          )}
          <Field className="max-w-40 gap-1.5">
            <FieldLabel htmlFor={`${id}-sheets`}>Sheets to issue</FieldLabel>
            <Input
              id={`${id}-sheets`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="tabular"
              value={typedQuantity ?? String(quantity)}
              onChange={(e) => setTypedQuantity(e.target.value)}
            />
          </Field>
          {pos !== null && pos.length > 0 && (
            <div className="grid gap-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Take from</span>
                <PoLotSelect
                  pos={pos}
                  value={fromPoRef}
                  onChange={setFromPoRef}
                  label="PO the sheets come from"
                />
              </div>
              <p data-testid="sheets-from" className="tabular">
                {taken.map((t) => `${qty(t.sheets)} from ${poRefText(t.poRef)}`).join(", ")}
              </p>
            </div>
          )}
          {available !== null && (quantity > available || quantity < toIssue) && (
            <p role="status" className="text-warning-ink text-xs">
              {quantity > available
                ? `Only ${qty(available)} sheets are there to issue${fromPoRef === undefined ? "" : " from this PO"}.`
                : `${qty(toIssue - quantity)} short of the ${qty(toIssue)} to issue. The rest can be issued later from the job's page.`}
            </p>
          )}
        </>
      )}
      {error && <ErrorLine message={error} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy !== null}>
          Back
        </Button>
        <Button
          type="button"
          variant={none ? "default" : "outline"}
          onClick={printOnly}
          disabled={busy !== null}
        >
          {busy === "print" && <Loader2Icon className="animate-spin" />}
          Print docket without issuing
        </Button>
        {!none && (
          <Button type="submit" disabled={busy !== null}>
            {busy === "issue" ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
            Issue board and print docket
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
