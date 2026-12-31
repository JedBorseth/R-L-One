import { expect, it } from "vitest";
import { pageFiles } from "../src/lib/driver-page.ts";

it("keeps the files driver mode's page asks for, not every file the import map names", () => {
  const page = `<head><link rel="stylesheet" href="/assets/styles-a1.css"/>
    <link rel="preload" href="/assets/inter-b2.woff2" as="font"/>
    <script type="importmap">{"imports":{"/assets/quotes.js":"/assets/quotes-c3.js"}}</script>
    <link rel="modulepreload" href="/assets/_staff-d4.js"/></head>
    <body><script>x={preloads:["/assets/_staff-d4.js","/assets/driver-e5.js"]}</script>
    <script type="module" async="" src="/assets/index-f6.js"></script></body>`;
  expect(pageFiles(page)).toEqual([
    "/assets/styles-a1.css",
    "/assets/inter-b2.woff2",
    "/assets/_staff-d4.js",
    "/assets/driver-e5.js",
    "/assets/index-f6.js",
  ]);
});
