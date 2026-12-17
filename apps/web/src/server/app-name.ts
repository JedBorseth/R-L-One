import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";

/** What this deploy calls itself, so a staging tab is never mistaken for the real RL One. */
export const getAppName = createServerFn({ method: "GET" }).handler(async () =>
  env.STAGE === "staging" ? "RL One (Staging)" : "RL One",
);
