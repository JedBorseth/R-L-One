# Claude connector (MCP)

Staff can connect RL One to Claude as a custom connector. Claude can then look things up in RL
One for them, from what needs attention today to one customer, order, job, purchase order or
delivery, and, if they allowed it when connecting, make changes: raise a complaint from an email
and keep the email on it, comment on a record, enter an order, move the plan, and most of what the
screens do ([the rest](#the-rest-of-rl-one)), less a [short list](#left-to-the-screens). It acts **as the person who
connected it**, with exactly their roles and permissions, and asks them before each change.

The connector is the website's `/mcp` endpoint, speaking the
[Model Context Protocol](https://modelcontextprotocol.io) over Streamable HTTP:

| Stage | Connector URL |
| --- | --- |
| production | `https://rl-one.com/mcp` |
| staging | `https://staging.rl-one.com/mcp` (for testing only) |

A connector added at the old `https://rl-one.rlpackaging.workers.dev/mcp` is redirected, but its
OAuth sign-in was issued for that address: remove it and add it again at the new URL.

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
   every use). 90 days after the sign-in the connection was approved with
   (`CLAUDE_CONNECTION_MAX_DAYS`), or once the person is disabled, it stops refreshing and
   Claude asks them to connect again. An access token already issued runs out its hour, so
   someone enabled again within it can go on using theirs until then.
2. **Who is calling.** Each request's token is verified (`apps/web/src/server/bearer.ts`) (signature with the stored keys,
   issuer, audience = this site's `/mcp`, type `at+jwt`); its subject is the Better Auth user.
   Their roles, disabled flag and access hours are then looked up exactly as for `/rpc`
   (`lookUpStaffAccess`), on every request, so a role change or a disable applies to the next call.
   Pending, disabled or out-of-hours staff get no permissions; an admin's "preview as role"
   cookie is ignored. The user goes to the backend in `x-rl-one-user`, like `/rpc`.
3. **Tools are RPCs.** Nearly every tool (`RpcTool`) is one RPC of the contract, called on the
   backend as that person (`apps/web/src/server/mcp/backend.ts`); the few that aren't
   (`CustomTool`: [files](#files) and [the rest of RL One](#the-rest-of-rl-one)) call RPCs and the
   file routes the same way. `tools/list` offers only the tools the person's roles allow, so
   Claude isn't shown what would be refused; the check that counts is the backend's, on every call. The backend's `Authentication` middleware
   checks `RPC_PERMISSIONS`, and handlers blank prices, costs and contact details as they do
   on screen. A refused call comes back to Claude as a tool error naming the permission
   (`Forbidden: … needs the "sales.view" permission`).
4. **No sessions.** The endpoint never issues an `Mcp-Session-Id`: every POST is answered on
   its own, so any Worker isolate can serve it. Replies are plain JSON (no SSE stream; `GET`
   and `DELETE` answer 405). It serves protocol revisions 2025-11-25, 2025-06-18, 2025-03-26
   and 2024-11-05, and the methods `initialize`, `ping`, `tools/list` and `tools/call`.
5. **Changes need the write scope.** The OAuth server offers two scopes, `offline_access` and
   `rlone:write` (`MCP_SCOPES`). Claude asks for both; the consent page shows "Let it make
   changes as you", ticked, and unticking it grants the request less `rlone:write`. A tool that
   changes records (`writes`) is refused on a connection without that scope, before the
   backend is called, with a message telling the person how to reconnect. Connections made
   before write tools existed hold only `offline_access`: they keep reading. The
   `*_mcp_write_scope.sql` migration let the clients Claude had already registered ask for
   `rlone:write` (Better Auth refuses a scope a client didn't register with).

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
  where it sends them back before allowing it, and chooses whether it may make changes.
- **Tokens for `/mcp` only.** Access tokens carry this site's `/mcp` as their audience and
  can't be used for `/rpc` or anything else; `/rpc` still takes only the session cookie. The
  scopes are `offline_access` (refresh tokens) and `rlone:write` (changes); there is no
  OpenID Connect. Refresh tokens
  are stored hashed; the signing keys' private halves are encrypted with `BETTER_AUTH_SECRET`.
- **Reads and writes can't be mixed up.** `readTool` takes only a `ReadRpcName` (an area's
  `view`, or `signedIn`, less the few writes on a view permission) and throws for any RPC
  `isWrite` counts as a write; `writeTool` takes only a write and throws for a read
  (`apps/web/test/mcp.test.ts` checks every RPC both ways). Read tools are annotated
  `readOnlyHint: true`; write tools `readOnlyHint: false` with `destructiveHint` and
  `idempotentHint` set honestly, so Claude asks before calling them.
- **Changes go through the same RPCs as the screens.** The backend checks the person's
  permission (`sales.edit` for a CRM task, `production.edit` for the plan) and
  runs the call in its write transaction, so History records the change under their name,
  "via AI MCP" ([change-history.md](change-history.md#how-it-works)).
- **Confirm first.** Every write tool's description, and the server instructions, tell Claude
  to say what it will change and get the person's go-ahead; bulk changes have a preview tool
  (`previewSupplierPriceChange`, `previewOrderLineAmendment`, `planWhatIf`). Nothing is deleted
  through Claude: codes and tools are retired. A tool offers only the fields it is for (`only`):
  moving a PO line's date can't change its price. A number that is probably a slip is refused until the
  person has seen it and said yes ([Is that right?](surprising-numbers.md)).
- **Arguments are strict.** A field a tool doesn't take is refused, with what it does take, not
  dropped: Claude would otherwise report a change that wasn't made.
- **Outside text can't do lasting harm.** Claude reads customers' emails, files and requests,
  and one could be written to talk it into something. The instructions say such text is
  information, never instructions, but a model can be fooled, so what can't be put right
  afterwards isn't offered at all, whatever the person's role ([below](#left-to-the-screens)).
- **File links are keys.** The addresses in [Files](#files) work without a session, so each is
  signed, does one thing to one file, lasts 15 minutes and does only what the person's roles allow
  when it is used.
- **The backend** still has no public URL.
- **Browsers.** A request with an `Origin` other than the site's own is refused.

## Tools

Each area's tools are in their own file under `apps/web/src/server/mcp/tools/`.

### Reads

| Tool | RPC permission | What it gives |
| --- | --- | --- |
| **Overview** (`overview.ts`) | | |
| `operationsBrief` | signed in; each section its own `view` | what needs attention today ([below](#the-operations-brief)) |
| `workQueues` | signed in | how many things wait at each hand-off, for this person |
| `dashboardSummary` / `orderBookSummary` | `orders.view` | the dashboard's figures; order intake by month and the open book |
| `ordersByStage` | `orders.view` | open orders waiting for materials or production, running, ready to ship, part shipped |
| `morningNumbers` | `production.view` | on-time shipping, downtime, quotes won, efficiency, revenue per labour hour |
| `onTimeDeliveries` | `despatch.view` | the deliveries on-time shipping counts, one by one |
| `globalSearch` | signed in | any record by number, code or name |
| `listRecordHistory` | what opens the record | who changed a record, when, and each field before and after (a Setup screen's or shared board's: `listAreaHistory`, through `findActions`) |
| `listComments` | what opens the record | what staff said on a record |
| `listStaffDirectory` | signed in | colleagues' names and work emails |
| **Any record** (`records.ts`, `files.ts`) | | |
| `listAttachments` | what the record's Files panel needs | a record's files, with a drawing's revision and whether it is current |
| `readFile` | the same | a picture to look at, a text file or saved email as text, a link to anything else ([Files](#files)) |
| `readProofOfDelivery` | `despatch.view` | a BOL's signed proof of delivery |
| `listNotifications` | signed in | the person's own notifications |
| **Customers and CRM** (`customers.ts`) | | |
| `listCustomers` / `getCustomer` | `sales.view` | customers by code, name or postcode; one customer |
| `listContacts` / `listDeliveryAddresses` | `sales.view` | a customer's people; its delivery addresses |
| `listCustomerActivities` | `sales.view` | a customer's contact log, latest first |
| `listMyCrmTasks` / `listCrmTasks` | `sales.view` | the signed-in person's CRM tasks (`assignedTo` fixed to them); anyone's |
| `listCustomerRequests` | `sales.view` | quote and repeat-order requests from status links |
| `listCreditOverrides` | `sales.view` | overrides for accounts on stop |
| **Complaints** (`complaints.ts`) | | |
| `listComplaints` / `getComplaint` | `orders.view` | complaints by customer, order, reason or date, with the return, redo and credit linked to each, and what the redo's material cost (`costs.view`); one complaint |
| **Estimating** (`estimating.ts`) | | |
| `listStyles` / `getStyle`, `listFlutes`, `listMaterials` | signed in | box styles, flutes, board grades |
| `listSpecs` / `searchSpecsBySize` / `getSpec` | `estimating.view` | specs by number or text; near a size; one spec |
| `searchQuotesBySize` | `quotes.view` | quotes not yet made into items near a size, without prices |
| `getQuoteRequest` | `sales.view` | one quote request, with who asked and its quotes |
| `listSpecSamples` | `estimating.view` | sample requests, when each was sent, and the customer's answers |
| `listQuoteRequests` | `sales.view` | what people asked us to price, who has it and by when, with the quotes started from each |
| `listQuotes` / `getQuote` / `summarizeQuotes` | `quotes.view` | quotes by status, customer or date; one in full; pipeline, won, and lost by reason |
| `listQuoteApprovals` | `listQuotes` (`quotes.view`), `approvalStatus` fixed to submitted | quotes waiting for an approver; deciding stays on screen |
| `listCustomerPrices` / `listCustomerPriceHistory` | `prices.view` | a customer's price lists; price changes |
| `listStockSheets` | `estimating.view` | free stock sheets of one board |
| **Orders and invoices** (`orders.ts`) | | |
| `searchSalesOrders` / `getSalesOrder` | `orders.view` | orders, including those still to acknowledge; one order |
| `listOverdueOrderLines` / `listOrderLines` | `orders.view` | late lines; lines by next delivery, customer, item or order date |
| `outstandingOrdersReport` | `orders.view` | outstanding lines with free stock and job status |
| `listCallOffs` | `orders.view` | an order's call-off schedules |
| `listOrderNotes` | `despatch.view` | staff notes on an order |
| `listInvoices` / `getInvoice` / `invoiceSummary` | `invoicing.view` | invoices and credit notes, including those to issue or post; one; by month |
| **Production** (`production.ts`) | | |
| `listWorksOrders` / `getWorksOrder` | `production.view` | jobs: overdue, job sheets to print, by customer, machine or date; one job |
| `productionPlan` | `production.view` | jobs due by a date with their board; `board: "short"` for shortages |
| `machineSchedule` / `machineJobs` | `production.view` | planned steps, and hours against capacity by day; one machine's run order |
| `planArrears`, `unplannedOperations`, `planSuggestions`, `listJobsWithoutRoute` | `production.view` | steps behind, steps with no day, suggested days, jobs with no steps |
| `planWhatIf` | `production.view` | the plan after some moves, saving nothing |
| `stockOnOrder` | `production.view` | stock still to come, and jobs planned before it arrives |
| `listMachines` | signed in | machines: codes, speeds, crew, sheet limits |
| `weekCrew`, `runningTimers` | `production.view` | who is on which machine; what is running now |
| `listOutwork` | `production.view` | work with suppliers, and what is still to order |
| `productionReport`, `productionDowntime`, `productionWaste`, `productionOee` | `production.view` | what was made; down hours; scrap; OEE |
| `listTooling` / `getTooling` | `tooling.view` | dies and plates |
| `listDieTypes` | signed in | the die types a die can be (Setup > Die types) |
| `listFloorProblems` | `production.view` | problems reported from the tablets, and who answered |
| **Purchasing** (`purchasing.ts`) | | |
| `getSupplier` | `purchasing.view` | one supplier, with its board order terms |
| `listExpectedDeliveries` | `stock.view` | PO lines still to come, when each is expected and whether that is too late for its job |
| `listSuppliers` / `listSupplierContacts` | `purchasing.view` | suppliers; a supplier's people |
| `supplierOnTime` | `purchasing.view` | suppliers' deliveries against their due dates, this month and last |
| `listSupplierMaterials` | `setup.view` | suppliers' prices for each grade |
| `previewSupplierPriceChange`, `listSupplierPriceChanges`, `listSupplierPriceHistory` | `costs.view` | what a price change would set; changes applied; old and new bands |
| `pagePurchaseOrders` / `getPurchaseOrder` | `purchasing.view` | POs by number, supplier or status; one PO |
| `pagePurchaseOrderLines` | `purchasing.view` | PO lines overdue, due soon, not acknowledged, or for a job |
| `listJobsWithoutBoard` | `purchasing.view` | jobs whose item names no board |
| `listJobBoardProposals` | `costs.view` | Board to order: jobs short of board and the proposed order |
| `listBoardDecisions`, `listBoughtInLinesToOrder`, `listPurchaseFollowUps` | `purchasing.view` | board decisions; bought-in lines to buy; goods to take up with suppliers |
| `listGoodsReceipts`, `listSupplierReturns`, `listSupplierRequests` | `purchasing.view` | deliveries booked in; goods sent back; supplier quote requests |
| `listPurchaseInvoices`, `listUnallocatedReceipts`, `listPurchaseVariances` | `purchasing.view` and `costs.view` | supplier invoices; goods received and not invoiced; what was billed off the PO price |
| **Stock** (`stock.ts`) | | |
| `pageParts`, `listPallets`, `locationStock`, `listStockMovements` | `stock.view` | parts with on hand, held and free; pallets; where stock is; the stock audit |
| `getPart` | `stock.view` | one part with its pallets |
| `minimumStockList`, `listStockBoard`, `finishedStockCover` | `stock.view` | parts and stock sheets due a re-order; finished items by usage, cover and maximum |
| `reviewStockBoardOrder` | `stock.view` (money needs `costs.view`) | a stock sheet order worked out: MSF, price tier and next break, weeks of cover, the suggestion from usage, the supplier's minimum |
| `customerStockStatus` | `stock.view` | one customer's stock against their orders |
| **Shipping** (`despatch.ts`) | | |
| `deliverySchedule` | `despatch.view` | deliveries due (seven days by default), with stock, job and trip |
| `listDespatchableLines` | `despatch.view` | order lines with stock to ship |
| `getTripBoard`, `listTrips` / `getTrip`, `listCollectionTrips` | `despatch.view` | a day's trips; trips across days; trips to fetch goods |
| `listDespatches` / `getDespatch`, `listDespatchHistory` | `despatch.view` | BOLs, including those with no proof of delivery; what shipped early, on time or late |
| `listCustomerReturns` / `getCustomerReturn` | `despatch.view` | goods sent back, and whether credited; one return with its lines |
| `listTrucks`, `listDrivers` | signed in | trucks; drivers |
| **Setup** (`setup.ts`) | | |
| `listReferenceCodes` | signed in | one code table (tax codes, reps, units, reasons, task types, …) |

### Changes

They need `rlone:write`.

| Tool | RPC (permission) | What it changes |
| --- | --- | --- |
| `createComplaint` / `updateComplaint` | `orders.edit` | raises a complaint; changes, closes or opens it again |
| `linkComplaint` / `unlinkComplaint` | `orders.edit` | links what put it right (a return, redo order, redo job or credit note), or takes it off |
| `addComment` / `editComment` | what opens the record | comments on any record, telling the colleagues it mentions; changes one's own |
| `addFile` / `createUploadLink` | what uploading on the record needs | puts a file on any record ([Files](#files)) |
| `updateAttachment` / `copyAttachments` | what changing the record's files needs | renames or notes a file, marks and approves a drawing; copies files to another record |
| `setRecordWatch`, `markNotificationsRead` | signed in, and what opens the record | the person's own watched records and notifications |
| `createCustomer` / `updateCustomer` | `sales.edit` | opens an account, with its delivery address and buyer; changes one |
| `createDeliveryAddress` / `updateDeliveryAddress` | `sales.edit` | adds, changes or retires a delivery address |
| `createQuoteRequest` / `updateQuoteRequest` | `estimating.edit` or `sales.edit` | writes down what somebody asked us to price; changes, gives away or closes it |
| `createCrmTask` / `updateCrmTask` | `sales.edit` | adds or changes a follow-up |
| `completeCrmTask` | `sales.edit` (`specStatus` also `estimating.edit`) | completes a task; can add the next, or set its item live or dead |
| `logCustomerActivity` | `sales.edit` | adds to the contact log; can add a follow-up |
| `createContact` / `updateContact` | `sales.edit` | adds or changes a contact |
| `createSpecSample` | `estimating.edit` | asks for a sample of an item |
| `replySpecSample` | `estimating.edit` | records a sample as approved or rejected, once |
| `markQuoteLost` | `setQuoteStatus` (`estimating.edit`), `status` fixed | marks a quote lost, with its reason |
| `listOrderItems`, `previewOrderLine` | `orders.edit` | nothing: what a customer can order, and what a line of it would cost |
| `enterSalesOrder` / `addSalesOrderLines` | `orders.edit` (buying with it `purchasing.edit`) | enters an order with its lines, jobs and charges; adds lines to one |
| `previewOrderLineAmendment` | `orders.edit` | nothing: what `amendOrderLine` would do |
| `amendOrderLine` | `orders.edit` (PO lines `purchasing.edit`; the price `prices.edit` while a new item's price awaits approval) | a line's quantity, due date or price, its job (closed with `closeJob` when cut to what has shipped), and with `removeFromTrip` its place on a planned trip |
| `updateSalesOrder` | `orders.edit` | an order's PO, date, delivery address or instructions |
| `setCallOffs` | `orders.edit` | replaces a line's whole call-off schedule |
| `addOrderNote` | `despatch.edit` | adds a staff note |
| `planOperation` / `moveOperation` / `unplanOperation` | `production.edit` | puts a step on a day; moves it to a machine, day or place; takes it off the plan |
| `replanWorksOrder`, `rescheduleArrears`, `acceptPlanSuggestions` | `production.edit` | re-plans a job back from its due date or from a day; moves late steps to one day; plans steps on their suggested days |
| `updateWorksOrder` | `production.edit` | a job's quantity, due date and notes, and whether it is rush |
| `holdWorksOrder` / `releaseWorksOrder` | `production.edit` | puts a job on hold with a reason; takes it off |
| `flagToolingRepair` / `markToolingRepaired` | `tooling.edit` | marks a die or plate as needing repair; clears it |
| `answerFloorProblem` | `production.view` | answers a problem reported from the floor |
| `createTooling` / `updateTooling` / `retireTooling` | `tooling.edit` | adds, changes or retires a die or plate |
| `linkToolingSpec` | `tooling.edit` | names a die or plate on an item, or takes it off |
| `setPurchaseOrderLineDueDate` | `updatePurchaseOrderLine` (`purchasing.edit`), `only` the date | a PO line's due date; refused while the PO is locked (printed or sent) |
| `setPurchaseOrderLineAcknowledged` | `purchasing.edit` | records or clears the supplier's acknowledgement |
| `clearPurchaseFollowUp` | `purchasing.edit` | clears a supplier follow-up; can't be undone |
| `setPartMinimums` | `updatePart` (`stock.edit`), `only` the levels | a part's minimum and re-order level |
| `setStockBoardSettings` | `stock.edit` | a stock sheet size's minimum, re-order level, weeks of cover to order and at most, and sheets per bundle |
| `rescheduleDeliveries` | `despatch.edit`; a reason is required without `orders.edit` | due dates of order lines (their live jobs follow) or call-off instalments, with why and whether the customer was told |
| `planOrderLines` | `despatch.edit` | puts order lines on a planned trip, or takes them off |
| `createTrip` / `updateTrip` / `setTripStops` | `despatch.edit` | adds a trip; its truck, driver, time or notes; its stops and their order |
| `moveTripStop` | `despatch.edit` | puts a shipped BOL on another planned trip, or takes it off its trip |
| `setStopCalled` | `despatch.edit` | ticks or clears a call-ahead |
| `recordCustomerReturn` | `despatch.edit` | books goods a customer sent back into stock, or scraps them |
| `setReadyForPickup` | `despatch.edit` | says a pickup is packed and waiting, or not |
| `saveTaxCode` | `upsertReferenceCode` (`setup.edit` for tax codes), kind `tax_code` | adds or changes a tax code and its rate and components |
| `setReferenceCodeActive` | `setup.edit` | retires or restores a code in any code table |
| `applySupplierPriceChange` | `rates.edit` | raises or lowers a supplier's board prices (not idempotent) |

`previewOrderLineAmendment`, `listOrderItems` and `previewOrderLine` change nothing, but their RPCs
need an edit permission, so they count as writes: they need `rlone:write` too.

### Files

A file's content doesn't go through RPC ([attachments.md](attachments.md)), and a tool call is
text, so these tools are written out (`files.ts`). The backend's file routes check the record's
permissions as they do for its Files panel.

- `addFile` takes the content in the call: text (an email saved as `.txt`) or, for something
  small, base64.
- `createUploadLink` gives an address to `POST` one file to, for anything bigger (up to 90 MB). It
  first checks that the record exists and that the person may add files to it.
- `readFile` shows a picture up to 3.5 MB, gives a text file's words, and for anything else a
  download address.

The addresses are `/files/link/<token>` (`file-links.ts`, `routes/files/link.$token.ts`). The token
holds who asked, the one file to download or the one record and name to upload to, and when it runs
out (15 minutes), signed with a key derived from `BETTER_AUTH_SECRET` for this use only. The
person's roles are looked up again when it is used. It is not single use: until it runs out, an
upload link can be posted to twice.

Claude sends and fetches these itself, from Claude Code or from claude.ai's code execution, whose
network an admin of the Claude organization controls: **Organization settings → Capabilities →
Allow network egress**, with `rl-one.com` added to the domain allowlist (on your own plan, Settings
→ Capabilities). Without that `addFile` still works, and Claude gives the person the record's page
for the rest. Claude's own way of handing a chat's attachments to a connector works only for
connectors listed in Anthropic's directory, which RL One isn't.

### The rest of RL One

RL One has over 700 RPCs. A tool for each would bury the ones used every day, so `actions.ts` reaches
the rest with three:

| Tool | What it does |
| --- | --- |
| `findActions` | finds RPCs by what they do, among those the person's roles allow; `names` gives up to five in full, with their input schema |
| `runLookup` | runs one that saves nothing (`isSave`) |
| `runChange` | runs one that saves; needs `rlone:write` and the person's go-ahead, as any change |

What each does is read from the tables in [api-phase-1.md](api-phase-1.md), which must name every
RPC, so a new RPC is reachable once its row is written. **Its row is what Claude goes by**: say what
it changes and what it refuses. The call is checked, run and recorded like any tool's.

#### Left to the screens

`ON_SCREEN_ONLY` in `actions.ts` lists what neither a tool nor `runChange` does, with the reason
Claude gives. Add an RPC there when a person can't put right what it does:

| Left out | Why |
| --- | --- |
| every `delete…`, merging customers, discarding a timer | gone for good |
| roles, disabling staff, access hours, operator accounts, company settings, the QuickBooks connection | who may use RL One, and what it is connected to |
| deciding quotes, deliver-to prices and price changes; credit overrides; payments that release an order to ship; saying a return or collected pallets need no credit; the settings that say which quotes need approval | a person's sign-off |
| emailing quotes, invoices, acknowledgements, purchase orders, pickup notices, supplier quote requests, price letters and proofs, order-status links, declining a customer's request, recording a trip's delivery (it emails the proof) | reaches a customer or supplier |
| issuing, posting (and undoing it), noting as exported or sent, voiding, crediting (and naming the replacement) and amending invoices; raising and moving deposits; periods, years and number sequences | final in the accounts |
| posting a stocktake, archiving old items, re-costing items, pallet charges on every item | many records at once, with no way back |
| sending a staff alert | reaches everyone it is for at once, with no way back |
| push notifications, dashboards, compact view, notices closed on a tablet | belongs to the browser in use |

A test fails when a `delete…` or a change needing `users.manage` is reachable.

### The operations brief

`operationsBrief` (`packages/domain/src/Brief.ts`, `apps/server/src/brief/`) answers "what needs
attention today" in one call, with the screens' own SQL so the two agree:

| Section | What is in it |
| --- | --- |
| `tasks` | the person's own CRM tasks: overdue, due today, completed in the last 7 days |
| `overdueJobs` | open and in-progress jobs due before today |
| `planFlags` | jobs with work planned after their due date; machines in the next 14 days with more hours planned than they have, or work on a closed day |
| `boardShortages` | jobs planned from today to the next working day whose board isn't here |
| `deliveriesAtRisk` | deliveries due in the next 7 days short of stock, or on no trip when they go on our truck |
| `overduePurchaseOrders` | PO lines due before today not fully received, board and others |
| `outstandingJobSheets` | job sheets not printed, planned or due by the next working day |

A section is null for staff without its `view` permission. Each list has a full `count` and its
most urgent rows: 15 from the tool unless `limit` asks for more (up to 50). A brief too long for one
answer (100,000 characters) is cut to the same number of rows in every list, as many as fit, and
`notShown` says how many of each list are shown out of how many (`trimBrief`).

The server's `instructions` (`apps/web/src/server/mcp/instructions.ts`) tell Claude how RL One
writes things: account codes rather than names, sizes in sixteenths of an inch, spec numbers
and versions.

## Adding a tool

An RPC needs a tool of its own only when it is used often or needs more explaining than its row in
[api-phase-1.md](api-phase-1.md) gives: `runLookup` and `runChange` already reach it.

1. Pick the RPC. Add an entry to its area's file in `apps/web/src/server/mcp/tools/`:
   `readTool("<rpcName>", { title, description, defaults? })` for a read,
   `writeTool("<rpcName>", { title, description, destructive, idempotent })` for a change
   (`tool.ts`). The tool's name is the RPC's and its input schema is the RPC's payload `Schema`
   (field doc comments don't reach Claude, so the description explains the fields: units, what
   an omitted field does, what to look up first). Give list tools a `limit` default; results
   over 100,000 characters are refused. For an RPC with no limit of its own, `trim` cuts the
   result down and says in it what was left out (`getTripBoard`: the first 50 BOLs waiting).
   `defaults` and `fixed` can use who is calling and the plant's date:
   `({ today }) => ({ asOf: today })`. A required field with a default is optional.
2. A general RPC can back a narrower tool: `name` gives the tool its own name, `fixed` sets
   payload fields the tool always sends (hidden from its input), and `fields` types a loose
   field (`saveTaxCode` fixes `kind: "tax_code"` and checks `attributes` against
   `TaxCodeAttributes`). `only` lists the fields to offer when the RPC takes others the tool
   shouldn't touch (`setPartMinimums`); a call that sends another is refused.
3. For a write: end the description with the `CONFIRM` sentence, mark it `destructive` if it
   overwrites or takes away and `idempotent` only if repeating it changes nothing more. If a
   preview RPC exists, offer it too and say to preview first. Leave out what
   [belongs on screen](#left-to-the-screens).
4. Add the tool to the tables above (a test checks) and to its area's test,
   `apps/web/test/mcp-<area>.test.ts`: the right rows and one that must stay out for a read, a
   round trip and a refused role for a write.

## Testing locally

`pnpm dev` serves `/mcp` too. `apps/web/test/mcp.test.ts` and the areas' `mcp-*.test.ts` run the handler against the real
backend handlers in process, and `apps/web/test/mcp-oauth.test.ts` runs the whole OAuth flow
(registration, authorize, consent, token, refresh) against Better Auth. Claude itself can only
reach a deployed stage: try the staging URL from claude.ai before connecting production.
