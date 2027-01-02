import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PriceIncrease, PriceIncreaseRounding } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  NumberInput,
  QuoteHint,
  SelectInput,
} from "@/components/quotes/fields";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addDays, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  priceBooksForIncreasesAtom,
  priceIncreasesKey,
  savePriceIncreaseMutation,
  seenDraft,
} from "@/rpc/price-increases";
import { LabelledField, LabelledInput, roundingOptions } from "./increase-meta";
import { pctText } from "./letter-wording";

/** Outside this is a typo; the server refuses it too. */
const pctOk = (pct: number | null): pct is number => pct !== null && pct > -50 && pct <= 100;

const useIncreaseSave = () => {
  const save = useSave(savePriceIncreaseMutation, [priceIncreasesKey]);
  useSavingDialog(save.busy);
  return save;
};

/** A % on one board price book, or a record of an increase its list already has. */
export function SupplierIncreaseDialog({
  open,
  onOpenChange,
  ...form
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly increase?: PriceIncrease | undefined;
  readonly onSaved?: ((saved: PriceIncrease) => void) | undefined;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={open || null} onClose={close} className="sm:max-w-lg">
      {() => <SupplierIncreaseForm {...form} onClose={close} />}
    </DialogFor>
  );
}

function SupplierIncreaseForm({
  increase,
  onClose,
  onSaved,
}: {
  readonly increase?: PriceIncrease | undefined;
  readonly onClose: () => void;
  readonly onSaved?: ((saved: PriceIncrease) => void) | undefined;
}) {
  const booksResult = useAtomValue(priceBooksForIncreasesAtom);
  const books = AsyncResult.isSuccess(booksResult) ? booksResult.value : [];
  const save = useIncreaseSave();
  // A save over somebody else's is refused.
  const [opened] = useState(increase);
  const [bookCode, setBookCode] = useState(increase?.bookCode ?? "");
  const [pct, setPct] = useState<number | null>(increase?.defaultPct ?? null);
  const [effectiveDate, setEffectiveDate] = useState<string>(increase?.effectiveDate ?? todayIso());
  const [recordOnly, setRecordOnly] = useState(increase?.recordOnly ?? false);
  const [includeSetup, setIncludeSetup] = useState(increase?.includeSetup ?? false);
  const [gradeIds, setGradeIds] = useState<ReadonlyArray<string>>(increase?.gradeIds ?? []);
  const [rounding, setRounding] = useState<PriceIncreaseRounding>(increase?.rounding ?? "none");
  const [name, setName] = useState(increase?.name ?? "");
  const [notes, setNotes] = useState(increase?.notes ?? "");

  const book = books.find((b) => b.code === bookCode);
  const grades = book?.body.grades ?? [];
  const someGrades = gradeIds.length > 0;
  const raisesSetup = includeSetup && !recordOnly && !someGrades;
  const autoName = book && pctOk(pct) ? `${book.name} ${pctText(pct)}` : "";
  const valid = bookCode !== "" && pctOk(pct) && pct !== 0 && effectiveDate !== "";

  const submit = async () => {
    if (!valid) return;
    const saved = await save.run({
      ...(opened ? { id: opened.id, seen: seenDraft(opened) } : {}),
      kind: "supplier",
      name: name.trim() || autoName || "Supplier increase",
      effectiveDate: effectiveDate as IsoDate,
      defaultPct: pct,
      bookCode,
      recordOnly,
      includeSetup: raisesSetup,
      gradeIds: recordOnly ? [] : gradeIds,
      rounding: recordOnly ? "none" : rounding,
      notes: notes.trim(),
    });
    if (!saved) return;
    toast.success(increase ? "Supplier increase saved" : "Supplier increase created");
    onClose();
    onSaved?.(saved.value);
  };

  return (
    <>
      <DialogHead title={increase ? "Edit supplier increase" : "New supplier increase"}>
        Raise a board supplier's price book by a percentage, or record an increase its list already
        includes. Nothing changes until you apply it.
      </DialogHead>
      <div className="space-y-4">
        <SelectInput
          label="Price book"
          value={bookCode}
          onChange={(code) => {
            setBookCode(code);
            setGradeIds([]);
          }}
          options={[
            {
              value: "",
              label: AsyncResult.isInitial(booksResult)
                ? "Loading price books…"
                : books.length
                  ? "Choose a price book…"
                  : "No active price books",
            },
            ...books.map((b) => ({ value: b.code, label: `${b.name} (${b.code}, ${b.currency})` })),
            ...(bookCode !== "" && !book
              ? [{ value: bookCode, label: `${bookCode} (inactive)` }]
              : []),
          ]}
        />
        <FieldGrid cols={2}>
          <NumberInput label="Increase" value={pct} onChange={setPct} suffix="%" allowBlank />
          <LabelledInput
            label="Effective date"
            type="date"
            value={effectiveDate}
            onValue={setEffectiveDate}
          />
        </FieldGrid>
        <ChipRow>
          <CheckChip checked={recordOnly} onChange={setRecordOnly}>
            Already in the price list (record only)
          </CheckChip>
          <CheckChip
            checked={raisesSetup}
            onChange={setIncludeSetup}
            disabled={recordOnly || someGrades}
            title={someGrades ? "Set-up charges belong to the whole book" : undefined}
          >
            Also raise set-up charges
          </CheckChip>
        </ChipRow>
        {!recordOnly && (
          <SelectInput
            label="Rounding"
            value={rounding}
            onChange={setRounding}
            options={roundingOptions}
            hint="Applies to the new grade prices."
          />
        )}
        {!recordOnly && grades.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="text-muted-foreground text-xs font-medium">
              Grades{" "}
              <span className="font-normal">
                ({someGrades ? `${gradeIds.length} of ${grades.length}` : "all"})
              </span>
            </legend>
            <div className="max-h-40 overflow-y-auto">
              <ChipRow>
                {grades.map(({ id, label }) => (
                  <CheckChip
                    key={id}
                    checked={gradeIds.includes(id)}
                    onChange={(on) =>
                      setGradeIds(on ? [...gradeIds, id] : gradeIds.filter((g) => g !== id))
                    }
                  >
                    {label}
                  </CheckChip>
                ))}
              </ChipRow>
            </div>
            {someGrades && (
              <Button variant="ghost" size="xs" onClick={() => setGradeIds([])}>
                Raise every grade
              </Button>
            )}
          </fieldset>
        )}
        <QuoteHint>
          {recordOnly
            ? "Record only: the book's prices stay as they are. The increase still counts in the board cost of a customer increase's impact check."
            : someGrades
              ? "Applying raises only the ticked grades' prices by this %. Adders, small-sheet adders, surcharges and set-up charges stay as they are. The previous prices are kept for undo."
              : "Applying raises the book's grade prices, $/MSF adders and small-sheet adders by this %. Tick grades to raise only those. Percentage surcharges never change; set-up charges only when ticked. The previous prices are kept for undo."}
        </QuoteHint>
        {pct !== null && !pctOk(pct) && (
          <p className="text-critical-ink text-sm">
            That percentage looks wrong; enter a number like 8.95.
          </p>
        )}
        <LabelledInput
          label="Name"
          value={name}
          placeholder={autoName || "e.g. Mill increase November 2026"}
          onValue={setName}
        />
        <LabelledField label="Note">
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={notes}
              placeholder="e.g. letter from the supplier"
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </LabelledField>
        {save.error && <p className="text-critical-ink text-sm">{save.error}</p>}
      </div>
      <DialogButtons
        quiet
        onCancel={onClose}
        locked={save.busy}
        save={save.busy ? "Saving…" : increase ? "Save" : "Create draft"}
        disabled={!valid || save.busy}
        onSave={submit}
      />
    </>
  );
}

export function NewCustomerIncreaseDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (created: PriceIncrease) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={open || null} onClose={close} className="sm:max-w-md">
      {() => <NewCustomerIncreaseForm onClose={close} onCreated={onCreated} />}
    </DialogFor>
  );
}

function NewCustomerIncreaseForm({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (created: PriceIncrease) => void;
}) {
  const save = useIncreaseSave();
  const today = todayIso();
  const [name, setName] = useState(`${today.slice(0, 4)} general increase`);
  const [effectiveDate, setEffectiveDate] = useState(addDays(today, 30));
  const [pct, setPct] = useState<number | null>(null);
  const [recordOnly, setRecordOnly] = useState(false);
  const valid = name.trim() !== "" && effectiveDate !== "" && pctOk(pct);

  const submit = async () => {
    if (!valid) return;
    const saved = await save.run({
      kind: "customer",
      name: name.trim(),
      effectiveDate: effectiveDate as IsoDate,
      defaultPct: pct,
      recordOnly,
      customers: [],
    });
    if (!saved) return;
    onClose();
    onCreated(saved.value);
  };

  return (
    <>
      <DialogHead title="New customer increase">
        Every customer you add gets the default %. You can then give any customer a different %,
        with a reason.
      </DialogHead>
      <div className="space-y-4">
        <LabelledInput label="Name" value={name} onValue={setName} />
        <FieldGrid cols={2}>
          <LabelledInput
            label="Effective date"
            type="date"
            value={effectiveDate}
            onValue={setEffectiveDate}
          />
          <NumberInput
            label="Default increase"
            value={pct}
            onChange={setPct}
            suffix="%"
            allowBlank
          />
        </FieldGrid>
        <ChipRow>
          <CheckChip checked={recordOnly} onChange={setRecordOnly}>
            Already in the prices (record only)
          </CheckChip>
        </ChipRow>
        {recordOnly && (
          <QuoteHint>
            Record only: no price changes and no letters. Use it for an increase the prices already
            include, such as one from before RL One, so quotes and reorders dated before it show the
            increase since.
          </QuoteHint>
        )}
        {save.error && <p className="text-critical-ink text-sm">{save.error}</p>}
      </div>
      <DialogButtons
        quiet
        onCancel={onClose}
        locked={save.busy}
        save={save.busy ? "Creating…" : "Create draft"}
        disabled={!valid || save.busy}
        onSave={submit}
      />
    </>
  );
}
