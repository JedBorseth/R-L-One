import * as React from "react";
import { DateBox } from "@/components/ui/date-box";
import { DateTimeBox } from "@/components/ui/date-time-box";
import { NumberProblem } from "@/components/ui/number-problem";
import {
  holding,
  NOT_YET,
  PlainInput,
  type Problems,
  sayIfHidden,
  useDraft,
  useProblem,
} from "@/components/ui/plain-input";
import { markSoon } from "@/lib/mark-soon";
import { isTouchScreen } from "@/lib/touch-mark";
import {
  asTyped,
  limitProblem,
  type NumberKind,
  readTyped,
  refusedText,
  type TypedNumber,
  wasRefused,
} from "@/lib/typed-number";

type InputProps = React.ComponentProps<"input"> &
  Problems & {
    /**
     * How a number box reads what is typed. By itself: `type="number"` and `inputMode="decimal"`
     * or `"numeric"` take a number, whole when `step` is 1. A box for inches says `"size"`, so it
     * takes "12 1/2" too. A box that reads its own text (a document number, a list) says `"text"`.
     */
    readonly reads?: NumberKind | "text" | undefined;
    /** For a number box: why it can't have that number ("Enter 0 to 95."), or null when it can. */
    readonly refuses?: ((value: number) => string | null) | undefined;
  };

const kindOf = ({ reads, type, inputMode, step }: InputProps): NumberKind | null => {
  if (reads !== undefined) return reads === "text" ? null : reads;
  if (type === "number") return Number(step) === 1 ? "whole" : "number";
  const asks = inputMode === "decimal" || inputMode === "numeric";
  return asks && (type === undefined || type === "text") ? "number" : null;
};

export function Input(props: InputProps) {
  const kind = kindOf(props);
  const { reads: _reads, refuses, onProblem, ...rest } = props;
  if (props.type === "date") return <DateBox {...rest} onProblem={onProblem} />;
  if (props.type === "datetime-local") return <DateTimeBox {...rest} onProblem={onProblem} />;
  return kind === null ? (
    <PlainInput {...rest} />
  ) : (
    <TypedNumberInput {...rest} kind={kind} refuses={refuses} onProblem={onProblem} />
  );
}

/** The event with the number its box holds, or something that is no number. */
const asRead = <E extends React.SyntheticEvent<HTMLInputElement>>(
  event: E,
  read: TypedNumber | null,
): E =>
  holding(event, {
    value: read === null ? "" : read.problem === null ? read.text : refusedText(read.text.trim()),
    valueAsNumber: read?.value ?? Number.NaN,
  });

/**
 * A number box. It shows what is typed as typed, and gives the screen the number: "1250" for
 * "1,250" and "$1,250". What it can't read it keeps on show, marks and explains, and gives the
 * screen something that is no number. It is a text box, because the browser's own number box
 * drops the characters it doesn't know ("1 1/2" became 112) and changes under the mouse wheel.
 *
 * It only refuses what somebody typed. Words the screen puts in the box ("no cost") are there to
 * be read, and stop nothing.
 *
 * The first tap of a finger marks the number, whoever put it there, so what is typed replaces it: 12
 * over a 9 is 12, never 912. Tapped again it gets the cursor, as the browser does it: Chrome leaves the
 * number marked on the second tap and puts the cursor in on the third. A mouse's click puts it there
 * at once on any page but a touch screen's, where a first one marks too (docs/ui.md).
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
  onPointerDown,
  onClick,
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
  const problemId = React.useId();
  const { draft, setDraft, held, controlled, live } = useDraft(value);
  React.useLayoutEffect(() => {
    if (draft?.held === NOT_YET) draft.held = held;
  });

  const refused = !live && typeof held === "string" && wasRefused(held);
  /** Nobody typed it: the screen put it there. */
  const given = !live && !refused;
  const shown = live
    ? live.typed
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
  const { box, setBox, leave, say } = useProblem({ ref, problem, limit, onProblem });
  /** Marked by a tap since the cursor came into it. */
  const tapped = React.useRef(false);
  /** Pressed with a finger. Safari's click doesn't say what with. */
  const byFinger = React.useRef(false);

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
        aria-invalid={say !== null || ariaInvalid}
        aria-describedby={say !== null ? problemId : describedBy}
        onInvalid={(event) => {
          sayIfHidden(event.currentTarget);
          onInvalid?.(event);
        }}
        onChange={(event) => {
          const typed = event.currentTarget.value;
          const seen = asRead(event, readBox(typed));
          setDraft({ typed, given: seen.currentTarget.value, held: NOT_YET });
          onChange?.(seen);
        }}
        onPointerDown={(event) => {
          byFinger.current = event.pointerType === "touch";
          onPointerDown?.(event);
        }}
        onClick={(event) => {
          const node = event.currentTarget;
          if (!tapped.current && (isTouchScreen() || (byFinger.current && !off))) {
            node.select();
            // Some browsers put the cursor where the finger was once the click is over.
            markSoon(node);
            tapped.current = true;
          }
          onClick?.(event);
        }}
        onBlur={(event) => {
          tapped.current = false;
          byFinger.current = false;
          const node = event.currentTarget;
          const now = readBox(node.value);
          // The screen is not told, or one that saves on leaving would put its old number back.
          if (now?.problem) return given ? onBlur?.(event) : leave();
          onBlur?.(asRead(event, now));
          // From here the box shows the number as the screen keeps it.
          setDraft(controlled ? null : { typed: node.value, given: node.value, held });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && problem !== null) {
            event.preventDefault();
            leave();
            return;
          }
          const now = readBox(event.currentTarget.value);
          onKeyDown?.(given && now?.problem ? event : asRead(event, now));
        }}
      />
      {say !== null && <NumberProblem id={problemId} box={box} text={say} />}
    </>
  );
}
