import { type ItemGap, itemGapsText, NO_PIECES_TEXT } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";

/** What follows from what the item lacks, said where its job is about to be made or its board bought. */
const consequence = (gaps: ReadonlyArray<ItemGap>) => {
  const others = gaps.filter((g) => g !== "pieces");
  if (gaps.includes("pieces")) {
    return `${NO_PIECES_TEXT}: its job sheet can't show what to cut, and the sheets it needs can't be worked out.${
      others.length > 0 ? ` It also has no ${bare(others)}.` : ""
    }`;
  }
  return `This item has no ${bare(others)} on file: ${
    others.length === 1 && others[0] === "route"
      ? "its job has no steps to plan or book."
      : "its job sheet and board order will be missing it."
  }`;
};

/** "blank size, board or route". */
const bare = (gaps: ReadonlyArray<ItemGap>) =>
  itemGapsText(gaps).replace(/\ba /g, "").replace(/ and /, " or ");

/**
 * What the item has no record of (`ItemGap`), with a link to put it on file. Nothing when it has
 * everything.
 */
export function ItemGapsNote({
  gaps,
  specNo,
  newTab = false,
}: {
  readonly gaps: ReadonlyArray<ItemGap>;
  readonly specNo: string | null;
  /** Keeps what is being typed on this page. */
  readonly newTab?: boolean;
}) {
  if (gaps.length === 0) return null;
  return (
    <p role="note" aria-label="Missing on the item" className="text-warning-ink flex gap-2 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {consequence(gaps)}{" "}
        {specNo !== null && (
          <Link
            to="/specs/$specNo"
            params={{ specNo }}
            className="font-medium underline underline-offset-2"
            {...(newTab ? { target: "_blank" } : {})}
          >
            Complete the item
          </Link>
        )}
      </span>
    </p>
  );
}

/** A board line whose sheets can't be worked out, since its partition has no pieces on file. */
export const lacksPieces = (p: { readonly problem: string | null }) =>
  p.problem?.startsWith(NO_PIECES_TEXT) ?? false;
