import { CalendarIcon } from "lucide-react";
import * as React from "react";
import { flushSync } from "react-dom";
import { NumberProblem } from "@/components/ui/number-problem";
import { answering, type Problems, typeInto, useProblem } from "@/components/ui/plain-input";
import { markSoon } from "@/lib/mark-soon";
import {
  dateLimitProblem,
  partAt,
  plantToday,
  readDate,
  shownDate,
  stepDate,
  wholeDate,
} from "@/lib/typed-date";
import { sayStopped } from "@/lib/unread-number";
import { cn } from "@/lib/utils";

/**
 * What is being typed, the date the screen was last told of it, and the `value` the screen
 * answered with (`NOT_YET` until it has).
 */
interface Draft {
  readonly typed: string;
  readonly given: string;
  held: unknown;
}
const NOT_YET = Symbol("not yet");

const isLive = (draft: Draft, value: unknown) =>
  draft.held === NOT_YET || Object.is(draft.held, value) || String(value ?? "") === draft.given;

const hasMouse = () => window.matchMedia("(pointer: fine)").matches;

/** The event as a screen sees it: its box holds an ISO date, or nothing. */
const holding = <E extends React.SyntheticEvent<HTMLInputElement>>(event: E, iso: string): E => {
  const box = answering(event.currentTarget, { value: iso });
  return answering(event, { target: box, currentTarget: box });
};

/**
 * A date box: `<Input type="date">`. It is a text box that reads dates the ways staff write them
 * (`lib/typed-date.ts`), with the browser's calendar to pick from, because the browser's own
 * date box drops the "/" and takes 1/15/27 for November 5.
 *
 * The screen hears only of whole dates (ISO) and of a box emptied. While typing on could still
 * make it another date ("1/1" on the way to "1/15") it waits until the box is left or Enter is
 * pressed. What can't be read stays in the box, marked, and stops the save as a number does.
 */
export function DateBox({
  className,
  value,
  min,
  max,
  ref,
  onProblem,
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  onMouseDown,
  onClick,
  onInvalid,
  type: _type,
  "aria-invalid": ariaInvalid,
  "aria-describedby": describedBy,
  ...props
}: React.ComponentProps<"input"> & Problems) {
  const problemId = React.useId();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const held = Array.isArray(value) ? undefined : value;
  const controlled = held !== undefined;
  const live = draft !== null && (!controlled || isLive(draft, held));
  if (draft !== null && !live) setDraft(null);
  React.useLayoutEffect(() => {
    if (draft && (draft.held === NOT_YET || String(held ?? "") === draft.given)) draft.held = held;
  });

  const off = props.disabled === true || props.readOnly === true;
  const given = String(held ?? "");
  const shown = live ? draft.typed : shownDate(given);
  const read = live ? readDate(shown, plantToday()) : null;
  const problem = off ? null : (read?.problem ?? null);
  const iso = live ? (read?.iso ?? "") : given;
  const limit = off || iso === "" ? null : dateLimitProblem(iso, { min, max });
  const { box, setBox, leave, say } = useProblem({ ref, problem, limit, onProblem });

  /** Puts a date in the box as if it had been typed whole, so the screen hears of it. */
  const put = (next: string) => {
    if (box.current === null) return;
    typeInto(box.current, next === "" ? "" : wholeDate(next));
    typedIn.current = false;
    if (controlled) setDraft(null);
    else setDraft({ typed: shownDate(next), given: next, held });
  };

  /** The typing is done: the screen hears of a date held back, and the box shows it whole. */
  const finish = () => {
    if (problem === null) typedIn.current = false;
    if (!live) return;
    if (problem !== null) leave();
    else if (iso !== given) put(iso);
    else setDraft(controlled ? null : { typed: shownDate(iso), given: iso, held });
  };

  /** Whether the date has been typed in since it was last whole: typing on then goes on with it. */
  const typedIn = React.useRef(false);
  /** Whether the box has been clicked or typed in since it was entered. */
  const settledIn = React.useRef(false);

  const [picking, setPicking] = React.useState(false);
  const calendar = React.useRef<HTMLInputElement>(null);
  const openCalendar = () => {
    if (off) return;
    // Not on a touch screen, whose keyboard would come up over the calendar.
    if (hasMouse()) box.current?.focus();
    flushSync(() => setPicking(true));
    try {
      calendar.current?.showPicker();
    } catch {
      // A browser that won't open one here: the date can still be typed.
      box.current?.focus();
    }
  };

  const step = (node: HTMLInputElement, by: number) => {
    const from = iso === "" && problem === null ? null : iso;
    if (from === "") return;
    const all = node.selectionStart === 0 && node.selectionEnd === node.value.length;
    const at = all || node.value !== shownDate(iso) ? null : (node.selectionStart ?? 0);
    const part = at === null ? "day" : partAt(node.value, at).part;
    const next = from === null ? plantToday() : stepDate(from, part, by);
    if (dateLimitProblem(next, { min, max }) !== null) return;
    flushSync(() => put(next));
    if (at === null) return node.select();
    const { start, end } = partAt(node.value, at);
    node.setSelectionRange(start, end);
  };

  // These listen on the box itself, so that what the screen does on Enter, on leaving the box, or
  // in a shortcut of the page already has the date: React calls its handlers only after them.
  const keys = (event: KeyboardEvent) => {
    const node = box.current;
    if (node === null || event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const arrow = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (event.key === "Enter" || (command && event.key.toLowerCase() === "s")) {
      if (problem !== null && event.key === "Enter") event.preventDefault();
      flushSync(finish);
    } else if (event.key === "F4" || (event.altKey && arrow === -1)) {
      event.preventDefault();
      openCalendar();
    } else if (arrow !== 0 && !off && !command && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      settledIn.current = true;
      step(node, arrow);
    } else if (/^\d$/.test(event.key) && !command && !event.altKey && !typedIn.current) {
      // A digit before or after a whole date begins another date: 01/15/27 with a 2 is no date.
      const at = node.selectionStart === node.selectionEnd ? node.selectionStart : null;
      const atEnd = at === 0 || at === node.value.length;
      if (atEnd && iso !== "" && node.value === shownDate(iso)) node.select();
    }
  };
  const latest = React.useRef({ keys, finish });
  React.useLayoutEffect(() => {
    latest.current = { keys, finish };
  });
  React.useLayoutEffect(() => {
    const node = box.current;
    if (node === null) return;
    const onKey = (event: KeyboardEvent) => latest.current.keys(event);
    const onLeave = () => latest.current.finish();
    node.addEventListener("keydown", onKey);
    node.addEventListener("focusout", onLeave);
    return () => {
      node.removeEventListener("keydown", onKey);
      node.removeEventListener("focusout", onLeave);
    };
  }, [box]);

  /**
   * The first click in the box selects the date, so typing replaces it, also when the box was
   * entered before the click, as a dialog does on opening. The next one places the cursor.
   */
  const entering = React.useRef(false);

  return (
    <>
      <span
        data-slot="input"
        className={cn(
          "relative inline-flex h-(--control-h) w-full min-w-0 items-center gap-1.5 rounded-md border border-input bg-transparent px-(--control-px) text-base shadow-xs transition-[color,box-shadow] md:text-sm dark:bg-input/30",
          "has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring/50",
          "has-[input[aria-invalid=true]]:border-destructive has-[input[aria-invalid=true]]:ring-destructive/20 dark:has-[input[aria-invalid=true]]:ring-destructive/40",
          "has-[input:disabled]:pointer-events-none has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50",
          className,
        )}
      >
        <span className="relative flex h-full min-w-0 flex-1">
          <input
            placeholder="MM/DD/YY"
            autoComplete="off"
            aria-keyshortcuts="Alt+ArrowDown"
            {...props}
            ref={setBox}
            type="text"
            {...(controlled || live ? { value: shown } : {})}
            data-unread={problem ?? undefined}
            aria-invalid={say !== null || ariaInvalid}
            aria-describedby={say !== null ? problemId : describedBy}
            className="placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground tabular h-full w-full min-w-0 bg-transparent outline-none"
            onInvalid={(event) => {
              const node = event.currentTarget;
              if (!node.checkVisibility()) sayStopped(node, node.validationMessage);
              onInvalid?.(event);
            }}
            onChange={(event) => {
              typedIn.current = true;
              settledIn.current = true;
              const typed = event.currentTarget.value;
              const now = readDate(typed, plantToday());
              if (now !== null && !(now.iso !== null && now.settled)) {
                setDraft({ typed, given, held });
                return;
              }
              const next = now?.iso ?? "";
              // One put in whole, year first (pasted), is shown as the others are.
              const whole = typed.trim() === next ? shownDate(next) : typed;
              setDraft({ typed: whole, given: next, held: NOT_YET });
              onChange?.(holding(event, next));
            }}
            onMouseDown={(event) => {
              const focused = document.activeElement === event.currentTarget;
              entering.current = !focused || !settledIn.current;
              // Pressed on a date that is all selected, the browser puts the cursor there after the
              // click is over. Told not to, it leaves it selected. A finger's press is let be, as it
              // also brings the keyboard back, and the date is selected after it.
              if (
                focused &&
                entering.current &&
                problem === null &&
                event.button === 0 &&
                hasMouse()
              ) {
                event.preventDefault();
                event.currentTarget.select();
              }
              onMouseDown?.(event);
            }}
            onClick={(event) => {
              const node = event.currentTarget;
              // Not one left half typed: that is there to be finished.
              if (entering.current && problem === null) {
                if (node.selectionStart === node.selectionEnd) node.select();
                else if (!hasMouse()) markSoon(node);
              }
              entering.current = false;
              settledIn.current = true;
              onClick?.(event);
            }}
            onFocus={(event) => {
              settledIn.current = false;
              if (problem === null) event.currentTarget.select();
              onFocus?.(event);
            }}
            onBlur={(event) => {
              // The screen is not told of one it can't have, as for a number.
              if (problem === null) onBlur?.(holding(event, iso));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && problem !== null) return;
              onKeyDown?.(holding(event, iso));
            }}
          />
          {read?.iso != null && read.rest !== "" && (
            <span
              aria-hidden
              className="tabular pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre"
            >
              <span className="invisible">{shown}</span>
              <span className="text-muted-foreground">{read.rest}</span>
            </span>
          )}
        </span>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={off}
          title="Calendar (Alt and the down arrow)"
          className="text-muted-foreground hover:text-foreground -mr-1 shrink-0 p-0.5"
          onMouseDown={(event) => event.preventDefault()}
          onClick={openCalendar}
        >
          <CalendarIcon className="size-3.5" />
        </button>
        {picking && (
          // Only its calendar is used. It belongs to no form, so it never stops one being sent.
          <input
            ref={calendar}
            type="date"
            form=""
            tabIndex={-1}
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full opacity-0"
            value={iso}
            min={min}
            max={max}
            onChange={(event) => {
              event.stopPropagation();
              put(event.currentTarget.value);
            }}
          />
        )}
      </span>
      {say !== null && <NumberProblem id={problemId} box={box} text={say} />}
    </>
  );
}
