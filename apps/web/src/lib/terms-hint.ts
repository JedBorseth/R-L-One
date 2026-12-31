import { termsInWords } from "@rl-one/domain";

/** Under a payment terms field: the due date the words typed give, or that they give none. */
export const termsHint = (terms: string): string | undefined =>
  terms.trim() === ""
    ? undefined
    : termsInWords(terms) || "No due date: RL One reads no number of days in it, e.g. Net 30";
