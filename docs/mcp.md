# Claude connector (MCP)

Staff can connect RL One to Claude as a custom connector. Claude can then look things up in RL
One for them: find a customer, a style, a board grade, a similar spec, a die. It acts **as the
person who connected it**, with exactly their roles and permissions, and **it only reads**:
no tool changes a record. Write tools (making a spec from a quote and a drawing) come later.

The connector is the website's `/mcp` endpoint, speaking the
[Model Context Protocol](https://modelcontextprotocol.io) over Streamable HTTP:

| Stage | Connector URL |
| --- | --- |
| production | `https://rl-one.rlpackaging.workers.dev/mcp` |
| staging | `https://rl-one-staging.rlpackaging.workers.dev/mcp` (for testing only) |

The **Connect Claude** page (`/connect-claude`) shows staff the URL and these steps. It is on
production only, and in local dev, so nobody connects to staging by mistake.

## Adding the connector in Claude

- **Team or Enterprise plan.** An Owner adds it once for the organization: Organization
  settings → Connectors → Add → Custom → Web, paste the connector URL, Add. Then each person
  opens Settings → Connectors, finds RL One and clicks **Connect**. If Claude offers
  "Identity source · Claude" and a trusted-issuer URL to add in RL One, click **Change** and
  use the connector's own OAuth sign-in: RL One trusts no outside issuer, and that mode would
  skip the Microsoft sign-in and RL One's access checks (disabled, pending, access hours).
- **Individual plan.** Settings → Connectors → Add custom connector, paste the URL, Add, then
  Connect.
- **Claude Code.** `claude mcp add --transport http rl-one <connector URL>`, then `/mcp` in
  Claude Code to sign in.

Connecting opens RL One's sign-in page in the browser: sign in with your @rlpackaging.ca
Microsoft 365 account as usual, then RL One asks whether to let the app read RL One as you.
Allow sends you back to Claude. Remove the connector in Claude to disconnect.

## The RL One skill

The connector gives Claude live data; the **RL One skill** ([skills/](../skills/README.md))
gives it the user guide: what every screen is for, how to do each task, who may do what, and
the words RL One uses. With both, staff can ask Claude "how do I enter a call-off?" as well as
"what's on order ZZ1234?". The guide is plain markdown in the skill, not a tool, so reading it
costs no tool calls.

CI builds the skill on every run: download the `rl-one-skill` artifact (`rl-one-skill.zip`)
from the latest run on `main`, or run `pnpm skill zip`. In Claude, an Owner adds it for the
organization from the organization settings' skills page; anyone can also add it for
themselves under Settings → Capabilities → Skills → Upload skill. Skills need **Code execution
and file creation** turned on. Upload the new zip after the guide changes.

## How it works

```
Claude ── POST /mcp, Authorization: Bearer <access token>
  ▼
Website worker   src/routes/mcp.ts → server/mcp (verify token, look up roles, tool → RPC)
  │  x-rl-one-user, over the private service binding, as /rpc does
  ▼
Backend          the same RPCs, Authentication middleware, permissions and redaction
```

1. **Sign-in (OAuth 2.1).** Better Auth is also an OAuth authorization server
   (`@better-auth/oauth-provider` with its `jwt` plugin, `mcpOAuthPlugins` in
   `apps/web/src/server/auth-options.ts`; tables in the `*_mcp_oauth.sql` migration). A
   request to `/mcp` without a valid token gets `401` with
   `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`
   (RFC 9728; the same document is also at `/.well-known/oauth-protected-resource`). It names
   Better Auth (`<site>/api/auth`) as the authorization server, whose metadata is at
   `/.well-known/oauth-authorization-server/api/auth` (and the other paths clients probe;
   `apps/web/src/routes/[.]well-known/$.ts`). Claude registers itself
   (dynamic client registration), sends the person to `/api/auth/oauth2/authorize` with PKCE
   (S256) and `resource=<site>/mcp`, and they sign in with Microsoft (`/oauth/sign-in` passes
   them to the usual sign-in page) and approve the app (`/oauth/consent`). Claude then gets a
   JWT access token for `<site>/mcp` only (1 hour), and a refresh token (30 days, rotated on
   every use).
2. **Who is calling.** Each request's token is verified (`apps/web/src/server/bearer.ts`) (signature with the stored keys,
   issuer, audience = this site's `/mcp`, type `at+jwt`); its subject is the Better Auth user.
   Their roles, disabled flag and access hours are then looked up exactly as for `/rpc`
   (`lookUpAccess`), on every request, so a role change or a disable applies to the next call.
   Pending, disabled or out-of-hours staff get no permissions; an admin's "preview as role"
   cookie is ignored. The user goes to the backend in `x-rl-one-user`, like `/rpc`.
3. **Tools are RPCs.** Each tool is one RPC of the contract, called on the backend as that
   person (`apps/web/src/server/mcp/backend.ts`). The backend's `Authentication` middleware
   checks `RPC_PERMISSIONS`, and handlers blank prices, costs and contact details as they do
   on screen. A refused call comes back to Claude as a tool error naming the permission
   (`Forbidden: … needs the "sales.view" permission`).
4. **No sessions.** The endpoint never issues an `Mcp-Session-Id`: every POST is answered on
   its own, so any Worker isolate can serve it. Replies are plain JSON (no SSE stream; `GET`
   and `DELETE` answer 405). It serves protocol revisions 2025-11-25, 2025-06-18, 2025-03-26
   and 2024-11-05, and the methods `initialize`, `ping`, `tools/list` and `tools/call`.

The handler is written out (`apps/web/src/server/mcp/server.ts`) rather than Effect's
`McpServer`: Effect 4.2's per-request transport for Workers serves only the sessionless
2026-07-28 revision, which Claude doesn't speak yet, and its other HTTP transport keeps
sessions in memory, which Worker isolates don't share. Revisit when Claude speaks 2026-07-28.

## Security decisions

- **Only staff.** Tokens are issued only after the normal Microsoft 365 sign-in, so the
  @rlpackaging.ca lock ([auth.md](auth.md)) applies unchanged.
- **Open client registration, narrow redirects.** Claude registers a client without
  credentials, so anyone can register one. A client can only send people back to Claude
  (`https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`) or
  to a loopback address on their own machine (Claude Code): `isAllowedOAuthRedirect`, checked
  when the client registers (`invalid_redirect_uri`) and again on every authorize. PKCE is
  required.
- **Consent.** The person sees which app is asking (its self-chosen name, marked as such) and
  where it sends them back before allowing it.
- **Tokens for `/mcp` only.** Access tokens carry this site's `/mcp` as their audience and
  can't be used for `/rpc` or anything else; `/rpc` still takes only the session cookie. The
  only scope is `offline_access` (refresh tokens); there is no OpenID Connect. Refresh tokens
  are stored hashed; the signing keys' private halves are encrypted with `BETTER_AUTH_SECRET`.
- **Read-only by construction.** A tool can only be made from an RPC whose type is
  `ReadRpcName` (an area's `view`, or `signedIn`, less the few writes on a view permission),
  and `readTool` throws for any RPC `isWrite` counts as a write (`apps/web/test/mcp.test.ts`
  checks both). Every tool is annotated `readOnlyHint: true`.
- **The backend is unchanged** and still has no public URL.
- **Browsers.** A request with an `Origin` other than the site's own is refused.

## Tools

| Tool | RPC permission | What it gives |
| --- | --- | --- |
| `listCustomers` | `sales.view` | customers by code, name or postcode (50 unless `limit`) |
| `getCustomer` | `sales.view` | one customer by code |
| `listStyles` / `getStyle` | signed in | box styles; one style with components and route |
| `listFlutes` | signed in | flutes |
| `listMaterials` | signed in | board grades |
| `listSupplierMaterials` | `setup.view` | suppliers' prices for each grade |
| `listSpecs` | `estimating.view` | specs by number, reference or description (50 unless `limit`) |
| `searchSpecsBySize` | `estimating.view` | specs near a size, in sixteenths of an inch |
| `getSpec` | `estimating.view` | one spec |
| `listTooling` / `getTooling` | `production.view` | dies and plates |

The server's `instructions` (`apps/web/src/server/mcp/instructions.ts`) tell Claude how RL One
writes things: account codes rather than names, sizes in sixteenths of an inch, spec numbers
and versions.

## Adding a tool

1. Pick the RPC. Add an entry to `MCP_TOOLS` in `apps/web/src/server/mcp/tools.ts`:
   `readTool("<rpcName>", { title, description, defaults? })`. The tool's name is the RPC's
   and its input schema is the RPC's payload `Schema`, so describe the fields in
   `packages/domain` and the tool in the description: what it returns and when to use it.
   Give list tools a `limit` default; results over 100,000 characters are refused.
2. `readTool` won't compile for an RPC that writes. Write tools need their own constructor
   (annotations `readOnlyHint: false`, `destructiveHint`), a scope the person consents to
   separately, and probably a confirmation step; design that before adding one.
3. Add the tool to the table above and extend `apps/web/test/mcp.test.ts` if it needs more
   than the generic checks.

## Testing locally

`pnpm dev` serves `/mcp` too. `apps/web/test/mcp.test.ts` runs the handler against the real
backend handlers in process, and `apps/web/test/mcp-oauth.test.ts` runs the whole OAuth flow
(registration, authorize, consent, token, refresh) against Better Auth. Claude itself can only
reach a deployed stage: try the staging URL from claude.ai before connecting production.
