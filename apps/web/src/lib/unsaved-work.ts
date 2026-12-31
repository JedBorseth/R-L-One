import { hasCommentDrafts } from "./comment-drafts";
import { anyFormEditing } from "./editing";

/**
 * Boxes that hold work. Not a menu's search (`command-input`): the ⌘K menu that asked for a form
 * is still fading out, with what was searched for in it, when the form turns out to be missing.
 */
const TEXT_BOXES =
  "textarea, input:not([type=checkbox], [type=radio], [type=search], [type=button], [type=submit], [type=hidden], [data-slot=command-input])";

/**
 * Whether loading the page again could lose something typed. Forms that guard their changes answer
 * for themselves, the way they do when the tab is closed; any other box with something in it is
 * taken as typed, and so is a comment left half written on another tab.
 */
export const mayHoldWork = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return (
    leaving.defaultPrevented ||
    anyFormEditing() ||
    hasCommentDrafts() ||
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_BOXES)].some(
      (box) => box.value !== "" && !box.readOnly && !box.disabled,
    )
  );
};
