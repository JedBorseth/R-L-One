import { SpecRouteOp } from "@rl-one/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RouteSteps } from "@/components/specs/spec-detail";

const step = (fields: object) =>
  new SpecRouteOp({
    seq: 10,
    machineCode: "ZZGUL",
    operationCode: null,
    setupMinutes: 0,
    runSpeed: 1000,
    operators: 1,
    outsideProcessCode: null,
    outsideProcess: null,
    piece: "outer",
    ...fields,
  });

it("names outside work on an item's route, not its code", () => {
  const html = renderToStaticMarkup(
    <RouteSteps
      route={[
        step({ operationCode: "ZZGLUE" }),
        step({ seq: 20, outsideProcessCode: "OTHER", outsideProcess: "ZZ wax coating" }),
      ]}
    />,
  ).replace(/<[^>]+>/g, " ");
  expect(html).toMatch(/ZZGUL\s+ZZGLUE/);
  expect(html).toMatch(/ZZ wax coating\s+done by a supplier, in place of ZZGUL/);
  expect(html).not.toContain("OTHER");
});
