import { useAtomValue } from "@effect/atom-react";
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
import { SupplierChoice, supplierSearchText } from "./supplier-select";

/**
 * A searchable supplier chooser, by name or code, over every supplier. Inactive ones are offered
 * too, marked: their last invoices still come in. With `noneLabel` it offers no supplier first.
 */
export function SupplierPicker({
  value,
  onChange,
  id,
  noneLabel,
  placeholder = "Choose a supplier",
  className,
}: {
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
  readonly id?: string | undefined;
  readonly noneLabel?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(suppliersAtom);
  const suppliers = AsyncResult.isSuccess(result) ? result.value : [];
  const picked = suppliers.find((s) => s.code === value);
  const name = picked?.name;
  const pick = (code: string | null) => {
    if (code !== value) onChange(code);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("h-(--control-h) w-full justify-between px-3 font-normal", className)}
        >
          {value ? (
            <span className="flex min-w-0 items-baseline gap-2">
              {name && <span className="truncate">{name}</span>}
              <span className="text-muted-foreground font-mono text-[11.5px]">{value}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{noneLabel ?? placeholder}</span>
          )}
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
              {noneLabel && (
                <CommandItem value={`__none ${noneLabel}`} onSelect={() => pick(null)}>
                  <CheckIcon
                    className={cn("size-4", value === null ? "opacity-100" : "opacity-0")}
                  />
                  {noneLabel}
                </CommandItem>
              )}
              {suppliers.map((s) => (
                <CommandItem
                  key={s.code}
                  value={supplierSearchText(s)}
                  onSelect={() => pick(s.code)}
                >
                  <CheckIcon
                    className={cn("size-4", value === s.code ? "opacity-100" : "opacity-0")}
                  />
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
