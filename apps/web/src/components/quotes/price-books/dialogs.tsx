import type { PriceBook } from "@rl-one/domain";
import { DEFAULT_BOARD_GRADE, gradeLabel } from "@rl-one/domain/quoting";
import { type ReactNode, useId, useState } from "react";
import { KeepOpen } from "@/components/confirm";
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
import { type DraftBody, type DraftBook, emptyBody, newId, parseList } from "./draft";

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </div>
  );
}

const selectClass =
  "border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]";

/** Asks for the reason a change is saved with (kept in the book's history). */
export function SaveDialog({
  open,
  onOpenChange,
  title,
  description,
  defaultReason,
  confirm,
  saving,
  onSave,
  withReason = true,
}: {
  readonly withReason?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: ReactNode;
  readonly defaultReason: string;
  readonly confirm: string;
  readonly saving: boolean;
  readonly onSave: (reason: string) => void;
}) {
  const [reason, setReason] = useState(defaultReason);
  // The parent opens it (controlled), so start from the default reason on every opening:
  // a save's reason must not carry over to the next one (or "Deactivated" to Activate).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setReason(defaultReason);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <KeepOpen while={saving} />
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(reason.trim() || defaultReason);
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {withReason && (
            <Field label="Reason" hint="Kept with the previous version in the book's history.">
              {(id) => (
                <Input
                  id={id}
                  value={reason}
                  autoFocus
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Adds a grade row (prices start empty: price on request). */
export function AddGradeDialog({
  open,
  onOpenChange,
  book,
  gradeKeys,
  onAdd,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly book: DraftBook;
  /** Grade keys any book uses, for the picker. */
  readonly gradeKeys: ReadonlyArray<string>;
  readonly onAdd: (fn: (body: DraftBody) => void) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && (
          <AddGradeForm
            book={book}
            gradeKeys={gradeKeys}
            onAdd={onAdd}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddGradeForm({
  book,
  gradeKeys,
  onAdd,
  onClose,
}: {
  readonly book: DraftBook;
  readonly gradeKeys: ReadonlyArray<string>;
  readonly onAdd: (fn: (body: DraftBody) => void) => void;
  readonly onClose: () => void;
}) {
  const linerInGrades =
    book.body.linerInGrades ?? book.body.grades.some((g) => g.liner === "white");
  const [key, setKey] = useState<string>(DEFAULT_BOARD_GRADE.SW);
  const [custom, setCustom] = useState("");
  const [label, setLabel] = useState("");
  const [wall, setWall] = useState<"SW" | "DW">("SW");
  const [liner, setLiner] = useState<"kraft" | "white">("kraft");
  const [flutes, setFlutes] = useState("");
  const [combo, setCombo] = useState("");
  const [code, setCode] = useState("");
  const keys = [...new Set([DEFAULT_BOARD_GRADE.SW, DEFAULT_BOARD_GRADE.DW, ...gradeKeys])];
  const realKey = key === "_custom" ? custom.trim().toUpperCase() : key;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!realKey) return;
        onAdd((b) => {
          const top = combo.split("-")[0] ?? "";
          const g = {
            id: newId(
              "g",
              b.grades.map((x) => x.id),
            ),
            key: realKey,
            label: label.trim() || gradeLabel(realKey),
            wall,
            liner,
            flutes: parseList(flutes, true),
            ...(code.trim() ? { code: code.trim() } : {}),
            ...(combo.trim() ? { combo: combo.trim() } : {}),
            ...(top.trim() ? { top: top.trim() } : {}),
            mediums: wall === "DW" ? 2 : 1,
            prices: b.tiers.map(() => null),
          };
          // after the last grade of the same wall and liner
          let at = -1;
          b.grades.forEach((x, i) => {
            if (x.wall === g.wall && x.liner === g.liner) at = i;
          });
          if (at < 0) b.grades.push(g);
          else b.grades.splice(at + 1, 0, g);
        });
        onClose();
      }}
    >
      <DialogHeader>
        <DialogTitle>Add grade to {book.name}</DialogTitle>
        <DialogDescription>
          Prices start empty (price on request): type them in the grid or paste a grid afterwards.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Grade">
          {(id) => (
            <select
              id={id}
              className={selectClass}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {gradeLabel(k)}
                </option>
              ))}
              <option value="_custom">Other grade…</option>
            </select>
          )}
        </Field>
        {key === "_custom" && (
          <Field label="Grade code">
            {(id) => (
              <Input
                id={id}
                value={custom}
                placeholder="ECT38 or 250#"
                onChange={(e) => setCustom(e.target.value)}
              />
            )}
          </Field>
        )}
        <Field label="Name as on the price list">
          {(id) => (
            <Input
              id={id}
              value={label}
              placeholder={gradeLabel(realKey)}
              onChange={(e) => setLabel(e.target.value)}
            />
          )}
        </Field>
        <Field label="Wall">
          {(id) => (
            <select
              id={id}
              className={selectClass}
              value={wall}
              onChange={(e) => setWall(e.target.value as "SW" | "DW")}
            >
              <option value="SW">Single wall</option>
              <option value="DW">Double wall</option>
            </select>
          )}
        </Field>
        {linerInGrades && (
          <Field label="Outside liner">
            {(id) => (
              <select
                id={id}
                className={selectClass}
                value={liner}
                onChange={(e) => setLiner(e.target.value as "kraft" | "white")}
              >
                <option value="kraft">Kraft</option>
                <option value="white">White</option>
              </select>
            )}
          </Field>
        )}
        <Field label="Flutes" hint="Comma list; blank = any.">
          {(id) => (
            <Input
              id={id}
              value={flutes}
              placeholder="B,C"
              onChange={(e) => setFlutes(e.target.value)}
            />
          )}
        </Field>
        <Field label="Paper combo">
          {(id) => (
            <Input
              id={id}
              value={combo}
              placeholder="35-26-35"
              onChange={(e) => setCombo(e.target.value)}
            />
          )}
        </Field>
        <Field label="Supplier code">
          {(id) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value)} />}
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!realKey}>
          Add grade
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A new book: code, name, currency, date; tiers copied from another book, or one tier. */
export function NewBookDialog({
  open,
  onOpenChange,
  books,
  today,
  saving,
  onCreate,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly books: ReadonlyArray<PriceBook>;
  readonly today: string;
  readonly saving: boolean;
  readonly onCreate: (book: DraftBook) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<"CAD" | "USD">("CAD");
  const [effectiveDate, setEffectiveDate] = useState(today);
  const [copyFrom, setCopyFrom] = useState("");
  const [notes, setNotes] = useState("");
  // Every opening starts a blank book (the last one's code would now be taken).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCode("");
      setName("");
      setCurrency("CAD");
      setEffectiveDate(today);
      setCopyFrom("");
      setNotes("");
    }
  }
  const taken = books.some((b) => b.code === code);
  const codeOk = /^[A-Z0-9]{1,10}$/.test(code) && !taken;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <KeepOpen while={saving} />
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!codeOk || !name.trim()) return;
            const src = books.find((b) => b.code === copyFrom);
            const body = emptyBody();
            if (src) body.tiers = src.body.tiers.map((t) => ({ ...t }));
            if (notes.trim()) body.notes = notes.trim();
            onCreate({
              code,
              name: name.trim(),
              supplierCode: null,
              currency,
              effectiveDate,
              active: true,
              body,
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>New price book</DialogTitle>
            <DialogDescription>
              One book per supplier list. Add grades and adders after it is created. It is in use at
              once: Auto (cheapest) takes its prices as soon as you save them. Deactivate it if they
              are only a trial.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
            <Field
              label="Code"
              hint={taken ? "A book already has this code." : "Capitals and digits."}
            >
              {(id) => (
                <Input
                  id={id}
                  value={code}
                  autoFocus
                  className="font-mono"
                  aria-invalid={code !== "" && !codeOk}
                  onChange={(e) =>
                    setCode(
                      e.target.value
                        .toUpperCase()
                        .replace(/[^A-Z0-9]/g, "")
                        .slice(0, 10),
                    )
                  }
                />
              )}
            </Field>
            <Field label="Supplier name">
              {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <Field label="Currency">
              {(id) => (
                <select
                  id={id}
                  className={selectClass}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as "CAD" | "USD")}
                >
                  <option value="CAD">CAD</option>
                  <option value="USD">USD</option>
                </select>
              )}
            </Field>
            <Field label="Prices effective">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Tiers">
            {(id) => (
              <select
                id={id}
                className={selectClass}
                value={copyFrom}
                onChange={(e) => setCopyFrom(e.target.value)}
              >
                <option value="">One tier for every order size</option>
                {books.map((b) => (
                  <option key={b.code} value={b.code}>
                    Copy {b.name}’s tiers ({b.body.tiers.map((t) => t.label).join(", ")})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Notes from the price list">
            {(id) => (
              <Textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!codeOk || !name.trim() || saving}>
              {saving ? "Creating…" : "Create book"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
