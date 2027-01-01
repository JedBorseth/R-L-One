import { type KeyboardEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { scanTarget } from "@/lib/touch-screen";

/** What a scanner types. A space or a symbol pressed on its own is for what has the focus. */
const SCANNED_KEY = /^[0-9A-Za-z#]$/;
/** What takes the keys typed in it, or types ahead in its own list. */
const TAKES_KEYS =
  'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"]';

/**
 * A box that is scanned into, one code after another. A scanner types a code and Enter in a few
 * hundredths of a second and waits for nothing, so each Enter ends one code, and a code that comes
 * while the one before is still being looked up or saved waits its turn: none is dropped, and none
 * runs into the next. What the box still shows is typed over by the next one, and a scan made with
 * the focus on a button, or nowhere, lands in the box.
 */
export function useScans({
  take,
  busy = false,
  unfinished = false,
}: {
  /** Does what one code asks for. The next one waits for it. An empty code is Enter on its own. */
  readonly take: (code: string) => unknown;
  /** A save is under way: what is scanned waits for it. */
  readonly busy?: boolean;
  /**
   * The last code still needs something from the person (where the pallet goes). Those waiting wait
   * for that too; with none waiting, a new one takes its place.
   */
  readonly unfinished?: boolean;
}) {
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState<ReadonlyArray<string>>([]);
  // As they are at the key press, which comes sooner than the next render.
  const queue = useRef<ReadonlyArray<string>>([]);
  const taking = useRef(false);
  const box = useRef<HTMLInputElement>(null);

  const setQueue = (next: ReadonlyArray<string>) => {
    queue.current = next;
    setWaiting(next);
  };
  const run = async (code: string) => {
    taking.current = true;
    try {
      await take(code);
    } finally {
      taking.current = false;
      // Drawn again, so the effect below looks at who is next with what `take` has changed.
      setQueue([...queue.current]);
    }
  };
  /** The first one waiting, whatever was being done with the last. */
  const next = () => {
    const [code, ...rest] = queue.current;
    if (code === undefined || taking.current) return;
    setQueue(rest);
    // Shown in the box, unless the one after it is being typed there.
    setText((now) => now || code);
    void run(code);
  };
  const goOn = useEffectEvent(next);
  // `waiting` is a new list whenever one was added or taken.
  useEffect(() => {
    if (!busy && !unfinished) goOn();
  }, [busy, unfinished, waiting]);

  /** One code, whole: scanned, or typed and sent with Enter or a button. */
  const scanned = (typed: string) => {
    const code = typed.trim();
    box.current?.focus();
    if (!busy && !taking.current && queue.current.length === 0) {
      box.current?.select();
      return void run(code);
    }
    setText("");
    if (code !== "") setQueue([...queue.current, code]);
  };

  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const to = box.current;
    const at = event.target;
    if (to === null || at === to || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.defaultPrevented || !SCANNED_KEY.test(event.key)) return;
    if (at instanceof Element && at.closest(TAKES_KEYS) !== null) return;
    // Behind a dialog, or gone from the screen.
    if (!to.checkVisibility() || to.closest('[aria-hidden="true"], [inert]') !== null) return;
    to.focus();
    to.select();
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  return {
    text,
    setText,
    /** Empties the box once `code` is done with, unless the next one is being typed in it. */
    clear: (code: string) => setText((now) => (now.trim() === code ? "" : now)),
    waiting,
    next,
    scanned,
    /** Spread on the `Input`, which also says what to do as it is typed in (`setText`). */
    boxProps: {
      ...scanTarget,
      ref: box,
      reads: "text",
      autoComplete: "off",
      value: text,
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!event.repeat) scanned(event.currentTarget.value);
      },
    } as const,
  };
}
