import path from "node:path";
import { createBuilder, normalizePath, type Plugin } from "vite";

const root = path.resolve(import.meta.dirname, "../..");
// Vite names modules with forward slashes on every system. With Windows' own separators none of
// our modules were recognised, and both tests of the chunk had nothing to look at.
const src = normalizePath(path.join(root, "src/"));
const packages = normalizePath(path.resolve(root, "../../packages/"));
const domain = normalizePath(path.join(packages, "domain/src/"));

const isOurs = (id: string) => id.startsWith(src) || id.startsWith(domain);
const nameOf = (id: string) => path.posix.relative(id.startsWith(src) ? src : packages, id);

/**
 * For each package our modules in the chunk import, the shortest way to it from the router. A
 * module reached only through the domain package's index has no such way: its own name is given.
 */
const chains = (kept: ReadonlySet<string>, importsOf: (id: string) => readonly string[]) => {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  const walk = (start: string) => {
    const queue = [[start]];
    for (const chain of queue) {
      for (const id of importsOf(chain.at(-1)!)) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (kept.has(id)) queue.push([...chain, id]);
        else if (!isOurs(id)) found.set(id, [...chain.map(nameOf), id].join(" -> "));
      }
    }
  };
  for (const start of [`${src}router.tsx`, ...kept]) walk(start);
  return found;
};

/**
 * What our own code puts in the entry chunk and the files split from it, which every page
 * downloads before anything else, the sign-in page included: the router, the route tree, and the
 * part of each route file that is not split off (`validateSearch` and `beforeLoad`, but not
 * `component`), with everything those import.
 *
 * It is the client build from `vite.config.ts`, tree-shaken, but the packages our code imports
 * and the split-off chunks are left out instead of bundled, so it takes a few seconds rather
 * than a whole build's fifteen or more, and nothing is written.
 */
export const readEntryChunk = async () => {
  /** Our modules in the chunk: paths under `apps/web/src`, or `domain/src/…`. */
  const modules = new Set<string>();
  /** The package imports left in the chunk, each with the imports that lead to it. */
  const packages = new Map<string, string>();

  const entryOnly: Plugin = {
    name: "entry-only",
    resolveId: {
      order: "pre",
      handler(source, importer, { kind }) {
        if (importer === undefined || !isOurs(importer)) return null;
        // A path, an alias or a virtual module is ours; on Windows a path can start with a drive.
        const isPackage = !/^([./\0#]|[A-Za-z]:[\\/]|@\/|@rl-one\/|virtual:)/.test(source);
        return kind === "dynamic-import" || isPackage || /\.css(\?|$)/.test(source)
          ? { id: source, external: true }
          : null;
      },
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const kept = new Set(Object.keys(chunk.modules).filter(isOurs));
        for (const id of kept) modules.add(nameOf(id));
        const chain = chains(kept, (id) => this.getModuleInfo(id)?.importedIds ?? []);
        for (const id of chunk.imports) {
          // Another file of this build (`deploy-cache.ts` splits the chunk): it has its own turn.
          if (id in bundle) continue;
          if (!/\.css(\?|$)/.test(id)) packages.set(id, chain.get(id) ?? id);
        }
      }
    },
  };

  const builder = await createBuilder({
    root,
    logLevel: "error",
    plugins: [entryOnly],
    build: { write: false, minify: false },
  });
  await builder.build(builder.environments.client!);
  return { modules, packages };
};
