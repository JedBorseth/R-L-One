# The PDF kit

RL One's documents are PDFs that [react-pdf](https://react-pdf.org) (`@react-pdf/renderer`)
makes in the browser, with no browser print step and no server
([docs/departures.md](../../../../../../docs/departures.md), "Documents are PDFs"). This folder
holds what every document shares; `components/pdf/pdf-view.tsx` shows them on a print page.

## Files

| File | What for |
| --- | --- |
| `fonts.ts`, `fonts-browser.ts` | Inter and JetBrains Mono at 400–700, hyphenation off. `registerPdfFonts(src)` takes how a package path becomes a URL or a file path: `registerBrowserPdfFonts()` uses Vite `?url` assets, `apps/web/scripts/pdf/node-fonts.ts` files. |
| `fonts-italic.ts`, `extrabold.ts` (and `-browser`) | Inter 500 italic, and Inter 800 with its widths (`measureExtraBold`): registered only by the documents that set them. |
| `theme.ts` | Letter size with 0.5 in margins (`LETTER`), the print `COLORS`, `FONT`, `LEADING`, and sizes: `px` (CSS px to points), `textSize` (a size with its line height), `REM`, `u` and `gaps` (sizes that shrink with the page). |
| `page.tsx` | `PdfDocument` (with its metadata; `unbranded` for a document that must not name the company, such as a blind BOL), `PdfPage`, `PageFooter` ("<label> · Page n of m"), `PdfLogo`. |
| `parts.tsx` | `SheetPage` (a letter document's page, set by its `Fit`) and what goes on it: letterhead, facts, section headings, addresses, banner, closing columns, totals, signature lines. |
| `lines-table.tsx` | `LinesTable`: the table of lines on a customer document, its columns sized from their text, with sums under it. |
| `report-table.tsx` | `PdfTable`: the tables of reports and lists (below). |
| `layout.ts` | `renderPdf` renders a document and reads back what react-pdf laid out (`PageLayout`): how full each page is, which blocks tagged with `pdfTag` are on it, and whether anything ran off it. |
| `fit.ts`, `fit-table.ts` | The page rule (below): `fitOnePage`, `fitAlwaysOnePage`, `fitTable` and `fitLines` for a table of lines with a closing under it, and `fitDocuments`, which makes one PDF of several documents, each fitted. |
| `measure.ts`, `inter-widths.ts` | Text widths from Inter's own advance widths, before rendering, to size columns as a browser's auto table would and count wrapped lines. Kerning is left out, so they run about 2% wide. |
| `text.ts`, `item-text.ts`, `wrap.ts` | Tabular figures, "12 x 10" as "12 × 10", a gap that does not break; CSS's `wrap-anywhere` for a text that may hold a run with no spaces. |
| `printable.ts` | Text in characters the fonts hold. `renderPdf` passes every text through it; only text built while it is laid out (a `render` prop) calls `printable` itself. |
| `barcode.tsx` | A Code 128 barcode as vectors. |
| `maker.ts` | `pdfMaker`: a print page's way to make a document, with react-pdf behind `import()`. |

## The page rule for customer documents

1. Fit on one page at full size.
2. Otherwise tighten the spacing.
3. Otherwise shrink, but never below `shrinkFloor(smallest point size)`. That floor keeps body
   text at 6.5 pt or more and the scale at 0.70 or more.
4. A short document is always one page. It may shrink further, down to `SHORT_FLOOR`.
5. Otherwise run at full size over several pages:
   - the header repeats on every page;
   - a block that must stay whole stays whole (`wrap={false}`);
   - every page but the last is at least `MIN_FILL` (2/3) full;
   - the footer numbers pages only when there is more than one.
6. Several documents printed together each start a new page.

`fitOnePage(pagesAt, { floor, short })` covers steps 1–4. The document itself chooses how to
break over pages (step 5), because only it knows its blocks. For an example, see
`components/quotes/pdf/quote-pdf-fit.ts`: it moves the closing over, splits an item between
its price rows, and falls back to letting rows flow. Floor paperwork such as dockets, job
sheets and trip sheets is always one page: `fitAlwaysOnePage` tightens, then
shrinks past the floor rather than run onto a second page.

## Tables in reports and lists

`report-table.tsx` sets the tables of the printed reports and lists (`components/pdf/report/`).
A column says how its cells may lay out: `nowrap` (figures, codes: never wrap), `wrap`, or
`truncate`, which on paper means "wrap at `maxWidth`" (nothing is cut off with an ellipsis).
`layoutColumns` sizes them like a browser's auto table layout, in this order:

1. Every column as wide as its widest cell.
2. Too wide: text columns wrap, no narrower than their longest word. Figures never wrap.
3. Still too wide: the whole table is set smaller, `min(1, room / (least + 0.4 × (most − least)))`,
   so text columns keep some of their room rather than being squeezed to a word a line. It never
   goes below 6.5 pt type and `MIN_SCALE`.
4. At the floor: the headings wrap too.

Three looks: `reportLook` (the reports: the screen's table with tighter rows), `sheetLook` (the
sheet-style lists: work-to, outstanding jobs, the balance list) and `listLook` (count sheets).
Rows are runs of text: mono, a weight, muted, a colour, or a tick or cross drawn as SVG (the
fonts' Latin cut has no ✓).

`components/pdf/report/` builds the reports and lists on it:

- `report-pdf.tsx` prints any screen report from its `ReportColumn`s (`components/report/report-print.ts`);
- `page.tsx` has `ListPage` (a letter page with "<label> · Page n of m" on every page) and the
  headings of the sheet-style lists;
- `sheet-pdf.tsx`, `production-lists.tsx`, `balance-list-pdf.tsx`, `stocktake-pdf.tsx` and
  `morning-pdf.tsx` are the lists. The morning sheet is floor paperwork: always one page,
  through `fitAlwaysOnePage`;
- `report-pdf-file.tsx` makes each as a file, `render.ts` registers the browser's fonts first
  (load it with `import()`), and `viewer.tsx` shows a PDF in a Print dialog over a report
  (`PrintPdfDialog`).

`apps/web/scripts/pdf/render-reports.tsx` renders every ZZ fixture in `report-fixtures.ts`.

## Writing a document

- Size everything with `u` (theme.ts) on a `SheetPage`. It gives `rem`, which resolves from the
  page's font size, so a single number scales the whole document while the margins stay put.
- Give each text size its own line height in the same style object: `textSize(size, LEADING.x)`.
  react-pdf resolves a line height with no unit against the font size beside it, and falls
  back to 12 pt when there is none.
- Tag the blocks the fit needs to find with `{...pdfTag("name")}`, then ask
  `pageOf(pages, "name")`.
- Render through `renderPdf((onLayout) => <Doc onLayout={onLayout} />)`. Pass `onLayout` to
  `PdfDocument`.
- In the browser, load react-pdf only when a PDF is made: make it with `pdfMaker`, so it stays out of every page's bundle.
- To see your output without the app, write a ZZ fixture and a script like
  `apps/web/scripts/pdf/render-quote.tsx`. The repository is public: never use real data.

## react-pdf workarounds (version 4.9.2, pinned exactly)

- **Line height compounds.** react-pdf resolves `style` again on every relayout, so a line
  height with no unit gets multiplied by the font size each time. Static text keeps its first
  lines and comes out right. Text drawn by a `render` function, such as the page footer, grows
  taller with every pass until it drops off the page. So: no line height on `Page`, none on
  `PageFooter`, and the page's line height lives on `PdfPage`'s inner View.
- **`wrap={false}` goes on the content, never on the `Page`.** `PdfPage onePage` sets it on
  the inner View. A block that may not break but is taller than the room left gets squeezed
  onto the page with nothing but a console warning. `readPages` catches it: a text whose box
  is shorter than its lines counts as an overflow.
- **Hyphenation is off.** `registerPdfFonts` makes every word one piece, as on screen.
- **Write "×" in.** `timesSigns` does it, so sizes read as on screen.
- **The layout data is internal.** `Document`'s `onRender` receives
  `_INTERNAL__LAYOUT__DATA_`. `layoutCallback` throws if it is missing.

Upgrade `@react-pdf/renderer` only on purpose, and run `apps/web/test/pdf-kit.test.tsx`: it
fails if react-pdf changes how the layout reads back or how a squeezed block looks. Then
render the fixtures and look at them.
