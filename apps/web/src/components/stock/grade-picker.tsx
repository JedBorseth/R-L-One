import { useAtomValue } from "@effect/atom-react";
import { materialOptionLabel } from "@rl-one/domain";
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
import { stockMaterialsAtom } from "@/rpc/stock";

/** A searchable chooser of the board grades: there are too many to scroll through. */
export function GradePicker({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  /** The material's id as text; "" for none chosen. */
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  const chosen = materials.find((m) => String(m.id) === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between px-3 font-normal"
        >
          {chosen ? (
            <span className="truncate">{materialOptionLabel(chosen)}</span>
          ) : (
            <span className="text-muted-foreground">Choose the grade</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command picked={chosen && `${materialOptionLabel(chosen)} ${chosen.id}`}>
          <CommandInput placeholder="Search grade, e.g. 32 C…" />
          <CommandList>
            <CommandEmpty>No grade matches.</CommandEmpty>
            <CommandGroup>
              {materials.map((m) => (
                <CommandItem
                  key={m.id}
                  value={`${materialOptionLabel(m)} ${m.id}`}
                  onSelect={() => {
                    if (String(m.id) !== value) onChange(String(m.id));
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", String(m.id) === value ? "opacity-100" : "opacity-0")}
                  />
                  {materialOptionLabel(m)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
