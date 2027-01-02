import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readEntryChunk } from "./support/entry-chunk.ts";

/**
 * Every page downloads the entry chunk first, on whatever connection the reader has. One
 * constant imported from a component for a route's `validateSearch` once put that component,
 * the RPC client, every RPC schema and Effect in it, and doubled what the sign-in page loads.
 */

/** The packages the entry chunk may use. Think twice before adding one: every page pays for it. */
const allowed = [
  "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url",
  "@tanstack/react-router",
  "@tanstack/react-start",
  "@tanstack/react-start/client-rpc",
  "class-variance-authority",
  "clsx",
  "lucide-react",
  "radix-ui",
  "react",
  "react/jsx-dev-runtime",
  "react/jsx-runtime",
  "tailwind-merge",
];

let chunk: Awaited<ReturnType<typeof readEntryChunk>>;
beforeAll(async () => {
  chunk = await readEntryChunk();
}, 90_000);

describe("the entry chunk", () => {
  it("has the search parsers but not the components of the routes", () => {
    const modules = [...chunk.modules];
    expect(modules).toContain("routes/_staff/production/$woNo_.tag.tsx");
    expect(modules).toContain("lib/search-params.ts");
    expect(modules).not.toContain("components/production/production-tag.tsx");
  });

  it("does not reach the RPC client, Effect or any other package only some pages need", () => {
    // Each failure lists the imports that lead there. Move what the route's search parser needs
    // to a file without such imports, as `components/production/tag-limit.ts` does.
    const unexpected = [...chunk.packages].filter(([name]) => !allowed.includes(name));
    expect(unexpected.map(([, chain]) => chain)).toEqual([]);
    expect([...chunk.modules]).not.toContain("rpc-client.ts");
  });
});

/** Every staff page, a driver's phone included, loads the whole contract before it draws anything. */
it("the RPC contract does not bring the quoting engine with it", () => {
  const loaded = new Set<string>();
  const load = (file: string) => {
    if (loaded.has(file)) return;
    loaded.add(file);
    const imports = /^(?:import|export) (?!type )([^;]*?) from "(\.[^"]+)"/gm;
    for (const [, names = "", from = ""] of readFileSync(file, "utf8").matchAll(imports)) {
      const onlyTypes = names.split(/[{},]/).every((name) => /^\s*(type\s.*)?$/.test(name));
      if (!onlyTypes) load(path.join(path.dirname(file), from));
    }
  };
  load(path.resolve(import.meta.dirname, "../../../packages/domain/src/Rpcs.ts"));
  expect(loaded.size).toBeGreaterThan(50);
  expect([...loaded].filter((file) => file.split(path.sep).includes("quoting"))).toEqual([]);
});
