/**
 * A line that ends in an answer ends on the screen.
 *
 * In Markdown one line break is only a space, which suits a text that was
 * wrapped by hand. A model that writes three names on three lines means three
 * lines, and they came out as "Yangtze Ganges Mekong". Documents keep the rule
 * of Markdown: there it is what every other reader of the file goes by.
 */

interface Node {
  type: string;
  value?: string;
  children?: Node[];
}

function breakUp(node: Node): Node[] {
  if (node.type !== "text" || !node.value?.includes("\n")) {
    if (node.children) node.children = node.children.flatMap(breakUp);
    return [node];
  }
  return node.value.split(/[\t ]*\r?\n/).flatMap((line, i) => [...(i ? [{ type: "break" }] : []), ...(line ? [{ type: "text", value: line }] : [])]);
}

export const remarkLineBreaks = () => (tree: Node) => void breakUp(tree);
