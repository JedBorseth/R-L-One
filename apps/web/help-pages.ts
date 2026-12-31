import { join } from "node:path";
import type { Plugin } from "vite";
import { HELP_DIR, readHelpPages } from "../../tools/skill.ts";

const PREFIX = "virtual:help/";

/** The folder a help page is in ("sales"); "root" for the glossary, which is in none. */
const areaOf = (path: string) => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "root");

/**
 * The user guide (skills/rl-one/help) as modules the Help panel loads when it opens:
 * `virtual:help/index` lists every page, and `virtual:help/<area>` holds an area's text. Read from
 * the guide itself, so there is no copy to keep in step. The server's build gets them empty:
 * only a browser opens the panel, and the guide is over a megabyte.
 */
export function helpPages(): Plugin {
  return {
    name: "rl-one:help-pages",
    resolveId: (id) => (id.startsWith(PREFIX) ? `\0${id}` : undefined),
    load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return;
      const part = id.slice(PREFIX.length + 1);
      if (this.environment.name !== "client") {
        return `export default ${part === "index" ? "[]" : "{}"};`;
      }
      const pages = readHelpPages();
      for (const page of pages) this.addWatchFile(join(HELP_DIR, page.path));
      const content =
        part === "index"
          ? pages.map(({ path, title, summary, screens, words, headings }) => ({
              path,
              title,
              summary,
              screens,
              words,
              headings,
            }))
          : Object.fromEntries(
              pages.filter((p) => areaOf(p.path) === part).map((p) => [p.path, p.body]),
            );
      return `export default ${JSON.stringify(content)};`;
    },
  };
}
