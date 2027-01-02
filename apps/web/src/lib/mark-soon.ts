/**
 * Marks what is in a box a moment from now, for what is typed next to replace it. Not once something
 * is typed in it: the 1 of 12 would be marked, and the 2 would replace it. What the box holds can't
 * tell, as it is still 9 after the first digit of 95 typed over a 9.
 */
export const markSoon = (
  box: Pick<HTMLInputElement, "addEventListener" | "matches" | "select">,
  soon: (mark: () => void) => unknown = setTimeout,
) => {
  let typed = false;
  const onTyped = () => {
    typed = true;
  };
  box.addEventListener("input", onTyped, { once: true });
  soon(() => {
    if (!typed && box.matches(":focus")) box.select();
  });
};
