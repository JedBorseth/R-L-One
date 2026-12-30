import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { useSettled } from "../src/hooks/use-settled.ts";

const shown = (value: unknown) =>
  renderToString(
    createElement(() => {
      const settled = useSettled(value);
      return settled === undefined ? "undefined" : JSON.stringify(settled);
    }),
  );

// "Margin under" starts undefined (the target from Setup): the page it is on threw.
test("a value that is not set yet comes back as it is", () => {
  expect(shown(undefined)).toBe("undefined");
  expect(shown(null)).toBe("null");
  expect(shown(12.5)).toBe("12.5");
});
