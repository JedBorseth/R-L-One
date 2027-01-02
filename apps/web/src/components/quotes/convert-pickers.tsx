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
import { useState } from "react";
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
import { bestFirst } from "@/lib/best-match";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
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

/** Why a job cut from a roll has no roll grade to pick yet, and what that costs it. */
export function RollGradeNote({
  roll,
}: {
  readonly roll: NonNullable<QuoteConversionPreview["rollGrade"]>;
}) {
  if (roll.adds) {
    return (
      <p className="text-muted-foreground text-xs">
        Roll grade {roll.code} is not on the board list yet: converting adds it there, bought from{" "}
        {roll.supplierCode}, so the job counts in roll demand.
      </p>
    );
  }
  return (
    <p role="alert" className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
      {roll.code === null
        ? `No roll grade matches ${roll.quoted}`
        : `Roll grade ${roll.code} has no active supplier`}
      , and the board list has no board of that name, so nobody is asked to buy it: the job sheet
      only names it. Set it up on{" "}
      <Link to="/setup/roll-grades" className="font-medium underline underline-offset-4">
        Setup › Roll grades
      </Link>{" "}
      and convert again, or pick a board.
    </p>
  );
}

/** What is different about the board picked from the one the quote priced; nothing when null. */
export function BoardDifference({ text }: { readonly text: string | null }) {
  return text === null ? null : (
    <p role="note" aria-label="Not the board priced" className="text-warning-ink text-sm">
      {text}
    </p>
  );
}

/**
 * The quote's board has no grade on the board list, so the job has nothing to buy: a board
 * typed on the quote, or a price-book board nobody has entered. Staff who may change the list
 * add it from here, filled in from the quote; anyone can pick a board that is on it.
 */
export function MissingBoard({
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

/** What typing in the list of boards looks through. */
const searchTexts = (b: ConversionBoard) => [
  b.grade,
  b.kind === "stock" ? "stock sheet" : b.supplierName,
  b.supplierCode,
  b.partNo,
  b.sheetW === null || b.sheetL === null
    ? null
    : `${inchesText(b.sheetW)} x ${inchesText(b.sheetL)}`,
];

/** Every active board, searchable: those matching the quoted board first until something is typed. */
export function BoardPicker({
  id,
  boards,
  isMatch,
  required,
  value,
  invalid,
  empty,
  onChange,
}: {
  readonly id: string;
  readonly boards: ReadonlyArray<ConversionBoard>;
  readonly isMatch: (b: ConversionBoard) => boolean;
  readonly required: boolean;
  readonly value: string | null;
  readonly invalid: boolean;
  /** What to show when nothing is picked; "No board" (or "Pick the board") otherwise. */
  readonly empty?: string;
  readonly onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = boards.find((b) => boardKey(b) === value) ?? null;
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
          {selected ? (
            <span className="truncate">{boardText(selected)}</span>
          ) : (
            <span className="text-muted-foreground">
              {empty ?? (required ? "Pick the board" : "No board")}
            </span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <BoardList
          boards={boards}
          isMatch={isMatch}
          required={required}
          value={selected ? value : null}
          onPick={(key) => {
            if (key === null || key !== value) onChange(key);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The open list. What is typed in it goes when it closes. */
function BoardList({
  boards,
  isMatch,
  required,
  value,
  onPick,
}: {
  readonly boards: ReadonlyArray<ConversionBoard>;
  readonly isMatch: (b: ConversionBoard) => boolean;
  readonly required: boolean;
  readonly value: string | null;
  readonly onPick: (value: string | null) => void;
}) {
  const [search, setSearch] = useState("");
  const matching = boards.filter(isMatch);
  const others = boards.filter((b) => !isMatch(b));
  const item = (b: ConversionBoard) => (
    <CommandItem key={boardKey(b)} value={boardKey(b)} onSelect={() => onPick(boardKey(b))}>
      <CheckIcon className={cn("size-4", boardKey(b) === value ? "opacity-100" : "opacity-0")} />
      <span className="truncate">{boardText(b)}</span>
    </CommandItem>
  );
  return (
    <Command shouldFilter={false} picked={value ?? undefined}>
      <CommandInput
        placeholder="Search grade, supplier or part…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        <CommandEmpty>No boards match.</CommandEmpty>
        {search.trim() !== "" ? (
          <CommandGroup>
            {bestFirst([...matching, ...others], search, searchTexts).map(item)}
          </CommandGroup>
        ) : (
          <>
            {!required && (
              <CommandGroup>
                <CommandItem value="none" onSelect={() => onPick(null)}>
                  <CheckIcon
                    className={cn("size-4", value === null ? "opacity-100" : "opacity-0")}
                  />
                  <span className="text-muted-foreground">No board</span>
                </CommandItem>
              </CommandGroup>
            )}
            {matching.length > 0 && (
              <CommandGroup heading="Matches the quote">{matching.map(item)}</CommandGroup>
            )}
            {others.length > 0 && (
              <CommandGroup heading="Other boards">{others.map(item)}</CommandGroup>
            )}
          </>
        )}
      </CommandList>
    </Command>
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
  const [open, setOpen] = useState(false);
  const selected = styles.find((st) => st.id === value) ?? quoted;
  const text = (st: Pick<Style, "styleNo" | "fluteCode" | "description">) =>
    `${st.styleNo} · ${st.fluteCode} · ${st.description}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full min-w-0 justify-between px-3 font-normal"
        >
          {selected ? (
            <span className="truncate">{text(selected)}</span>
          ) : (
            <span className="text-muted-foreground truncate">
              {quoteStyle ? `None (quoted as ${quoteStyle})` : "None"}
            </span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command picked={selected && value !== null ? `${value} ${text(selected)}` : undefined}>
          <CommandInput placeholder="Search style number or name…" />
          <CommandList>
            <CommandEmpty>No styles match.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__none no style"
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                <CheckIcon className={cn("size-4", value === null ? "opacity-100" : "opacity-0")} />
                <span className="text-muted-foreground">None</span>
              </CommandItem>
              {styles.map((st) => (
                <CommandItem
                  key={st.id}
                  value={`${st.id} ${text(st)}`}
                  onSelect={() => {
                    if (st.id !== value) onChange(st.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", st.id === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{text(st)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
