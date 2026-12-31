import { MailIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";

/**
 * Ticking documents in a list to email or print them together: the ticks, the bar that floats over
 * the list once some are ticked, and what stands in while they load.
 */

/** The numbers ticked. They are kept while the list is searched or filtered. */
export function usePicked() {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  // Both keep their identity: a table's columns are built from them.
  const pick = useCallback((nos: ReadonlyArray<number>, on: boolean) => {
    setPicked((now) => {
      const next = new Set(now);
      for (const no of nos) on ? next.add(no) : next.delete(no);
      return next;
    });
  }, []);
  const clear = useCallback(() => setPicked(new Set()), []);
  return { picked, pick, clear };
}
type Picking = Pick<ReturnType<typeof usePicked>, "picked" | "pick">;

/** The heading's tick: all of the rows loaded, of those that can be picked. */
export function PickAllBox({
  nos,
  label,
  picked,
  pick,
}: Picking & { readonly nos: ReadonlyArray<number>; readonly label: string }) {
  const on = nos.filter((no) => picked.has(no)).length;
  return (
    <Checkbox
      aria-label={label}
      disabled={nos.length === 0}
      checked={on > 0 && on === nos.length ? true : on > 0 ? "indeterminate" : false}
      onCheckedChange={(value) => pick(nos, value === true)}
      className="translate-y-0.5"
    />
  );
}

/** A row's tick. */
export function PickBox({
  no,
  label,
  disabled = false,
  picked,
  pick,
}: Picking & { readonly no: number; readonly label: string; readonly disabled?: boolean }) {
  return (
    // The cell swallows clicks so ticking a box never opens the record.
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside handles the keyboard.
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Checkbox
        aria-label={label}
        disabled={disabled}
        checked={picked.has(no)}
        onCheckedChange={(value) => pick([no], value === true)}
        className="translate-y-0.5"
      />
    </span>
  );
}

/**
 * The floating bar over a list once some are ticked. `children` emails them, and is shown once
 * `action` is pressed; its `onClose` clears the ticks when every email was sent or skipped.
 * Without an `action` (staff who may not email) the bar has only `print`.
 */
export function PickedBar({
  label,
  count,
  most,
  action,
  print,
  onClear,
  children,
}: {
  readonly label: string;
  readonly count: number;
  /** The most that load at once. */
  readonly most: number;
  readonly action?: string | undefined;
  /** What prints them, beside the email button: a button or link. */
  readonly print?: ReactNode;
  readonly onClear: () => void;
  readonly children: (onClose: (finished: boolean) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <>
      <div
        role="toolbar"
        aria-label={label}
        className="bg-popover text-popover-foreground shadow-lg ring-border animate-in fade-in-0 slide-in-from-bottom-2 fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 pl-3 ring-1 md:left-[calc(50%+var(--sidebar-width,0px)/2)]"
      >
        <span className="text-sm font-medium tabular whitespace-nowrap">{count} selected</span>
        <Separator orientation="vertical" className="mx-2 h-5" />
        {print}
        {action !== undefined && (
          <Button size="sm" variant="ghost" disabled={count > most} onClick={() => setOpen(true)}>
            <MailIcon />
            {count > most ? `Email at most ${most} at once` : action}
          </Button>
        )}
        <Separator orientation="vertical" className="mx-1 h-5" />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={onClear}
          aria-label="Clear selection"
        >
          <XIcon />
        </Button>
      </div>
      {open &&
        children((finished) => {
          setOpen(false);
          if (finished) onClear();
        })}
    </>
  );
}

/** Stands in for the first email until what was ticked has loaded, or says why it can't. */
export function PickedNotice({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{children}</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
