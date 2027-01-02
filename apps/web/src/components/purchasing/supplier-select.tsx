import { useAtomValue } from "@effect/atom-react";
import { HOME_CURRENCY, type Supplier } from "@rl-one/domain";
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
 * What tells two suppliers with much the same name apart: where they are, the currency they sell
 * in when it is not ours, and that one is no longer bought from.
 */
export const supplierDetail = (s: Supplier) =>
  [
    [s.city, s.region].filter((part) => part.trim() !== "").join(", "),
    s.currencyCode === HOME_CURRENCY ? "" : s.currencyCode,
    s.inactive ? "Inactive" : "",
  ]
    .filter((part) => part !== "")
    .join(" · ");

/** What typing in a supplier list looks through. */
export const supplierSearchText = (s: Supplier) =>
  [s.name, s.code, s.city, s.region].filter((part) => part.trim() !== "").join(" ");

/** A supplier in a list to pick from: its name and code, then what tells it apart. */
export function SupplierChoice({ supplier }: { readonly supplier: Supplier }) {
  const detail = supplierDetail(supplier);
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate">
        {supplier.name} ({supplier.code})
      </span>
      {detail !== "" && (
        <span className="text-muted-foreground block truncate text-xs">{detail}</span>
      )}
    </span>
  );
}

/**
 * Picks one supplier still bought from, by typing part of the name or code. With `anyLabel`, the
 * first choice is "any supplier" and picking it gives "". `first` puts some suppliers before the rest;
 * `without` leaves some out. `adds` is for one that adds what is picked to a list and is empty again.
 */
export function SupplierSelect({
  id,
  value,
  onChange,
  anyLabel,
  adds = false,
  placeholder = "Choose a supplier",
  label,
  first,
  without,
  className,
}: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (code: string) => void;
  readonly anyLabel?: string;
  readonly adds?: boolean;
  readonly placeholder?: string;
  /** Accessible name when no visible label points at `id`. */
  readonly label?: string;
  readonly first?: (supplier: Supplier) => boolean;
  readonly without?: ReadonlyArray<string>;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(suppliersAtom);
  const suppliers = AsyncResult.getOrElse(result, () => [] as ReadonlyArray<Supplier>)
    .filter((s) => s.code === value || !(s.inactive || without?.includes(s.code)))
    .toSorted(
      (a, b) =>
        Number(first?.(b) ?? false) - Number(first?.(a) ?? false) || a.name.localeCompare(b.name),
    );
  const picked = suppliers.find((s) => s.code === value);
  const pick = (code: string) => {
    if (code !== value) onChange(code);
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
          data-optional={anyLabel === undefined ? undefined : ""}
          data-adds={adds ? "" : undefined}
          className={cn("h-(--control-h) w-full justify-between px-3 font-normal", className)}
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
        <Command
          picked={picked && supplierSearchText(picked)}
          loading={AsyncResult.isWaiting(result)}
        >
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
                  value={supplierSearchText(s)}
                  onSelect={() => pick(s.code)}
                >
                  {tick(value === s.code)}
                  <SupplierChoice supplier={s} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
