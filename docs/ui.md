# Staff UI conventions

How RL One's staff screens look and are built. Read this before adding or restyling a page
under `apps/web/src/routes/_staff/`.

## Look

- **Shell**: an inset sidebar (`components/app/app-sidebar.tsx`) on a warm off-white plane, with
  the page content on a floating white panel. The top bar (`app-header.tsx`) shows breadcrumbs
  derived from the URL, a ⌘K command menu and a theme toggle. New top-level screens go in
  `components/app/nav.ts`; the sidebar, command menu and breadcrumbs read it. Every sidebar
  group folds from its heading, and the browser remembers which (`nav-folds.ts`); a folded
  group still shows the screen you are on. A screen that is a tab of another, or opens from a
  button on it, sets `tabOf` to that page: the sidebar lists only the page, while ⌘K and pins
  still find the screen. Tabs share a `ScreenTabs` row (`screen-tabs.tsx`). An entry marked `hiddenOnStaging` (Connect
  Claude) shows everywhere but staging.
- **Breadcrumbs and tab titles** come from one hook, `useBreadcrumbs` in
  `components/app/breadcrumbs.tsx`: section › screen › record › sub-page, and the tab title is
  the same trail most specific first ("Acknowledgement · Order 12 · Sales orders · RL One").
  Staging calls itself "RL One (Staging)" there and at the top of the sidebar (`server/app-name.ts`). Name a
  new sub-page (`/orders/$orderNo/acknowledgement`) in its `subPageNames` table and a new record
  param in `recordNouns`. A page that knows a better name than its URL once loaded (a part
  number for `/stock/42`) renders `<CrumbLabel label={part.partNo} />`.
- **⌘K menu** (`command-menu.tsx`, loaded on demand) goes to screens, finds records and
  runs actions:
  - Screens always come first: every one that matches is listed above every record, so "produ"
    and Enter opens Production (or the production report the user opens more) whatever the
    customers are called. `command-search.ts` matches them itself (cmdk's scorer is off,
    because it matches scattered letters): each typed word must start a word of the title or
    `keywords`. Whole titles and `aliases` ("po") come first, then titles starting with the
    text, then words in the title, then keywords. Equally good matches go by what the user
    uses most, then `nav.ts` order.
  - Then the "New …" actions (`create-commands.ts`), left out for users who can't call their
    RPC. They open the same form as the screen's own button, over whatever page is showing;
    on a customer's page, a new quote, order or item starts for that customer. "Add",
    "create" and "raise" mean "new". A new create form gets an entry there and, if it is a
    dialog, one in `create-dialogs.tsx` (it doesn't compile without one), so write it as a
    component taking `open` and `onOpenChange`, outside the route file.
  - Records come from the `globalSearch` RPC in the server's order, then the app's own actions
    (`app-actions.ts`: copy link, sidebar, compact view, notification settings, theme, preview as a role, confetti, box rain and a dancing Rolo (`lib/rolo/`, drawn live with three.js, which loads on first use), a joke Save that saves nothing in seventeen clicks (`save-marathon.tsx`), sign out). One of those
    typed in full ("logout") goes above the records instead; a partial match never does, or
    "sign" and Enter would sign out someone looking for Signature Foods.
    Typing highlights the first row, and results arriving later never move the highlight.
    Results for text that has since changed stay on screen dimmed and can't be opened.
  - A prefix narrows it to one kind ("inv 1042", "customer acme"); one-letter prefixes need a
    number after them. The table is `kindPrefixes` in `command-search.ts`.
  - Opened empty, it starts with the last six records opened from it (`recent-records.ts`,
    kept in the browser for the signed-in user). Pages visited another way aren't added: the
    URL has no name to show.
  - Above those go the five screens and actions the user uses most (`menu-usage.ts`, kept in
    the browser under their user id), moved up from their own groups. A screen counts each time
    they go to it, from the menu, the sidebar or a link, but not when they press Back, reload or
    sign in on it; an action counts when run from the menu. A use halves in weight every two
    weeks, and one use alone isn't enough. The screen they are on is left out, and "Sign out",
    the role previews, confetti, box rain, the Rolo and Save never count. Once something is typed, use only orders
    equally good matches.
  - To add a kind of record: add it to `SEARCH_KINDS` and `SEARCH_KIND_PERMISSIONS` in
    `packages/domain/src/Search.ts`, then give it a heading, icon and page in
    `record-kinds.ts` (it doesn't compile without one) and, if it has a short name people
    type, a prefix. The records themselves come from `search_documents`: a migration adds the
    kind's `search_<kind>_docs` view, its refresh function and the triggers on every table the
    view reads (the `search_more_records` migration is an example). If its status word is ambiguous, also give the `StatusBadge` in
    `components/status-badge.tsx` a `kind` for it.
- **Not found and errors**: an unknown address or a route that throws gets the router's
  default `NotFoundPage` or `ErrorPage` (`components/app/route-fallbacks.tsx`), inside the
  shell when signed in and standalone elsewhere; neither shows error text in production.
  A record page whose id is malformed or names no record shows `RecordNotFound` (kind, id,
  the list to go back to), and one whose query failed otherwise shows `LoadFailed` with a
  retry; both are in `components/app/page.tsx`.
- **Type**: Inter (UI) and JetBrains Mono (codes, order numbers). Page titles are 24px semibold
  with tight tracking; panel titles 14px semibold; table text 14px; secondary text muted.
- **Names**: say item, job, BOL and Quoting, never spec, works order, despatch note or
  Estimating (ids and folders keep `estimating`). Name an order with
  `OrderRef` (`components/links.tsx`), or `orderText` (`lib/order-ref.ts`) in a sentence: the
  customer's PO first, then our number. In a table with both columns, Customer PO comes first.
  A board sheet's sizes are **width** (across the corrugator) and **length** (along it), never
  deckle and chop, written width × length in inches: `sheetSizeText` in `lib/units.ts`
  ("39.25 × 78.5 in"). Show a board part with `PartNo`
  (`components/stock/part-no.tsx`): its size leads and the part number is muted. Where staff
  choose a board, name it by grade and size alone (`describePart`, "ECT 32 C · 48 × 96 in") and let
  them find it by typing "48 x 96" (`isSizeSearched`), both in `lib/units.ts`. Board sizes
  are inches only; millimetres appear only beside a box's own sizes on dockets, for the Jumbo.
- **Sizes** show in decimal inches, to four places with no trailing zeros (14.25, 18.3125, 8),
  never as a fraction, in hints and placeholders too. `inchesText` in `@rl-one/domain` writes
  them; `inches` and `size` (`lib/format.ts`) and `inchText` (`lib/units.ts`) take sixteenths.
  A size field still reads a typed fraction (`parseInches`: 18 5/16, 18-5/16, 5/8), and a search
  over saved text looks for a size both ways, with or without spaces and with x, X, × or *
  (`containsSized` on the server, `sizedFinder` in the browser).
- **Next step**: a record with an obvious thing to do next says so in one line under its header,
  with a button that goes there (`NextStep`, `components/app/next-step.tsx`): an order ready to
  ship, goods whose invoice isn't matched. At most one, only for staff who can do it, and it never
  takes anyone there by itself. A header with many buttons shows what the record needs now, the
  next step as its one primary button (`nextJobStep` on a job), and keeps the rest under "More".
- **Colour**: neutral warm greys, ink-black primary buttons, and one brand colour, kraft amber
  (`text-brand`, `bg-brand`, `bg-brand-soft` with `text-brand-ink`), used sparingly: active nav
  icon, the logo, focus, a record tab with something in it.
  Status colours (`success`, `warning`, `serious`, `critical`, `info`, each with `-soft` and
  `-ink`) are reserved for state and always come with a label (use `StatusBadge`). Chart series
  use `--chart-1..8` in fixed order; never reuse a status colour as a series colour.
- **Surfaces**: use `Panel` (white card with a hairline ring, `shadow-card`), not raw `Card`
  with borders. Spacing between blocks is `gap-6`; inside panels `p-5`.
- Dark mode is first-class: never hard-code colours, use the tokens in `src/styles.css`.

## Compact view

Office screens are dense by default: **Compact view** is on for everyone unless they turn it off
(user menu or ⌘K). Staff prefer the table-like OrderlineBOX screens, so in compact view
every table cell is ruled off, panels have square-ish corners, and an empty list is one line.
A missing cookie (a new computer) renders compact.
`lib/compact-view.tsx` keeps it in `staff_preferences.compact_view`, mirrors it in a cookie so the
page renders that way from the start, and puts `data-density="compact"` on `<html>` while an
office screen shows. The shop-floor and driver screens never get it, and printed documents
(`.print-document`, and anything on paper) ignore it.

A page built from the shared pieces needs nothing. For the rest, `styles.css` has two tools:

- **Tokens** for sizes a caller may override: `--control-h`, `--control-h-sm`, `--row-h`,
  `--row-head-h`, `--panel-p`, `--dialog-p`, `--app-header-h` and so on, used as
  `h-(--control-h)`. Stick something under the top bar with `top-(--app-header-h)`.
- **`compact:`**, a variant, for everything else (`compact:gap-1`). It beats `md:` and a plain
  utility passed in `className`.

Aim for one line a row (28px), and keep text at 12px or more. The gaps between a page's blocks
(`gap-4`, `gap-6`, `space-y-4`, `space-y-6`) and buttons and fields given `h-8` or `h-9` tighten
by themselves.

## Building blocks

| Need | Use |
| --- | --- |
| Page frame and title | `Page`, `PageHeader` from `components/app/page.tsx` |
| Headline numbers | `StatCard` (label, value, optional delta and `Sparkline`) |
| Figures at the top of a list page | `PageFigures` around the stat tiles and charts (see "Tables") |
| Status pill | `StatusBadge tone="success"…` (dot + label) |
| Account codes, order numbers | `Code` (monospace) |
| Empty or failed list | `EmptyMessage` |
| Lists | TanStack Table via `components/data-table/` (below) |
| Charts | TanStack Charts via `components/charts/charts.tsx` (below) |
| Forms | TanStack Form via `components/form.tsx` (below) |
| Destructive or hard-to-undo action | `ConfirmButton` / `ConfirmDialog` from `components/confirm.tsx` (below) |
| Formatting | `lib/format.ts`: `formatMoney` ("$1,234.50"; `money` is the same), `formatMoneyCompact`, `formatDate`, `formatDue`, …; printed documents use the bare `amount` with the currency code on the total |
| A button's or a form's save | `useSave(atom, keys)` from `lib/use-save.ts`: runs it, says it is busy, and keeps why it was refused for a `Refusal` |
| A dialog's title and buttons | `DialogHead` and `DialogButtons` from `components/dialog-parts.tsx`; `DialogFor` is a whole dialog about one thing, open while there is one |
| A select | `Choice` from `components/choice.tsx`, given its options as a list |
| A box with its label | `Labelled`, `FieldBox` (with a hint) and `InputField` from `components/field-box.tsx` |
| Server errors in words | `describeError` / `describeExit` in `lib/errors.ts` (every tagged error in the contract; pass overrides for screen-specific wording) |
| Primitives | shadcn in `components/ui/` (Dialog, Sheet, Tabs, DropdownMenu, Select, Tooltip, …). Add more with `pnpm --filter @rl-one/web exec shadcn add <name>`; then replace any `from "cn"` import it writes with `from "@/lib/utils"` and run `pnpm format`. |

### Tables (TanStack Table v9)

Every list uses one feature set (`dataTableFeatures`: sorting, global search, faceted filters,
column visibility, and how many rows are showing). A short list processes them in the browser over the rows the
RPC returned; a big one hands them to the server (see "Server-paged lists" below).

```tsx
const columnHelper = createDataTableColumns<SalesOrderSummary>(); // module scope
const columns = columnHelper.columns([
  columnHelper.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Order" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => <OrderStatusBadge status={info.getValue()} />,
    filterFn: "oneOf",          // required for a faceted filter
    meta: { label: "Status", facet: { options: statusOptions } },
  }),
  columnHelper.accessor("orderValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => formatMoney(info.getValue()),
    meta: { label: "Value", align: "right" },
  }),
]);

function Orders({ rows }: { rows: ReadonlyArray<SalesOrderSummary> }) {
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (r) => String(r.orderNo),
    urlState: true, // the route declares `validateSearch: tableSearch` (url-state.ts)
  });
  return (
    <Panel contentClassName="space-y-4">
      <DataTableToolbar table={table} searchPlaceholder="Search orders…" />
      <DataTable
        table={table}
        getRowLink={(o) => ({ to: "/orders/$orderNo", params: { orderNo: String(o.orderNo) } })}
      />
      <DataTableScrollRows table={table} noun="orders" />
    </Panel>
  );
}
```

Keep `columns` at module scope. Show `DataTableSkeleton` while loading.

- **One record, one line.** A row is a single line of ruled cells, like the Customers list, at
  every width from a tablet up, in both densities, in lists, panels and dialogs alike. The shared
  tables see to it: no cell wraps (`styles.css`), and a table too wide for its box gives way in
  the order written at the top of `data-table/fit.ts` (text cut short, reference columns left
  out, names on two lines, then scrolling sideways in its own box). What is cut short has the whole of it in its
  tooltip by itself: `title` is only for saying more than the cell does.
  - **A date or a number is never cut.** Half of one reads as another ("160,00" for 160,000), so
    dates, times, quantities, money, percentages, sizes, codes and document numbers are whole at
    every width, and only words give way: names, descriptions, notes, addresses. When no words are
    left to cut, the table scrolls in its own box. `data-table/facts.ts` tells the two apart by what
    a text says, its `font-mono` and the column's heading (a size in a Description is part of its
    words; so is a customer's PO of twenty characters or more). Put `data-words` on a sentence with
    figures in it. Don't put a fixed `max-w-…` on a column of numbers or codes, and show several of
    them as the first and "+2", not as a list that gets cut.
  - Each fact has its own column with its own heading: no "Status / making" cell with two badges,
    a job and a button stacked in it, and no name under a code when the name can be a column. A
    small note that belongs to the value goes beside it (`cellWithNote` in
    `data-table/condensed.ts`), and a second badge beside the first (`besideStatus`, same file).
    Several of a thing (a pallet's jobs) are the first and "+2", the rest in the tooltip. Row
    buttons sit side by side in one last column.
  - Say what a list is read for. `priority: 3` is a reference column, left out first; `0` goes
    last of all. Money, quantities and codes a list is read for have none, or `"phone"`, which
    leaves them out on a phone only: anywhere else words are cut shorter, and then the list
    scrolls. `apps/e2e/tests/kept-columns.json` lists the columns each screen always shows on a
    desktop, and the sweep fails when one is left out. A column left out is only hidden, by the
    table's own style sheet (`useFitToWidth`), so paper has every column (sideways, and scaled to
    the page where they are too wide for it: `fitPaper`) and a sort draws none
    again: give each cell of a hand-written table its `data-col`, and a cell over several columns
    the ids of those it is over (`data-over`).
  - **A column that can go never costs a name its letters.** A name (`customerColumn`,
    `CustomerCell`, `SupplierCell`, `NameAndCode`, or the one text in a column headed Customer,
    Supplier or Name) stays whole while there is a reference column to leave out. Then it goes onto
    two lines, as a Description does, which keeps at least its first two dozen letters (the style
    and the size); only after every other column that can go is one cut. Nothing for a list to set.
    The sweep fails on a name cut to fewer than sixteen letters.
  - `data-aside="note"` is for words beside a value that can go
    before a column does ("in 5 days"); `data-aside="last"` for the Canadian figure beside a US$
    one (`moneyIn`, `components/money-in.tsx`), which goes after it. Long text is `<OneLine>`
    (`components/one-line.tsx`), or `<OneLine fill>` in a `fillColumn` for the column that takes
    the room the others leave.
  - `data-many-lines` on a `<table>` lets it off: only a sheet that is filled in or read like a
    page, such as a price grid. `manyLines` on a column lets its cells off, two
    lines at most (give it a `min-w-…` that does it): for the words a column is there for, which no
    screen may cut: the machine a job is at, a flag, a town, what a job waits for, a status, a
    decision, a reason. One line each is a means; reading the list is the end. In a cell that stays
    on one line `data-kept` does the same for a few words. The browser sweep checks it by the
    column's heading (`readFor` in `apps/e2e/tests/one-line.ts`): add a new such column there. Board
    to order has more on a row than any screen is wide, so there the order is under the job and the
    customer's PO under their name. Phones wrap, since nothing there can be pointed at, but
    never inside a word (a longer name ends in "…"), and paper prints the text in full. So does a touch screen (`useTouchScreen`): the forklift's jobs are
    big rows of two or three lines, read at arm's length, with no tooltip for what would be cut.
    A date or a number is never cut there either.
- **Every heading sorts.** Give a plain table's or a report's column a `sort` only where what it
  shows is not what it should sort by; otherwise the table works it out. `sort: null` is for a column
  that has no order (buttons, boxes to type in). A table written by hand uses `useSortedRows`
  (`data-table/sort-heading.tsx`). Blanks come last either way, and capitals don't count;
  a list the server sorts does the same with `wordKeys` and `blankLast` (`shared/Paging.ts`). `data-own-order` on a `<table>` is
  for one whose order is the point, like a job's steps. `tableFaults` (`apps/e2e/tests/one-line.ts`)
  checks these rules, and runs with every test that measures a page sideways (`sideways.ts`).
- **Which table.** A main list with a search box, filters or an export uses the TanStack
  `DataTable`. A short list or a record page's panel may use the plain one
  (`components/data-table.tsx`), which rules its cells the same way. A
  plain one that is a screen's list takes `exportAs="<file name>"`, which puts **Export CSV** above
  it: the file has each column's `sort` value, or its `csv` where that is not what staff should
  read (a status's words, a cell with two facts, a column with no `sort`). A list with neither
  table uses `ExportRowsButton`. A new list also goes in the help page that names them
  (`export-a-list-to-csv.md`). A
  table that has to be written by hand (inputs in its cells) takes `condensedTable` on its
  `<table>`, which also keeps its columns apart.
- **Rows that open something** take `getRowLink` (TanStack Router link props): the first data
  column (or `linkColumn`) renders a real link, so Tab and Enter, Ctrl-click, middle-click and
  "open in new tab" work, and a click anywhere else on the row follows it. A sheet whose state
  is in the URL (`?invoice=`, `?spec=`, `?quote=`) is a link too. Use `onRowClick` only for a sheet held in
  component state; those rows are focusable and open with Enter or Space.
- **A From and a To get a `PeriodFilter` beside them** (`components/period-filter.tsx`): this week, this or
  last month, this or last year, the same on every report and list. A list that can show every date gives
  it `onClear`, which adds All dates; with two pairs of dates, each has its own `label`.
- **Stars and reps.** A list of orders, jobs or deliveries starts its rows with a `StarButton` and
  highlights the starred ones with `starredRowProps` (`rowProps` on either `DataTable`), both from
  `components/watching/stars.tsx`. Its **Rep** and **Starred only** filters come from
  `follow-filters.tsx` (`FollowFilterControls` beside a toolbar, `FollowFilterFields` in a
  `FilterBar`; Sales orders has its own rep picker and `StarredOnly`), with `...followSearch` in the route's search params and `...followPayload(search)` in
  the RPC's payload ([sales.md](sales.md#following-orders)). The star is the one icon for watching,
  and the eye is for looking.
- **Figures above a list can be hidden**: wrap the stat tiles and charts in
  `<PageFigures page="/orders">` (`components/app/page-figures.tsx`), in the loading skeleton
  too. The choice is kept in a cookie per user and page (`hidden-figures.ts`), so the server
  renders it and nothing jumps. Hidden figures aren't mounted: read a query only they need
  inside them, and list it under `figureQueries` in `lib/prefetch-routes.ts` if it is
  prefetched. A figure that filters the list needs another way to that filter.
- **Rows with more lines under them** (an open quote's other prices) pass `subRows` to
  `DataTable`: the cells of each line by column id, so they sit under the same headings. What
  opens them is a button in a display column with `aria-expanded`; the row ignores it.
- **Main lists keep their state in the URL** with `urlState: true`: search (`q`), faceted
  filters (`f`) and sort (`sort`) replace the history entry, so opening a record
  and pressing Back returns to the same view, as far down as it was scrolled. Keep it to one such table per page.
- **No pages.** A list is continuous. One held in the browser ends with `DataTableScrollRows`
  (`infinite.tsx`): it shows the first rows and more as the user scrolls, as many at a time as
  their "Rows to load at a time" preference, and says how many there are. Pass `auto={false}`
  where more of the page follows the table.
- **No caps.** A list that grows with the business never stops at a number of rows. One RPC
  answers it a page at a time (`page*`, [api-phase-1.md](api-phase-1.md#paged-lists)), and the
  screen either loads as it is scrolled (`PagedView` with a `pagedQuery`, or `useInfiniteList`
  under a `useDataTable`) or, when it totals, prints or sorts the rows itself, loads every page
  (`wholeListAtom`; take totals, prints and exports from `everyRow`, which waits for the last).
  `limit` on a `list*` query is for a few rows on purpose: a picker, "the latest five".
- **What a row is too short for** (its history, a receipt's lines, hints with their buttons) goes in
  the line a plain `DataTable` row opens to: `expand`. It never widens the table. Say on the row
  itself, with a badge, when there is something in it to look at. A row with more fields than a
  laptop has room for keeps the less used ones there below `useWideScreen()`'s width, since a
  column that holds a field is never left out. `drawAll` is for a table that is filled in.
- **Long tables draw as they are scrolled.** The plain `DataTable` (`components/data-table.tsx`) and `ReportTable` draw
  their first 100 rows and then more, and so can a hand-made table with `useGrowingRows` (`growing.tsx`). They draw
  every row before the page prints and when the user presses Ctrl+F. Work totals, exports and
  tick-all out from the rows, never from what is drawn.
- **The head stays in view.** A list's search box, filters and column headings stay under the
  top bar as its rows scroll (`data-table/frozen.tsx`). `DataTableToolbar` and `FilterBar` do it
  by themselves when they come before the table in the same parent (or before whatever holds the
  table). With view tabs too, put both in one `<ListHead className="space-y-3">`. Wrap a table
  that is neither `DataTable` in `TableFrame` instead of an `overflow-x-auto` div. A
  `FilterBar` that is not a list's takes `frozen={false}`. Tables on record pages and in dialogs
  have no list head before them, so they stay as they are.
- **Server-paged lists.** A list that can grow past a few hundred rows calls a `page*` RPC
  ([api-phase-1.md](api-phase-1.md#paged-lists)) and loads more as the user scrolls, with no
  cap. `useServerListQuery()` reads the table's search, filters and sort from the URL (or
  `useTableStateQuery()` for a table that keeps them in component state); turn them into the
  RPC's payload, pass it to `useInfiniteList(tag, payload, paging)` (`lib/paged-list.ts`), and
  give the table `server: { sorts, list }` so it stops filtering and sorting in the browser. A
  heading the server has no sort for still sorts: the table loads the rest of the list first. `DataTableLoadMore` goes under the table in place of
  `DataTableScrollRows`: it loads the next page as it scrolls into view, and says how many rows
  are loaded. Give `ExportCsvButton` the list's `fetchAll` so the export covers every matching
  row, not just the loaded ones. Each page is its own query, so live updates refresh every page
  already loaded. A server-paged list's facet needs its `options` given (the rows loaded are not
  all of them): when they are records, ask the server which there are, as Quotes does for
  customers and authors (`listQuoteFilterOptions`).

  ```tsx
  const query = useServerListQuery();
  const payload = useMemo(() => ({ ...(query.search ? { search: query.search } : {}) }), [query]);
  const list = useInfiniteList("pageSalesOrders", payload, orderBookPaging);
  const table = useDataTable({ urlState: true, server: { sorts: salesOrderSorts, list }, data: list.rows, columns });
  // ...
  <DataTable table={table} />
  <DataTableLoadMore list={list} noun="orders" />
  ```

  A screen that computes over every row (totals, Print all, a picker) uses
  `wholeListAtom(tag, payload)` instead, which loads every page in turn.

Some record and setup screens (CRM tasks, setup code tables, progress) still use the simpler
view-only blocks in `components/`: `page.tsx`, `data-table.tsx` (a plain column list),
`query-view.tsx`, `detail-list.tsx`, `status-badge.tsx` and the cross-links in `links.tsx`.
They render the current pieces (`Page`/`PageHeader`, `Panel`, the dot-plus-label
`StatusBadge`, `EmptyMessage` with Try again when a query fails), so they look like the rest.
Give the old `StatusBadge` a `kind` (`invoice`, `despatch`, `order`, `purchaseOrderLine`,
`spec`, `job`, `quote`, `customer`) when the status word alone is ambiguous, so it takes that
area's label and tone. Move a list to the TanStack table above when it needs search or
filters. Every screen in `nav.ts` must also be listed in
`apps/e2e/tests/navigation.spec.ts`.

### Charts (TanStack Charts)

`TrendChart` (line + area wash, one measure over ordered categories), `ColumnChart`,
`StackedColumnChart` (series coloured by their order in `series`), `RankChart` (horizontal
ranking), `DonutChart` (parts of a whole) and `Sparkline`. They take plain rows (`{ label, value }`). Follow the dataviz rules:
one axis, no dual scales, a legend for two or more series, labels in text colours. A share
of a whole with more than five parts is a `RankChart`; with five or fewer it can be a
`DonutChart`, whose names, counts and shares are always written beside it. Build new chart types in `charts.tsx` on
`@tanstack/charts` (docs in `node_modules/@tanstack/charts/docs`) rather than in a page.

### Forms (TanStack Form)

```tsx
const form = useAppForm({
  defaultValues: { code: "", name: "" },
  validators: { onChange: Schema.toStandardSchemaV1(NewCustomerForm) },
  onSubmit: async ({ value }) => { … },
});
<form onSubmit={(e) => { e.preventDefault(); form.handleSubmit(); }}>
  <form.AppField name="code">{(f) => <f.TextField label="Code" transform={(v) => v.toUpperCase()} />}</form.AppField>
  <form.AppForm><form.SubmitButton>Create</form.SubmitButton></form.AppForm>
</form>
```

Field components: `TextField`, `NumberField`, `TextareaField`, `SelectField`. Validate with
an Effect Schema converted by `Schema.toStandardSchemaV1`; show server failures (tagged errors
from the RPC) with `toast.error` from `sonner` or inline under the form. Put create/edit forms
in a `Dialog` or `Sheet` opened from the page header.

**A refused save.** Show why with `<Refusal message={error} />` (`components/refusal.tsx`) by the
form's buttons, `plain` where a coloured bar is too much. It goes as soon as anything on the form
is typed, ticked or chosen, and comes back if the next save is refused too, scrolling itself
and the form's buttons into view each time. What a form works out as it is filled in (blanks that don't fit the sheet) is no
refusal: it stays until it is put right.

**A refusal nobody is there to see.** Whoever pressed Save and went on (by the sidebar, or the window
closed meanwhile) believes it is saved. When a save is refused after its screen or window is gone, a
message that stays until it is dismissed says so and names the record: "Order 300580 was not
cancelled", with the reason. Every save has this by itself, through the RPC client
(`lib/unheard-refusal.ts`), which also keeps the save going when its screen is left. The name comes
from the RPC and what was sent (`lib/save-names.ts`). A test fails when a new RPC's message would use a
word staff don't (despatch, spec): give it its own words in `SAID`.

A save its screen keeps on the device and sends again by itself (the driver's deliveries, a stocktake's
counts) is left out of that: wrap what it sends in `sendsAgain` (`lib/sends-again.ts`).

**A save that could not be made.** A form's own code can throw before anything is sent, when a value is
not one the contract takes and the form didn't check it. Nothing waits for a form's submit, so that was
silent, with the button looking dead. It now says "Not saved" and which box to check, in every form
(`lib/thrown-save.ts`).

**No answer, or not as shown.** After a save that got no answer, and after a refusal because the record
has changed (`InvalidState`, `NotFound`), what is on screen is fetched again (`rpc-client.ts`), so the
page shows what is true. Cancelling what is cancelled already is no error: say so in a plain message
(`isAlreadyCancelled`).

**What isn't a number.** A number box says so itself (`"abc" isn't a number. Type one like …`), and
a `NumberField` shows that before anything its form asks of the number. Give a box that takes a
number but is a `TextField` an `inputMode` or `reads="size"`, so it does too.

**Dates are typed as staff write them.** `<Input type="date">` (or a `TextField` with
`type="date"`) is a text box of our own (`components/ui/date-box.tsx`) with the browser's calendar
behind its icon. Chromium's own date box ignores the "/" and waits for a second digit after a "1",
so 1/15/27 typed in it was November 5. Ours reads 1/15/27, 1/15/2027, 1-15-27, 1.15.27, 011527 and
1/15 (`lib/typed-date.ts`); a date without a year takes the year nearest to today, shown in grey as
it is typed. The screen's `onChange` gets an ISO date, or "" once the box is emptied, and nothing
while a date is half typed or could still become another: that waits for Enter or for leaving the
box. So don't check in `onChange` whether the date is whole, and never use a bare
`<input type="date">`. A date left half typed says "Finish the date" and stops the save, as a
number does. The first click in the box selects the date, so typing replaces it; the next one
places the cursor. `DateInput` is the same box for a date kept in the page's address, and
`type="datetime-local"` is the same box with a time box beside it.

**Every save checks for a half-typed box.** A main button looks before it does anything (`Button`).
For any other button (outline, a plain `<button>`) the RPC client looks as the save is sent
(`lib/pressed-button.ts`): when a date or number box in the button's dialog, else on its page,
couldn't be read as it was pressed, nothing is sent, the box is entered and says why, and the
mutation fails with that message for `describeExit`. So a new button needs no check of its own.
Deleting, cancelling, undoing and a person's own settings go through (`savesWhatIsTyped`); add to
that list an RPC that never holds what is typed beside its button. So does a save the screen sends by
itself a moment after a change, which must wait longer than `PRESS_MS`. A date that only picks what
the page shows (`DateInput`, `DateFilter`) stops no save: it is marked `data-shows-only`, as are the
dates of a form that only finds things, which stop that form's own button. The message goes as soon
as the box is put right.

**What shows on leaving a box waits for the press.** Pressing a button leaves the box first, and a
note that appears then can push the button out from under the pointer, so the press is lost. The form
fields wait with `afterPress` (`lib/after-press.ts`); write `onBlur={() => afterPress(field.handleBlur)}`
in a field of your own.

**Messages keep off the buttons.** Messages show in the bottom-right corner. The one that says
which box stopped a button picks its place with `messagePlace` (`lib/unread-number.ts`), so it
covers neither that button nor the box. Don't send one to the top of the window: page headers
keep Save and their other buttons there. The red note under a number box
(`NumberProblem`) shows only while its box does, so a tab kept out of sight or a scrolled table
leaves none behind, and lies under any dialog opened over its box.

**Unsaved changes.** A create/edit form in a `Dialog` or `Sheet` guards what was typed: call
`useDirtyDialog(useFormDirty(form))` inside the dialog (or pass `dirty` to `DialogContent` /
`SheetContent`). While the form differs from its defaults, Escape, a click outside and the
corner × ask "Discard changes?" instead of closing. So does the form's own Cancel pressed with a key:
Enter or Space there is often one too many on the way through the boxes. A click on Cancel is a
deliberate choice and closes without asking. The guard knows a Cancel by what it says (`BACKS_OUT` in
`components/confirm.tsx`: "Cancel", "Keep order", "Back"), so a new window needs nothing for it.

**While it saves.** A dialog's `SubmitButton` keeps the dialog open until the save is answered,
so a refusal is not lost behind an Escape. A dialog that saves without one calls
`useSavingDialog(saving)` (or puts `<KeepOpen while={saving} />` inside its content).

Until the save is answered no box of the form takes typing, which would show and not be saved. Every
form has this by itself: the RPC client holds the form, or the dialog without one, whose button
sent the save (`holdForSave`, `lib/pressed-button.ts`). A form that empties its boxes at the press,
for the next scan, is marked `data-next-at-once` and is not held. A page that saves with no `<form>`,
or asks or uploads first, adds `{...useLongForm(saving)}` to what holds its boxes.

Closing or reloading the tab before the answer asks first, whatever button sent the save
(`holdPageForSave`). The server finishes what it has begun all the same
([saves-once.md](saves-once.md), "When the browser goes away").

**Enter in a form.** One rule for every form and dialog, on the window (`lib/long-form.ts`): a short
form saves, as the browser does it, once every box after this one has something in it; until then it
goes on to the next that hasn't. A box that can stay empty says "optional" in its label or
placeholder, or is marked `data-optional`, and is passed over. Where Enter would save a form half filled (6 boxes or more, or
boxes in the rows of a table) or do nothing (the save button is greyed out, or there is no `<form>`),
it goes on to the next box, as Tab does, and from the last to the button that saves. Ctrl+Enter
(⌘+Enter) saves from any box; with the button greyed out while a price is looked up, it waits up to 5
seconds for it, with the button showing that it is busy, and any other key or click takes it back.
Greyed out with nothing being looked up, it goes to what is missing; given up after the 5 seconds, it
says "Not saved", and why where the form says it (`data-why-not="Pick who ran it"`). After a pick from a drop-down
Enter goes on too, instead of opening it again: `SelectContent` and `PopoverContent` give the focus
back as the list closes, not once it has faded out (`lib/settle-focus.ts`), and no menu, list or
dialog takes it back from where it has gone by then. A note and a box that searches keep their own Enter. On a page with no `<form>`, put
`useLongForm` on it and mark the button that saves with `data-save` (one with no such button marks
what comes next with `data-go-on`); a form that is a page of its own
asks before it is left with `LeaveGuard`.

**Tab in a form.** Tab goes from a box to the next box. A button that only fills in the box before it
("1,000 @ 2.50" under Quantity, "Use $1.20" under a price) is for the mouse or a finger: spread
`fillsBox` on it (`lib/fills-box.ts`), so it isn't a stop but a screen reader still finds it. As a stop
it takes what is typed next, and the first space in that presses it: "PO 88" typed after the quantity
changed the quantity and was lost. Typing what the button says must do all that pressing it does. A
button that does what can't be typed (takes the price of the break below, goes back to the worked-out
figure, fills in every line) stays a stop.

**A pick that can be left out.** Enter opens a list and Enter picks the highlighted row, so somebody
going through a form with Enter picks whatever is first. An optional picker therefore starts with a row
for nothing ("No order", "None"), highlighted while nothing is picked: `none` on `Select` and
`SelectField`, `noneLabel` on the search-and-picks. One that has a pick opens on it (`picked` on
`Command`), so Enter twice never changes it. A list may have a "None" row of its own instead, with a
value of its own: `Select` passes that on as it is.

A box that adds what is picked to a list and is empty again ("Add an upgrade") has no row for nothing.
Mark it `data-adds` (`adds` on `SupplierSelect`): Enter passes it by while it is closed, and the
arrows, Space and a click open it.

**Typing on a closed search-and-pick.** The cursor is on its button, which takes no typing, and a page
can start there (New order). A letter or digit opens the list with that in its search, and what follows
goes on behind it (`onLetter`, `lib/long-form.ts`). Every `role="combobox"` button that opens a
`PopoverContent` with a `CommandInput` has this by itself. A drop-down (`Select`) has its own typing
ahead, and on a touch screen letters do nothing outside a box.

People type a whole name and Enter without looking, so Enter must never pick from a list that isn't yet
the one for what is typed: one the server searches shows no rows until they are for the words in the
box, and one that is fetched whole passes `loading` to `Command` while rows are still coming.

**A search over several groups.** cmdk takes the letters typed from anywhere in a row, and never moves a
group: "ECT 44 C" took an ECT 32 C sheet 174 long from "Matches the quote" over the ECT 44 C boards
under it. Where a list has groups of rows to pick from, pass `shouldFilter={false}` and, once something
is typed, show one list from `bestFirst` (`lib/best-match.ts`) instead of the groups: what holds the
words as typed, then what holds them in any order, and nothing else.

**A long name in a picker** is cut short in its box: `Button` does it for every `role="combobox"`, so
keep the name in the button's first child.

**Where the focus goes when a window closes.** Back to what opened it, whether or not that was a
`DialogTrigger` (`useGiveBack`, `lib/give-back.tsx`, in every dialog, sheet and question): from a row of
a "…" menu, to the menu's button; and if that is gone, as the button on a deleted row is, to the same
button on the row that took its place, else the nearest thing. Whoever has gone on by then is left
alone. Don't put the focus back yourself.

**Where a dialog opens.** At its first box, not on a "?" or the corner × (`openAtFirstBox`). Give
another box `autoFocus` when that is the one to start from. One with nothing in it yet but the × has
the focus itself. After "Discard changes?" or another question, "Keep editing" puts the cursor back in
the box it was in (`AlertDialogContent`). A page that is a form starts in its first box too:
`useLongForm(saving, { starts: true })`, or `ref={startHere}` on a panel that opens to be edited. Not
on a touch screen: see below.

**Screens for a finger or a scanner.** The shop floor's tablet, the forklift's two screens (Forklift and
Deliveries coming in), the driver's phone and the stocktake count call `useTouchScreen`
(`lib/touch-screen.ts`), and the two rules above differ there. A page the office opens too calls it
with whether it came from such a screen (the labels and production tags printed from the tablet), and
a window they share needs nothing: it goes by the page it is opened on.

- A dialog opens with the focus on the window itself, in no box and on no button: no keyboard covers
  what there is to press, and a scanner's Enter presses nothing. The one box that gets the cursor is
  the one scans go into, marked `{...scanTarget}`. `autoFocus` still counts: keep it to a box that
  opens no keyboard (the tablet's own keypad), or that is all the dialog was opened for (a note).
- Enter and the space bar press a button only when it was gone to by key (Tab, an arrow, Enter in the
  box before it), never one that was tapped or that the screen put the focus on. Letters and digits
  do nothing outside a box: no shortcut, no typing ahead in a list.
- Enter in a scan target, on any screen, is the scan's own (look it up), never "on to the next box",
  and a save under way doesn't hold that box. What is in one is no work to lose: closing asks nothing.
- The first tap into a box for a number marks what is in it, whoever put it there, so typing replaces
  it: 12 tapped and typed over 9 is 12, not 912. Tapped again, it gets the cursor (below). The
  shared number box does it (`components/ui/input.tsx`), so a screen has nothing to add. The shop
  floor's own `Keypad` types into the box as real keys do: over what is marked, else at the cursor
  (`lib/keypad-keys.ts`). A button that fills in a number leaves it marked too (`putIn`).
- Messages come up at the top, beside the back arrow (`components/ui/sonner.tsx`), clear of the
  buttons along the bottom and at the right.

**A finger in a box for a number or a date.** On every page, and not only on those screens, the first
tap of a finger marks what is in the box, so typing replaces it. To put the cursor between the digits,
tap again: that is the browser's own doing, and Chrome leaves a marked number marked on the second tap
and puts the cursor in on the third. Leave it so: a second tap out of habit then loses nothing. A
mouse's click in a number puts the cursor there at once, and boxes for words are left alone.
It goes by what pressed the box (`pointerType`), not by the page or the window's size. The shared boxes
do it (`components/ui/input.tsx`, `date-box.tsx`).

**Scans.** A scan is taken for what it is, not for where the cursor is. `lib/scans.ts` tells one from
typing by its timing (a burst of keys a few milliseconds apart, ended by Enter), puts the box it was
typed in back as it was, and offers it to the screen. In a box for a number, one or two digits are
always a count, however fast they came, and a code with a letter in it never is:

- `useTakesScans((code, into) => …)` says what a screen does with a code, or null when it is nothing it
  knows. What it gives back does the work and returns a few words for what it did ("Going to A1"),
  which are shown when the code was scanned into a box for a number. The dialog on top is asked, and nothing under it. Scanned into a box for words (`into` is
  `"words"`), take only what can't have been meant for it: a location's label, not any number.
- Scans come faster than saves. `useScanQueue({ take, busy })` does one after another, each once the
  last is done, and drops none (the shop floor, a batch's jobs). Move a pallet has a queue of its own
  (`components/stock/move-queue.ts`), since each pallet has a place, and so has the stocktake, since
  each code has a count.
- A scan nobody takes is said, and never typed into a box for a number or a date: "That was a scan,
  not a count". That covers every such box on a touch screen, and on any screen that takes scans.
- A load tag's barcode is the pallet number with a P in front (`P700`, `palletBarcode`), so it can't
  pass for a count or a job. Whatever reads a pallet takes `P700`, `#700` and `700`: tags printed
  before have no P. A job sheet's barcode is the job number alone.

In a browser test, send scans with `scan` (`apps/e2e/tests/scanner.ts`) and a count somebody types
with `fill` or `typeByHand`: Playwright's own typing is as fast as a scanner.

**Confirming destructive actions.** Deleting, cancelling, removing or replacing something
goes through `ConfirmButton` (a button that opens the confirmation) or `ConfirmDialog` (when
a menu opens it), never `window.confirm` or a bare click. Return the mutation's exit from
`onConfirm`: both buttons are disabled while it runs, so a double tap sends one request; it
closes on success (show a `toast.success` there) and shows the error in the dialog on
failure. Give touch screens 44px targets (`size-11`).

### Money in another currency

A figure or a price that can be in US dollars always shows Canadian dollars too
([departures.md](departures.md), "A US dollar price shows its Canadian one").

- `useCadRates()` (`lib/cad-rates.ts`) gives the currency and rate to use: `selling(order)` for
  what customers pay, `buying(po)` for what RL pays. The record's own rate wins, else today's.
  `useSupplierCurrency(code)`, `useCustomerCurrency(code)` and `useQuoteCurrency(quote)` do it from
  a code or a quote.
- Show a figure with `formatMoneyIn(value, currency)`, one kept in Canadian dollars for a US$
  customer with `formatCadIn`, and a total of several documents with `formatTotals`.
- Take a price with `PriceInput` (or `twin` on `TextField` and `NumberField`), never a bare
  `Input`: `cadTwin(currency)` for a price kept in the record's currency, `foreignTwin(currency)`
  for one kept in Canadian dollars. `decimals={2}` for an amount of money.
- Documents sent out and CSV files keep to their own currency.

## Data

- Read through AtomRpc only. Put a screen's atoms in `apps/web/src/rpc/<area>.ts`, importing
  `RlOneClient` from `src/rpc-client.ts`. A parameterised query can be built in render:
  `useAtomValue(RlOneClient.query("getCustomer", { code }, { reactivityKeys: [key] }))`;
  identical payloads share one atom.
- Lists render in the browser only: wrap them in `<ClientOnly fallback={<DataTableSkeleton />}>`
  (the server has no `/rpc` origin to call).
- Render `AsyncResult` with `AsyncResult.builder(result).onInitial(…).onFailure(…).onSuccess(…)`.
- Mutations: `useAtomSet(RlOneClient.mutation("createCustomer"), { mode: "promiseExit" })`, and
  pass the list's `reactivityKeys` so it refetches. Every mutation call marks every cached
  screen stale, so a read that runs on demand (a scan, a lookup from a handler) uses
  `RlOneClient.lookup("floorJob")` instead: called the same way, but it counts as a read.
- **Today** on a screen comes from `useToday` (`lib/today.ts`), which moves on at midnight, or
  `useTodayOnce` where the page must stay on its day. Both start from the date the server drew the
  page with (`data-today` on `<html>`), so a device with another date takes the page over without
  React's text-mismatch error. `todayIso()` is for what isn't drawn: a dialog's starting date, a
  file's name.

## What a page loads, and when

- **Its own files, and no more.** A dialog a click opens has a file of its own, fetched once the
  page has drawn: `openedLater(() => import("./split-dialog").then((m) => m.SplitDialog))`
  (`lib/preloadable.tsx`) gives a component used like any other. A small helper that the page and
  the dialog both need goes in a light file, or the page fetches the dialog for it. What the page
  shows at first never loads late, and driver mode loads nothing late: it works without a signal
  (`lib/driver-page.ts`).
- **Its queries, on the way there.** `pageQueries` in `lib/prefetch-routes.ts` lists what each page
  reads first. Hovering a link starts them (`prefetchOn`, as in `components/links.tsx`), and so
  does going to the page, however that is done. Build the query there exactly as the page does, or
  it is asked for twice. `panelQueries` beside it lists what a record's panels read, for those that
  need only its number: going to the page starts them with the record, so they come in one trip to the
  server and not two. A panel that needs something off the record still waits for it.
- **The contract without the quoting engine.** Every page loads all of `RlOneRpcs`. A rule that
  needs `packages/domain/src/quoting` goes in a file the contract does not import
  (`apps/web/test/entry-chunk.test.ts` checks).
- **A list's CSV columns** (`components/exports`) come when somebody presses Export.

## Record pages

A record's page (order, item, job, PO, BOL, invoice, customer, supplier, goods receipt, supplier
invoice, customer return, collection trip) is its header, any warnings
and status banners, then `RecordTabs` (`components/app/record-tabs.tsx`): the record's own tabs, the
first being its main content ("Details"), then Documents, Comments, History and, where the record
has notes of its own, Notes. Keep it to a handful: a new panel goes on Details, not on a tab of its
own, unless it is a list that keeps growing, as an item's Order history, Jobs and Samples do
(`useSpecListTabs`). A quote's first tab is its own two-column layout, and Customer requirements sits after
Documents (`afterDocuments`) ([quoting.md](quoting.md#web-the-quote-page)).

- A tab with something in it is tinted (`bg-brand-soft`, `text-brand-ink`) and shows how many; an
  empty one is plain. The count is in its accessible name too ("Documents, 3"). Pass `count` for a
  tab that is a list, and leave it out otherwise. History always has entries, so it has none.
- **Watch** sits at the end of the row, whichever tab is open (`WatchButton`,
  [notifications.md](notifications.md#watching)). A page without `RecordTabs` gets it from
  `CommentThread`, above the comments.
- The Documents and Comments counts come from one call, `countRecordTabs`, which counts an item's
  own lists too. Only the open tab's
  content is mounted, so each loads when it is opened. State a tab must not lose (a dialog a header
  button opens) belongs to the page, outside the tabs.
- The open tab is `?tab=` in the address, left out for the first: the route needs
  `validateSearch: searchParams(recordTab)` (`lib/search-params.ts`). A `#comment-12` link opens
  Comments whatever `?tab=` says. `useOpenRecordTab()` opens a tab from elsewhere on the page.

A record that is only a row or a card has the same through `RowRecordButtons` or
`RecordSheetButton` (`components/app/record-sheet.tsx`). `apps/web/test/record-registry.test.ts`
fails when a page for one record (`$param` in its route) has no tabs and no reason given there.

## The shop-floor screen

`/floor` (`apps/web/src/components/floor`) is used at arm's length, often in gloves, so it does
not follow the office screens' density:

- It fills the screen and the page never scrolls: the job scrolls in its own pane and the
  controls (`Rail`) are always whole on the screen. `floor.spec.ts` checks this at three sizes.
- Text and buttons scale with the display (`html:has([data-floor])` in `styles.css`), so size
  things in rem. Lay out with the `wide:` (controls at the right), `upright:` (controls along
  the bottom) and `short:` variants, not `lg:` and the like.
- Use the parts in `touch.tsx` (`ControlButton`, `FloorDialog`, `NumberField`, `Keypad`), and
  keep anything that is pressed at least 48 px high.
- Setup, run and downtime have one colour each (`kinds.ts`), always beside their word.

## Local data

`pnpm db:seed` fills this checkout's database with made-up `ZZ` records (customers, orders over
the past year, jobs, invoices…) so screens have something to show. Besides the year's trading it
loads a kit (component jobs, a bought-in insert, crew assembly, an amendment), call-off
schedules, outwork and crew bookings, sundry and stocked-product POs, order-status
links, a price increase (rolled back on one order), blind despatch notes, proofs of delivery,
quote CRM, stocktakes and running shop-floor timers (`apps/server/src/seed/features.ts`). Staging
gets the same data from the **Seed staging** workflow ([ci.md](ci.md)).
