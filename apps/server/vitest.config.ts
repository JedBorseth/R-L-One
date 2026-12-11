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
  },
});
