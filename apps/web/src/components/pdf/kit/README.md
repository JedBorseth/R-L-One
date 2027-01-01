# The PDF kit

RL One's documents are PDFs that [react-pdf](https://react-pdf.org) (`@react-pdf/renderer`)
makes in the browser, with no browser print step and no server
([docs/departures.md](../../../../../../docs/departures.md), "Documents are PDFs"). This folder
holds what every document shares. The quote (`components/quotes/pdf/`) is the first document
built on it, and the BOLs (`components/despatch/pdf/`) the second: a print page there uses
`viewer.tsx`. Port the others the same way.

## Files

| File | Exports | What for |
| --- | --- | --- |
| `fonts.ts` | `PDF_FONT_FILES`, `registerPdfFonts(src)` | Registers Inter and JetBrains Mono at 400–700 from the `@fontsource` woff files, and turns hyphenation off. It only registers once. `src` turns a package path into a URL or a file path. |
| `fonts-browser.ts` | `registerBrowserPdfFonts()` | The browser's `src`: the woff files as Vite `?url` assets. Node scripts and tests use `apps/web/scripts/pdf/node-fonts.ts`. |
| `theme.ts` | `px`, `LETTER`, `COLORS`, `FONT`, `FontFamily`, `FontWeight`, `LEADING`, `textSize`, `PdfStyle` | Letter size with 0.5 in margins, the app's print colours and the logo red, Tailwind's leadings, CSS px to points, and text size with its line height. |
| `page.tsx` | `PdfDocument`, `PdfPage`, `PageFooter`, `PdfLogo` | The document with its metadata. The page frame: margins, font, and an inner View that carries the line height and the wrap. The "<label> · Page n of m" footer. The logo as vectors. |
| `layout.ts` | `LaidOutNode`, `OnLayout`, `layoutCallback`, `pdfTag`, `PageLayout`, `readPages`, `Rendered`, `renderPdf` | Renders a document and reads back what react-pdf laid out: page count, how full each page is, which tagged blocks are on each page, and whether anything that may not break ran off a page. |
| `fit.ts` | `Fit`, `FULL_SIZE`, `READABLE_PT`, `MIN_SCALE`, `SHORT_FLOOR`, `MIN_FILL`, `MIN_LAST_FILL`, `shrinkFloor`, `isOnePage`, `wellFilled`, `pageOf`, `largestScale`, `fitOnePage` | The page rule for customer documents (below), as reusable pieces. |
| `measure.ts` | `PdfFont`, `measureText`, `widest`, `minContentWidth`, `wrappedLines`, `ColumnContent`, `autoTableWidths` | Text widths from Inter's own advance widths, before rendering. Use them to size table columns the way a browser's auto table layout would, and to count wrapped lines. Kerning is left out, so measures run about 2% wide. |
| `inter-widths.ts` | `INTER_UPM`, `INTER_CHARS`, `INTER_TNUM_CHARS`, `INTER_WIDTHS` | Generated table of advance widths for 400–700, plain and tabular figures. |
| `text.ts` | `TNUM`, `timesSigns`, `INLINE_GAP` | Tabular figures; "12 x 10" written as "12 × 10"; a gap that does not break. |
| `printable.ts` | `printable`, `makePrintable` | Text in characters the fonts hold: a tab becomes a space, an emoji goes, `≤` is written `<=`, and a letter neither font has prints as `?`. `renderPdf` passes every text through it, so a document does nothing for it, except text built while it is laid out (a `render` prop), which calls `printable` itself. |
| `barcode.tsx` | `PdfBarcode` | A Code 128 barcode as vectors, the same bars as the screen's `Barcode`. |
| `unbranded.tsx` | `UnbrandedPdfDocument` | `PdfDocument` with empty Author, Creator and Producer, for a document that must not name R&L Packaging (a blind BOL). |
| `viewer.tsx` | `usePdf`, `usePdfPrint`, `PdfFrame`, `DownloadPdfButton`, `printPdfFrame` | The print page's side, in the browser: make the PDF from the page's data (never handing back one made from older data), show it in the browser's viewer, download it, and print it. Print waits for the viewer, or 3 seconds where there is none (a headless browser). |
| `fonts-italic.ts`, `fonts-italic-browser.ts` | `registerPdfItalic(src)`, `registerBrowserPdfItalic()` | Inter 500 italic, registered only by the documents that set italic (the acknowledgement's "Please send your PO number"). |
| `wrap.ts` | `WRAP_ANYWHERE`, `anywhereMinWidth`, `LONG_WORD` | CSS's `wrap-anywhere`: spread on a `Text` that may hold a run with no spaces (a pasted reference), so it breaks inside instead of running off the page; the narrowest such a text wraps to, for sizing columns. |
| `letterhead.tsx` | `remOf`, `Rem`, `PdfLetterhead`, `PdfFromAddress`, `PdfFactList`, `PdfFact`, `PdfSectionHeading`, `PdfAddressBlock`, `PdfAddress` | The pieces of `print/print-page.tsx` the customer documents share, sized in the HTML's CSS pixels as rem (`remOf(base)`): the logo with the sender and the title with its facts, section headings, addresses. |
| `fit-table.ts` | `TableFit`, `fullTable`, `fitTable` | The page rule for a document that is a table of rows and a closing block (acknowledgement, invoice): one page if the rule allows, else full size with the last rows carried over with the closing, trying other carries until every page is well filled. |
| `batch.ts` | `documentTag`, `documentStart`, `pagesByDocument`, `fitEach` | Several documents in one PDF: renders the batch once at full size and fits only the documents that ran over. Spread `documentStart(i)` on each document's first block. |
| `extrabold.ts` | `PDF_EXTRABOLD_FILE`, `registerExtraBold(src)`, `measureExtraBold` | Inter at 800 for labels and tags read from a forklift: registered on its own (react-pdf adds it to the Inter family) with its advance widths. |
| `extrabold-browser.ts` | `registerBrowserExtraBold()` | The browser's `src` for the 800 weight. |
| `print-view.tsx` | `usePdf`, `usePdfFrame`, `printPdfFrame`, `PdfFrame`, `DownloadPdf`, `PdfMade`, `PdfState` | A print page that shows a PDF: makes it again (debounced) when its inputs change, shows it in a frame, and prints the frame (or opens the PDF when the browser has no viewer). |
| `sheet-parts.tsx` | `Rem`, `remOf`, `PdfLetterhead`, `PdfFacts`, `PdfSectionHeading`, `PdfAddress` | The letterhead (logo, title, facts under it), section headings and addresses of the letter-style documents (`print-page.tsx`'s pieces), sized in rem so they shrink with the page. The purchase order and the price increase letter use them. |
| `pdf-frame.tsx` | `MadePdf`, `PdfState`, `useMadePdf`, `usePdfViewer`, `PdfFrame`, `DownloadPdfButton`, `printPdfFrame` | A print page's PDF: made again when its input changes, shown in the browser's viewer, with **Download PDF** and a **Print** that waits for the viewer. The quote keeps its own copy in `quote-pdf-view.tsx`. |
| `one-page.ts` | `fitAlwaysOnePage`, `OnePageFit`, `LAST_RESORT_SCALE` | The page rule for floor paperwork: one page always. Full size, else tightened, else shrunk as far as it takes; says whether the smallest text is still readable. The trip sheets (`components/trips/pdf/`) use it. |
| `report-table.tsx` | `PdfTable`, `PdfColumn`, `TableItem`, `rowItems`, `Run`, `Line`, `Cell`, `TableLook`, `reportLook`, `sheetLook`, `listLook`, `layoutColumns`, `tableFloor`, `TINT`, `INK` | A table that runs over pages: the header row repeats on every page, rows never split, group headings keep a row with them, subtotal and total rows. Columns are sized from their text (below). |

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
`components/quotes/pdf/quote-pdf-fit.tsx`: it moves the closing over, splits an item between
its price rows, and falls back to letting rows flow. Floor paperwork such as dockets, job
sheets and trip sheets is always one page: `fitAlwaysOnePage` (one-page.ts) tightens, then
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
   goes below `tableFloor` (6.5 pt type and `MIN_SCALE`).
4. At the floor: the headings wrap too.

Three looks: `reportLook` (the reports: the screen's table with tighter rows), `sheetLook` (the
sheet-style lists: work-to, outstanding jobs, the balance list) and `listLook` (count sheets).
Rows are runs of text: mono, a weight, muted, a colour, or a tick or cross drawn as SVG (the
fonts' Latin cut has no ✓).

`components/pdf/report/` builds the reports and lists on it:

- `report-pdf.tsx` prints any screen report from its `ReportColumn`s (`components/report/report-print.ts`);
- `page.tsx` has `ListPage` (a letter page with "<label> · Page n of m" on every page) and the
  `Letterhead` of the sheet-style lists;
- `sheet-pdf.tsx`, `production-lists.tsx`, `balance-list-pdf.tsx`, `stocktake-pdf.tsx` and
  `morning-pdf.tsx` are the lists. The morning sheet is floor paperwork: always one page,
  through `fitAlwaysOnePage`;
- `report-pdf-file.tsx` makes each as a file, `render.ts` registers the browser's fonts first
  (load it with `import()`), and `viewer.tsx` shows a PDF in a Print dialog over a report
  (`PrintPdfDialog`). A list with a print page of its own uses `PdfPrintPage` and `useMadePdf`
  (`components/pdf/pdf-view.tsx`), as the trip sheets do.

`apps/web/scripts/pdf/render-reports.tsx` renders every ZZ fixture in `report-fixtures.ts`.
A table document (rows, then totals) can use `fitTable` (fit-table.ts) for the whole rule:
`components/orders/pdf/` and `components/invoices/pdf/` do, with `fitEach` (batch.ts) for their
batch prints. Their print pages use `components/pdf/document-view.tsx` (`usePdf`, `PdfView`): the PDF
in a frame, with Download PDF and Print.

## Writing a document

- Size everything in `rem` and give `PdfPage` `fontSize = base × scale`. `rem` resolves from
  the page's font size, so a single number scales the whole document while the margins stay
  put. The quote writes `r(points)` for `${points / 9.5}rem`.
- Give each text size its own line height in the same style object: `textSize(size, LEADING.x)`.
  react-pdf resolves a line height with no unit against the font size beside it, and falls
  back to 12 pt when there is none.
- Tag the blocks the fit needs to find with `{...pdfTag("name")}`, then ask
  `pageOf(pages, "name")`.
- Render through `renderPdf((onLayout) => <Doc onLayout={onLayout} />)`. Pass `onLayout` to
  `PdfDocument`.
- In the browser, load react-pdf only when a PDF is made: put the renderer behind `import()`,
  as `components/quotes/pdf/use-quote-pdf.ts` does, so it stays out of every page's bundle.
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
