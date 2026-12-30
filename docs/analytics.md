# Usage analytics

Production RL One sends usage analytics to PostHog (US cloud, the organisation's
"Default project"): which screens staff open, what they click and save, replays of their
sessions, and the errors their browser hits. Staging, `pnpm dev`, the browser tests and the
customers' order-status pages (`/s/`) send nothing. Staff read about it in the help page
[What RL One records about how it's used](../skills/rl-one/help/general/usage-analytics.md).

## How it is switched on

The `POSTHOG_KEY` GitHub variable holds the project's key (`phc_…`). It is a public project
key, the kind PostHog puts in browsers, not a secret. The Deploy workflow passes it only when
it deploys `prod` ([ci.md](ci.md)); CI's staging deploy never sees it. Without the key both
workers behave as if analytics did not exist.

- The website gets it as `POSTHOG_KEY` (`infra/analytics.ts`) and hands it to the browser with
  the signed-in user (`getSessionUser`, `analyticsKey`).
- The backend reads it in its init (`analyticsFromConfig`, `apps/server/src/shared/Analytics.ts`),
  so the deploy binds it to the worker.

## The browser

`apps/web/src/lib/analytics.ts`, started by the staff layout (`useAnalytics` in `_staff.tsx`).
The SDK (`posthog-js`) is imported on the first staff page, so the sign-in page and the entry
chunk never carry it. Calls go to `/ingest/…` on RL One itself (`routes/ingest/$.ts`), which
passes them on to PostHog without RL One's cookies, so ad blockers leave them alone.

- **People** are identified by their staff user id, with their roles as a person property.
  Names and emails are never sent. While an admin previews a role, events carry `preview_role`.
- **Screens**: one `$pageview` for each screen opened, once the router has settled on it
  (`watchScreens`, `apps/web/src/lib/arrival.ts`), with `screen` (the route pattern without
  `/_staff`, such as `/orders/$orderNo`), `section` (the sidebar entry's title) and `via`, how
  they got there: `sidebar`, `search` (the ⌘K menu), `link`, `action` (a button or a row),
  `back`, `forward`, or `load` (the first page of a visit, or a reload). A filter or tab on the
  same address isn't another view. Until 21 December 2026 most views were sent twice, the first
  with the screen before it, and none has `via`: leave those days out of counts.
- **Searches that find nothing**: `search_found_nothing`, with `search` saying which one
  (`command menu` or `order items`), when someone closes it with nothing found. What they typed
  is never sent.
- **Clicks** are autocaptured with `mask_all_text` and `mask_all_element_attributes`: which
  element, never its text.
- **Replays** mask all text (`maskTextSelector: "*"`) and every input, and block images,
  canvases, videos and frames. Attributes that hold words (labels, tooltips, placeholders) are
  starred out and links keep only their path (`replayAttribute`). Console logs and network
  requests are not recorded. Nothing was replayed before 30 December 2026: the setting that
  turned feature flags off also stopped the SDK reading the project's settings, which is where
  replay is switched on.
- **Addresses** lose their query string and fragment before they are sent
  (`withoutQueryStrings`), since list searches put what was typed there.
- **Errors**: uncaught exceptions are captured (`capture_exceptions`).
- Feature flags, surveys, product tours, conversations, web experiments, heatmaps, dead clicks
  and web vitals are off. Flags are turned off with `advanced_disable_feature_flags`; never use
  `advanced_disable_flags`, which stops replays too.
- Signing out calls `posthog.reset()`, so the next person on a shared machine starts afresh.

## The backend

Every write RPC that succeeds is sent as an event named after the RPC (`createCustomer`,
`updateSalesOrder`, …) once its transaction has committed, by the `Authentication`
middleware (`recordUse`). It carries `via` (`screen`, or `claude` when the website's MCP
endpoint made the call, marked by the `x-rl-one-via` header the `/rpc` proxy strips from
browsers), the user's `roles` and `preview_role`. It goes through `afterCommit`, so it runs in
`waitUntil` after the answer has gone out and never slows or fails a save. Reads are not sent:
the browser already counts screen views. That includes lookups only those who may save can make,
such as `listOrderItems` (`isSave` in `packages/domain/src/RpcPermissions.ts`).

`Analytics` is a `Context.Reference` that records nothing by default, so tests need nothing;
`apps/server/test/analytics.test.ts` provides one that keeps what it is sent.

## The PostHog project

Session replay and exception autocapture are switched on in the project's settings, the
project's time zone is America/Vancouver, and its "test account" filter excludes the
`Internal / Test users` cohort. Events from the old system's connector (`$mcp_tool_call`,
`api_request`) are still in the project from before RL One; that app is retired and its
dashboard was deleted.
