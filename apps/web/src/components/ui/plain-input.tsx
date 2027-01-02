import * as React from "react";
import { afterPress } from "@/lib/after-press";
import { sayCut } from "@/lib/cut-paste";
import { SHOW_UNREAD, sayStopped } from "@/lib/unread-number";
import { cn } from "@/lib/utils";

/** What `Input` and the boxes it is made of share (`input.tsx`, `date-box.tsx`). */

/** Sets an input's value as typing would, so React's `onChange` sees it. */
export const typeInto = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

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

/** The event as a screen sees it: its box answers `answers`, whatever way they were typed. */
export const holding = <E extends React.SyntheticEvent<HTMLInputElement>>(
  event: E,
  answers: Readonly<Record<string, unknown>>,
): E => {
  const box = answering(event.currentTarget, answers);
  return answering(event, { target: box, currentTarget: box });
};

/**
 * What is being typed, what the screen was last told of it, and the `value` the screen answered
 * with (`NOT_YET` until it has).
 */
interface Draft {
  readonly typed: string;
  readonly given: string;
  held: unknown;
}
export const NOT_YET = Symbol("not yet");

/** A box's draft, dropped once the screen no longer holds what the draft gave it. */
export const useDraft = (value: React.ComponentProps<"input">["value"]) => {
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const held = Array.isArray(value) ? undefined : (value as string | number | undefined);
  const controlled = held !== undefined;
  const stands =
    !controlled ||
    draft?.held === NOT_YET ||
    Object.is(draft?.held, held) ||
    String(held ?? "") === draft?.given;
  const live = stands ? draft : null;
  if (draft !== null && live === null) setDraft(null);
  return { draft, setDraft, held, controlled, live };
};

/** The browser says why a form was not sent beside the box, but not for one out of sight. */
export const sayIfHidden = (node: HTMLInputElement) => {
  if (!node.checkVisibility()) sayStopped(node, node.validationMessage);
};

/** What a box that reads what is typed can be told besides an input's own properties. */
export type Problems = {
  /**
   * For a box in a form that says what is wrong itself: told why what is typed can't be read,
   * null once it can, and whether to say it yet (not while it is still being typed). The box
   * then shows no message of its own.
   */
  readonly onProblem?: ((problem: string | null, say: boolean) => void) | undefined;
};

/**
 * Keeps a box that can't read what is in it from being saved around: a form isn't sent while
 * there is a `problem` (or the number or date is past its `limit`), and a main button that is
 * stopped (`lib/unread-number.ts`) makes the box say why.
 */
export const useProblem = ({
  ref,
  problem,
  limit,
  onProblem,
}: Problems & {
  readonly ref: React.Ref<HTMLInputElement> | undefined;
  readonly problem: string | null;
  readonly limit: string | null;
}) => {
  const box = React.useRef<HTMLInputElement | null>(null);
  const setBox = React.useCallback(
    (node: HTMLInputElement | null) => {
      box.current = node;
      if (typeof ref === "function") return ref(node);
      if (ref) ref.current = node;
    },
    [ref],
  );
  const [left, setLeft] = React.useState(false);
  /** The box is left, so it says what is wrong: once the button being pressed has been pressed. */
  const leave = React.useCallback(() => afterPress(() => setLeft(true)), []);
  if (left && problem === null) setLeft(false);

  React.useLayoutEffect(() => {
    // A form refuses to be sent while this is set, as it does for the browser's own boxes.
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

  /** What the box itself is to say now; null when nothing, or when its form says it. */
  const say = left && onProblem === undefined ? problem : null;
  return { box, setBox, leave, say };
};

export function PlainInput({ className, type, onPaste, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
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
