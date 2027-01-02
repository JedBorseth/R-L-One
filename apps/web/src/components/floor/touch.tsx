import { AlertCircleIcon, ArrowLeftIcon, DeleteIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import type {
  ComponentProps,
  ComponentType,
  FocusEvent,
  PointerEvent,
  ReactNode,
  Ref,
  RefObject,
} from "react";
import { flushSync } from "react-dom";
import { StatusBadge } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { typeInto } from "@/components/ui/plain-input";
import { afterKey, type KeypadKey } from "@/lib/keypad-keys";
import { cn } from "@/lib/utils";

/**
 * Pieces sized for a thumb in a glove: nothing here is under 48 px tall, and a press shows at
 * once (`active:`), since a finger hides the hover a mouse would see.
 */

const press = "transition-[scale,background-color,opacity] active:scale-[0.98]";

export const bigButton = cn(
  press,
  "h-16 rounded-xl px-6 text-lg font-semibold [&_svg:not([class*='size-'])]:size-6",
);

/** A card on the tablet. */
export const card = "bg-card text-card-foreground shadow-card rounded-2xl";

/** A card that is pressed. */
export const pressCard = cn(
  press,
  card,
  "focus-visible:ring-ring/50 text-left outline-none focus-visible:ring-[3px] active:bg-accent",
);

/** One of the controls beside the clock: what it does, and a line on what to expect. */
export function ControlButton({
  icon: Icon,
  label,
  detail,
  busy = false,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & {
  readonly icon: ComponentType<{ className?: string }>;
  readonly label: string;
  readonly detail?: string | undefined;
  /** This one was pressed and the server has not answered yet. */
  readonly busy?: boolean;
}) {
  return (
    <Button
      {...props}
      className={cn(
        press,
        "h-auto min-h-18 justify-start gap-3 rounded-2xl px-4 py-3 text-left whitespace-normal",
        className,
      )}
    >
      {busy ? (
        <LoaderCircleIcon className="size-8 animate-spin" />
      ) : (
        <Icon className="size-8 stroke-[2.25] short:size-7" />
      )}
      <span className="min-w-0">
        <span className="block text-xl leading-tight font-semibold">{label}</span>
        {detail && <span className="block text-base font-normal opacity-80">{detail}</span>}
      </span>
    </Button>
  );
}

/** Back from a job to the list. */
export const AllJobsButton = (props: ComponentProps<typeof Button>) => (
  <Button
    variant="outline"
    className="size-16 shrink-0 rounded-xl"
    aria-label="All jobs"
    {...props}
  >
    <ArrowLeftIcon className="size-7" />
  </Button>
);

/** A status pill big enough to read standing up. */
export const Flag = ({ className, ...props }: ComponentProps<typeof StatusBadge>) => (
  <StatusBadge
    {...props}
    // A long one wraps: its end is often the part that says what to do.
    className={cn(
      "h-auto min-h-8 max-w-full rounded-2xl px-3 py-1 text-left text-[0.95rem] leading-snug whitespace-normal [&>[aria-hidden]]:shrink-0",
      className,
    )}
  />
);

/**
 * One of the office's dialogs opened on the tablet: its fields, buttons and words at the
 * tablet's sizes, and its Save and Cancel kept in sight while the rest scrolls.
 */
export const touchDialog = cn(
  "touch-manipulation text-base sm:max-w-3xl",
  "[&_.text-xs]:text-base [&_.text-sm]:text-base [&_[data-slot=dialog-title]]:text-2xl",
  "[&_label]:text-base",
  "[&_input]:h-14 [&_input]:text-xl [&_textarea]:text-lg",
  "[&_button:not([role=checkbox])]:min-h-14 [&_button:not([role=checkbox])]:text-lg",
  "[&_[role=checkbox]]:size-8 [&_[role=checkbox]_svg]:size-6",
  "[&_[data-slot=dialog-close]]:flex [&_[data-slot=dialog-close]]:size-14 [&_[data-slot=dialog-close]]:items-center [&_[data-slot=dialog-close]]:justify-center [&_[data-slot=dialog-close]_svg]:size-6",
  "[&_[data-slot=dialog-footer]]:bg-background [&_[data-slot=dialog-footer]]:sticky [&_[data-slot=dialog-footer]]:-bottom-(--dialog-p) [&_[data-slot=dialog-footer]]:z-10 [&_[data-slot=dialog-footer]]:-mx-(--dialog-p) [&_[data-slot=dialog-footer]]:-mb-(--dialog-p) [&_[data-slot=dialog-footer]]:border-t [&_[data-slot=dialog-footer]]:p-4 [&_[data-slot=dialog-footer]>*]:flex-1",
);

/** A dialog with a close button a glove can hit. */
export function FloorDialog({
  title,
  description,
  onClose,
  dirty = false,
  busy = false,
  error,
  className,
  children,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly onClose: () => void;
  /** Something was typed: a stray touch outside asks before it closes. */
  readonly dirty?: boolean;
  /** Something is being saved: it stays open until the answer is in, since it can't be undone. */
  readonly busy?: boolean;
  /** Why the last press was refused. */
  readonly error?: string | null;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        showCloseButton={false}
        dirty={dirty && !busy}
        className={cn(
          "touch-manipulation content-start gap-5 rounded-2xl p-5 select-none sm:max-w-2xl sm:p-6",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <DialogTitle className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
              {title}
            </DialogTitle>
            {description && (
              <DialogDescription className="text-base">{description}</DialogDescription>
            )}
          </div>
          <DialogClose asChild>
            <Button
              data-corner-close=""
              variant="outline"
              className="size-14 rounded-xl"
              aria-label="Close"
              disabled={busy}
            >
              <XIcon className="size-6" />
            </Button>
          </DialogClose>
        </div>
        {error && <Alert>{error}</Alert>}
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** One choice out of a short list, as buttons; pressing the chosen one clears it. */
export function ChoiceButtons({
  label,
  codes,
  value,
  onChange,
}: {
  readonly label: string;
  readonly codes: ReadonlyArray<{ readonly code: string; readonly description: string }>;
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-base font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        {codes.map((c) => (
          <Button
            key={c.code}
            variant={value === c.code ? "default" : "outline"}
            aria-pressed={value === c.code}
            className={cn(press, "h-14 rounded-xl text-base whitespace-normal")}
            onClick={() => onChange(value === c.code ? null : c.code)}
          >
            {c.description || c.code}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A number typed on the screen's own `Keypad`. `inputMode="none"` keeps the tablet's keyboard,
 * which covers half the screen, from opening; a real keyboard or a scanner still types into it.
 */
export function NumberField({
  id,
  label,
  value,
  active,
  onChange,
  onFocus,
  autoFocus = false,
  ref,
  className,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** The keypad types into this one. */
  readonly active: boolean;
  readonly onChange: (value: string) => void;
  readonly onFocus?: (event: FocusEvent<HTMLInputElement>) => void;
  readonly autoFocus?: boolean;
  readonly ref?: Ref<HTMLInputElement>;
  readonly className?: string;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "bg-muted/60 block cursor-text rounded-xl border-2 px-4 pt-2.5 pb-2",
        active && "border-ring bg-background",
        className,
      )}
    >
      <span className="text-muted-foreground block text-base font-medium">{label}</span>
      <Input
        id={id}
        ref={ref}
        reads="whole"
        autoFocus={autoFocus}
        autoComplete="off"
        inputMode="none"
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        className="placeholder:text-muted-foreground/50 h-auto rounded-none border-0 bg-transparent p-0 text-4xl font-semibold shadow-none focus-visible:ring-0 aria-invalid:ring-0 tabular md:text-4xl dark:bg-transparent"
      />
    </label>
  );
}

/** Keeps the field focused while its keypad is pressed, so a scanner still types into it. */
const keepFocus = (event: PointerEvent) => event.preventDefault();

/**
 * Presses `key` in `box`: over what is marked there or at the cursor, as a keyboard would, and with
 * the cursor elsewhere (on a scrap reason) at the end. The box is typed in, and not its screen told
 * the number, so that whatever listens for typing hears it (`markSoon`).
 */
const typeKey = (box: HTMLInputElement | null, key: KeypadKey) => {
  if (box === null) return;
  const last = box.value.length;
  const here = document.activeElement === box;
  const { text, at } = afterKey(
    {
      text: box.value,
      start: here ? (box.selectionStart ?? last) : last,
      end: here ? (box.selectionEnd ?? last) : last,
    },
    key,
  );
  typeInto(box, text);
  // Said each time: a 7 over a marked 7 changes nothing, and would leave it marked.
  if (here) box.setSelectionRange(at, at);
};

/**
 * Puts a number in by a button ("All 16 left"), and marks it: what is typed next, on the keypad or
 * with real keys, replaces it.
 */
export const putIn = (box: RefObject<HTMLInputElement | null>, put: () => void) => {
  flushSync(put);
  box.current?.focus();
  box.current?.select();
};

/** A phone-style keypad for the active `NumberField`, whose box is `into`. */
export function Keypad({
  into,
  className,
}: {
  readonly into: RefObject<HTMLInputElement | null>;
  readonly className?: string;
}) {
  const type = (pressed: KeypadKey) => typeKey(into.current, pressed);
  const key = cn(
    press,
    "h-16 rounded-xl text-3xl font-semibold tabular active:bg-primary active:text-primary-foreground",
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would announce as a form section.
    <div
      role="group"
      aria-label="Keypad"
      className={cn("grid grid-cols-3 gap-3", className)}
      onPointerDown={keepFocus}
      onMouseDown={(e) => e.preventDefault()}
    >
      {(["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const).map((d) => (
        <Button key={d} variant="outline" className={key} onClick={() => type(d)}>
          {d}
        </Button>
      ))}
      <Button variant="ghost" className={cn(key, "text-lg")} onClick={() => type("clear")}>
        Clear
      </Button>
      <Button variant="outline" className={key} onClick={() => type("0")}>
        0
      </Button>
      <Button
        variant="ghost"
        className={key}
        aria-label="Delete last digit"
        onClick={() => type("delete")}
      >
        <DeleteIcon className="size-8" />
      </Button>
    </div>
  );
}

export function Alert({
  children,
  onDismiss,
  className,
}: {
  readonly children: ReactNode;
  readonly onDismiss?: () => void;
  readonly className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "bg-critical-soft text-critical-ink flex items-center gap-3 rounded-xl px-4 py-3 text-lg font-medium",
        className,
      )}
    >
      <AlertCircleIcon className="size-6 shrink-0" />
      <span className="flex-1">{children}</span>
      {onDismiss && (
        <Button variant="ghost" className="size-12" aria-label="Dismiss" onClick={onDismiss}>
          <XIcon className="size-6" />
        </Button>
      )}
    </div>
  );
}
