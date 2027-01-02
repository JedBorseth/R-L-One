import { useAtomValue } from "@effect/atom-react";
import type { CustomerSummary } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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
import { useSettled } from "@/hooks/use-settled";
import { cn } from "@/lib/utils";
import { customerListAtom, customerSearchAtom } from "@/rpc/customers";

const noCustomersAtom = Atom.make(AsyncResult.success<ReadonlyArray<CustomerSummary>>([]));

/**
 * A searchable customer chooser over the account list. With `allowNone` (the default) it
 * offers "No customer yet"; without it a customer must be picked. `customersOnly` leaves
 * prospects out (for invoicing). `buyersOnly` leaves the house account out: it holds stock
 * items and never orders or is invoiced.
 */
export function CustomerPicker({
  value,
  onChange,
  fallbackName,
  disabled,
  id,
  className,
  allowNone = true,
  placeholder = "No customer yet",
  invalid,
  customersOnly = false,
  buyersOnly = false,
  noneLabel = "No customer yet",
  onClosed,
}: {
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
  readonly fallbackName?: string | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly allowNone?: boolean | undefined;
  readonly placeholder?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly customersOnly?: boolean | undefined;
  readonly buyersOnly?: boolean | undefined;
  /** The label of the empty choice, when `allowNone`. */
  readonly noneLabel?: string | undefined;
  /** As the list closes: prevent the event to put the cursor somewhere other than the button. */
  readonly onClosed?: ((event: Event) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const result = useAtomValue(customerListAtom);
  const listed = AsyncResult.isSuccess(result) ? result.value : [];
  // The list is one page long: past it, what is typed is also looked up on the server.
  const settled = useSettled(search.trim());
  const found = useAtomValue(
    open && listed.length >= 500 && settled ? customerSearchAtom(settled) : noCustomersAtom,
  );
  const all = AsyncResult.isSuccess(found)
    ? [...listed, ...found.value.filter((c) => !listed.some((l) => l.code === c.code))]
    : listed;
  const rows = all.filter(
    (c) =>
      (!customersOnly || (c.accountType === "customer" && !c.inactive)) &&
      (!buyersOnly || !c.houseAccount),
  );
  const selected = rows.find((c) => c.code === value);
  const name = selected?.name ?? fallbackName ?? null;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Each opening starts on the whole list, so the empty choice is there to pick.
        if (next) setSearch("");
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn("h-9 w-full justify-between px-3 font-normal", className)}
        >
          {value ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">{name ?? value}</span>
              <span className="text-muted-foreground font-mono text-[11.5px]">{value}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-72 p-0"
        align="start"
        {...(onClosed ? { onCloseAutoFocus: onClosed } : {})}
      >
        <Command
          picked={selected && `${selected.code} ${selected.name}`}
          loading={AsyncResult.isWaiting(result)}
        >
          <CommandInput
            placeholder="Search customer name or code…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>
              {AsyncResult.isInitial(result) ? "Loading customers…" : "No customers match."}
            </CommandEmpty>
            <CommandGroup>
              {allowNone && (
                <CommandItem
                  value={`__none ${noneLabel}`}
                  onSelect={() => {
                    if (value !== null) onChange(null);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", value === null ? "opacity-100" : "opacity-0")}
                  />
                  <span className="text-muted-foreground">{noneLabel}</span>
                </CommandItem>
              )}
              {rows.map((c) => (
                <CommandItem
                  key={c.code}
                  value={`${c.code} ${c.name}`}
                  onSelect={() => {
                    if (c.code !== value) onChange(c.code);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", c.code === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{c.name}</span>
                  <span className="text-muted-foreground ml-auto font-mono text-[11.5px]">
                    {c.code}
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
