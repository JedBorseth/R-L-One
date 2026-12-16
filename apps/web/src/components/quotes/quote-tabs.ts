/**
 * The quote list's views: a server filter each. Apart from `quote-list.tsx` because the
 * quotes route's search parser, which ships in the entry chunk, reads them.
 */
export const quoteTabs = ["all", "mine", "approval", "ai", "draft", "sent", "won", "lost"] as const;
export type QuoteTab = (typeof quoteTabs)[number];
