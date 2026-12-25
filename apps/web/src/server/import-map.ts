/** The first tag on a page that makes the browser fetch a script file. */
const FIRST_MODULE = /<(?:link|script)\b[^>]*\b(?:rel="modulepreload"|type="module")/;

const concat = (a: Uint8Array, b: Uint8Array) => {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
};

/**
 * Puts the import map (`deploy-cache.ts`) into a page as it streams out, just before the
 * first script or script preload. Browsers before Chrome 133 and Safari 18.4 ignore a map that
 * comes any later, and then no script on the page loads. React can't place it: it moves preload
 * links ahead of whatever else a page puts in its `<head>`. The stylesheet and font stay ahead of
 * the map, so it doesn't hold up the first paint.
 */
export function addImportMap(page: ReadableStream<Uint8Array>, map: string) {
  const tag = new TextEncoder().encode(`<script type="importmap">${map}</script>`);
  let held = new Uint8Array();
  let done = false;
  return page.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (done) return controller.enqueue(chunk);
        held = concat(held, chunk);
        // One character per byte, so a position in the text is a position in the bytes.
        const text = new TextDecoder("latin1").decode(held);
        const at = text.search(FIRST_MODULE);
        // Not here yet: let everything go but the last tag, which may be cut in half.
        const lastTag = text.lastIndexOf("<");
        const ready = at >= 0 ? at : lastTag >= 0 ? lastTag : text.length;
        if (ready > 0) controller.enqueue(held.slice(0, ready));
        held = held.slice(ready);
        if (at < 0) return;
        controller.enqueue(tag);
        controller.enqueue(held);
        done = true;
      },
      flush(controller) {
        if (!done && held.length > 0) controller.enqueue(held);
      },
    }),
  );
}
