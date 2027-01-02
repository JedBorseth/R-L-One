import { AlertCircleIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { stillToSay } from "@/lib/is-that-right";
import { cn } from "@/lib/utils";

/** The form or dialog a refusal is about; outside one, the smallest part of the page with a box. */
export const areaOf = (note: HTMLElement): Element => {
  const form = note.closest('form, [role="dialog"], [role="alertdialog"]');
  if (form) return form;
  let at = note.parentElement;
  while (at && at.querySelector("input, textarea, select, [role=combobox]") === null) {
    at = at.parentElement;
  }
  return at ?? document.body;
};

/** A choice in a list: the list floats outside the form, over it. */
const CHOICE = '[role="option"], [role="menuitemradio"], [role="menuitemcheckbox"]';
const TICK = '[role="checkbox"], [role="switch"], [role="radio"]';
/** The buttons that save: what they ran into is said again, even in the same words. */
const SAVES =
  '[type="submit"], [data-slot="button"][data-variant="default"], [data-slot="button"][data-variant="destructive"]';
/** A form with a box it can't read isn't sent, so nothing new is said about it. */
const isStopped = (button: Element | null) =>
  button instanceof HTMLButtonElement &&
  button.type === "submit" &&
  button.form?.matches(":invalid") === true;
/** Checked as it is chosen, so what is said may be about this very file. */
const FILE = 'input[type="file"]';

/**
 * Scrolls a refusal into sight with the button that saves: in a form whose buttons scroll with it,
 * the refusal pushes them down past what shows. A button too far off to show with it stays put.
 */
const showWithButtons = (note: HTMLElement) => {
  const place = note.closest('[role="dialog"], [role="alertdialog"]') ?? areaOf(note);
  const buttons = [...place.querySelectorAll(SAVES)];
  const isAfter = (b: Element) =>
    (note.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const button = buttons.find(isAfter) ?? buttons.at(-1);
  const row = button?.closest('[data-slot$="-footer"]') ?? button;
  if (row) {
    const [a, b] = [note.getBoundingClientRect(), row.getBoundingClientRect()];
    const height = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top);
    if (height < window.innerHeight / 2) row.scrollIntoView({ block: "nearest" });
  }
  note.scrollIntoView({ block: "nearest" });
};

/** Calls `onEdit` when something in `area` is typed, ticked or chosen, `onSave` on a save. */
export const watchEdits = (area: Element, onEdit: () => void, onSave: () => void) => {
  const at = (event: Event) => (event.target instanceof Element ? event.target : null);
  const edited = (event: Event) => {
    const node = at(event);
    if (node && area.contains(node) && !node.matches(FILE)) onEdit();
  };
  const pressed = (event: Event) => {
    const node = at(event);
    if (!node) return;
    if (node.closest(CHOICE)) return onEdit();
    if (!area.contains(node)) return;
    if (node.closest(TICK)) onEdit();
    else if (node.closest(SAVES) && !isStopped(node.closest("button"))) onSave();
  };
  const keyed = (event: Event) => {
    if ((event as KeyboardEvent).key === "Enter" && at(event)?.closest(`${CHOICE}, [cmdk-root]`)) {
      onEdit();
    }
  };
  const sent = (event: Event) => {
    const node = at(event);
    if (node && (area.contains(node) || node.contains(area))) onSave();
  };
  const listeners = [
    ["input", edited],
    ["change", edited],
    ["click", pressed],
    ["keydown", keyed],
    ["submit", sent],
  ] as const;
  for (const [name, listener] of listeners) document.addEventListener(name, listener, true);
  return () => {
    for (const [name, listener] of listeners) document.removeEventListener(name, listener, true);
  };
};

/**
 * Why a form could not be saved, shown by its buttons. Every form shows its refusals with this:
 * one goes as soon as the form is edited, since it is about what was there before, and comes back
 * if the next save is refused too. Each time it scrolls itself and the buttons into view: on a long
 * form it can be past what shows, and the save would seem to do nothing. A save somebody went back
 * from, to change a number, was not refused: only other news in the message is said.
 */
export function Refusal({
  message,
  plain = false,
  id,
  className,
}: {
  readonly message: string | null | undefined;
  /** Words alone, for a tight place; else a coloured bar. */
  readonly plain?: boolean;
  readonly id?: string;
  readonly className?: string;
}) {
  const note = useRef<HTMLDivElement>(null);
  const [about, setAbout] = useState(message);
  const [edited, setEdited] = useState(false);
  /** Presses of a save, so one refused in the same words shows its reason again. */
  const [saves, setSaves] = useState(0);
  if (about !== message) {
    setAbout(message);
    setEdited(false);
  }
  useLayoutEffect(() => {
    if (!message || note.current === null) return;
    return watchEdits(
      areaOf(note.current),
      () => setEdited(true),
      () => {
        setEdited(false);
        setSaves((n) => n + 1);
      },
    );
  }, [message]);
  const said = stillToSay(message)?.message;
  const shown = Boolean(said) && !(edited && about === message);
  // On each save too: one refused in the same words changes nothing else here.
  useLayoutEffect(() => {
    if (shown && note.current) showWithButtons(note.current);
  }, [shown, message, saves]);
  if (!shown) return null;
  return (
    <div
      ref={note}
      id={id}
      role="alert"
      className={cn(
        "scroll-my-4 text-sm",
        plain
          ? "text-critical-ink"
          : "bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5",
        className,
      )}
    >
      {!plain && <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />}
      <span>{said}</span>
    </div>
  );
}
