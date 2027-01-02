import { defineConfig, devices } from "@playwright/test";
import { STAFF_STATE } from "./tests/auth.ts";

/**
 * Browser tests against a running stack. BASE_URL is required:
 * - `pnpm e2e` (repo root) boots `alchemy dev` and sets it;
 * - the deploy workflow sets it to the deployed website.
 */
const baseURL = process.env.BASE_URL;
if (!baseURL) {
  throw new Error("Set BASE_URL to the website URL, or run `pnpm e2e` from the repo root.");
}

/**
 * Set only for a run against a deployed site. A trace records every request with its headers and
 * cookies, and the HTML report embeds the traces, so such a run writes neither: a failure is read
 * in the job's log. Runs against `alchemy dev` hold nothing worth keeping private.
 */
const deployed = Boolean(process.env.TEST_SIGN_IN_SECRET);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // Locally, several agents run this suite at once, each with its own stack, and Playwright's
  // default (half the CPU threads per run) ran the machine out of memory. E2E_WORKERS overrides.
  // CI keeps the default (2 on its 4-CPU runners): 4 workers made the dev stack answer too
  // slowly and failed tests across the suite on 15-second waits.
  ...(process.env.CI ? {} : { workers: Number(process.env.E2E_WORKERS ?? 6) }),
  forbidOnly: !!process.env.CI,
  // CI retries once; .github/scripts/e2e-summary.mjs lists what only passed on retry.
  retries: process.env.CI ? 1 : 0,
  // CI sets this a few minutes below the job's timeout, so Playwright stops and reports what it
  // finished instead of the job being killed with no report.
  ...(process.env.E2E_GLOBAL_TIMEOUT_MINUTES
    ? { globalTimeout: Number(process.env.E2E_GLOBAL_TIMEOUT_MINUTES) * 60_000 }
    : {}),
  // A cold dev server compiles each page on its first visit, and many workers hit it at once:
  // the first loads can take several seconds before React hydrates.
  expect: { timeout: 30_000 },
  reporter: deployed
    ? [["list"], ["github"]]
    : process.env.CI
      ? [
          ["github"],
          ["html", { open: "never" }],
          ["json", { outputFile: "test-results/results.json" }],
        ]
      : "list",
  use: {
    baseURL,
    // "retain-on-failure" records every test and throws the recording away when it passes. CI
    // retries a failure, so there only the retry is recorded. Local runs have no retry.
    trace: deployed ? "off" : process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // Signs in once through the test-only route and saves the cookies (tests/auth.setup.ts).
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: STAFF_STATE },
      dependencies: ["setup"],
    },
  ],
});
