import type { Plugin } from "vite";

const VIRTUAL_ID = "virtual:chunk-import-map";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
/** The name Vite's `build.chunkImportMap` writes the map under. */
const MAP_FILE = "importmap.json";

/**
 * Makes a browser download again only the files a deploy changed (docs/ci.md, "What browsers
 * download after a deploy"). Three settings, and each needs the others:
 *
 * - **An import map.** Built files are named after their content and imported each other by those
 *   names, so a changed file renamed every file that imports it, then their importers: nearly the
 *   whole app. With `chunkImportMap` they use names that stay the same, and a map on the page
 *   says which file each one is.
 * - **Export names as written.** Short names are handed out in order, so one more export in a
 *   shared file gave the others new names and changed every file importing them.
 * - **Libraries and the contract in their own files.** They were part of the first file, which
 *   every page loads and most deploys change.
 *
 * Vite only adds the map to an `index.html`, and RL One's pages are rendered by the server. So
 * this gives the server build the map as `virtual:chunk-import-map`, and `src/server.ts` puts it
 * on every page. TanStack Start builds the browser's files first; its own list of the files to
 * preload relies on that too.
 */
export function deployCache(): Plugin {
  let map: string | undefined;
  return {
    name: "rl-one:deploy-cache",
    enforce: "post",
    config: () => ({
      // The browser's build only: the server has no page to read a map from.
      environments: {
        client: {
          build: {
            chunkImportMap: true,
            rolldownOptions: {
              output: {
                minifyInternalExports: false,
                codeSplitting: {
                  // `$initial`: only what the first file would hold anyway, so no page loads more.
                  groups: [
                    {
                      name: "vendor",
                      tags: ["$initial"],
                      // Not TanStack Start: it imports our routes, so the whole app would follow.
                      test: /\/node_modules\/(?!.*@tanstack\/[a-z-]*start)/,
                      priority: 2,
                    },
                    {
                      name: "domain",
                      tags: ["$initial"],
                      test: /\/packages\/domain\//,
                      priority: 1,
                    },
                  ],
                },
              },
            },
          },
        },
      },
    }),
    resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : undefined),
    load(id) {
      if (id !== RESOLVED_ID) return;
      // The dev server and the unit tests have no built files, so no map.
      if (this.environment.config.command !== "build") return "export default null";
      // Without its map no page would start, so never build a website without one.
      if (map === undefined) this.error(`${MAP_FILE} is missing from the browser's build`);
      return `export default ${JSON.stringify(map)}`;
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const asset = this.environment.name === "client" ? bundle[MAP_FILE] : undefined;
        if (asset?.type !== "asset") return;
        map =
          typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source);
      },
    },
  };
}
