import { toast } from "sonner";
import { anyFormEditing } from "./editing";

/**
 * What happens when a part of RL One loaded on demand (`preloadable`) doesn't arrive. A tab left
 * open across a deploy asks for the old build's files, which are gone (docs/ci.md, "What browsers
 * download after a deploy"). The page reloads itself once, to the same address, and gets the new
 * build; with anything typed on it that isn't saved, it stays as it is and says to reload.
 *
 * A whole screen that is missing is the router's to reload (`lazyRouteComponent`), and by then
 * the page before it has asked about its unsaved work.
 */

/** What Chrome and Edge, Firefox, and Safari say of an import whose file doesn't load. */
const MISSING =
  /^(Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed)/i;

export const isMissingChunk = (error: unknown): error is Error =>
  error instanceof Error && MISSING.test(error.message);

/**
 * Boxes that hold work. Not a menu's search (`command-input`): the ⌘K menu that asked for a form
 * is still fading out, with what was searched for in it, when the form turns out to be missing.
 */
const TEXT_BOXES =
  "textarea, input:not([type=checkbox], [type=radio], [type=search], [type=button], [type=submit], [type=hidden], [data-slot=command-input])";

/**
 * Whether a reload could lose something. Forms that guard their changes answer for themselves, the
 * way they do when the tab is closed; any other box with something in it is taken as typed.
 */
const mayHoldWork = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return (
    leaving.defaultPrevented ||
    anyFormEditing() ||
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_BOXES)].some(
      (box) => box.value !== "" && !box.readOnly && !box.disabled,
    )
  );
};

/** Whether the server can be reached: a reload with no connection would lose the page. */
const serverAnswers = () =>
  fetch("/icons/icon-192.png", { method: "HEAD", cache: "no-store" }).then(
    () => true,
    () => false,
  );

const TRIED = "rl-one:reloaded-for:";

/** True the first time this file is missing in this tab, so the page never reloads in a loop. */
const firstTime = (error: Error) => {
  try {
    const key = TRIED + error.message;
    if (sessionStorage.getItem(key) !== null) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    // Without storage there is no telling whether it reloaded already.
    return false;
  }
};

const say = (title: string, description: string) =>
  toast.error(title, {
    id: "missing-chunk",
    description,
    duration: Number.POSITIVE_INFINITY,
    // A form that guards its changes has the browser ask first.
    action: { label: "Reload", onClick: () => window.location.reload() },
  });

/** Reloads the page once, or says why something didn't open and leaves the page alone. */
export const handleMissingChunk = async (error: Error): Promise<void> => {
  if (!(await serverAnswers())) {
    say("That part of RL One didn't load", "Check the connection, then try again.");
  } else if (mayHoldWork()) {
    say(
      "RL One was updated while this page was open",
      "Save what you are doing, then reload the page to open this.",
    );
  } else if (firstTime(error)) {
    window.location.reload();
  } else {
    say("That part of RL One didn't load", "Try again in a minute, or reload the page.");
  }
};
