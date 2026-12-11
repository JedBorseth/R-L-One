import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? "postgres://rlone:rlone@localhost:5432/rlone",
    },
  },
});
