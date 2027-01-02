import { useBlocker } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { Loader2Icon } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type FocusEvent,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Refusal } from "@/components/refusal";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { holdBoxes, isBox, openAtFirstBox } from "@/lib/long-form";
import { SCAN_TARGET } from "@/lib/touch-screen";

interface ConfirmOptions {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly destructive?: boolean | undefined;
  /** Give back the mutation's exit: a failure keeps the dialog open and says why. */
  readonly onConfirm: () => unknown;
  readonly failureMessage?: ((exit: Exit.Exit<unknown, unknown>) => string | null) | undefined;
}

/**
 * Asks before an action that is hard to undo. While it runs both buttons are off, so a double tap
 * sends one request, and the dialog can't be closed.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = true,
  onConfirm,
  failureMessage = describeExit,
}: ConfirmOptions & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (next: boolean) => {
    if (pending) return;
    if (!next) setError(null);
    onOpenChange(next);
  };
  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await onConfirm();
      if (Exit.isExit(result) && Exit.isFailure(result)) {
        setError(failureMessage(result) ?? "Something went wrong.");
        return;
      }
    } finally {
      setPending(false);
    }
    onOpenChange(false);
  };
  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogContent className="sm:max-w-[440px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Refusal message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
            onClick={() => void confirm()}
          >
            {pending && <Loader2Icon className="animate-spin" />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A button that asks before it acts. `skip` acts at once, when there is nothing to lose. */
export function ConfirmButton({
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  failureMessage,
  skip = false,
  children,
  disabled,
  ...button
}: ConfirmOptions &
  Omit<ComponentProps<typeof Button>, "onClick" | "title"> & { readonly skip?: boolean }) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const asked = {
    title,
    description,
    confirmLabel,
    cancelLabel,
    destructive,
    onConfirm,
    failureMessage,
  };
  return (
    <>
      <Button
        {...button}
        disabled={disabled || running}
        onClick={async () => {
          if (!skip) return setOpen(true);
          setRunning(true);
          try {
            await onConfirm();
          } finally {
            setRunning(false);
          }
        }}
      >
        {children}
      </Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} {...asked} />
    </>
  );
}

/** Asked before Escape or a click outside closes a dialog with something typed. */
export function DiscardChangesDialog({
  open,
  onOpenChange,
  onDiscard,
  title = "Discard changes?",
  returnTo,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDiscard: () => void;
  readonly title?: string;
  /** Where the cursor goes back to after "Keep editing". */
  readonly returnTo?: () => HTMLElement | null;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-[400px]" returnTo={returnTo}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>What you have typed here will be lost.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <Button
            variant="destructive"
            // Discards first: for a blocked Back, closing answers "stay", and the first answer
            // counts.
            onClick={() => {
              onDiscard();
              onOpenChange(false);
            }}
          >
            Discard
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type TextBox = HTMLInputElement | HTMLTextAreaElement;

const isTextBox = (element: Element): element is TextBox =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement &&
    !["checkbox", "radio", "file", "search", "button", "submit"].includes(element.type) &&
    element.getAttribute("role") !== "combobox");

/** What a button that leaves without saving says. */
const BACKS_OUT =
  /^(?:Cancel|Close|Back|Not now|Not (?:won )?yet|(?:Keep|Leave) (?:it|them)(?: (?:there|open))?|Keep \w+)$/;
/** The window's own Cancel, if `event` is a key pressing it: a mouse's click has a count. */
const cancelByKey = (event: MouseEvent<HTMLElement>): HTMLButtonElement | null => {
  if (!event.isTrusted || event.detail !== 0 || !(event.target instanceof Element)) return null;
  const button = event.target.closest("button");
  if (button === null || !event.currentTarget.contains(button)) return null;
  const quiet = ["outline", "ghost", "secondary"].includes(button.dataset.variant ?? "");
  const saves = button.type === "submit" && button.form !== null;
  return quiet && !saves && BACKS_OUT.test((button.textContent ?? "").trim()) ? button : null;
};

/**
 * There while a dialog is open: tells others it is being filled in, and asks before Back, a reload
 * or closing the tab loses it. Any other move is the form's own, after saving: the page behind
 * can't be clicked.
 */
function WhileOpen({
  editing,
  isDirty,
  onClosed,
}: {
  readonly editing: boolean;
  readonly isDirty: () => boolean;
  readonly onClosed: () => void;
}) {
  useReportEditing(editing);
  const blocker = useBlocker({
    shouldBlockFn: ({ action }) => action !== "PUSH" && action !== "REPLACE" && isDirty(),
    enableBeforeUnload: isDirty,
    withResolver: true,
  });
  const closed = useRef(onClosed);
  closed.current = onClosed;
  useEffect(() => () => closed.current(), []);
  return (
    <DiscardChangesDialog
      title="Leave without saving?"
      open={blocker.status === "blocked"}
      onOpenChange={(open) => !open && blocker.reset?.()}
      onDiscard={() => blocker.proceed?.()}
    />
  );
}

/**
 * Keeps what is typed in a dialog or sheet. While `dirty`, Escape, a click outside and × ask first;
 * so does Cancel pressed with a key, often one Enter too many, but not clicked. Text typed in a
 * `<form>` inside counts by itself; `dirty` and `useDirtyDialog` are for what that can't see (a
 * select, a tick). During a save (`useSavingDialog`) none of them closes it, and no box takes
 * typing the save would miss. Discarding clicks `close`, a hidden Radix Close, or the Cancel that
 * asked, so `onOpenChange` runs as usual.
 */
export function useDirtyGuard<OutsideEvent extends Event>(
  dirtyProp: boolean,
  handlers: {
    readonly onOpenAutoFocus?: ((event: Event) => void) | undefined;
    readonly onEscapeKeyDown?: ((event: KeyboardEvent) => void) | undefined;
    readonly onInteractOutside?: ((event: OutsideEvent) => void) | undefined;
  },
) {
  const [asking, setAsking] = useState(false);
  const [reported, setReported] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  /**
   * Read at once when a key is pressed: Radix holds an Escape handler a render or two old, which
   * closed a dialog that a button had just filled in.
   */
  const now = useRef({ dirty: dirtyProp, reported: false, saving: false });
  now.current.dirty = dirtyProp;
  const report = useCallback((on: boolean) => {
    now.current.reported = on;
    setReported(on);
  }, []);
  const release = useRef<(() => void) | null>(null);
  const reportSaving = useCallback((on: boolean) => {
    now.current.saving = on;
    release.current?.();
    const content = on ? closeRef.current?.parentElement : null;
    release.current = content ? holdBoxes(content) : null;
  }, []);
  /** Typed in since it opened. Only for telling others: closing asks `isDirty`. */
  const [typed, setTyped] = useState(false);
  /** The boxes entered, and what each held then. */
  const entered = useRef(new Map<TextBox, string>());
  const lastBox = useRef<HTMLElement | null>(null);
  const isDirty = () =>
    now.current.dirty ||
    now.current.reported ||
    [...entered.current].some(([box, before]) => box.isConnected && box.value !== before);
  /** The Cancel that asked, pressed once the answer is to discard. */
  const cancel = useRef<HTMLButtonElement | null>(null);
  const ask = (by: HTMLButtonElement | null = null) => {
    cancel.current = by;
    setAsking(true);
  };
  const guard = (event: Event) => {
    if (event.defaultPrevented) return;
    // Closing now would lose what the save answers, a refusal included.
    if (now.current.saving) return event.preventDefault();
    if (!isDirty()) return;
    event.preventDefault();
    ask();
  };
  return {
    closeRef,
    contentProps: {
      onFocusCapture: (event: FocusEvent<HTMLElement>) => {
        const box = event.target;
        if (isBox(box) && event.currentTarget.contains(box)) lastBox.current = box;
        if (!isTextBox(box) || entered.current.has(box)) return;
        // Not a picker over the dialog, nor a search or scan box, which hold no work.
        if (event.currentTarget.contains(box) && box.closest("form") && !box.matches(SCAN_TARGET)) {
          entered.current.set(box, box.value);
        }
      },
      onClickCapture: (event: MouseEvent<HTMLElement>) => {
        const button = cancelByKey(event);
        if (button === null || !isDirty()) return;
        event.preventDefault();
        event.stopPropagation();
        ask(button);
      },
      // Not in the capture phase: React would draw `typed` before the box's own `onChange` ran, and
      // a render waiting then put the box back as it was.
      onInput: (event: FormEvent<HTMLElement>) => {
        const box = event.target;
        if (!(box instanceof Element) || !isTextBox(box)) return;
        if (event.currentTarget.contains(box) && box.closest("form")) setTyped(true);
      },
      onOpenAutoFocus: (event: Event) => {
        handlers.onOpenAutoFocus?.(event);
        openAtFirstBox(event);
      },
      onEscapeKeyDown: (event: KeyboardEvent) => {
        handlers.onEscapeKeyDown?.(event);
        guard(event);
      },
      onInteractOutside: (event: OutsideEvent) => {
        handlers.onInteractOutside?.(event);
        guard(event);
      },
    },
    onCloseClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (now.current.saving) return event.preventDefault();
      if (!isDirty()) return;
      event.preventDefault();
      ask();
    },
    /** Goes inside the Radix Content, which is there only while it is open. */
    reportEditing: (
      <WhileOpen
        editing={dirtyProp || reported || typed}
        isDirty={isDirty}
        onClosed={() => setTyped(false)}
      />
    ),
    discardDialog: (
      <DiscardChangesDialog
        open={asking}
        onOpenChange={setAsking}
        onDiscard={() => (cancel.current?.isConnected ? cancel.current : closeRef.current)?.click()}
        returnTo={() => (lastBox.current?.isConnected ? lastBox.current : null)}
      />
    ),
    report,
    reportSaving,
  };
}

type Report = (on: boolean) => void;
export const DirtyContext = createContext<Report | null>(null);
export const SavingContext = createContext<Report | null>(null);

const useReport = (report: Report | null, on: boolean) => {
  // As it is drawn, not after: a box still held once a refusal shows would drop what is typed.
  useLayoutEffect(() => {
    report?.(on);
  }, [report, on]);
  useLayoutEffect(() => () => report?.(false), [report]);
};

/** Marks the dialog or sheet it is in dirty: `useDirtyDialog(useFormDirty(form))`. */
export function useDirtyDialog(dirty: boolean) {
  useReport(useContext(DirtyContext), dirty);
}

/**
 * Keeps the dialog or sheet it is in open, and its boxes as they are, until the save has answered.
 * A `SubmitButton` does this by itself.
 */
export function useSavingDialog(saving: boolean) {
  useReport(useContext(SavingContext), saving);
}

/** `useSavingDialog` as an element, for a save kept outside the content it goes in. */
export function KeepOpen({ while: saving }: { readonly while: boolean }) {
  useSavingDialog(saving);
  return null;
}
