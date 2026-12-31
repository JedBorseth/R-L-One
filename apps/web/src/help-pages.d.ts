/** The user guide, from the `helpPages` plugin (apps/web/help-pages.ts). */
declare module "virtual:help/index" {
  const pages: ReadonlyArray<{
    readonly path: string;
    readonly title: string;
    readonly summary: string;
    readonly screens: ReadonlyArray<string>;
    readonly words: ReadonlyArray<string>;
    readonly headings: ReadonlyArray<string>;
  }>;
  export default pages;
}
/** An area's pages: the Markdown of each, by path. */
declare module "virtual:help/*" {
  const text: Readonly<Record<string, string>>;
  export default text;
}
