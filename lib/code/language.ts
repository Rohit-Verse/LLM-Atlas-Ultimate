/** Monaco's name for a file's language, from its extension. */
const LANGUAGES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  json: "json", md: "markdown", mdx: "markdown", py: "python", css: "css", scss: "scss", html: "html", htm: "html", vue: "html", svelte: "html",
  yml: "yaml", yaml: "yaml", svg: "xml", xml: "xml", sh: "shell", bash: "shell", txt: "plaintext", go: "go", rs: "rust", java: "java",
  kt: "kotlin", rb: "ruby", php: "php", c: "c", h: "c", cpp: "cpp", cs: "csharp", swift: "swift", sql: "sql", toml: "ini", ini: "ini",
};

export const languageOf = (path: string | null | undefined): string =>
  LANGUAGES[path?.split(".").pop()?.toLowerCase() ?? ""] ?? "plaintext";
