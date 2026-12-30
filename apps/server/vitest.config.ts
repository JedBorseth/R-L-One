import * as NodePath from "node:path";
import { defineConfig } from "vitest/config";
import { devDatabaseUrl } from "../../infra/dev-database.ts";

export default defineConfig({
  test: {
    env: {
      // CI sets DATABASE_URL; locally, this checkout's database (`pnpm db:migrate`).
      DATABASE_URL:
        process.env.DATABASE_URL ?? devDatabaseUrl(NodePath.resolve(import.meta.dirname, "../..")),
    },
    // Each worker loads the server's modules once and keeps them for every test file it
    // runs, instead of loading them again for each of the 130-odd files: that reloading was
    // a third of the suite's time (65 s down to 28 s on a CI runner). Files still run one
    // at a time within a worker and in parallel across workers. So a test file must leave
    // nothing behind in a module or on a global: no `vi.mock`, and restore every spy. Fakes
    // go in through layers, and records get fresh `ZZ` codes, as they already do.
    isolate: false,
    // Tests of the dashboard, the brief and the like read the whole database. While the other files
    // fill it, before Postgres has analysed the new tables, that takes 5 s now and then: vitest's own
    // limit.
    testTimeout: 20_000,
  },
});
