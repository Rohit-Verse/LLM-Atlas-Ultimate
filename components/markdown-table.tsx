"use client";

import * as React from "react";
import { numberIn, SortTable, type SortColumn, type SortRow } from "@/components/charts/sort-table";

type Props = { children?: React.ReactNode };
const elements = (node: React.ReactNode) => React.Children.toArray(node).filter((c): c is React.ReactElement<Props> => React.isValidElement(c));

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return React.isValidElement<Props>(node) ? textOf(node.props.children) : "";
}

/** A markdown table, which its reader can put in order by any column. */
export function MarkdownTable({ children }: Props) {
  const [columns, rows] = React.useMemo<[SortColumn[], SortRow[]]>(() => {
    const [head, body] = elements(children);
    const heads = elements(elements(head?.props.children)[0]?.props.children);
    const lines = elements(body?.props.children).map((tr) =>
      elements(tr.props.children).map((td) => ({ text: textOf(td.props.children).trim(), show: td.props.children })),
    );
    const numeric = heads.map((_, i) => {
      const said = lines.map((l) => l[i]?.text ?? "").filter((t) => t && !/^(?:[-–—]|n\/a|none)$/i.test(t));
      return said.length > 0 && said.every((t) => numberIn(t) !== null);
    });
    return [
      heads.map((h, i) => ({ label: h.props.children, numeric: numeric[i] })),
      lines.map((l, r) => ({
        id: String(r),
        cells: heads.map((_, i) => {
          const cell = l[i];
          return { value: !cell?.text ? null : numeric[i] ? numberIn(cell.text) : cell.text, show: cell?.show };
        }),
      })),
    ];
  }, [children]);

  if (!columns.length) return null;
  return (
    <div className="not-prose my-4 rounded-xl border border-border bg-surface px-1.5 py-1 [&_a]:text-action [&_a:hover]:underline [&_code]:font-mono [&_code]:text-[0.9em]">
      <SortTable columns={columns} rows={rows} />
    </div>
  );
}
