import type {
  BoardSpec,
  ConversionBoard,
  ConversionBoardChoice,
  QuoteConversionPreview,
  Style,
} from "@rl-one/domain";
import { boardMoneyIn, ectOfGradeKey, inchesText } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Labelled } from "@/components/field-box";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import { Callout, Hint, inkLink } from "./parts";
import { useQuotingContext } from "./use-quoting";

const AddBoardDialog = openedLater(() =>
  import("./add-board-dialog").then((m) => m.AddBoardDialog),
);

/** Picking an item's board and style from its quote: converting it, and rebuilding an item. */

/** A board choice as one string, for the picker: "supplier:12" or "stock:7". */
export const boardKey = (b: { readonly kind: string; readonly id: number }) => `${b.kind}:${b.id}`;

/** A picked board as the server takes it. */
export const choiceOf = (b: ConversionBoard | null): ConversionBoardChoice | null =>
  b === null
    ? null
    : b.kind === "supplier"
      ? { supplierMaterialId: b.id }
      : { stockBoardPartId: b.id };

export const boardText = (b: ConversionBoard) =>
  b.kind === "stock"
    ? `${b.grade} · stock ${
        b.sheetW !== null && b.sheetL !== null
          ? `sheet ${inchesText(b.sheetW)} × ${inchesText(b.sheetL)} in`
          : (b.partNo ?? "sheet")
      }`
    : `${b.grade} · ${b.supplierName ?? b.supplierCode ?? ""}`;

/** A stock sheet's size as staff type it: "48 x 96" or "48x96". */
const sizeKeywords = (b: ConversionBoard): string[] => {
  if (b.sheetW === null || b.sheetL === null) return [];
  const [width, length] = [inchesText(b.sheetW), inchesText(b.sheetL)];
  return [`${width} x ${length}`, `${width}x${length}`];
};

/** Why a job cut from a roll has no roll grade to pick yet, and what that costs it. */
export function RollGradeNote({
  roll,
}: {
  readonly roll: NonNullable<QuoteConversionPreview["rollGrade"]>;
}) {
  if (roll.adds) {
    return (
      <Hint>
        Roll grade {roll.code} is not on the board list yet: converting adds it there, bought from{" "}
        {roll.supplierCode}, so the job counts in roll demand.
      </Hint>
    );
  }
  return (
    <Callout role="alert">
      {roll.code === null
        ? `No roll grade matches ${roll.quoted}`
        : `Roll grade ${roll.code} has no active supplier`}
      , and the board list has no board of that name, so nobody is asked to buy it: the job sheet
      only names it. Set it up on{" "}
      <Link to="/setup/roll-grades" className={inkLink}>
        Setup › Roll grades
      </Link>{" "}
      and convert again, or pick a board.
    </Callout>
  );
}

/**
 * The quote's board has no grade on the board list, so the job has nothing to buy: a board
 * typed on the quote, or a price-book board nobody has entered. Staff who may change the list
 * add it from here, filled in from the quote; anyone can pick a board that is on it.
 */
function MissingBoard({
  board,
  named,
  onAdded,
}: {
  readonly board: BoardSpec;
  /** What the quote calls the board, for whoever is asked to add it. */
  readonly named: string | null;
  readonly onAdded: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const canAdd = useAccess().canCall("addBoard");
  const ctx = useQuotingContext();
  const custom = board.custom;
  // The list is entered by ECT here; other grades are added under Setup › Board grades.
  const byEct = ectOfGradeKey(board.grade) !== null;
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      {custom && (
        <span>
          {custom.stockPartNo
            ? `The quote took it from stock sheet ${custom.stockPartNo}`
            : `It was typed on the quote: ${custom.supplierName || "no supplier"}`}{" "}
          at {boardMoneyIn(custom.perMSF, custom.currency, ctx.settings.fxUSDCAD)}/MSF.
        </span>
      )}
      {canAdd && byEct ? (
        <>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Add it to the board list
          </Button>
          <AddBoardDialog
            open={open}
            onOpenChange={setOpen}
            board={board}
            ctx={ctx}
            listOnly={(added) =>
              onAdded(boardKey({ kind: "supplier", id: added.supplierMaterialId }))
            }
          />
        </>
      ) : (
        <span>
          {canAdd ? (
            "Or add it under Setup › Board grades first."
          ) : (
            <>
              To keep the quoted board, ask someone with the {whoCan("rates.edit")} role to{" "}
              {byEct
                ? 'open this quote, press Convert, then "Add it to the board list"'
                : "add it under Setup › Board grades"}
              {named === null ? "" : `: ${named}`}
              {custom?.supplierName ? ` from ${custom.supplierName}` : ""}. Then convert it here.
              Until then, mark the quote Won: it waits under To convert.
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** A row of a list to search: what it says, and what typing looks through (its value, and keywords). */
interface Row<K> {
  /** What picking it gives; null for the one that picks nothing. */
  readonly key: K | null;
  readonly text: string;
  readonly value: string;
  readonly keywords?: Array<string>;
}

/** A button that opens a list to search, in groups, some with a heading. */
function PickFrom<K>({
  id,
  invalid = false,
  picked,
  selected,
  empty,
  placeholder,
  none,
  groups,
  onPick,
}: {
  readonly id: string;
  readonly invalid?: boolean;
  readonly picked: K | null;
  /** The row the button shows, which can be one nobody has picked yet; else `empty`. */
  readonly selected: Row<K> | undefined;
  readonly empty: ReactNode;
  readonly placeholder: string;
  /** What is said when nothing matches what is typed. */
  readonly none: string;
  readonly groups: ReadonlyArray<readonly [heading: string, rows: ReadonlyArray<Row<K>>]>;
  readonly onPick: (key: K | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className="h-9 w-full min-w-0 justify-between px-3 font-normal"
        >
          {selected ? <span className="truncate">{selected.text}</span> : empty}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command picked={picked === null ? undefined : selected?.value}>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>{none}</CommandEmpty>
            {groups.map(([heading, rows]) =>
              rows.length === 0 ? null : (
                <CommandGroup key={heading} heading={heading || undefined}>
                  {rows.map(({ key, text, ...row }) => (
                    <CommandItem
                      key={row.value}
                      {...row}
                      onSelect={() => {
                        if (key === null || key !== picked) onPick(key);
                        setOpen(false);
                      }}
                    >
                      <CheckIcon
                        className={cn("size-4", key === picked ? "opacity-100" : "opacity-0")}
                      />
                      <span className={key === null ? "text-muted-foreground" : "truncate"}>
                        {text}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ),
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const boardRow = (b: ConversionBoard): Row<string> => ({
  key: boardKey(b),
  text: boardText(b),
  value: `${boardKey(b)} ${boardText(b)} ${b.partNo ?? ""}`,
  keywords: sizeKeywords(b),
});

/** A board to pick, and what is different about it from the one quoted. */
export function BoardField({
  label,
  className,
  difference,
  quoted,
  note,
  children,
  id,
  boards,
  isMatch,
  required,
  value,
  invalid,
  empty = required ? "Pick the board" : "No board",
  onChange,
}: {
  readonly id: string;
  readonly label: ReactNode;
  readonly className?: string;
  readonly difference: string | null;
  /** The board quoted, to add to the board list while none is picked. */
  readonly quoted?: { readonly board: BoardSpec | null; readonly boardLabel: string | null };
  /** What else there is to say of the one picked. */
  readonly note?: ReactNode;
  /** The line under the box. */
  readonly children?: ReactNode;
  readonly boards: ReadonlyArray<ConversionBoard>;
  /** Those of the quoted board: listed first. */
  readonly isMatch: (b: ConversionBoard) => boolean;
  readonly required: boolean;
  readonly value: string | null;
  readonly invalid: boolean;
  /** What to show when nothing is picked; "No board" (or "Pick the board") otherwise. */
  readonly empty?: string | undefined;
  readonly onChange: (value: string | null) => void;
}) {
  const selected = boards.find((b) => boardKey(b) === value);
  return (
    <Labelled tight id={id} label={label} className={className}>
      <PickFrom
        id={id}
        invalid={invalid}
        picked={value}
        selected={selected && boardRow(selected)}
        empty={<span className="text-muted-foreground">{empty}</span>}
        placeholder="Search grade, supplier or part…"
        none="No boards match."
        groups={[
          ["", required ? [] : [{ key: null, text: "No board", value: "__none no board" }]],
          ["Matches the quote", boards.filter(isMatch).map(boardRow)],
          ["Other boards", boards.filter((b) => !isMatch(b)).map(boardRow)],
        ]}
        onPick={onChange}
      />
      {children}
      {difference !== null && (
        <p role="note" aria-label="Not the board priced" className="text-warning-ink text-sm">
          {difference}
        </p>
      )}
      {note}
      {invalid && quoted?.board && (
        <MissingBoard board={quoted.board} named={quoted.boardLabel} onAdded={onChange} />
      )}
    </Labelled>
  );
}

/** The RL One style, searchable; the quote's own style words as a hint. */
export function StylePicker({
  id,
  styles,
  value,
  quoted,
  quoteStyle,
  onChange,
}: {
  readonly id: string;
  readonly styles: ReadonlyArray<Style>;
  readonly value: number | null;
  /** The quote's own style, while nobody has picked another. */
  readonly quoted: QuoteConversionPreview["suggestedStyle"];
  readonly quoteStyle: string;
  readonly onChange: (value: number | null) => void;
}) {
  const row = (st: NonNullable<typeof quoted>): Row<number> => {
    const text = `${st.styleNo} · ${st.fluteCode} · ${st.description}`;
    return { key: st.id, text, value: `${st.id} ${text}` };
  };
  const selected = styles.find((st) => st.id === value) ?? quoted;
  return (
    <PickFrom
      id={id}
      picked={value}
      selected={selected ? row(selected) : undefined}
      empty={
        <span className="text-muted-foreground truncate">
          {quoteStyle ? `None (quoted as ${quoteStyle})` : "None"}
        </span>
      }
      placeholder="Search style number or name…"
      none="No styles match."
      groups={[["", [{ key: null, text: "None", value: "__none no style" }, ...styles.map(row)]]]}
      onPick={onChange}
    />
  );
}
