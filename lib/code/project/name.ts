/**
 * A short name for the project a task starts: "Build me a kanban board with
 * drag and drop" → "Kanban board". Pure.
 */
const OPENING =
  /^(?:(?:hey|hi|hello|ok|okay|so|please|kindly|now)[,\s]+|(?:can|could|would|will) you (?:please )?|i(?:'d| would) like (?:you )?(?:to )?|i (?:want|need) (?:you )?(?:to )?|let'?s |help me (?:to )?)+/i;
const VERB =
  /^(?:(?:build|create|make|write|develop|design|implement|generate|code|set up|start|scaffold|have|see)\b\s*)(?:me |us )?/i;
const ARTICLE = /^(?:a|an|the|some|my|our|new|simple|small|basic|full|complete|fully functional|working)\s+/i;
const REST = /\s+(?:with|that|which|using|for|where|in|so|and|to|from|like|by|of)\s|[.,:;!?()\n]/i;

export function projectNameFor(task: string, max = 36): string {
  let s = task.replace(/\s+/g, " ").trim().replace(OPENING, "").replace(VERB, "");
  while (ARTICLE.test(s)) s = s.replace(ARTICLE, "");
  const cut = s.search(REST);
  if (cut > 2) s = s.slice(0, cut);
  if (s.length > max) s = s.slice(0, max).replace(/\s+\S*$/, "");
  s = s.replace(/[\s\-_/]+$/, "").trim();
  return s.length < 2 ? "New project" : s[0].toUpperCase() + s.slice(1);
}
