import { normalisePoRef, poRefText } from "@rl-one/domain";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { useListed } from "@/components/customers/code-choices";
import { FormDialog } from "@/components/customers/record-dialogs";
import { FieldBox, InputField } from "@/components/field-box";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";
import { describeSheets, sheetSizeText } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { addTrimLotAtom, stockKey, stockMaterialsAtom } from "@/rpc/stock";
import { stockErrors } from "./rpc-errors";
import { StockForm, useBoxes } from "./stock-form";
import { CutOffWarning, TrimSheetFields, useTrimSheet } from "./trim-fields";

const REASONS = ["Opening count", "Found on floor"];

/**
 * Add trim: sheets that were never on a job or in stock in RL One, into trim stock at $0 with
 * the PO on their load tag and why. Nothing is taken from a job or stock board; sheets RL One
 * already has go through Move to trim, or they would be counted twice.
 */
export function AddTrimDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-[560px]"
    >
      {(close) => <AddTrimBody onDone={close} />}
    </FormDialog>
  );
}

function AddTrimBody({ onDone }: { readonly onDone: () => void }) {
  const save = useSave(addTrimLotAtom, [stockKey], stockErrors);
  useSavingDialog(save.busy);
  const materials = useListed(stockMaterialsAtom);
  const { values, put, box } = useBoxes({
    materialId: "",
    width: "",
    length: "",
    quantity: "",
    anyway: false,
    poRef: "",
    unknown: false,
    reason: "",
  });
  const { unknown } = values;
  const trim = useTrimSheet(values);
  const grade = materials.find((m) => String(m.id) === values.materialId)?.grade;

  const add = async () => {
    const lot = trim.read("");
    if (typeof lot === "string") return save.refuse(lot);
    if (!unknown && values.poRef.trim() === "") {
      return save.refuse("Enter the PO from the load tag, or tick PO unknown.");
    }
    const reason = values.reason.trim();
    if (reason === "") {
      return save.refuse("Say why, such as opening count or found on floor.");
    }
    if (trim.cutOffProblem) return save.refuse(trim.cutOffProblem);
    const saved = await save.run({
      ...lot,
      poRef: unknown ? null : normalisePoRef(values.poRef),
      reason,
      ...trim.accepted,
    });
    if (!saved) return;
    const m = saved.value;
    toast.success(`${formatNumber(m.quantity)} sheets added to trim at $0`, {
      description: `${describeSheets(m)} · ${poRefText(m.poRef)}`,
    });
    onDone();
  };

  return (
    <StockForm
      title="Add trim"
      hint={`For trim that was never on a job or in stock in RL One. It goes into trim stock at $0; nothing is taken from a job or stock board. Lots under ${formatNumber(trim.minSheets)} sheets go on the trim rack, uncounted.`}
      error={save.error}
      onSave={add}
      onCancel={onDone}
      save="Add trim"
      disabled={save.busy}
    >
      <p className="bg-muted/40 rounded-md px-3 py-2 text-sm">
        Sheets RL One still has in stock or on a job go through <strong>Move to trim</strong>{" "}
        instead: added here, they would be counted twice.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TrimSheetFields sheet={values} put={put} />
        {grade && trim.size && (
          <p
            className="text-muted-foreground text-sm tabular sm:col-span-2"
            data-testid="add-trim-sheet"
          >
            {grade} · {sheetSizeText(trim.size.width16ths, trim.size.length16ths)}
          </p>
        )}
        <InputField
          id="add-trim-quantity"
          label="Sheets"
          inputMode="numeric"
          placeholder="0"
          {...box("quantity")}
        />
        <FieldBox id="add-trim-po" label="PO on the load tag">
          <Input
            id="add-trim-po"
            placeholder={unknown ? "Unknown" : "e.g. 70012"}
            maxLength={40}
            disabled={unknown}
            value={unknown ? "" : values.poRef}
            onChange={(e) => put({ poRef: e.target.value })}
          />
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id="add-trim-po-unknown"
              checked={unknown}
              onCheckedChange={(v) => put({ unknown: v === true })}
            />
            <label htmlFor="add-trim-po-unknown">PO unknown</label>
          </div>
        </FieldBox>
        <FieldBox id="add-trim-reason" label="Reason" className="sm:col-span-2">
          <Input
            id="add-trim-reason"
            list="add-trim-reasons"
            autoComplete="off"
            maxLength={500}
            placeholder="e.g. Opening count, Found on floor"
            value={values.reason}
            onChange={(e) => put({ reason: e.target.value })}
          />
          <datalist id="add-trim-reasons">
            {REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </FieldBox>
      </div>
      <CutOffWarning
        below={trim.below}
        anyway={values.anyway}
        onAnyway={(anyway) => put({ anyway })}
      />
    </StockForm>
  );
}
