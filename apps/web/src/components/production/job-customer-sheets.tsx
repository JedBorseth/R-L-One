import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, WorksOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import {
  jobCustomerSheetsAtom,
  productionKey,
  receiveCustomerSheetsAtom,
  removeCustomerSheetsAtom,
} from "@/rpc/production";
import { isOutstanding } from "./status";

/**
 * The customer's own sheets for a labour-only job (docs/departures.md, "A customer's own sheets
 * are received against the job"): what has come in, and Receive sheets. Nothing goes into stock.
 * Not shown for a job that runs on our board.
 */
export function JobCustomerSheetsPanel({ job }: { readonly job: WorksOrder }) {
  const { canCall } = useAccess();
  const result = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(!job.needsBoard && canCall("jobCustomerSheets"), () =>
        jobCustomerSheetsAtom(job.woNo),
      ),
    ),
    () => null,
  );
  const remove = useSave(removeCustomerSheetsAtom, [productionKey], (exit) => {
    toast.error(describeExit(exit, stockErrors));
    return null;
  });
  const [receiving, setReceiving] = useState(false);
  if (result === null || (!result.labourOnly && result.receipts.length === 0)) return null;
  const canReceive =
    canCall("receiveCustomerSheets") && result.labourOnly && isOutstanding(job.status);

  const takeOff = async (id: number, sheets: number) => {
    if (await remove.run({ id })) toast.success(`Took off ${formatInteger(sheets)} sheets`);
  };

  return (
    <Panel
      title="Customer's sheets"
      description="Sheets the customer sends in for this job. They stay theirs: no stock, no cost."
      action={
        canReceive && (
          <Button variant="outline" size="sm" onClick={() => setReceiving(true)}>
            Receive sheets
          </Button>
        )
      }
    >
      {result.receipts.length === 0 ? (
        <p className="text-muted-foreground text-sm">None in yet.</p>
      ) : (
        <div className="grid gap-2 text-sm">
          <p className="font-medium">{formatInteger(result.sheets)} sheets in</p>
          <ul className="grid gap-1.5" aria-label="Customer's sheets received">
            {result.receipts.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  {formatInteger(r.sheets)}
                  {r.description && ` × ${r.description}`}
                  <span className="text-muted-foreground block text-xs">
                    {[date(r.receivedOn), r.reference, r.locationCode, r.createdByName]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {canCall("removeCustomerSheets") && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={`Take off the ${formatInteger(r.sheets)} sheets received ${date(r.receivedOn)}`}
                    onClick={() => void takeOff(r.id, r.sheets)}
                  >
                    <XIcon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <DialogFor
        on={receiving ? job.woNo : null}
        onClose={() => setReceiving(false)}
        className="sm:max-w-[440px]"
      >
        {(woNo) => <ReceiveForm woNo={woNo} onDone={() => setReceiving(false)} />}
      </DialogFor>
    </Panel>
  );
}

function ReceiveForm({ woNo, onDone }: { readonly woNo: number; readonly onDone: () => void }) {
  const receive = useSave(receiveCustomerSheetsAtom, [productionKey], stockErrors);
  const [sheets, setSheets] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [location, setLocation] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso);
  useDirtyDialog([sheets, description, reference, location].some((v) => v !== ""));

  const save = async () => {
    const quantity = Number(sheets);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return receive.refuse("Enter how many sheets came in, a whole number above 0.");
    }
    const saved = await receive.run({
      woNo,
      sheets: quantity,
      description: description.trim(),
      reference: reference.trim(),
      ...(location.trim() ? { locationCode: location.trim().toUpperCase() } : {}),
      ...(receivedOn ? { receivedOn: receivedOn as IsoDate } : {}),
    });
    if (!saved) return;
    toast.success(`Received ${formatInteger(quantity)} of the customer's sheets`, {
      description: `Job ${woNo}`,
    });
    onDone();
  };

  return (
    <form className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title="Receive the customer's sheets">
        Records that they are here for job {woNo}. Nothing is added to stock or to the job's cost.
      </DialogHead>
      <div className="grid grid-cols-2 gap-4">
        <InputField
          id="customer-sheets"
          label="Sheets"
          type="number"
          inputMode="numeric"
          min={1}
          step="1"
          value={sheets}
          onValue={setSheets}
        />
        <InputField
          id="customer-sheets-day"
          label="Received"
          type="date"
          max={todayIso()}
          value={receivedOn}
          onValue={setReceivedOn}
        />
        <InputField
          id="customer-sheets-what"
          label="What they are (optional)"
          fieldClass="col-span-2"
          placeholder="Grade, size, print"
          maxLength={200}
          value={description}
          onValue={setDescription}
        />
        <InputField
          id="customer-sheets-slip"
          label="Customer's slip (optional)"
          maxLength={60}
          value={reference}
          onValue={setReference}
        />
        <InputField
          id="customer-sheets-where"
          label="Location (optional)"
          placeholder="Code, e.g. WHSE"
          value={location}
          onValue={setLocation}
        />
      </div>
      <Refusal message={receive.error} />
      <DialogButtons onCancel={onDone} save="Receive sheets" disabled={receive.busy} />
    </form>
  );
}
