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

/** What a confirmation says and does. */
interface ConfirmOptions {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  /** The button that goes ahead, e.g. "Delete count". */
  readonly confirmLabel: string;
  /** The button that backs out. Defaults to "Cancel". */
  readonly cancelLabel?: string | undefined;
  /** Styles the go-ahead button as destructive (the default). */
  readonly destructive?: boolean | undefined;
  /**
   * Runs the action. Return the mutation's exit (`mode: "promiseExit"`): a failure keeps the
   * dialog open and shows why; anything else closes it.
   */
  readonly onConfirm: () => unknown;
  /** The sentence for a failed exit. Defaults to `describeExit`. */
  readonly failureMessage?: ((exit: Exit.Exit<unknown, unknown>) => string | null) | undefined;
}

/**
 * A controlled confirmation for a destructive or hard-to-undo action. While the action runs
 * both buttons are disabled (so a double tap sends one request) and the dialog cannot be
 * dismissed; it closes on success and shows the error on failure.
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

/**
 * A button that asks before it acts (see `ConfirmDialog`). Its children are the button's
 * content; other props go to the `Button`. `skip` runs the action without asking, for when
 * there is nothing to lose.
 */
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
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        cancelLabel={cancelLabel}
        destructive={destructive}
        onConfirm={onConfirm}
        failureMessage={failureMessage}
      />
    </>
  );
}

/** The question a dirty dialog or sheet asks before Escape or a click outside closes it. */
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
  /** The box that was being filled in, for the cursor to be back in after "Keep editing". */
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
            // Discards first: for a blocked Back, closing answers "stay", and the first answer counts.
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

/** What the button that closes a window without saving says: "Cancel", "Keep order", "Back". */
const BACKS_OUT =
  /^(?:Cancel|Close|Back|Not now|Not (?:won )?yet|(?:Keep|Leave) (?:it|them)(?: (?:there|open))?|Keep \w+)$/;
/** The window's own Cancel, when `event` is it pressed with a key: a mouse's click has a count. */
const cancelByKey = (event: MouseEvent<HTMLElement>): HTMLButtonElement | null => {
  if (!event.isTrusted || event.detail !== 0 || !(event.target instanceof Element)) return null;
  const button = event.target.closest("button");
  if (button === null || !event.currentTarget.contains(button)) return null;
  const quiet = ["outline", "ghost", "secondary"].includes(button.dataset.variant ?? "");
  const saves = button.type === "submit" && button.form !== null;
  return quiet && !saves && BACKS_OUT.test((button.textContent ?? "").trim()) ? button : null;
};

/**
 * Mounted while a dialog is open: tells everyone else on the page that it is being filled in, and
 * asks before the browser's Back or Forward, a reload or closing the tab throws it away. The page
 * behind a dialog can't be clicked, so a move made any other way is the form's own, after saving.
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
 * The guard behind `DialogContent`/`SheetContent`'s `dirty` prop. While `dirty`, Escape, a
 * click outside and the corner × ask "Discard changes?" instead of closing. So does the form's own
 * Cancel pressed with a key (Enter or Space, often one too many on the way through the boxes); a
 * click on it still closes without asking. Text typed into a `<form>` inside counts without
 * the form saying so: a box that no longer holds what it held when it was first entered.
 * `dirty` and `useDirtyDialog` add what that can't see (a select, a tick, rows added). While a save is under way
 * (`useSavingDialog`) they do nothing, and no box takes typing that the save would miss. It opens at
 * its first box (`openAtFirstBox`). `close` is a hidden Radix Close the guard clicks once the user
 * chooses to discard, so the dialog's `onOpenChange` runs as usual; after Cancel it is Cancel itself.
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
   * What the guard asks when a key is pressed, kept where it can be read at once. Radix holds
   * the Escape handler from a render or two ago, and a form's report (`useDirtyDialog`) reaches
   * this component through a state change: Escape pressed in that gap saw the dialog as it was
   * before, and closed one that a button had just filled in.
   */
  const now = useRef({ dirty: dirtyProp, reported: false, saving: false });
  now.current.dirty = dirtyProp;
  const report = useCallback((on: boolean) => {
    now.current.reported = on;
    setReported(on);
  }, []);
  /** Lets go of the boxes held while a save is under way. */
  const release = useRef<(() => void) | null>(null);
  const reportSaving = useCallback((on: boolean) => {
    now.current.saving = on;
    release.current?.();
    const content = on ? closeRef.current?.parentElement : null;
    release.current = content ? holdBoxes(content) : null;
  }, []);
  /** Text has been typed since it opened. Only for telling others: closing asks `isDirty`. */
  const [typed, setTyped] = useState(false);
  /** The boxes entered, and what each held then. */
  const entered = useRef(new Map<TextBox, string>());
  /** The box the cursor was in last. */
  const lastBox = useRef<HTMLElement | null>(null);
  const isDirty = () =>
    now.current.dirty ||
    now.current.reported ||
    [...entered.current].some(([box, before]) => box.isConnected && box.value !== before);
  /** The Cancel that asked, to be pressed once the answer is to discard. */
  const cancel = useRef<HTMLButtonElement | null>(null);
  const ask = (by: HTMLButtonElement | null = null) => {
    cancel.current = by;
    setAsking(true);
  };
  const guard = (event: Event) => {
    if (event.defaultPrevented) return;
    // A save under way has the form: closing now would lose what it answers, a refusal included.
    if (now.current.saving) return event.preventDefault();
    if (!isDirty()) return;
    event.preventDefault();
    ask();
  };
  return {
    closeRef,
    /** Spread on the Radix Content. */
    contentProps: {
      onFocusCapture: (event: FocusEvent<HTMLElement>) => {
        const box = event.target;
        if (isBox(box) && event.currentTarget.contains(box)) lastBox.current = box;
        if (!isTextBox(box) || entered.current.has(box)) return;
        // Not a picker opened over the dialog, nor a search box or one for scans, which hold no work.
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
      // Not in the capture phase: React would draw `typed` before the box's own `onChange` ran,
      // and any other render waiting then (a refetch just landed) put the box back as it was,
      // losing what was typed.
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
    /** onClick for the corner ×: asks first while dirty. */
    onCloseClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (now.current.saving) return event.preventDefault();
      if (!isDirty()) return;
      event.preventDefault();
      ask();
    },
    /** Render inside the Radix Content, which is there only while the dialog is open. */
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
    /**
     * Pass to `DirtyDialogProvider` around the content so `useDirtyDialog` and `useSavingDialog`
     * can mark it dirty or saving.
     */
    report,
    reportSaving,
  };
}

type Report = (on: boolean) => void;
const DirtyContext = createContext<Report | null>(null);
const SavingContext = createContext<Report | null>(null);

/**
 * Lets a form inside a dialog or sheet report unsaved changes (`useDirtyDialog`) and a save
 * under way (`useSavingDialog`).
 */
export function DirtyDialogProvider({
  report,
  reportSaving,
  children,
}: {
  readonly report: Report;
  readonly reportSaving: Report;
  readonly children: ReactNode;
}) {
  return (
    <DirtyContext.Provider value={report}>
      <SavingContext.Provider value={reportSaving}>{children}</SavingContext.Provider>
    </DirtyContext.Provider>
  );
}

const useReport = (report: Report | null, on: boolean) => {
  // As it is drawn, not after: a box still held once a refusal shows would drop what is typed.
  useLayoutEffect(() => {
    report?.(on);
  }, [report, on]);
  useLayoutEffect(() => () => report?.(false), [report]);
};

/**
 * Marks the enclosing `DialogContent` or `SheetContent` dirty while `dirty` is true, for a
 * form that lives in a child component: `useDirtyDialog(useFormDirty(form))`.
 */
export function useDirtyDialog(dirty: boolean) {
  useReport(useContext(DirtyContext), dirty);
}

/**
 * Keeps the enclosing dialog or sheet open while `saving`: Escape, a click outside and the
 * corner × do nothing, and its boxes stay as they are, until the save has answered. A form's `SubmitButton` does this by itself.
 */
export function useSavingDialog(saving: boolean) {
  useReport(useContext(SavingContext), saving);
}

/** `useSavingDialog` for a dialog whose save is kept outside its content: goes inside it. */
export function KeepOpen({ while: saving }: { readonly while: boolean }) {
  useSavingDialog(saving);
  return null;
}
