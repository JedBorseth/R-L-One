import type { PriceBook } from "@rl-one/domain";
import { DEFAULT_BOARD_GRADE, gradeLabel } from "@rl-one/domain/quoting";
import { useState } from "react";
import { KeepOpen } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { BookField, BookInput, BookSelect, CURRENCIES } from "./cells";
import { type DraftBook, type EditBody, emptyBody, newId, parseList } from "./draft";

/** Runs `start` each time the dialog's owner opens it, so nothing carries over from the last time. */
export const useFreshOnOpen = (open: boolean, start: () => void) => {
  const [wasOpen, setWasOpen] = useState(open);
  if (open === wasOpen) return;
  setWasOpen(open);
  if (open) start();
};

interface OpenProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Asks for a reason when `defaultReason` is given. */
export function SaveDialog({
  open,
  onOpenChange,
  title,
  description,
  defaultReason,
  confirm,
  saving,
  onSave,
}: OpenProps & {
  readonly title: string;
  readonly description: string;
  readonly defaultReason?: string;
  readonly confirm: string;
  readonly saving: boolean;
  readonly onSave: (reason: string) => unknown;
}) {
  const [reason, setReason] = useState(defaultReason ?? "");
  useFreshOnOpen(open, () => setReason(defaultReason ?? ""));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <KeepOpen while={saving} />
        <form
          className="space-y-4"
          onSubmit={submits(() => onSave(reason.trim() || (defaultReason ?? "")))}
        >
          <DialogHead title={title}>{description}</DialogHead>
          {defaultReason !== undefined && (
            <BookInput
              label="Reason"
              hint="Kept with the previous version in the book's history."
              autoFocus
              value={reason}
              onValue={setReason}
            />
          )}
          <DialogButtons
            quiet
            onCancel={() => onOpenChange(false)}
            save={saving ? "Saving…" : confirm}
            disabled={saving}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface AddGradeProps {
  readonly book: DraftBook;
  readonly gradeKeys: ReadonlyArray<string>;
  readonly onAdd: EditBody;
}

export function AddGradeDialog({ open, onOpenChange, ...form }: AddGradeProps & OpenProps) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={open || null} onClose={close}>
      {() => <AddGradeForm {...form} onClose={close} />}
    </DialogFor>
  );
}

const OTHER_GRADE = "_custom";

function AddGradeForm({
  book,
  gradeKeys,
  onAdd,
  onClose,
}: AddGradeProps & { readonly onClose: () => void }) {
  const linerInGrades =
    book.body.linerInGrades ?? book.body.grades.some((g) => g.liner === "white");
  const [key, setKey] = useState<string>(DEFAULT_BOARD_GRADE.SW);
  const [wall, setWall] = useState<"SW" | "DW">("SW");
  const [liner, setLiner] = useState<"kraft" | "white">("kraft");
  const [typed, setTyped] = useState({ custom: "", label: "", flutes: "", combo: "", code: "" });
  const typing = (box: keyof typeof typed) => ({
    value: typed[box],
    onValue: (text: string) => setTyped((t) => ({ ...t, [box]: text })),
  });
  const keys = [...new Set([DEFAULT_BOARD_GRADE.SW, DEFAULT_BOARD_GRADE.DW, ...gradeKeys])];
  const realKey = key === OTHER_GRADE ? typed.custom.trim().toUpperCase() : key;
  const add = () => {
    if (!realKey) return;
    const [code, combo] = [typed.code.trim(), typed.combo.trim()];
    const top = combo.split("-")[0]?.trim();
    onAdd((b) => {
      // After the last grade of the same wall and liner.
      const at = b.grades.findLastIndex((g) => g.wall === wall && g.liner === liner);
      b.grades.splice(at < 0 ? b.grades.length : at + 1, 0, {
        id: newId("g", b.grades),
        key: realKey,
        label: typed.label.trim() || gradeLabel(realKey),
        wall,
        liner,
        flutes: parseList(typed.flutes, true),
        ...(code && { code }),
        ...(combo && { combo }),
        ...(top && { top }),
        mediums: wall === "DW" ? 2 : 1,
        prices: b.tiers.map(() => null),
      });
    });
    onClose();
  };
  return (
    <form className="space-y-4" onSubmit={submits(add)}>
      <DialogHead title={<>Add grade to {book.name}</>}>
        Prices start empty (price on request): type them in the grid or paste a grid afterwards.
      </DialogHead>
      <div className="grid gap-3 sm:grid-cols-2">
        <BookSelect
          label="Grade"
          value={key}
          onChange={setKey}
          options={[...keys.map((k) => [k, gradeLabel(k)] as const), [OTHER_GRADE, "Other grade…"]]}
        />
        {key === OTHER_GRADE && (
          <BookInput label="Grade code" placeholder="ECT38 or 250#" {...typing("custom")} />
        )}
        <BookInput
          label="Name as on the price list"
          placeholder={gradeLabel(realKey)}
          {...typing("label")}
        />
        <BookSelect
          label="Wall"
          value={wall}
          onChange={setWall}
          options={[
            ["SW", "Single wall"],
            ["DW", "Double wall"],
          ]}
        />
        {linerInGrades && (
          <BookSelect
            label="Outside liner"
            value={liner}
            onChange={setLiner}
            options={[
              ["kraft", "Kraft"],
              ["white", "White"],
            ]}
          />
        )}
        <BookInput
          label="Flutes"
          hint="Comma list; blank = any."
          placeholder="B,C"
          {...typing("flutes")}
        />
        <BookInput label="Paper combo" placeholder="35-26-35" {...typing("combo")} />
        <BookInput label="Supplier code" {...typing("code")} />
      </div>
      <DialogButtons quiet onCancel={onClose} save="Add grade" disabled={!realKey} />
    </form>
  );
}

export function NewBookDialog({
  open,
  onOpenChange,
  books,
  today,
  saving,
  onCreate,
}: OpenProps & {
  readonly books: ReadonlyArray<PriceBook>;
  readonly today: string;
  readonly saving: boolean;
  readonly onCreate: (book: DraftBook) => void;
}) {
  const blank = {
    code: "",
    name: "",
    currency: "CAD" as "CAD" | "USD",
    effectiveDate: today,
    copyFrom: "",
    notes: "",
  };
  const [typed, setTyped] = useState(blank);
  const set = (patch: Partial<typeof blank>) => setTyped((t) => ({ ...t, ...patch }));
  useFreshOnOpen(open, () => setTyped(blank));
  const { code, copyFrom, notes, ...head } = typed;
  const name = head.name.trim();
  const taken = books.some((b) => b.code === code);
  const codeOk = /^[A-Z0-9]{1,10}$/.test(code) && !taken;
  const create = () => {
    if (!codeOk || !name) return;
    const source = books.find((b) => b.code === copyFrom);
    const body = emptyBody();
    if (source) body.tiers = source.body.tiers.map((t) => ({ ...t }));
    if (notes.trim()) body.notes = notes.trim();
    onCreate({ ...head, code, name, supplierCode: null, active: true, body });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <KeepOpen while={saving} />
        <form className="space-y-4" onSubmit={submits(create)}>
          <DialogHead title="New price book">
            One book per supplier list. Add grades and adders after it is created. It is in use at
            once: Auto (cheapest) takes its prices as soon as you save them. Deactivate it if they
            are only a trial.
          </DialogHead>
          <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
            <BookInput
              label="Code"
              hint={taken ? "A book already has this code." : "Capitals and digits."}
              autoFocus
              className="font-mono"
              aria-invalid={code !== "" && !codeOk}
              value={code}
              onValue={(text) =>
                set({
                  code: text
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, "")
                    .slice(0, 10),
                })
              }
            />
            <BookInput
              label="Supplier name"
              value={head.name}
              onValue={(text) => set({ name: text })}
            />
            <BookSelect
              label="Currency"
              value={head.currency}
              onChange={(currency) => set({ currency })}
              options={CURRENCIES}
            />
            <BookInput
              label="Prices effective"
              type="date"
              value={head.effectiveDate}
              onValue={(effectiveDate) => set({ effectiveDate })}
            />
          </div>
          <BookSelect
            label="Tiers"
            value={copyFrom}
            onChange={(from) => set({ copyFrom: from })}
            options={[
              ["", "One tier for every order size"],
              ...books.map((b): [string, string] => [
                b.code,
                `Copy ${b.name}’s tiers (${b.body.tiers.map((t) => t.label).join(", ")})`,
              ]),
            ]}
          />
          <BookField label="Notes from the price list">
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={notes}
                onChange={(e) => set({ notes: e.target.value })}
              />
            )}
          </BookField>
          <DialogButtons
            quiet
            onCancel={() => onOpenChange(false)}
            save={saving ? "Creating…" : "Create book"}
            disabled={!codeOk || !name || saving}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
