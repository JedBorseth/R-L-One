import { useAtomValue } from "@effect/atom-react";
import type { Supplier } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
import { cn } from "@/lib/utils";
import { suppliersAtom } from "@/rpc/suppliers";

/**
 * Picks one supplier still bought from, by typing part of the name or code. With `anyLabel`, the
 * first choice is "any supplier" and picking it gives "".
 */
export function SupplierSelect({
  id,
  value,
  onChange,
  anyLabel,
  placeholder = "Choose a supplier",
  label,
}: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (code: string) => void;
  readonly anyLabel?: string;
  readonly placeholder?: string;
  /** Accessible name when no visible label points at `id`. */
  readonly label?: string;
}) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(suppliersAtom);
  const suppliers = AsyncResult.getOrElse(result, () => [] as ReadonlyArray<Supplier>).filter(
    (s) => !s.inactive || s.code === value,
  );
  const picked = suppliers.find((s) => s.code === value);
  const pick = (code: string) => {
    onChange(code);
    setOpen(false);
  };
  const tick = (on: boolean) => (
    <CheckIcon className={cn("size-4", on ? "opacity-100" : "opacity-0")} />
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          className="h-(--control-h) w-full justify-between px-3 font-normal"
        >
          <span className={cn("truncate", value === "" && !anyLabel && "text-muted-foreground")}>
            {value === ""
              ? (anyLabel ?? placeholder)
              : picked
                ? `${picked.name} (${picked.code})`
                : value}
          </span>
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search supplier name or code…" />
          <CommandList>
            <CommandEmpty>
              {AsyncResult.isInitial(result) ? "Loading suppliers…" : "No suppliers match."}
            </CommandEmpty>
            <CommandGroup>
              {anyLabel && (
                <CommandItem value={`__any ${anyLabel}`} onSelect={() => pick("")}>
                  {tick(value === "")}
                  {anyLabel}
                </CommandItem>
              )}
              {suppliers.map((s) => (
                <CommandItem
                  key={s.code}
                  value={`${s.name} ${s.code}`}
                  onSelect={() => pick(s.code)}
                >
                  {tick(value === s.code)}
                  <span className="truncate">
                    {s.name} ({s.code})
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
