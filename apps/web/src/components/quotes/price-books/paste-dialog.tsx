import { type ComponentProps, useId, useMemo, useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useFreshOnOpen } from "./dialogs";
import { applyPaste, copyBody, type DraftBook, parseGrid, pasteChanges } from "./draft";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function PriceCell({ price }: { readonly price: number | null }) {
  return (
    <td className="text-right">
      {price === null ? (
        <span className="text-muted-foreground">on request</span>
      ) : (
        price.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      )}
    </td>
  );
}

function Problems({
  list,
  ...ul
}: { readonly list: ReadonlyArray<string> } & ComponentProps<"ul">) {
  return list.length === 0 ? null : (
    <ul {...ul}>
      {list.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

export function PasteDialog({
  open,
  onOpenChange,
  book,
  today,
  onApply,
  saving,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly book: DraftBook;
  readonly today: string;
  readonly onApply: (next: DraftBook, summary: string) => void;
  readonly saving: boolean;
}) {
  const ids = { text: useId(), date: useId(), add: useId() };
  const [text, setText] = useState("");
  const [effective, setEffective] = useState(today);
  const [addNew, setAddNew] = useState(true);
  useFreshOnOpen(open, () => {
    setText("");
    setEffective(today);
    setAddNew(true);
  });
  const grid = useMemo(() => parseGrid(text, book.name, book.body), [text, book]);
  const { changes, same, unmatched } = useMemo(() => pasteChanges(grid, book.body), [grid, book]);

  const apply = () => {
    const next: DraftBook = { ...book, body: copyBody(book.body) };
    const { changed, added } = applyPaste(grid, next.body, addNew);
    if (effective) {
      next.effectiveDate = effective;
      delete next.body.effectiveNote;
    }
    onApply(
      next,
      `Pasted new prices: ${count(changed, "price")} changed${added ? `, ${count(added, "grade")} added` : ""}`,
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setText("");
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHead title={<>Paste new prices — {book.name}</>}>
          In Excel, select the price block — grade names in the first column and one column per
          tier, in the same order as below — copy, and paste here. A header row is fine. Blank cells
          become “price on request”.
        </DialogHead>
        <p className="text-muted-foreground text-xs">
          {book.name} tiers: {book.body.tiers.map((t) => t.label).join(" · ")}
        </p>
        <div className="space-y-1">
          <label htmlFor={ids.text} className="text-sm font-medium">
            Paste from Excel
          </label>
          <Textarea
            id={ids.text}
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"ECT 32\t100.00\t95.00\t90.00\t…"}
            className="min-h-36 font-mono text-xs whitespace-pre"
          />
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <label htmlFor={ids.date} className="text-sm font-medium">
              New effective date
            </label>
            <Input
              id={ids.date}
              type="date"
              value={effective}
              onChange={(e) => setEffective(e.target.value)}
              className="w-44"
            />
          </div>
          <label htmlFor={ids.add} className="flex min-h-9 items-center gap-2 text-sm">
            <Checkbox
              id={ids.add}
              checked={addNew}
              onCheckedChange={(v) => setAddNew(v === true)}
            />
            Add unmatched rows as new grades
          </label>
        </div>
        {text.trim() !== "" && (
          <div className="space-y-2 text-sm">
            {grid.byPosition && (
              <p>
                No grade names in the paste — matched row by row to the {book.body.grades.length}{" "}
                grades in order.
              </p>
            )}
            <p>
              <b>{changes.length}</b> price{changes.length === 1 ? "" : "s"} change · {same}{" "}
              unchanged · {count(grid.rows.length, "row")} read
              {unmatched > 0 && (
                <>
                  {" "}
                  · <b>{unmatched}</b> not matched
                </>
              )}
            </p>
            <Problems
              role="alert"
              list={grid.refused}
              className="text-critical-ink list-disc pl-5 text-xs"
            />
            <Problems list={grid.problems} className="text-warning-ink list-disc pl-5 text-xs" />
            <div className="max-h-[40vh] overflow-auto rounded-md border">
              <table data-many-lines="" className={cn("w-full text-sm", condensedTable)}>
                <thead className="bg-muted/60 text-muted-foreground sticky top-0 text-xs">
                  <tr className="[&>th]:px-2 [&>th]:py-1.5 [&>th]:font-medium">
                    <th className="text-left">Grade</th>
                    <th className="text-left">Tier</th>
                    <th className="text-right">Old</th>
                    <th className="text-right">New</th>
                    <th className="text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="[&_td]:px-2 [&_td]:py-1">
                  {grid.rows
                    .filter((r) => r.gi < 0)
                    .map((r, i) => (
                      <tr key={`u${i}`} className="border-t">
                        <td>
                          <b>{r.label || "(no name)"}</b> {r.extra}
                        </td>
                        <td colSpan={4} className="text-muted-foreground">
                          {r.gradeLike
                            ? addNew
                              ? "New grade — will be added"
                              : "New grade — not added (box unticked)"
                            : "Not a grade — ignored"}{" "}
                          ({r.prices.filter((v) => v != null).length} numbers)
                        </td>
                      </tr>
                    ))}
                  {changes.map((c, i) => (
                    <tr
                      key={i}
                      className={cn(
                        "border-t tabular-nums",
                        c.pct != null && Math.abs(c.pct) >= 15 && "font-semibold",
                      )}
                    >
                      <td>
                        {c.grade}
                        {c.wall === "DW" && (
                          <span className="text-muted-foreground text-xs"> DW</span>
                        )}
                      </td>
                      <td>{c.tier}</td>
                      <PriceCell price={c.from} />
                      <PriceCell price={c.to} />
                      <td
                        className={cn(
                          "text-right",
                          c.pct != null && (c.pct > 0 ? "text-critical-ink" : "text-success-ink"),
                        )}
                      >
                        {c.pct == null
                          ? "—"
                          : `${c.pct > 0 ? "+" : ""}${c.pct.toFixed(Math.abs(c.pct) < 1 ? 2 : 1)}%`}
                      </td>
                    </tr>
                  ))}
                  {changes.length === 0 && unmatched === 0 && (
                    <tr>
                      <td colSpan={5} className="text-muted-foreground py-3 text-center">
                        No price changes.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <DialogButtons
          quiet
          onCancel={() => onOpenChange(false)}
          save={saving ? "Saving…" : "Apply and save"}
          disabled={!grid.rows.length || grid.refused.length > 0 || saving}
          onSave={apply}
        />
      </DialogContent>
    </Dialog>
  );
}
