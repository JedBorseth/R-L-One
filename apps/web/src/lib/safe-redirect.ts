const sameSite = "https://rl-one.invalid";

/**
 * Where sign-in may send the user back to: only a path on this site, so a crafted link can't
 * bounce a user to another one. The path is resolved the way the browser will resolve it, so
 * `/\host` and paths with tabs or newlines in them (which browsers read as `//host`) are
 * refused too. Anything else goes to the dashboard.
 */
export const safeRedirect = (target: string | undefined): string => {
  if (!target?.startsWith("/")) return "/";
  try {
    const url = new URL(target, sameSite);
    return url.origin === sameSite ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
};
