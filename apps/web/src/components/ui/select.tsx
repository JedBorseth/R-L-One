import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import { type ComponentProps, createContext, useContext } from "react";
import { slotted } from "@/components/ui/slotted";
import { NOTHING, pickedValue } from "@/lib/nothing-picked";
import { keepWhereItWent, useSettledFocus } from "@/lib/settle-focus";
import { cn } from "@/lib/utils";

const NoneContext = createContext<string | undefined>(undefined);

/**
 * A list to pick one thing from. One that can stay empty says what that means with `none` ("None",
 * "Main warehouse"): the first row, and the highlighted one while nothing is picked, so somebody
 * pressing Enter through the form picks nothing. Picking it gives "". Not for a list that adds what is
 * picked and is empty again: that one has `data-adds` on its `SelectTrigger` (`lib/long-form.ts`).
 */
export function Select({
  none,
  onValueChange,
  ...props
}: ComponentProps<typeof SelectPrimitive.Root> & { none?: string | undefined }) {
  return (
    <NoneContext value={none}>
      <SelectPrimitive.Root
        data-slot="select"
        {...props}
        onValueChange={(value) => {
          const picked = pickedValue(value, none);
          if (picked !== "" || props.value !== "") onValueChange?.(picked);
        }}
      />
    </NoneContext>
  );
}

export const SelectGroup = slotted(SelectPrimitive.Group, "select-group");

export const SelectValue = slotted(SelectPrimitive.Value, "select-value");

export function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default";
}) {
  const none = useContext(NoneContext);
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-optional={none === undefined ? undefined : ""}
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-2 rounded-md border border-input bg-transparent px-(--control-px) py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[placeholder]:text-muted-foreground data-[size=default]:h-(--control-h) data-[size=sm]:h-(--control-h-sm) *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        // As wide as its place in the form, whatever is picked. One as wide as its text keeps that.
        "[:where(&.w-full)]:min-w-0",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  position = "item-aligned",
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Content>, "ref" | "onKeyDown" | "onCloseAutoFocus">) {
  const settled = useSettledFocus<HTMLDivElement>();
  const none = useContext(NoneContext);
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={settled}
        data-slot="select-content"
        className={cn(
          "relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className,
        )}
        position={position}
        align="center"
        {...props}
        onKeyDown={(event) => {
          // The Enter that picks would go on to press the box, which has the focus again by then.
          if (event.key === "Enter") event.preventDefault();
        }}
        onCloseAutoFocus={keepWhereItWent()}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1",
          )}
        >
          {none !== undefined && (
            <SelectItem value={NOTHING}>
              <span className="text-muted-foreground">{none}</span>
            </SelectItem>
          )}
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export const SelectLabel = slotted(
  SelectPrimitive.Label,
  "select-label",
  "px-2 py-1.5 text-xs text-muted-foreground",
);

export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className="absolute right-2 flex size-3.5 items-center justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export const SelectSeparator = slotted(
  SelectPrimitive.Separator,
  "select-separator",
  "pointer-events-none -mx-1 my-1 h-px bg-border",
);

const SelectScrollUpButton = slotted(
  SelectPrimitive.ScrollUpButton,
  "select-scroll-up-button",
  "flex cursor-default items-center justify-center py-1",
  { children: <ChevronUpIcon className="size-4" /> },
);

const SelectScrollDownButton = slotted(
  SelectPrimitive.ScrollDownButton,
  "select-scroll-down-button",
  "flex cursor-default items-center justify-center py-1",
  { children: <ChevronDownIcon className="size-4" /> },
);
