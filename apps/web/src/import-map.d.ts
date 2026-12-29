/** The import map as JSON (`deploy-cache.ts`); null in the dev server, which builds no files. */
declare module "virtual:chunk-import-map" {
  const map: string | null;
  export default map;
}
