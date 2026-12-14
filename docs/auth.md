# Sign-in and access

Staff sign in with their Microsoft 365 account. Only `@rlpackaging.ca` accounts get in.
[Better Auth](https://www.better-auth.com) runs inside the website worker and keeps users and
sessions in our own Postgres (`auth_*` tables).

## How a request is checked

1. **Pages.** Every staff page sits under the pathless `_staff` layout
   (`apps/web/src/routes/_staff.tsx`). Its `beforeLoad` verifies the session on the server
   during SSR and sends anyone signed out to `/sign-in?redirect=…`. Once hydrated in the
   browser, subsequent client-side navigations reuse that cached user synchronously
   (`apps/web/src/lib/session-cache.ts`) so clicking links transitions immediately to the
   destination page and its skeleton loaders; if a session expires or is revoked, the next
   staff RPC fails with `Unauthorized` and `apps/web/src/rpc-client.ts` clears the cache and
   redirects to `/sign-in`.
2. **RPCs.** The website's `/rpc` proxy reads the session cookie and passes the user to the
   private backend in the `x-rl-one-user` header. It always drops the browser's own copy of
   that header first. The backend has no public URL, so only the proxy can set it. A
   request with no session cookie is passed on without building Better Auth at all, and
   with one, the signed cookie cache answers without a database read for 5 minutes at a
   time. Each request that does build Better Auth gets its own small pool, closed once the
   response is sent (`apps/web/src/server/auth.ts`). Better Auth's own check of the
   database schema is off, because it would run on every request;
   `apps/web/test/auth-schema.test.ts` checks the schema in CI instead.
3. **Backend.** Staff `RpcGroup`s apply `.middleware(Authentication)`
   (`packages/domain/src/Auth.ts`). The middleware (`apps/server/src/Authentication.ts`)
   decodes the header into `CurrentUser`, or fails the call with `Unauthorized`.

Customer pages, such as order-status links sent to customers, go under `/s/` outside the
`_staff` layout. They call an RPC group without the middleware and look records up by an
unguessable, revocable token. No such pages exist yet.

## The @rlpackaging.ca lock

- The Entra app is **single tenant**: Microsoft only signs in accounts from RL Packaging's
  directory.
- Better Auth is given that **tenant ID** (not `common`), so it rejects tokens from any other
  tenant.
- A Better Auth **user hook** refuses to create or rename a user outside `@rlpackaging.ca`.
- The `auth_user.email` **check constraint** refuses it again in the database.

There are no passwords, magic links or other providers. Disabling someone in Microsoft 365 stops
new sign-ins. An open session lasts at most 7 days (renewed daily while in use). A revoked
session can live up to 5 more minutes in the cookie cache.

## Microsoft Entra app

Register it once at [entra.microsoft.com](https://entra.microsoft.com) → Applications → App
registrations → New registration:

- **Supported account types:** this organizational directory only (single tenant).
- **Redirect URIs (Web):** `<site>/api/auth/callback/microsoft` for each site:
  - `http://localhost/api/auth/callback/microsoft` (local dev; Microsoft ignores the port on localhost)
  - staging: `https://rl-one-staging.rlpackaging.workers.dev/api/auth/callback/microsoft`
  - production: `https://rl-one.rlpackaging.workers.dev/api/auth/callback/microsoft`
- **API permissions:** the default `User.Read` is enough. Grant admin consent if users can't
  consent themselves.
- **Certificates & secrets:** a client secret lasts at most 24 months. Sign-in stops when it
  expires, so note the date and rotate it before then.

Then set, in GitHub (Settings → Secrets and variables → Actions):

| Name | Kind | Value |
| --- | --- | --- |
| `MICROSOFT_CLIENT_ID` | variable | Application (client) ID |
| `MICROSOFT_TENANT_ID` | variable | Directory (tenant) ID |
| `MICROSOFT_CLIENT_SECRET` | secret | the client secret's value |

Until all three are set, the sign-in page says Microsoft sign-in isn't configured. To try it
locally, put the same three in `.env` before `pnpm dev`.

## Local dev and tests

`alchemy dev` (`pnpm dev`, `pnpm e2e`) needs no Microsoft app. The sign-in page shows a **Dev
sign-in** button that signs in as `zz-dev@rlpackaging.ca`.

The browser tests sign in through `POST /api/test/sign-in`:

- under `alchemy dev` it is always allowed;
- on staging it requires the `x-test-sign-in-secret` header to match `TEST_SIGN_IN_SECRET`;
- on production it doesn't exist (404).

Server tests set the `x-rl-one-user` header directly
(`RpcClient.withHeaders`; see `apps/server/test/customers.test.ts`).

## Changing the auth tables

`apps/server/migrations/20261212000000_auth.sql` matches the options in
`apps/web/src/server/auth-options.ts`. If you change those options or add a Better Auth plugin
that brings tables, add a new migration. `apps/web/test/auth-schema.test.ts` fails until the
database matches what Better Auth expects.
