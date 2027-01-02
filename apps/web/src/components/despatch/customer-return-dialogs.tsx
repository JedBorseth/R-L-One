import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturn,
  type CustomerReturnDisposition,
  type CustomerReturnReason,
  type DespatchDetail,
  type InvoiceLine,
  type IsoDate,
} from "@rl-one/domain";
import { customerReturnDispositions, customerReturnReasons } from "@rl-one/domain/literals";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { condensedTable } from "@/components/data-table/condensed";
import { FieldBox, InputField } from "@/components/field-box";
import { OneLine } from "@/components/one-line";
import { CancelReturnDialog, ReturnedOn } from "@/components/purchasing/supplier-return-dialogs";
import { ReasonDialog } from "@/components/reason-dialog";
import { SaveDialog } from "@/components/save-dialog";
import { TickBox } from "@/components/tick-box";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, qty, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  cancelCustomerReturnAtom,
  creditCustomerReturnAtom,
  customerReturnsKey,
  linkCustomerReturnCreditAtom,
  makeReturnReplacementsAtom,
  recordCustomerReturnAtom,
} from "@/rpc/customer-returns";
import { despatchKey } from "@/rpc/despatch";
import { creditedQuantitiesAtom, invoiceAtom, invoiceKey, invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { locationCodesAtom, stockKey } from "@/rpc/stock";
import { useSaveNoCredit } from "./customer-returns";

/**
 * What is left of each line of a despatch to come back, after the returns already made and the
 * goods credit notes took back themselves.
 */
const returnable = (d: DespatchDetail, returns: ReadonlyArray<CustomerReturn>) => {
  const back = new Map<number, number>();
  for (const r of returns)
    for (const l of r.cancelledAt === null ? r.lines : [])
      back.set(l.despatchLineId, (back.get(l.despatchLineId) ?? 0) + l.quantity);
  return d.lines.map((line) => ({
    line,
    left: Math.max(
      Math.round((line.quantity - (back.get(line.id) ?? 0) - (line.backOnCredits ?? 0)) * 100) /
        100,
      0,
    ),
  }));
};

/** What raising the jobs that make scrapped goods again changes. */
const replacementKeys = [customerReturnsKey, salesOrdersKey, productionKey, stockKey];
/** What recording a return changes, and cancelling one. */
const returnKeys = [customerReturnsKey, despatchKey, stockKey, salesOrdersKey, invoicesKey];

/** "Job 1204 makes 40 again, …", or its jobs: the order may need fewer than were scrapped. */
const replacementText = (ret: CustomerReturn) => {
  const jobs = ret.lines.flatMap((l) =>
    l.replacementWoNo === null ? [] : [`Job ${l.replacementWoNo} makes ${qty(l.replacementQty)}`],
  );
  return `${jobs.join(", ")} again, as many as the order still needs`;
};

interface LineDraft {
  readonly quantity: string;
  readonly disposition: CustomerReturnDisposition;
}

/**
 * Record goods a customer sent back against a BOL: which lines and how many, why, and whether
 * each goes back into stock on a new pallet (at what it cost when despatched) or is scrapped.
 * The order lines can reopen so the quantity ships again, with a job raised to make again what
 * was scrapped. The return's page then raises or
 * links the credit note and prints the returns note with labels for the new pallets.
 */
export function RecordReturnDialog({
  despatch: d,
  returns,
  open,
  onOpenChange,
  onRecorded,
}: {
  readonly despatch: DespatchDetail;
  readonly returns: ReadonlyArray<CustomerReturn>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Runs once the return is saved, before its page opens. */
  readonly onRecorded?: ((ret: CustomerReturn) => Promise<void>) | undefined;
}) {
  const id = useId();
  const navigate = useNavigate();
  const record = useSave(recordCustomerReturnAtom, returnKeys);
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const rows = returnable(d, returns);
  const [drafts, setDrafts] = useState<Record<number, LineDraft>>({});
  const [reason, setReason] = useState<CustomerReturnReason | "">("");
  const [notes, setNotes] = useState("");
  const [returnedOn, setReturnedOn] = useState(todayIso());
  const [locationCode, setLocationCode] = useState("WHSE");
  const [reopen, setReopen] = useState(false);
  const [remake, setRemake] = useState(true);
  const [remakeBy, setRemakeBy] = useState("");
  const replace = useAtomSet(makeReturnReplacementsAtom, { mode: "promiseExit" });
  const mayRemake = useAccess().canCall("makeReturnReplacements");
  const [busy, setBusy] = useState(false);

  const draftOf = (lineId: number): LineDraft =>
    drafts[lineId] ?? { quantity: "", disposition: "restock" };
  const setDraft = (lineId: number, patch: Partial<LineDraft>) =>
    setDrafts((prev) => ({ ...prev, [lineId]: { ...draftOf(lineId), ...patch } }));
  const chosen = rows
    .map(({ line, left }) => ({ line, left, draft: draftOf(line.id) }))
    .filter(({ draft }) => Number(draft.quantity) > 0);
  const restocks = chosen.some(({ draft }) => draft.disposition === "restock");
  const scraps = chosen.some(({ draft }) => draft.disposition === "scrap");

  const reset = () => {
    setDrafts({});
    setReason("");
    setNotes("");
    setReopen(false);
    setRemake(true);
    setRemakeBy("");
  };

  const run = async () => {
    if (chosen.length === 0) return record.refuse("Enter how many came back on at least one line.");
    const over = chosen.find(({ draft, left }) => Number(draft.quantity) > left);
    const tiny = chosen.find(({ draft }) => Number(draft.quantity) < 0.01);
    if (tiny)
      return record.refuse(`Enter at least 0.01 of ${tiny.line.partNo}, or leave it blank.`);
    if (over) {
      const credited = over.line.backOnCredits ?? 0;
      return record.refuse(
        `Only ${qty(over.left)} of ${over.line.partNo} is left to return${credited > 0 ? `: a credit note already took ${qty(credited)} back` : ""}.`,
      );
    }
    if (reason === "") return record.refuse("Pick why the goods came back.");
    if (returnedOn !== "" && returnedOn < d.despatchDate) {
      return record.refuse(
        `Pick a return date on or after the ship date, ${date(d.despatchDate)}.`,
      );
    }
    if (returnedOn > todayIso()) return record.refuse("The return date can't be in the future.");
    const remakes = reopen && scraps && mayRemake && remake;
    if (remakes && remakeBy === "") return record.refuse("Pick the day the new job is due.");
    setBusy(true);
    const recorded = await record.run({
      despatchNo: d.despatchNo,
      reason,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(returnedOn ? { returnedOn: returnedOn as IsoDate } : {}),
      ...(reopen ? { reopenLines: true } : {}),
      ...(restocks && locationCode ? { locationCode } : {}),
      lines: chosen.map(({ line, draft }) => ({
        despatchLineId: line.id,
        quantity: Number(draft.quantity),
        disposition: draft.disposition,
      })),
    });
    if (recorded) {
      await makeAgain(recorded.value, remakes);
      await onRecorded?.(recorded.value);
    }
    setBusy(false);
    if (!recorded) return;
    reset();
    onOpenChange(false);
    void navigate({
      to: "/returns/$returnNo",
      params: { returnNo: String(recorded.value.returnNo) },
    });
  };

  /** The return is saved either way; its page offers the job again when this fails. */
  const makeAgain = async (ret: CustomerReturn, asked: boolean) => {
    const saved = `Return ${ret.returnNo} recorded`;
    if (!asked) return void toast.success(saved);
    if (!ret.lines.some((l) => l.toReplace > 0)) {
      return void toast.success(saved, {
        description: "No job was raised: a kit or an item bought in is not made again by one job.",
      });
    }
    const made = await replace({
      payload: { returnNo: ret.returnNo, dueOn: remakeBy as IsoDate },
      reactivityKeys: replacementKeys,
    });
    if (Exit.isSuccess(made)) {
      toast.success(saved, { description: `${replacementText(made.value)}.` });
    } else {
      toast.error(`${saved}, but no job was raised to make the goods again`, {
        description: describeExit(made),
      });
    }
  };

  return (
    <SaveDialog
      open={open}
      onOpenChange={onOpenChange}
      holds
      className="sm:max-w-3xl"
      dirty={chosen.length > 0 || reason !== "" || notes.trim() !== "" || reopen}
      title={`Record a return on BOL ${d.despatchNo}`}
      intro={`Goods ${d.customerName} sent back. Each line goes back into stock on a new pallet at what it cost when it was shipped, or is scrapped as a loss.`}
      save={{ ...record, busy }}
      cancel="Close"
      action="Record return"
      onSave={run}
    >
      <div className="grid gap-4">
        <div className="overflow-x-auto rounded-lg border">
          <table className={cn("w-full text-sm", condensedTable)}>
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Item</th>
                <th className="px-3 py-2 font-medium">Order / line</th>
                <th className="px-3 py-2 font-medium">Description</th>
                <th className="px-3 py-2 text-right font-medium">Shipped</th>
                <th className="px-3 py-2 text-right font-medium">Left to return</th>
                <th className="px-3 py-2 font-medium">Returned</th>
                <th className="px-3 py-2 font-medium">Goods</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ line, left }) => {
                const draft = draftOf(line.id);
                return (
                  <tr key={line.id} className="border-t">
                    <td className="px-3 py-2">
                      <span className="font-mono">{line.partNo}</span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {line.orderNo}/{line.lineNo}
                    </td>
                    <td className="text-muted-foreground w-1/4 px-3 py-2">
                      <OneLine fill className="min-w-28">
                        {line.description}
                      </OneLine>
                    </td>
                    <td className="tabular px-3 py-2 text-right">{qty(line.quantity)}</td>
                    <td className="tabular px-3 py-2 text-right">
                      {qty(left)}
                      {(line.backOnCredits ?? 0) > 0 && (
                        <p className="text-muted-foreground text-xs whitespace-nowrap">
                          {qty(line.backOnCredits)} back on a credit note
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        aria-label={`Quantity returned of ${line.partNo}`}
                        type="number"
                        reads={Number.isInteger(left) ? "whole" : "number"}
                        inputMode="decimal"
                        min={0}
                        max={left}
                        step="any"
                        className="w-24"
                        disabled={left <= 0}
                        value={draft.quantity}
                        onChange={(e) => setDraft(line.id, { quantity: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Choice
                        value={draft.disposition}
                        onChange={(value) =>
                          setDraft(line.id, { disposition: value as CustomerReturnDisposition })
                        }
                        options={customerReturnDispositions.map((value) => [
                          value,
                          CUSTOMER_RETURN_DISPOSITION_LABELS[value],
                        ])}
                        disabled={left <= 0}
                        className="w-36"
                        aria-label={`What happens to ${line.partNo}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <FieldBox id={`${id}-reason`} label="Reason">
            <Choice
              value={reason}
              onChange={setReason}
              options={customerReturnReasons.map((value) => [
                value,
                CUSTOMER_RETURN_REASON_LABELS[value],
              ])}
              placeholder="Pick a reason"
              id={`${id}-reason`}
              aria-label="Reason"
            />
          </FieldBox>
          <ReturnedOn
            min={d.despatchDate}
            max={todayIso()}
            value={returnedOn}
            onChange={setReturnedOn}
          />
          <FieldBox id={`${id}-location`} label="Restock to">
            <Choice
              value={locationCode}
              onChange={setLocationCode}
              options={(locations.some((l) => l.code === "WHSE")
                ? locations
                : [{ code: "WHSE", description: "Warehouse" }, ...locations]
              ).map((l) => [l.code, l.description || l.code])}
              placeholder="Warehouse"
              disabled={!restocks}
              id={`${id}-location`}
              aria-label="Restock to"
            />
          </FieldBox>
        </div>
        <FieldBox id={`${id}-notes`} label="Notes">
          <Textarea
            id={`${id}-notes`}
            rows={2}
            placeholder="e.g. Crushed on the truck, 2 pallets"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </FieldBox>
        <TickBox
          label="Ship them again"
          note="Reopens the order lines for what came back, so it can be shipped again. The new BOL bills them again, so the customer is credited for these either way."
          checked={reopen}
          onChange={setReopen}
        />
        {reopen && scraps && !mayRemake && (
          <p className="text-muted-foreground text-xs">
            The scrapped goods have to be made again. Whoever enters orders raises the job from the
            return's page.
          </p>
        )}
        {reopen && scraps && mayRemake && (
          <div className="bg-muted/40 flex flex-wrap items-end gap-x-6 gap-y-3 rounded-lg border px-4 py-3 text-sm">
            <TickBox
              className="min-w-64 flex-1"
              label="Raise a job to make the scrapped goods again"
              note="It makes as many as the order still needs, which can be fewer than came back. Production is told. Unticked, it can be raised later from the return's page."
              checked={remake}
              onChange={setRemake}
            />
            {remake && (
              <InputField
                label="Job due"
                fieldClass="w-44"
                type="date"
                value={remakeBy}
                onValue={setRemakeBy}
              />
            )}
          </div>
        )}
      </div>
    </SaveDialog>
  );
}

/**
 * Raise the job that makes a return's scrapped goods again, for one recorded without it. Each
 * line still wanted gets a job of its own, on the order line the goods came back from.
 */
export function MakeAgainDialog({
  ret,
  open,
  onOpenChange,
}: {
  readonly ret: CustomerReturn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const replace = useSave(makeReturnReplacementsAtom, replacementKeys);
  const [dueOn, setDueOn] = useState("");
  const run = async () => {
    if (dueOn === "") return replace.refuse("Pick the day the job is due.");
    const made = await replace.run({ returnNo: ret.returnNo, dueOn: dueOn as IsoDate });
    if (!made) return;
    toast.success(replacementText(made.value));
    onOpenChange(false);
  };
  return (
    <SaveDialog
      open={open}
      onOpenChange={onOpenChange}
      holds
      title="Make the scrapped goods again"
      intro="Raises a job for each, on the order line it came back from, and tells Production."
      save={replace}
      cancel="Close"
      action="Raise job"
      onSave={run}
    >
      <ul className="grid gap-1 text-sm">
        {ret.lines
          .filter((l) => l.toReplace > 0)
          .map((l) => (
            <li key={l.id}>
              <span className="tabular">{qty(l.toReplace)}</span> ×{" "}
              <span className="font-mono">{l.partNo}</span> for order {l.orderNo}/{l.lineNo}
            </li>
          ))}
      </ul>
      <InputField label="Job due" fieldClass="w-44" type="date" value={dueOn} onValue={setDueOn} />
    </SaveDialog>
  );
}

/**
 * Credit a return: raise a credit note from it against the BOL's invoice, for what came back at
 * the invoiced price, or link one already raised. The return took the goods back, so the
 * credit note does not.
 */
export function CreditReturnDialog({
  ret,
  open,
  onOpenChange,
}: {
  readonly ret: CustomerReturn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const keys = [
    customerReturnsKey,
    invoicesKey,
    ...(ret.invoiceNo === null ? [] : [invoiceKey(ret.invoiceNo)]),
  ];
  const raise = useSave(creditCustomerReturnAtom, keys);
  const link = useSave(linkCustomerReturnCreditAtom, keys);
  const [mode, setMode] = useState<"raise" | "link">(
    ret.invoiceStatus === "pending" ? "link" : "raise",
  );
  const [narrative, setNarrative] = useState("");
  const [creditNoteNo, setCreditNoteNo] = useState("");
  /** How many of each charge to credit, by invoice line; undefined until someone types. */
  const [typed, setTyped] = useState<Readonly<Record<number, string>>>({});
  const billed = open && ret.invoiceNo !== null;
  const invoiceResult = useAtomValue(queryIf(billed, () => invoiceAtom(ret.invoiceNo!)));
  const creditedResult = useAtomValue(
    queryIf(billed, () => creditedQuantitiesAtom(ret.invoiceNo!)),
  );
  const invoice = AsyncResult.getOrElse(invoiceResult, () => null);
  const credited = AsyncResult.getOrElse(creditedResult, () => null);
  // Its charges first: raised before they show, the credit would leave them owing.
  const loading = AsyncResult.isInitial(invoiceResult) || AsyncResult.isInitial(creditedResult);
  const pending = ret.invoiceStatus === "pending";
  const leftOf = (line: InvoiceLine) =>
    Math.round((line.quantity - (credited?.get(line.id)?.quantity ?? 0)) * 100) / 100;
  // The whole load came back, so what it went out on is not owed either.
  const allBack =
    invoice !== null &&
    credited !== null &&
    invoice.lines
      .filter((line) => !line.isCharge && line.depositInvoiceNo === null)
      .every((line) => {
        const back = ret.lines
          .filter((l) => l.despatchLineId === line.despatchLineId)
          .reduce((sum, l) => sum + l.quantity, 0);
        return leftOf(line) <= back;
      });
  const charges =
    invoice === null || credited === null
      ? []
      : invoice.lines
          .filter((line) => line.isCharge && line.depositInvoiceNo === null && leftOf(line) > 0)
          .map((line) => {
            const left = leftOf(line);
            return { line, left, value: typed[line.id] ?? (allBack ? String(left) : "") };
          });
  const save = mode === "raise" ? raise : link;

  const run = async () => {
    if (mode === "link") {
      const no = Number(creditNoteNo);
      if (!Number.isInteger(no) || no <= 0) return link.refuse("Enter the credit note number.");
      if (!(await link.run({ returnNo: ret.returnNo, creditNoteNo: no }))) return;
      toast.success(`Credit note ${no} linked to return ${ret.returnNo}`);
      return onOpenChange(false);
    }
    const over = charges.find(({ value, left }) => !(Number(value) >= 0 && Number(value) <= left));
    if (over) {
      return raise.refuse(`Credit from 0 to ${qty(over.left)} of ${over.line.description}.`);
    }
    const crediting = charges
      .filter(({ value }) => Number(value) > 0)
      .map(({ line, value }) => ({ invoiceLineId: line.id, quantity: Number(value) }));
    const raised = await raise.run({
      returnNo: ret.returnNo,
      ...(crediting.length > 0 ? { charges: crediting } : {}),
      ...(narrative.trim() ? { narrative: narrative.trim() } : {}),
    });
    if (!raised) return;
    toast.success(`Credit note ${raised.value.creditNoteNo} raised`);
    onOpenChange(false);
  };

  return (
    <SaveDialog
      open={open}
      onOpenChange={onOpenChange}
      holds
      title={`Credit return ${ret.returnNo}`}
      intro={
        ret.invoiceNo === null
          ? "The BOL has no invoice: link a credit note raised by hand."
          : pending
            ? `Invoice ${ret.invoiceNo} is not issued yet, so there is nothing to credit. Take what came back off it with Edit on the invoice, which settles this return. Or issue the invoice first, and credit the return after.`
            : `Raise a credit note against invoice ${ret.invoiceNo} for what came back, at the invoiced price, or link one already raised.`
      }
      save={save}
      cancel="Close"
      action={mode === "raise" ? "Raise credit note" : "Link credit note"}
      disabled={mode === "raise" && loading}
      onSave={run}
    >
      <div className="grid gap-4">
        <div className="grid gap-2 text-sm">
          {(["raise", "link"] as const).map((way) => (
            <label key={way} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-mode`}
                checked={mode === way}
                disabled={way === "raise" && (ret.invoiceNo === null || pending)}
                onChange={() => {
                  save.refuse(null);
                  setMode(way);
                }}
              />
              {way === "raise"
                ? "Raise a credit note from the return"
                : "Link an existing credit note"}
            </label>
          ))}
        </div>
        {mode === "raise" ? (
          <>
            <FieldBox id={`${id}-narrative`} label="Reason on the credit note">
              <Textarea
                id={`${id}-narrative`}
                rows={2}
                placeholder={`Return ${ret.returnNo}: ${CUSTOMER_RETURN_REASON_LABELS[ret.reason]}`}
                value={narrative}
                onChange={(e) => setNarrative(e.target.value)}
              />
            </FieldBox>
            {charges.length > 0 && (
              <fieldset className="grid gap-2 text-sm">
                <legend className="mb-2 font-medium">Charges on the invoice</legend>
                <p className="text-muted-foreground text-xs">
                  {allBack
                    ? "Everything it bills came back, so its charges are credited too. Set one to 0 to keep it."
                    : "Not credited unless you say how many, such as the pallets the goods came back on."}
                </p>
                {charges.map(({ line, left, value }) => (
                  <div key={line.id} className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${id}-charge-${line.id}`} className="min-w-0 font-normal">
                      <OneLine>{line.description}</OneLine>
                    </Label>
                    <span className="flex shrink-0 items-center gap-2">
                      <Input
                        id={`${id}-charge-${line.id}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={left}
                        step="any"
                        placeholder="0"
                        className="h-8 w-20 text-right tabular"
                        value={value}
                        onChange={(e) => setTyped((now) => ({ ...now, [line.id]: e.target.value }))}
                      />
                      <span className="text-muted-foreground tabular">of {qty(left)}</span>
                    </span>
                  </div>
                ))}
              </fieldset>
            )}
          </>
        ) : (
          <InputField
            label="Credit note number"
            reads="text"
            inputMode="numeric"
            value={creditNoteNo}
            onValue={setCreditNoteNo}
          />
        )}
      </div>
    </SaveDialog>
  );
}

/** Cancel a customer return recorded by mistake. The BOL can then be returned or cancelled. */
export function CancelCustomerReturnDialog({
  ret,
  open,
  onOpenChange,
}: {
  readonly ret: CustomerReturn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useAtomSet(cancelCustomerReturnAtom, { mode: "promiseExit" });
  const restocked = ret.lines.some((l) => l.palletId !== null);
  return (
    <CancelReturnDialog
      returnNo={ret.returnNo}
      open={open}
      onOpenChange={onOpenChange}
      onCancel={async (reason) => {
        const exit = await cancel({
          payload: { returnNo: ret.returnNo, reason },
          reactivityKeys: returnKeys,
        });
        return Exit.isSuccess(exit) ? null : describeExit(exit);
      }}
    >
      For a return recorded by mistake.{" "}
      {restocked && "The goods it put back into stock are taken out again. "}
      {ret.reopenLines && "Its order lines count as shipped again. "}
      BOL {ret.despatchNo} is as it was before the return. The return is kept, marked cancelled.
    </CancelReturnDialog>
  );
}

/** Say why a return needs no credit note, which takes it off the list of returns to credit. */
export function NoCreditDialog({
  ret,
  open,
  onOpenChange,
}: {
  readonly ret: CustomerReturn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const save = useSaveNoCredit(ret);
  return (
    <ReasonDialog
      title={`No credit for return ${ret.returnNo}?`}
      description={
        ret.reopenLines
          ? "It leaves Returns to credit. These goods ship again and are billed again on the new BOL, so without a credit the customer pays for them twice."
          : "It leaves Returns to credit, and the invoice stops warning about it."
      }
      label="Why no credit is needed"
      placeholder="e.g. The invoice was corrected before it was sent"
      missing="Say why the return needs no credit."
      action="No credit needed"
      open={open}
      onOpenChange={onOpenChange}
      onSave={async (reason) => {
        const failed = await save(reason);
        if (!failed) toast.success(`Return ${ret.returnNo} needs no credit`);
        return failed;
      }}
    />
  );
}
