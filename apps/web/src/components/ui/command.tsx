import { Command as CommandPrimitive, useCommandState } from "cmdk";
import { SearchIcon } from "lucide-react";
import { type ComponentProps, useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

/**
 * `picked` is the value of the row picked now: the list opens on it, so pressing Enter through the
 * form keeps the pick. With nothing picked it opens on the first row, which in a list that can stay
 * empty is the one that says so.
 *
 * `loading` says rows are still coming: until they have, Enter picks nothing for what is typed, as the
 * row it was typed for may not be there yet and another one highlighted.
 */
export function Command({
  className,
  picked,
  loading = false,
  ...props
}: ComponentProps<typeof CommandPrimitive> & {
  picked?: string | undefined;
  loading?: boolean | undefined;
}) {
  return (
    <CommandPrimitive
      data-slot="command"
      {...(picked === undefined ? {} : { defaultValue: picked.trim() })}
      onKeyDown={(event) => {
        const { target } = event;
        const typed = target instanceof HTMLInputElement && target.value.trim() !== "";
        if (loading && typed && event.key === "Enter") event.preventDefault();
      }}
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CommandDialog({
  title,
  description,
  children,
  className,
  shouldFilter,
  ...props
}: ComponentProps<typeof Dialog> & {
  title: string;
  description: string;
  className?: string;
  /** Pass false when the caller filters and orders the items itself. */
  shouldFilter: boolean;
}) {
  return (
    <Dialog {...props}>
      <DialogHeader className="sr-only">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogContent className={cn("overflow-hidden p-0", className)}>
        <Command
          label={title}
          shouldFilter={shouldFilter}
          className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5"
        >
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function CommandInput({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Input>) {
  const highlighted = useCommandState((state) => state.value);
  const inputRef = useRef<HTMLInputElement>(null);
  // cmdk 1.1.1 updates aria-activedescendant when the arrow keys move the highlight, but not
  // when it highlights the first row itself, so a screen reader never heard which row that is.
  useEffect(() => {
    const input = inputRef.current;
    const row = input?.closest("[cmdk-root]")?.querySelector('[cmdk-item][aria-selected="true"]');
    if (row) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
  }, [highlighted]);
  return (
    <div data-slot="command-input-wrapper" className="flex h-9 items-center gap-2 border-b px-3">
      <SearchIcon className="size-4 shrink-0 opacity-50" />
      <CommandPrimitive.Input
        ref={inputRef}
        data-slot="command-input"
        className={cn(
          "flex h-10 w-full rounded-md bg-transparent py-3 text-sm outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  );
}

export const CommandList = slotted(
  CommandPrimitive.List,
  "command-list",
  "max-h-[300px] scroll-py-1 overflow-x-hidden overflow-y-auto",
);

/** A `className` replaces its classes, it doesn't add to them. */
export const CommandEmpty = slotted(CommandPrimitive.Empty, "command-empty", undefined, {
  className: "py-6 text-center text-sm",
});

export const CommandGroup = slotted(
  CommandPrimitive.Group,
  "command-group",
  "overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
);

export const CommandSeparator = slotted(
  CommandPrimitive.Separator,
  "command-separator",
  "-mx-1 h-px bg-border",
);

export const CommandItem = slotted(
  CommandPrimitive.Item,
  "command-item",
  "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
);

export const CommandShortcut = slotted(
  "span",
  "command-shortcut",
  "ml-auto text-xs tracking-widest text-muted-foreground",
);
