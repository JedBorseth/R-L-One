/**
 * The quote list's views: a server filter each; Mine and Expired narrow any of them. Apart from
 * `quote-list.tsx` because the quotes route's search parser, which ships in the entry chunk,
 * reads them.
 */
export const quoteTabs = [
  "all",
  "approval",
  "ai",
  "draft",
  "sent",
  "convert",
  "won",
  "lost",
] as const;
export type QuoteTab = (typeof quoteTabs)[number];
