/**
 * What a box says once it is left (a red note under it) can push the button being pressed out from
 * under the pointer, and the browser then takes the press for no press at all: pressing Save
 * leaves the box first. So such a note waits until the press is over.
 */
let down = false;
const waiting: Array<() => void> = [];

const press = () => {
  down = true;
};
const release = () => {
  // The click comes after these, in the same go: what waits comes after the click.
  setTimeout(() => {
    down = false;
    for (const run of waiting.splice(0)) run();
  });
};

if (typeof document !== "undefined") {
  // A finger's press is heard twice, as a pointer's and then as a mouse's: it leaves the box then.
  for (const type of ["pointerdown", "mousedown"]) document.addEventListener(type, press, true);
  for (const type of ["pointerup", "pointercancel", "mouseup", "dragend"]) {
    document.addEventListener(type, release, true);
  }
  // Let go outside the window.
  window.addEventListener("blur", release);
}

/** Runs `show` now, or once the button or finger that is down is let go and its click is done. */
export const afterPress = (show: () => void): void => {
  if (down) waiting.push(show);
  else show();
};
