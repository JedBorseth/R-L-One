import chunkImportMap from "virtual:chunk-import-map";
import {
  createStartHandler,
  defaultStreamHandler,
  defineHandlerCallback,
} from "@tanstack/react-start/server";
import { createServerEntry } from "@tanstack/react-start/server-entry";
import { addImportMap } from "./server/import-map.ts";

/** Renders a page as TanStack Start does, with the import map its script files need. */
const renderPage = defineHandlerCallback(async (context) => {
  const page = await defaultStreamHandler(context);
  if (chunkImportMap === null) return page;
  const rendered = page instanceof Response ? page : page.response;
  if (rendered.body === null) return page;
  const response = new Response(addImportMap(rendered.body, chunkImportMap), rendered);
  return page instanceof Response ? response : { ...page, response };
});

/** The website's entry point: TanStack Start's own, but for `renderPage`. */
export default createServerEntry({ fetch: createStartHandler(renderPage) });
