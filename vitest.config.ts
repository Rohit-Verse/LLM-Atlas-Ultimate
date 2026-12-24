import path from "node:path";
import { defineConfig } from "vitest/config";

// Two projects. The engine and its rules (lib/**) run in node, as they always
// have. Components get smoke tests in jsdom (components/**/*.test.tsx): enough
// to prove a transcript or a composer renders and responds, not a substitute
// for driving the app itself.
const alias = { "@": path.resolve(__dirname, ".") };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "lib",
          environment: "node",
          // Route handlers too: they are plain functions, and theirs are the
          // tests that prove the SSRF guards and the GitHub write path.
          include: ["lib/**/*.test.ts", "app/**/*.test.ts"],
        },
      },
      {
        resolve: { alias },
        // The Next tsconfig keeps JSX as written ("preserve"); tests need it compiled.
        oxc: { jsx: { runtime: "automatic" } },
        test: {
          name: "components",
          environment: "jsdom",
          include: ["{components,lib}/**/*.test.tsx"],
          setupFiles: ["./components/test-setup.ts"],
        },
      },
    ],
  },
});
