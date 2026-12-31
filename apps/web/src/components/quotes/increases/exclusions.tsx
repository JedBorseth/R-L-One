import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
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
import { useHighlightedRow } from "@/hooks/use-highlighted-row";
import { useSettled } from "@/hooks/use-settled";
import { cn } from "@/lib/utils";
import { materialsAtom } from "@/rpc/estimating";
import { itemsToExcludeQuery } from "@/rpc/price-increases";

const LIMIT = 50;

/**
 * What a customer increase leaves alone (docs/quoting.md, "Price increases"): single items, and
 * every item made from a board grade.
 */
export function Exclusions({
  items,
  grades,
  onItems,
  onGrades,
  readOnly,
}: {
  readonly items: ReadonlyArray<string>;
  readonly grades: ReadonlyArray<string>;
  readonly onItems: (items: ReadonlyArray<string>) => void;
  readonly onGrades: (grades: ReadonlyArray<string>) => void;
  readonly readOnly: boolean;
}) {
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Excluded label="Items left out" values={items} onChange={onItems} readOnly={readOnly}>
        {(toggle) => <ItemOptions chosen={items} onToggle={toggle} />}
      </Excluded>
      <Excluded label="Materials left out" values={grades} onChange={onGrades} readOnly={readOnly}>
        {(toggle) => <GradeOptions chosen={grades} onToggle={toggle} />}
      </Excluded>
    </div>
  );
}

function Excluded({
  label,
  values,
  onChange,
  readOnly,
  children,
}: {
  readonly label: string;
  readonly values: ReadonlyArray<string>;
  readonly onChange: (values: ReadonlyArray<string>) => void;
  readonly readOnly: boolean;
  readonly children: (toggle: (value: string) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (value: string) =>
    onChange(values.includes(value) ? values.filter((v) => v !== value) : [...values, value]);
  return (
    <fieldset className="min-w-0">
      <legend className="text-muted-foreground mb-1.5 text-xs font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {values.length === 0 && <span className="text-muted-foreground text-sm">None</span>}
        {values.map((value) => (
          <span
            key={value}
            className="bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm"
          >
            {value}
            {!readOnly && (
              <button
                type="button"
                aria-label={`Raise ${value} again`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => toggle(value)}
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </span>
        ))}
        {!readOnly && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button type="button" size="sm" variant="outline" aria-label={`Add to ${label}`}>
                <PlusIcon />
                Leave out
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-0" align="start">
              {open && children(toggle)}
            </PopoverContent>
          </Popover>
        )}
      </div>
    </fieldset>
  );
}

interface OptionsProps {
  readonly chosen: ReadonlyArray<string>;
  readonly onToggle: (value: string) => void;
}

function ItemOptions({ chosen, onToggle }: OptionsProps) {
  const [search, setSearch] = useState("");
  const settled = useSettled(search.trim());
  const result = useAtomValue(itemsToExcludeQuery(settled, LIMIT));
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  const [highlighted, setHighlighted] = useState("");
  useHighlightedRow(
    setHighlighted,
    settled,
    rows.map((s) => s.specNo),
  );
  return (
    <Command shouldFilter={false} value={highlighted} onValueChange={setHighlighted}>
      <CommandInput
        placeholder="Item number, reference or description…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        <CommandEmpty>
          {AsyncResult.isSuccess(result)
            ? "No items match."
            : AsyncResult.isFailure(result)
              ? "Couldn't list the items."
              : "Loading items…"}
        </CommandEmpty>
        <CommandGroup>
          {rows.map((s) => (
            <Option
              key={s.specNo}
              value={s.specNo}
              chosen={chosen.includes(s.specNo)}
              onToggle={onToggle}
              detail={`${s.customerName} · ${s.description}`}
            />
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

function GradeOptions({ chosen, onToggle }: OptionsProps) {
  const result = useAtomValue(materialsAtom({ includeInactive: true }));
  // One grade can be on file in several flutes; leaving it out leaves them all out.
  const grades = AsyncResult.isSuccess(result)
    ? [...new Set(result.value.map((m) => m.grade))].sort()
    : [];
  return (
    <Command>
      <CommandInput placeholder="Search board grades…" />
      <CommandList>
        <CommandEmpty>
          {AsyncResult.isInitial(result) ? "Loading grades…" : "No grades match."}
        </CommandEmpty>
        <CommandGroup>
          {grades.map((grade) => (
            <Option key={grade} value={grade} chosen={chosen.includes(grade)} onToggle={onToggle} />
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

function Option({
  value,
  chosen,
  detail,
  onToggle,
}: {
  readonly value: string;
  readonly chosen: boolean;
  readonly detail?: string;
  readonly onToggle: (value: string) => void;
}) {
  return (
    <CommandItem value={value} onSelect={() => onToggle(value)}>
      <CheckIcon className={cn("size-4 shrink-0", chosen ? "opacity-100" : "opacity-0")} />
      <span className="shrink-0 font-medium">{value}</span>
      {detail && <span className="text-muted-foreground truncate text-xs">{detail}</span>}
    </CommandItem>
  );
}
