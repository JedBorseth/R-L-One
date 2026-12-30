import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { FormAlert } from "@/components/stock/form-alert";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { useAccess } from "@/lib/access";
import { date, formatInteger, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import {
  jobCustomerSheetsAtom,
  productionKey,
  receiveCustomerSheetsAtom,
  removeCustomerSheetsAtom,
} from "@/rpc/production";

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
  const remove = useAtomSet(removeCustomerSheetsAtom, { mode: "promiseExit" });
  const [receiving, setReceiving] = useState(false);
  if (result === null || (!result.labourOnly && result.receipts.length === 0)) return null;
  const canReceive =
    canCall("receiveCustomerSheets") &&
    result.labourOnly &&
    (job.status === "open" || job.status === "in_progress");

  const takeOff = async (id: number, sheets: number) => {
    const exit = await remove({ payload: { id }, reactivityKeys: [productionKey] });
    if (Exit.isSuccess(exit)) toast.success(`Took off ${formatInteger(sheets)} sheets`);
    else toast.error(mutationErrorMessage(exit.cause));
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
      <Dialog open={receiving} onOpenChange={setReceiving}>
        <DialogContent className="sm:max-w-[440px]">
          {receiving && <ReceiveForm woNo={job.woNo} onDone={() => setReceiving(false)} />}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function ReceiveForm({ woNo, onDone }: { readonly woNo: number; readonly onDone: () => void }) {
  const receive = useAtomSet(receiveCustomerSheetsAtom, { mode: "promiseExit" });
  const [sheets, setSheets] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [location, setLocation] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useDirtyDialog([sheets, description, reference, location].some((v) => v !== ""));

  const save = async () => {
    const quantity = Number(sheets);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return setError("Enter how many sheets came in, a whole number above 0.");
    }
    setError(null);
    setSaving(true);
    const exit = await receive({
      payload: {
        woNo,
        sheets: quantity,
        description: description.trim(),
        reference: reference.trim(),
        ...(location.trim() ? { locationCode: location.trim().toUpperCase() } : {}),
        ...(receivedOn ? { receivedOn: receivedOn as IsoDate } : {}),
      },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isFailure(exit)) return setError(mutationErrorMessage(exit.cause));
    toast.success(`Received ${formatInteger(quantity)} of the customer's sheets`, {
      description: `Job ${woNo}`,
    });
    onDone();
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Receive the customer's sheets</DialogTitle>
        <DialogDescription>
          Records that they are here for job {woNo}. Nothing is added to stock or to the job's cost.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel htmlFor="customer-sheets">Sheets</FieldLabel>
          <Input
            id="customer-sheets"
            type="number"
            inputMode="numeric"
            min={1}
            step="1"
            value={sheets}
            onChange={(e) => setSheets(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="customer-sheets-day">Received</FieldLabel>
          <Input
            id="customer-sheets-day"
            type="date"
            max={todayIso()}
            value={receivedOn}
            onChange={(e) => setReceivedOn(e.target.value)}
          />
        </Field>
        <Field className="col-span-2">
          <FieldLabel htmlFor="customer-sheets-what">What they are (optional)</FieldLabel>
          <Input
            id="customer-sheets-what"
            placeholder="Grade, size, print"
            maxLength={200}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="customer-sheets-slip">Customer's slip (optional)</FieldLabel>
          <Input
            id="customer-sheets-slip"
            maxLength={60}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="customer-sheets-where">Location (optional)</FieldLabel>
          <Input
            id="customer-sheets-where"
            placeholder="Code, e.g. WHSE"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </Field>
      </div>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Receive sheets
        </Button>
      </DialogFooter>
    </form>
  );
}
