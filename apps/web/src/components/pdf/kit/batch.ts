import { isOnePage } from "./fit";
import type { PageLayout, Rendered } from "./layout";
import { pdfTag } from "./layout";

/**
 * Fitting several documents printed as one PDF (a batch print, a reprint run), each starting
 * a page. Most documents fit one page at full size, so the whole batch is rendered once at
 * full size first; only the documents that ran over are fitted one by one.
 */

/** The tag on the first block of the `index`th document of a batch. */
export const documentTag = (index: number) => `document:${index}`;

/** `pdfTag(documentTag(index))`: spread it on the first block of each document. */
export const documentStart = (index: number) => pdfTag(documentTag(index));

/** The pages of a batch, document by document (each starts a page with `documentStart`). */
export const pagesByDocument = (
  pages: ReadonlyArray<PageLayout>,
  count: number,
): ReadonlyArray<ReadonlyArray<PageLayout>> => {
  const out: Array<Array<PageLayout>> = Array.from({ length: count }, () => []);
  let current = -1;
  for (const page of pages) {
    for (let i = current + 1; i < count; i++) {
      if (page.tags.has(documentTag(i))) {
        current = i;
        break;
      }
    }
    if (current >= 0) out[current]?.push(page);
  }
  return out;
};

/**
 * Each document's setting, and the batch rendered with them. `renderAll` renders the batch
 * with a setting for each document; `fitOne` fits one document by itself. When every document
 * fits at `full`, the first render is the answer.
 */
export const fitEach = async <D, S>(
  docs: ReadonlyArray<D>,
  full: S,
  renderAll: (settings: ReadonlyArray<S>) => Promise<Rendered>,
  fitOne: (doc: D) => Promise<S>,
): Promise<{ readonly settings: ReadonlyArray<S>; readonly rendered: Rendered }> => {
  const first = await renderAll(docs.map(() => full));
  const byDoc = pagesByDocument(first.pages, docs.length);
  if (byDoc.every(isOnePage)) return { settings: docs.map(() => full), rendered: first };
  const settings: Array<S> = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const [i, doc] of docs.entries()) {
    settings.push(isOnePage(byDoc[i] ?? []) ? full : await fitOne(doc));
  }
  return { settings, rendered: await renderAll(settings) };
};
