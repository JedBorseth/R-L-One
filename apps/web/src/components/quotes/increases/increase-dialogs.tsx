import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PriceIncrease, PriceIncreaseRounding } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  NumberInput,
  QuoteHint,
  SelectInput,
} from "@/components/quotes/fields";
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
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { addDays, todayIso } from "@/lib/format";
import {
  priceBooksForIncreasesAtom,
  priceIncreasesKey,
  savePriceIncreaseMutation,
  seenDraft,
} from "@/rpc/price-increases";
import { LabelledField, pctText, roundingOptions } from "./increase-meta";

/** Percentages outside this are a typo (the server refuses them too). */
const pctOk = (pct: number | null): pct is number => pct !== null && pct > -50 && pct <= 100;

/**
 * Create or edit a supplier increase: a % on one board price book, or a record of an
 * increase the supplier's list already has. Applying it is a separate step.
 */
export function SupplierIncreaseDialog({
  open,
  onOpenChange,
  increase,
  onSaved,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Edit this draft; omit to create. */
  readonly increase?: PriceIncrease | undefined;
  readonly onSaved?: ((saved: PriceIncrease) => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <SupplierIncreaseForm
            increase={increase}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SupplierIncreaseForm({
  increase,
  onClose,
  onSaved,
}: {
  readonly increase: PriceIncrease | undefined;
  readonly onClose: () => void;
  readonly onSaved: ((saved: PriceIncrease) => void) | undefined;
}) {
  const booksResult = useAtomValue(priceBooksForIncreasesAtom);
  const books = AsyncResult.isSuccess(booksResult) ? booksResult.value : [];
  const save = useAtomSet(savePriceIncreaseMutation, { mode: "promiseExit" });
  // The increase as this form opened with it: a save over somebody else's is refused.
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
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);

  const book = books.find((b) => b.code === bookCode);
  const grades = book?.body.grades ?? [];
  const someGrades = gradeIds.length > 0;
  const toggleGrade = (id: string, on: boolean) =>
    setGradeIds(on ? [...gradeIds, id] : gradeIds.filter((g) => g !== id));
  const autoName = book && pctOk(pct) ? `${book.name} ${pctText(pct)}` : "";
  const valid = bookCode !== "" && pctOk(pct) && pct !== 0 && effectiveDate !== "";

  const submit = async () => {
    if (!valid || pct === null) return;
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        ...(opened ? { id: opened.id, seen: seenDraft(opened) } : {}),
        kind: "supplier",
        name: name.trim() || autoName || "Supplier increase",
        effectiveDate: effectiveDate as IsoDate,
        defaultPct: pct,
        bookCode,
        recordOnly,
        includeSetup: recordOnly || someGrades ? false : includeSetup,
        gradeIds: recordOnly ? [] : gradeIds,
        rounding: recordOnly ? "none" : rounding,
        notes: notes.trim(),
      },
      reactivityKeys: [priceIncreasesKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(increase ? "Supplier increase saved" : "Supplier increase created");
      onClose();
      onSaved?.(exit.value);
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{increase ? "Edit supplier increase" : "New supplier increase"}</DialogTitle>
        <DialogDescription>
          Raise a board supplier's price book by a percentage, or record an increase its list
          already includes. Nothing changes until you apply it.
        </DialogDescription>
      </DialogHeader>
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
            ...(bookCode !== "" && !books.some((b) => b.code === bookCode)
              ? [{ value: bookCode, label: `${bookCode} (inactive)` }]
              : []),
          ]}
        />
        <FieldGrid cols={2}>
          <NumberInput label="Increase" value={pct} onChange={setPct} suffix="%" allowBlank />
          <LabelledField label="Effective date">
            {(id) => (
              <Input
                id={id}
                type="date"
                className="h-9"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            )}
          </LabelledField>
        </FieldGrid>
        <ChipRow>
          <CheckChip checked={recordOnly} onChange={setRecordOnly}>
            Already in the price list (record only)
          </CheckChip>
          <CheckChip
            checked={includeSetup && !recordOnly && !someGrades}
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
                {grades.map((g) => (
                  <CheckChip
                    key={g.id}
                    checked={gradeIds.includes(g.id)}
                    onChange={(on) => toggleGrade(g.id, on)}
                  >
                    {g.label}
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
        <LabelledField label="Name">
          {(id) => (
            <Input
              id={id}
              className="h-9"
              value={name}
              placeholder={autoName || "e.g. Mill increase November 2026"}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </LabelledField>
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
        {error && <p className="text-critical-ink text-sm">{error}</p>}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!valid || busy}>
          {busy ? "Saving…" : increase ? "Save" : "Create draft"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Start a customer increase: its name, effective date and default %. Customers come next. */
export function NewCustomerIncreaseDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (created: PriceIncrease) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <NewCustomerIncreaseForm onClose={() => onOpenChange(false)} onCreated={onCreated} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewCustomerIncreaseForm({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (created: PriceIncrease) => void;
}) {
  const save = useAtomSet(savePriceIncreaseMutation, { mode: "promiseExit" });
  const today = todayIso();
  const [name, setName] = useState(`${today.slice(0, 4)} general increase`);
  const [effectiveDate, setEffectiveDate] = useState(addDays(today, 30));
  const [pct, setPct] = useState<number | null>(null);
  const [recordOnly, setRecordOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);
  const valid = name.trim() !== "" && effectiveDate !== "" && pctOk(pct);

  const submit = async () => {
    if (!valid || pct === null) return;
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        kind: "customer",
        name: name.trim(),
        effectiveDate: effectiveDate as IsoDate,
        defaultPct: pct,
        recordOnly,
        customers: [],
      },
      reactivityKeys: [priceIncreasesKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      onClose();
      onCreated(exit.value);
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>New customer increase</DialogTitle>
        <DialogDescription>
          Every customer you add gets the default %. You can then give any customer a different %,
          with a reason.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <LabelledField label="Name">
          {(id) => (
            <Input id={id} className="h-9" value={name} onChange={(e) => setName(e.target.value)} />
          )}
        </LabelledField>
        <FieldGrid cols={2}>
          <LabelledField label="Effective date">
            {(id) => (
              <Input
                id={id}
                type="date"
                className="h-9"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            )}
          </LabelledField>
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
        {error && <p className="text-critical-ink text-sm">{error}</p>}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!valid || busy}>
          {busy ? "Creating…" : "Create draft"}
        </Button>
      </DialogFooter>
    </>
  );
}
