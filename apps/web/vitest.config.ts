import { defineConfig, mergeConfig } from "vitest/config";
import { testDatabase } from "../../tools/test-database.ts";
import viteConfig from "./vite.config.ts";

// CI sets DATABASE_URL; locally, every run gets a new, empty database of its own.
const database = testDatabase();

export default mergeConfig(
  viteConfig,
  defineConfig({ test: { env: database.env, globalSetup: database.globalSetup } }),
);
