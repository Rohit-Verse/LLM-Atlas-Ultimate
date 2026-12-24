import { scanImports } from "./artifact-bundle";
import { isHtmlEntry, isProjectPath, linkedFrom, resolveSpecifier, type FileMap } from "./page-files";

/**
 * What a file asks for in its own project and does not find there.
 *
 * While a reply is still being written, that is what is about to come. Showing
 * the page before it is there shows it broken: without its look, then without
 * what makes it work.
 */
export function waitsFor(path: string, code: string, files: FileMap): string[] {
  if (isHtmlEntry(path)) return linkedFrom(path, code).filter((p) => !files.has(p) && !files.has(`public/${p}`));
  return scanImports(code).filter((spec) => isProjectPath(spec) && !resolveSpecifier(path, spec, files));
}
