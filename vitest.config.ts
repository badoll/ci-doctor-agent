import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"]
  },
  resolve: {
    alias: {
      "@ci-doctor/core": `${root}packages/core/src/index.ts`,
      "@ci-doctor/log-parser": `${root}packages/log-parser/src/index.ts`,
      "@ci-doctor/context-builder": `${root}packages/context-builder/src/index.ts`,
      "@ci-doctor/agent-core": `${root}packages/agent-core/src/index.ts`,
      "@ci-doctor/reporter": `${root}packages/reporter/src/index.ts`,
      "@ci-doctor/patch-guard": `${root}packages/patch-guard/src/index.ts`,
      "@ci-doctor/github-client": `${root}packages/github-client/src/index.ts`
    }
  }
});
