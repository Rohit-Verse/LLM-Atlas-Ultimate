/**
 * Starter projects for "New project".
 *
 * Each is small enough to read in one sitting and runs in the browser sandbox:
 * the Node ones under WebContainer, the Python one through `run_python`
 * (WebContainer has no Python). Every starter has an `ATLAS.md`, because that
 * file is how the agent learns the project's commands without guessing.
 */

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  files: Record<string, string>;
}

const NODE: ProjectTemplate = {
  id: "node",
  name: "Node.js",
  description: "A tiny module with plain-Node tests. Good for trying the agent.",
  files: {
    "README.md": `# Node.js starter

- \`npm start\` runs index.js
- \`npm test\` runs test.js (plain node asserts)
`,
    "ATLAS.md": `# Project notes

- Run: \`npm start\`
- Test: \`npm test\` (node:assert, no framework)
- ES modules (\`"type": "module"\`).
`,
    "package.json": `{
  "name": "atlas-node-starter",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node index.js",
    "test": "node test.js"
  }
}
`,
    "index.js": `import { mean, median } from "./lib/stats.js";

const samples = [4, 8, 15, 16, 23, 42];
console.log("samples:", samples.join(", "));
console.log("mean:", mean(samples));
console.log("median:", median(samples));
`,
    "lib/stats.js": `/** Arithmetic mean of a non-empty number array. */
export function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Median of a non-empty number array. */
export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
`,
    "test.js": `import assert from "node:assert";
import { mean, median } from "./lib/stats.js";

assert.equal(mean([2, 4, 6]), 4);
assert.equal(median([1, 2, 3]), 2);
assert.equal(median([1, 2, 3, 4]), 2.5);

console.log("all tests passed");
`,
  },
};

const STATIC_SITE: ProjectTemplate = {
  id: "static",
  name: "Static site",
  description: "HTML, CSS and JavaScript with a zero-dependency dev server.",
  files: {
    "ATLAS.md": `# Project notes

- Serve: \`npm start\` (server.js, port 3000, no dependencies)
- Pages live in public/.
`,
    "package.json": `{
  "name": "atlas-static-site",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node server.js"
  }
}
`,
    "server.js": `import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json" };
const root = join(process.cwd(), "public");

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\\\])+/, "");
  if (!path || path.endsWith("/")) path += "index.html";
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
}).listen(3000, () => console.log("Serving public/ on http://localhost:3000"));
`,
    "public/index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Static site</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main>
      <h1>Hello from Atlas</h1>
      <p>Edit <code>public/index.html</code>, or ask the agent to.</p>
      <button id="count">Clicked 0 times</button>
    </main>
    <script src="app.js"></script>
  </body>
</html>
`,
    "public/style.css": `:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; }
main { max-width: 36rem; padding: 2rem; }
button { font: inherit; padding: 0.5rem 1rem; border-radius: 0.5rem; }
`,
    "public/app.js": `let n = 0;
const button = document.getElementById("count");
button.addEventListener("click", () => {
  n += 1;
  button.textContent = \`Clicked \${n} time\${n === 1 ? "" : "s"}\`;
});
`,
  },
};

const REACT_VITE: ProjectTemplate = {
  id: "react-vite",
  name: "React + Vite",
  description: "A React app with Vite and Vitest. Installs dependencies on first open.",
  files: {
    "ATLAS.md": `# Project notes

- Install: \`npm install\` (runs automatically when the project opens)
- Dev server: \`npm run dev\` (Vite, port 5173). Start it in the background.
- Test: \`npm test\` (Vitest, single run)
- Build: \`npm run build\`
`,
    "package.json": `{
  "name": "atlas-react-vite",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.4",
    "vite": "^5.4.11",
    "vitest": "^2.1.8"
  }
}
`,
    "vite.config.js": `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({ plugins: [react()] });
`,
    "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>React + Vite</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
    "src/main.jsx": `import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";

createRoot(document.getElementById("root")).render(<App />);
`,
    "src/App.jsx": `import { useState } from "react";
import { label } from "./label.js";

export function App() {
  const [n, setN] = useState(0);
  return (
    <main style={{ fontFamily: "system-ui", padding: 32 }}>
      <h1>React + Vite</h1>
      <button onClick={() => setN(n + 1)}>{label(n)}</button>
    </main>
  );
}
`,
    "src/label.js": `export function label(n) {
  return \`Clicked \${n} time\${n === 1 ? "" : "s"}\`;
}
`,
    "src/label.test.js": `import { describe, expect, it } from "vitest";
import { label } from "./label.js";

describe("label", () => {
  it("pluralises", () => {
    expect(label(1)).toBe("Clicked 1 time");
    expect(label(2)).toBe("Clicked 2 times");
  });
});
`,
  },
};

const PYTHON: ProjectTemplate = {
  id: "python",
  name: "Python",
  description: "Python scripts run in the browser with Pyodide (no shell Python).",
  files: {
    "ATLAS.md": `# Project notes

- Python runs through the agent's run_python tool (Pyodide). There is no
  \`python\` command in the shell.
- Tests: run tests.py with run_python (plain asserts).
`,
    "main.py": `from stats import mean, median

samples = [4, 8, 15, 16, 23, 42]
print("mean:", mean(samples))
print("median:", median(samples))
`,
    "stats.py": `def mean(xs):
    return sum(xs) / len(xs)


def median(xs):
    s = sorted(xs)
    mid = len(s) // 2
    return s[mid] if len(s) % 2 else (s[mid - 1] + s[mid]) / 2
`,
    "tests.py": `from stats import mean, median

assert mean([2, 4, 6]) == 4
assert median([1, 2, 3]) == 2
assert median([1, 2, 3, 4]) == 2.5
print("all tests passed")
`,
  },
};

const EMPTY: ProjectTemplate = {
  id: "empty",
  name: "Empty",
  description: "No files. Describe what to build and let the agent start it.",
  files: {},
};

export const PROJECT_TEMPLATES: ProjectTemplate[] = [NODE, STATIC_SITE, REACT_VITE, PYTHON, EMPTY];

export function templateById(id: string): ProjectTemplate | undefined {
  return PROJECT_TEMPLATES.find((t) => t.id === id);
}

/** Whether a project needs `npm install` before it can run. */
export function needsInstall(packageJson: string | null, hasNodeModules: boolean): boolean {
  if (!packageJson || hasNodeModules) return false;
  try {
    const pkg = JSON.parse(packageJson) as { dependencies?: object; devDependencies?: object };
    return Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length > 0;
  } catch {
    return false;
  }
}
