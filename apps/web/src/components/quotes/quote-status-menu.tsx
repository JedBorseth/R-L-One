import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { awaitsConversion, type Quote, type QuoteSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronDownIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";
import { quoteQuery } from "@/rpc/quotes";
import { waitsForApprover } from "./approval-bar";
import { QuoteStandingBadge, quoteStanding } from "./editor/badges";

/** What can be done to a quote from its status. */
export type QuoteStatusAction =
  | "convert"
  | "submit"
  | "approve"
  | "send"
  | "won"
  | "lost"
  | "undo"
  | "takeBack";

type Access = ReturnType<typeof useAccess>;

/** What converting makes for this person: the order too only with `orders.edit`. */
export const convertLabel = (access: Access) =>
  access.can("orders.edit") ? "Convert to order" : "Convert to item";

/** Whether a quote can become an item and order, by this user. */
export const mayConvert = (access: Access, quote: QuoteSummary) =>
  access.canCall("convertQuote") &&
  quote.specNo === null &&
  quote.status !== "lost" &&
  quote.replacedBy === null;

interface Choice {
  readonly action: QuoteStatusAction;
  readonly label: string;
  /** What it means, or why it can't be done yet. */
  readonly hint: string;
  readonly blocked?: boolean;
}

/** Where a quote marked won or lost goes back to. */
const undoneStatus = (quote: Quote) => (quote.sentAt === null ? "draft" : "sent");

/** The changes this user may make to a quote as it stands, most likely first. */
export const quoteStatusChoices = (
  access: Access,
  quote: Quote,
  /** Whether "approve" can be offered: there is somewhere to look the quote over from here. */
  canReview: boolean,
): ReadonlyArray<Choice> => {
  const choices: Array<Choice> = [];
  const held = quote.aiUnreviewed
    ? "Check it against its file first"
    : quote.needsApproval
      ? quote.approvalStatus === "submitted"
        ? "Waiting for approval"
        : "Needs approval first"
      : null;
  const noCustomer = quote.customerCode === null ? "Pick its customer first" : null;
  const add = (
    action: QuoteStatusAction,
    label: string,
    hint: string,
    blocked: string | null = null,
  ) =>
    choices.push(
      blocked === null ? { action, label, hint } : { action, label, hint: blocked, blocked: true },
    );
  const canSet = access.canCall("setQuoteStatus");
  const open = quote.status === "draft" || quote.status === "sent";

  if (mayConvert(access, quote)) {
    // One that rebuilds an item may keep the item's prices, which nobody has to approve.
    if (quote.rebuild !== null) {
      add("convert", `Apply to item ${quote.rebuild.specNo}…`, "Shows old against new first");
    } else {
      add(
        "convert",
        convertLabel(access),
        access.can("orders.edit")
          ? "Makes the item and the order"
          : "Makes the item, to approve and then order",
        held ?? noCustomer,
      );
    }
  }
  if (open) {
    if (
      canReview &&
      quote.canApprove &&
      !quote.aiUnreviewed &&
      quote.approvalStatus !== "approved" &&
      access.canCall("decideQuote")
    ) {
      add("approve", "Approve…", "Look it over, then approve or send back");
    }
    if (
      quote.needsApproval &&
      !quote.canApprove &&
      !quote.aiUnreviewed &&
      quote.approvalStatus !== "submitted" &&
      access.canCall("submitQuote")
    ) {
      add(
        "submit",
        "Submit for approval…",
        quote.rebuildsItem ? "To use its prices or send it" : "An approver is told",
        noCustomer,
      );
    }
    if (quote.status === "draft" && access.canCall("sendQuote")) {
      add("send", "Sent…", "Email it, or say who has the prices", held ?? noCustomer);
    }
  }
  if (canSet && open) {
    add("won", "Won…", "They said yes; convert it later", held ?? noCustomer);
  }
  if (canSet && (open || awaitsConversion(quote))) {
    add(
      "lost",
      "Lost…",
      "Say why",
      waitsForApprover(quote) ? "Waiting for approval; withdraw it first" : null,
    );
  }
  if (canSet && (quote.status === "lost" || awaitsConversion(quote))) {
    add(
      "undo",
      quote.status === "lost" ? "Not lost" : "Not won yet",
      `Back to ${undoneStatus(quote)}`,
    );
  }
  if (quote.canTakeBackApproval && access.canCall("takeBackQuoteApproval")) {
    add("takeBack", "Take back approval…", "It waits for approval again");
  }
  return choices;
};

/** Puts a quote marked won or lost back to where it was. */
export function useUndoDecision(onChanged: (quote: Quote) => void) {
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const undo = async (quote: Quote) => {
    setPending(true);
    const exit = await setStatus({
      payload: { quoteNo: quote.quoteNo, status: undoneStatus(quote) },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `Quote ${quote.reference} is ${quote.status === "lost" ? "open again" : "not won yet"}`,
      );
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't change the quote", { description: describeExit(exit) });
  };
  return { undo, pending };
}

/**
 * A quote's status, as a button that changes it: on the quote and on every row of the quotes
 * list. The menu lists each change open to this user with what it means, and one that has to
 * wait says what for. A list row holds only a summary, so the menu reads the quote as it opens.
 */
export function QuoteStatusMenu({
  quote,
  full,
  disabled = false,
  canReview = false,
  onPick,
}: {
  readonly quote: QuoteSummary;
  /** The whole quote, where it is loaded already. */
  readonly full?: Quote;
  readonly disabled?: boolean;
  readonly canReview?: boolean;
  readonly onPick: (action: QuoteStatusAction, quote: Quote) => void;
}) {
  const access = useAccess();
  const { label, tone } = quoteStanding(quote);
  const mayChange =
    access.canCall("setQuoteStatus") ||
    access.canCall("sendQuote") ||
    access.canCall("convertQuote") ||
    access.canCall("decideQuote");
  if (!mayChange || quote.replacedBy !== null) return <QuoteStandingBadge quote={quote} />;
  return (
    // The row behind opens the quote on a click, and a menu's clicks reach it too.
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the menu inside handles the keyboard.
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`Status of quote ${quote.reference}: ${label}. Change it`}
          className="focus-visible:ring-ring/50 inline-flex cursor-pointer rounded-full outline-none hover:brightness-95 focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-60 dark:hover:brightness-125"
        >
          <StatusBadge tone={tone} className="pr-1.5">
            {label}
            <ChevronDownIcon className="size-3.5 opacity-70" aria-hidden />
          </StatusBadge>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          {full ? (
            <Choices quote={full} canReview={canReview} onPick={onPick} />
          ) : (
            <LoadedChoices quoteNo={quote.quoteNo} canReview={canReview} onPick={onPick} />
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function LoadedChoices({
  quoteNo,
  ...rest
}: {
  readonly quoteNo: number;
  readonly canReview: boolean;
  readonly onPick: (action: QuoteStatusAction, quote: Quote) => void;
}) {
  const result = useAtomValue(quoteQuery(quoteNo));
  if (AsyncResult.isSuccess(result)) return <Choices quote={result.value} {...rest} />;
  return (
    <p className="text-muted-foreground px-2 py-1.5 text-sm">
      {AsyncResult.isFailure(result) ? "Couldn't load the quote." : "Loading…"}
    </p>
  );
}

function Choices({
  quote,
  canReview,
  onPick,
}: {
  readonly quote: Quote;
  readonly canReview: boolean;
  readonly onPick: (action: QuoteStatusAction, quote: Quote) => void;
}) {
  const access = useAccess();
  const choices = quoteStatusChoices(access, quote, canReview);
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
        {quote.specNo !== null
          ? quote.salesOrderNo === null
            ? `Item ${quote.specNo} was made from it, so it stays won.`
            : `Order ${quote.salesOrderNo} was made from it, so it stays won. Cancel the order if they changed their mind.`
          : choices.length === 0
            ? "You can't change this quote's status."
            : `Quote ${quote.reference} is now: ${quoteStanding(quote).label}`}
      </DropdownMenuLabel>
      {choices.map((c, i) => (
        <Fragment key={c.action}>
          {i === 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem
            disabled={c.blocked === true}
            className="flex-wrap justify-between gap-x-4 gap-y-0"
            onSelect={() => onPick(c.action, quote)}
          >
            <span className="font-medium">{c.label}</span>
            <span className="text-muted-foreground text-xs">{c.hint}</span>
          </DropdownMenuItem>
          {c.action === "convert" && choices.length > 1 && <DropdownMenuSeparator />}
        </Fragment>
      ))}
    </>
  );
}
