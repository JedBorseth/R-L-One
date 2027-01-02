import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ComponentProps, useEffect, useRef } from "react";
import { type DayButton, DayPicker, getDefaultClassNames } from "react-day-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const defaults = getDefaultClassNames();
const step = cn(
  buttonVariants({ variant: "ghost" }),
  "size-(--cell-size) p-0 select-none aria-disabled:opacity-50",
);
const classNames = {
  root: cn("w-fit", defaults.root),
  months: cn("relative flex flex-col gap-4 md:flex-row", defaults.months),
  month: cn("flex w-full flex-col gap-4", defaults.month),
  nav: cn("absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1", defaults.nav),
  button_previous: cn(step, defaults.button_previous),
  button_next: cn(step, defaults.button_next),
  month_caption: cn(
    "flex h-(--cell-size) w-full items-center justify-center px-(--cell-size)",
    defaults.month_caption,
  ),
  caption_label: cn("font-medium select-none text-sm", defaults.caption_label),
  month_grid: cn("w-full border-collapse", defaults.month_grid),
  weekdays: cn("flex", defaults.weekdays),
  weekday: cn(
    "flex-1 rounded-md text-[0.8rem] font-normal text-muted-foreground select-none",
    defaults.weekday,
  ),
  week: cn("mt-2 flex w-full", defaults.week),
  day: cn(
    "group/day relative aspect-square h-full w-full p-0 text-center select-none [&:last-child[data-selected=true]_button]:rounded-r-md [&:first-child[data-selected=true]_button]:rounded-l-md",
    defaults.day,
  ),
  today: cn(
    "rounded-md bg-accent text-accent-foreground data-[selected=true]:rounded-none",
    defaults.today,
  ),
  outside: cn("text-muted-foreground aria-selected:text-muted-foreground", defaults.outside),
  disabled: cn("text-muted-foreground opacity-50", defaults.disabled),
  hidden: cn("invisible", defaults.hidden),
};

const chevrons = { left: ChevronLeftIcon, right: ChevronRightIcon };

/** A month to pick one day from. */
export function Calendar({ className, ...props }: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      showOutsideDays
      className={cn(
        "group/calendar bg-background p-3 [--cell-size:--spacing(8)] [[data-slot=card-content]_&]:bg-transparent [[data-slot=popover-content]_&]:bg-transparent",
        String.raw`rtl:**:[.rdp-button\_next>svg]:rotate-180`,
        String.raw`rtl:**:[.rdp-button\_previous>svg]:rotate-180`,
        className,
      )}
      classNames={classNames}
      components={{
        Root: ({ rootRef, ...props }) => <div data-slot="calendar" ref={rootRef} {...props} />,
        Chevron: ({ className, orientation, ...props }) => {
          const Icon =
            orientation === "left" || orientation === "right"
              ? chevrons[orientation]
              : ChevronDownIcon;
          return <Icon className={cn("size-4", className)} {...props} />;
        },
        DayButton: CalendarDayButton,
      }}
      {...props}
    />
  );
}

function CalendarDayButton({
  className,
  day,
  modifiers,
  ...props
}: ComponentProps<typeof DayButton>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);

  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      data-day={day.date.toLocaleDateString()}
      data-selected-single={
        modifiers.selected &&
        !modifiers.range_start &&
        !modifiers.range_end &&
        !modifiers.range_middle
      }
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      className={cn(
        "flex aspect-square size-auto w-full min-w-(--cell-size) flex-col gap-1 leading-none font-normal group-data-[focused=true]/day:relative group-data-[focused=true]/day:z-10 group-data-[focused=true]/day:border-ring group-data-[focused=true]/day:ring-[3px] group-data-[focused=true]/day:ring-ring/50 data-[range-end=true]:rounded-md data-[range-end=true]:rounded-r-md data-[range-end=true]:bg-primary data-[range-end=true]:text-primary-foreground data-[range-middle=true]:rounded-none data-[range-middle=true]:bg-accent data-[range-middle=true]:text-accent-foreground data-[range-start=true]:rounded-md data-[range-start=true]:rounded-l-md data-[range-start=true]:bg-primary data-[range-start=true]:text-primary-foreground data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground dark:hover:text-accent-foreground [&>span]:text-xs [&>span]:opacity-70",
        defaults.day,
        className,
      )}
      {...props}
    />
  );
}
