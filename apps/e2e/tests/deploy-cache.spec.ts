import { expect, SIGNED_OUT, test } from "./fixtures.ts";

test.use({ storageState: SIGNED_OUT });

// The dev server serves source files, so it has none of this.
test.skip(Boolean(process.env.E2E_DEV_SERVER), "needs the built website");

/**
 * What keeps a deploy from renaming files it didn't change (docs/ci.md, "What browsers download
 * after a deploy"). It checks the two things that would bring that back in the files a page loads,
 * rather than building the website twice to compare.
 */
for (const path of ["/sign-in", "/s/zz-no-such-link"]) {
  test(`${path} loads files that a change elsewhere doesn't rename`, async ({ request }) => {
    const html = await (await request.get(path)).text();
    const map = /<script type="importmap">(.*?)<\/script>/s.exec(html);
    // Older browsers ignore a map after the first script or preload, and then no page works.
    const firstModule = html.search(/rel="modulepreload"|type="module"/);
    expect(map?.index).toBeLessThan(firstModule);

    const { imports } = JSON.parse(map?.[1] ?? "{}") as { imports: Record<string, string> };
    const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)];
    expect(preloads.length).toBeGreaterThan(0);
    const exported: string[] = [];
    for (const [, href = ""] of preloads) {
      const response = await request.get(href);
      expect(response.headers()["content-type"], href).toContain("javascript");
      const code = await response.text();
      // Imports go through the map: a file's own name in here would change with that file.
      for (const [, file] of code.matchAll(/(?:from|import\(?)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)) {
        expect(imports, `${href} imports ${file}`).toHaveProperty([`/assets/${file}`]);
      }
      const names = /export\s*\{([^{}]*)\}[^{}]*$/.exec(code)?.[1]?.split(",") ?? [];
      exported.push(...names.map((name) => name.split(" as ").at(-1)?.trim() ?? ""));
    }
    // Export names are as written. Shortened ones (a, b, … cy, dy) all move when one is added.
    const short = exported.filter((name) => name.length <= 2);
    expect(short.length).toBeLessThan(exported.length / 10);
  });
}
