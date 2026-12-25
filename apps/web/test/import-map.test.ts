import { describe, expect, it } from "vitest";
import { addImportMap } from "../src/server/import-map.ts";

const MAP = '{"imports":{"/assets/a.js":"/assets/b.js"}}';
const TAG = `<script type="importmap">${MAP}</script>`;
const encoder = new TextEncoder();

/** The page the browser gets when the server sends `html` in pieces of `size` bytes. */
async function sent(html: string, size: number) {
  const bytes = encoder.encode(html);
  const page = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });
  return new Response(addImportMap(page, MAP)).text();
}

const head = '<!DOCTYPE html><html><head><meta charSet="utf-8"/><link rel="stylesheet" href="/s"/>';
const preload = '<link rel="modulepreload" href="/assets/x.js"/>';
const module = '<script type="module" async="" src="/assets/x.js"></script>';

describe("the import map on a page", () => {
  it("comes right before the first preload or script, wherever the page is cut", async () => {
    const rest = `${preload}<title>1 < 2 · 24″ × 18″</title></head><body>${module}${preload}</body>`;
    for (const size of [1, 2, 3, 7, 64, 100_000]) {
      expect(await sent(head + rest, size)).toBe(head + TAG + rest);
    }
  });

  it("comes before a script on a page with no preloads", async () => {
    const rest = `${module}</body></html>`;
    expect(await sent(`${head}</head><body>${rest}`, 5)).toBe(`${head}</head><body>${TAG}${rest}`);
  });

  it("leaves a page without scripts as it was", async () => {
    const page = `${head}<script>a < b</script></head><body>Gone — sorry</body></html>`;
    expect(await sent(page, 4)).toBe(page);
    expect(await sent("plain text", 4)).toBe("plain text");
  });
});
