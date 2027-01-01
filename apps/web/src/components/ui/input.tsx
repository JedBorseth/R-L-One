import * as React from "react";
import { NumberProblem } from "@/components/ui/number-problem";
import { sayCut } from "@/lib/cut-paste";
import {
  asTyped,
  limitProblem,
  type NumberKind,
  readTyped,
  refusedText,
  type TypedNumber,
  wasRefused,
} from "@/lib/typed-number";
import { SHOW_UNREAD, sayStopped } from "@/lib/unread-number";
import { cn } from "@/lib/utils";

/** Sets an input's value as typing would, so React's `onChange` sees it. */
export const typeInto = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/**
 * A date box takes "26" for the year as the year 26, and every screen then shows it as 2026.
 * Leaving the box, or Enter in it, makes it the year meant.
 */
const fixYear = (input: HTMLInputElement) => {
  const short = /^00(\d\d-\d\d-\d\d)$/.exec(input.value);
  if (short) typeInto(input, `20${short[1]}`);
};

type InputProps = React.ComponentProps<"input"> & {
  /**
   * How a number box reads what is typed. By itself: `type="number"` and `inputMode="decimal"`
   * or `"numeric"` take a number, whole when `step` is 1. A box for inches says `"size"`, so it
   * takes "12 1/2" too. A box that reads its own text (a document number, a list) says `"text"`.
   */
  readonly reads?: NumberKind | "text" | undefined;
  /** For a number box: why it can't have that number ("Enter 0 to 95."), or null when it can. */
  readonly refuses?: ((value: number) => string | null) | undefined;
  /**
   * For a number box in a form that says what is wrong itself: told why what is typed can't be
   * read, null once it can, and whether to say it yet (not while it is still being typed). The
   * box then shows no message of its own.
   */
  readonly onProblem?: ((problem: string | null, say: boolean) => void) | undefined;
};

const kindOf = ({ reads, type, inputMode, step }: InputProps): NumberKind | null => {
  if (reads !== undefined) return reads === "text" ? null : reads;
  if (type === "number") return Number(step) === 1 ? "whole" : "number";
  const asks = inputMode === "decimal" || inputMode === "numeric";
  return asks && (type === undefined || type === "text") ? "number" : null;
};

function Input(props: InputProps) {
  const kind = kindOf(props);
  const { reads: _reads, refuses, onProblem, ...rest } = props;
  return kind === null ? (
    <PlainInput {...rest} />
  ) : (
    <TypedNumberInput {...rest} kind={kind} refuses={refuses} onProblem={onProblem} />
  );
}

function PlainInput({
  className,
  type,
  onBlur,
  onKeyDown,
  onPaste,
  ...props
}: React.ComponentProps<"input">) {
  const isDate = type === "date";
  return (
    <input
      type={type}
      onBlur={(event) => {
        if (isDate) fixYear(event.currentTarget);
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (isDate && event.key === "Enter") fixYear(event.currentTarget);
        onKeyDown?.(event);
      }}
      onPaste={(event) => {
        sayCut(event);
        onPaste?.(event);
      }}
      data-slot="input"
      className={cn(
        "h-(--control-h) w-full min-w-0 rounded-md border border-input bg-transparent px-(--control-px) py-(--control-py) text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

/** `target` with some of its properties answered differently; the rest is the real thing. */
const answering = <T extends object>(target: T, answers: Readonly<Record<string, unknown>>): T =>
  new Proxy(target, {
    get: (own, key) => {
      if (typeof key === "string" && key in answers) return answers[key];
      const value: unknown = Reflect.get(own, key, own);
      return typeof value === "function" ? value.bind(own) : value;
    },
    set: (own, key, value) => Reflect.set(own, key, value, own),
  });

/** The event as a screen sees it: its box holds the number plainly, whatever way it was typed. */
const asRead = <E extends React.SyntheticEvent<HTMLInputElement>>(
  event: E,
  read: TypedNumber | null,
): E => {
  const value =
    read === null ? "" : read.problem === null ? read.text : refusedText(read.text.trim());
  const box = answering(event.currentTarget, {
    value,
    valueAsNumber: read?.value ?? Number.NaN,
  });
  return answering(event, { target: box, currentTarget: box });
};

/** What is being typed, and the `value` the screen answered it with (`NOT_YET` until it has). */
interface Draft {
  readonly typed: string;
  readonly given: string;
  held: unknown;
}
const NOT_YET = Symbol("not yet");

/** The screen still holds what this draft gave it, so the box goes on showing the draft. */
const isLive = (draft: Draft, value: unknown) =>
  draft.held === NOT_YET || Object.is(draft.held, value) || String(value ?? "") === draft.given;

/**
 * A number box. It shows what is typed as typed, and gives the screen the number: "1250" for
 * "1,250" and "$1,250". What it can't read it keeps on show, marks and explains, and gives the
 * screen something that is no number. It is a text box, because the browser's own number box
 * drops the characters it doesn't know ("1 1/2" became 112) and changes under the mouse wheel.
 *
 * It only refuses what somebody typed. Words the screen puts in the box ("no cost") are there to
 * be read, and stop nothing.
 */
function TypedNumberInput({
  kind,
  refuses,
  onProblem,
  type,
  value,
  min,
  max,
  step,
  ref,
  onChange,
  onBlur,
  onKeyDown,
  onInvalid,
  "aria-invalid": ariaInvalid,
  "aria-describedby": describedBy,
  ...props
}: Omit<InputProps, "reads"> & { readonly kind: NumberKind }) {
  const readBox = (text: string): TypedNumber | null => {
    const now = readTyped(text, kind);
    const why = now?.problem === null ? refuses?.(now.value) : undefined;
    return why ? { value: null, text, problem: why } : now;
  };
  const box = React.useRef<HTMLInputElement | null>(null);
  const setBox = React.useCallback(
    (node: HTMLInputElement | null) => {
      box.current = node;
      if (typeof ref === "function") return ref(node);
      if (ref) ref.current = node;
    },
    [ref],
  );
  const problemId = React.useId();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [left, setLeft] = React.useState(false);
  const held = Array.isArray(value) ? undefined : value;
  const controlled = held !== undefined;
  const live = draft !== null && (!controlled || isLive(draft, held));
  if (draft !== null && !live) setDraft(null);
  React.useLayoutEffect(() => {
    if (draft?.held === NOT_YET) draft.held = held;
  });

  const refused = !live && typeof held === "string" && wasRefused(held);
  /** Nobody typed it: the screen put it there. */
  const given = !live && !refused;
  const shown = live
    ? draft.typed
    : refused
      ? asTyped(held)
      : typeof held === "number" && Number.isNaN(held)
        ? ""
        : held;
  // A number the screen holds needs no reading.
  const read =
    typeof shown === "string"
      ? readBox(shown)
      : typeof shown === "number"
        ? ({ value: shown, text: String(shown), problem: null } as const)
        : null;
  const off = props.disabled === true || props.readOnly === true;
  const problem = off || given ? null : (read?.problem ?? null);
  const limit =
    type === "number" && !off && read?.problem === null
      ? limitProblem(read.value, { min, max, step: kind === "size" ? "any" : step })
      : null;
  if (left && problem === null) setLeft(false);

  React.useLayoutEffect(() => {
    // A form refuses to be sent while this is set, as it does for the browser's number box.
    box.current?.setCustomValidity(problem ?? limit ?? "");
  }, [problem, limit]);
  React.useLayoutEffect(() => {
    onProblem?.(problem, left);
  }, [problem, left, onProblem]);
  React.useEffect(() => {
    const node = box.current;
    if (node === null || problem === null) return;
    const show = () => setLeft(true);
    node.addEventListener(SHOW_UNREAD, show);
    return () => node.removeEventListener(SHOW_UNREAD, show);
  }, [problem]);

  const marked = left && problem !== null && onProblem === undefined;
  return (
    <>
      <PlainInput
        {...props}
        ref={setBox}
        type="text"
        inputMode={props.inputMode ?? "decimal"}
        autoComplete={props.autoComplete ?? "off"}
        {...(type === "number" && {
          role: "spinbutton",
          "aria-valuenow": read?.value ?? undefined,
          "aria-valuemin": min === undefined ? undefined : Number(min),
          "aria-valuemax": max === undefined ? undefined : Number(max),
        })}
        {...(controlled && { value: shown })}
        data-unread={problem ?? undefined}
        aria-invalid={marked || ariaInvalid}
        aria-describedby={marked ? problemId : describedBy}
        onInvalid={(event) => {
          // The browser says why a form was not sent beside the box, but not for one out of sight.
          const node = event.currentTarget;
          if (!node.checkVisibility()) sayStopped(node, node.validationMessage);
          onInvalid?.(event);
        }}
        onChange={(event) => {
          const typed = event.currentTarget.value;
          const seen = asRead(event, readBox(typed));
          setDraft({ typed, given: seen.currentTarget.value, held: NOT_YET });
          onChange?.(seen);
        }}
        onBlur={(event) => {
          const node = event.currentTarget;
          const now = readBox(node.value);
          // The screen is not told, or one that saves on leaving would put its old number back.
          if (now?.problem) return given ? onBlur?.(event) : setLeft(true);
          onBlur?.(asRead(event, now));
          // From here the box shows the number as the screen keeps it.
          setDraft(controlled ? null : { typed: node.value, given: node.value, held });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && problem !== null) {
            event.preventDefault();
            setLeft(true);
            return;
          }
          const now = readBox(event.currentTarget.value);
          onKeyDown?.(given && now?.problem ? event : asRead(event, now));
        }}
      />
      {marked && <NumberProblem id={problemId} box={box} text={problem} />}
    </>
  );
}

export { Input };
