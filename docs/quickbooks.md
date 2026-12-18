# QuickBooks Online

RL Packaging's books are in QuickBooks Online. RL One connects to the company through an
Intuit developer app ("RL One", Accounting scope only). This is the first step: connecting,
keeping the connection alive and checking it. What RL One sends over it (invoices, credit
notes, customers) and reads back (balances, payments) waits on the owner (go-live
questionnaire A3, A4, A19, A5); until then invoices are keyed in by hand and **Mark posted**
records the hand-off ([finance.md](finance.md)).

## Keys

The backend reads the Intuit app's keys when it starts (`apps/server/src/quickbooks/QuickBooksApp.ts`),
so a deploy binds them to the worker:

| Name | Kind | What |
| --- | --- | --- |
| `QUICKBOOKS_CLIENT_ID` | GitHub variable | the app's Client ID |
| `QUICKBOOKS_CLIENT_SECRET` | GitHub secret | the app's Client Secret; it also encrypts the saved tokens |
| `QUICKBOOKS_ENVIRONMENT` | GitHub variable | `sandbox` (Development keys, Intuit's test company) or `production` |

The repository holds the **Development** keys, so every stage reaches the sandbox. Production
keys need Intuit's app profile and compliance questionnaire on developer.intuit.com; once
issued, set them, with `QUICKBOOKS_ENVIRONMENT=production`, as environment variables and
secrets on the `production` GitHub environment, so staging keeps the sandbox.

Without the keys (the browser tests, a checkout with none in `.env`) Setup > QuickBooks says
"Not set up" and nothing reaches Intuit. Changing the secret makes the saved tokens unreadable:
an admin connects again.

The app's **Redirect URIs** on developer.intuit.com must list each site's
`<origin>/quickbooks/callback` (staging: `https://staging.rl-one.com/quickbooks/callback`, production: `https://rl-one.com/quickbooks/callback`).
`alchemy dev` has no fixed port, so a local checkout can't finish connecting.

## Connecting

1. An admin (`users.manage`) presses **Connect to QuickBooks**. `startQuickBooksConnection`
   records a random `state` with who asked and the redirect address (`quickbooks_oauth_states`,
   kept 15 minutes) and returns Intuit's approval address; the browser goes there.
2. Intuit sends the browser back to `/quickbooks/callback?code=&state=&realmId=` (or
   `?error=`). The website forwards it to the backend with the signed-in user, like `/files/…`
   (`apps/server/src/quickbooks/routes.ts`). The backend takes the `state` (once, only for the
   admin who started it), trades the code for tokens, reads the company, saves the connection
   and redirects to `/setup/quickbooks?connected=1`, or `?error=` with the reason.
3. The tokens are kept in `quickbooks_connection` (one row), encrypted with AES-GCM under a key
   derived from the client secret (`TokenCipher.ts`), so a copy of the database can't reach
   the books.

## Keeping it alive

An access token lasts an hour; the refresh token is good for 100 days unused. Any use of the
connection renews the access token first when it has under five minutes left, holding the row
locked so two calls never spend the same refresh token. A daily cron on the backend
(`QUICKBOOKS_KEEP_ALIVE_CRON`, 10:40 UTC) renews it whatever its age. When Intuit refuses a
renewal (the company disconnected the app, or the secret changed), `last_error` says to
connect again and Setup > QuickBooks shows it.

**Disconnect** revokes the refresh token at Intuit and deletes the row. QuickBooks itself is
not changed.

## RPCs

`QuickBooksRpcs` (`packages/domain/src/QuickBooks.ts`):

| RPC | Permission | What |
| --- | --- | --- |
| `getQuickBooksStatus` | `setup.view` | whether the keys are set, and the connected company, when it was connected and by whom, when it was last reached, when it must be renewed by, and the last error |
| `startQuickBooksConnection` | `users.manage` | Intuit's approval address for the signed-in admin |
| `checkQuickBooksConnection` | `setup.view` | reads the company, its customer count and its sales tax codes now |
| `disconnectQuickBooks` | `users.manage` | revokes and forgets the connection |

The server tests (`apps/server/test/quickbooks.test.ts`) run against a stand-in Intuit and
never reach the real one.
