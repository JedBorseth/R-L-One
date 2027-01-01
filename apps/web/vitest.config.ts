import { defineConfig, mergeConfig } from "vitest/config";
import { testDatabase } from "../../tools/test-database.ts";
import viteConfig from "./vite.config.ts";

// CI sets DATABASE_URL; locally, every run gets a new, empty database of its own.
const database = testDatabase();

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      env: database.env,
      globalSetup: database.globalSetup,
      // As the server's: a test that makes a few dozen records passed vitest's 5 s on a busy machine.
      testTimeout: 20_000,
    },
  }),
);
