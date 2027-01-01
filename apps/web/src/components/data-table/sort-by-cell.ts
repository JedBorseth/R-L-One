import { Children, isValidElement, type ReactNode } from "react";

/**
 * The words a cell shows, found in what it is made of: text, numbers, and the text inside its
 * elements. A cell component with no children (`<CustomerCell code name />`) says what it was given.
 */
export const wordsIn = (node: ReactNode): string => {
  const words: Array<string> = [];
  const read = (part: ReactNode) => {
    if (typeof part === "string" || typeof part === "number") {
      const text = String(part).trim();
      if (text !== "") words.push(text);
      return;
    }
    if (Array.isArray(part)) return Children.forEach(part, read);
    if (!isValidElement(part)) return;
    const { children, ...given } = part.props as { readonly children?: ReactNode };
    if (children !== undefined && children !== null && typeof children !== "function") {
      return read(children);
    }
    if (typeof part.type === "string") return;
    for (const [name, value] of Object.entries(given)) {
      if (NOT_WORDS.test(name)) continue;
      if (typeof value === "string" || typeof value === "number") read(value);
    }
  };
  read(node);
  return words.join(" ");
};

/** Props that say how a thing looks or where it goes, not what it says. */
const NOT_WORDS =
  /^(className|style|id|key|tone|variant|size|kind|to|href|type|role|title|label|aria-.*|data-.*)$/;

const DATE = /^(\d{2})\/(\d{2})\/(\d{2})\b(.*)$/;
const FIGURE = /^[-(]?\$?\s?-?(\d[\d,]*(?:\.\d+)?|\.\d+)/;

/**
 * What a cell's words sort by: a date by year, month and day, a figure by its size ("$1,234.50"),
 * and a dash, which stands for nothing, as nothing.
 */
export const sortableWords = (words: string, numeric = false): string | number | null => {
  if (/^[—–-]?$/.test(words)) return null;
  const date = DATE.exec(words);
  if (date) return `${date[3]}-${date[1]}-${date[2]}${date[4]}`;
  const figure = FIGURE.exec(words);
  if (figure && (numeric || figure[0].length === words.length)) {
    const size = Number(figure[1]?.replaceAll(",", ""));
    return /^[-(]|^\$\s?-/.test(words) ? -size : size;
  }
  return words;
};
