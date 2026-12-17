import { readCookie, writeCookie } from "@/lib/cookies";

/**
 * The list pages whose figures someone has hidden (`page-figures.tsx`): their paths, with
 * spaces between. One cookie per user, so people who share a computer each keep their own
 * choice, and the server renders the page as they left it. No Effect here: the route skeleton
 * reads this, and it is in the entry chunk the sign-in page loads.
 */
const cookieName = (userId: string) => `rl-one-hidden-figures-${userId}`;

const readHidden = (userId: string): ReadonlyArray<string> =>
  (readCookie(cookieName(userId)) ?? "").split(" ").filter(Boolean);

export const figuresHidden = (userId: string, page: string): boolean =>
  readHidden(userId).includes(page);

export const rememberFigures = (userId: string, page: string, shown: boolean): void => {
  const others = readHidden(userId).filter((p) => p !== page);
  writeCookie(cookieName(userId), (shown ? others : [...others, page]).join(" "));
};
