import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";

export interface CellPart {
  raw: string;
  text?: string;
}
export interface HtmlCell {
  tag: string;
  rowspan: number;
  colspan: number;
  start: number;
  end: number;
  parts: CellPart[];
}
export interface HtmlTable {
  raw: string;
  rows: HtmlCell[][];
}

const elements = (parent: Tree.ParentNode) =>
  parent.childNodes.filter((node): node is Tree.Element => "tagName" in node);
const span = (el: Tree.Element, name: string) =>
  Math.min(
    1000,
    Math.max(1, Number.parseInt(el.attrs.find((a) => a.name === name)?.value ?? "1", 10) || 1),
  );

export function readHtmlTable(raw: string): HtmlTable | undefined {
  if (!/^\s*<table(?:\s|>)/i.test(raw) || !/<\/table>\s*$/i.test(raw)) return;
  const fragment = parseFragment(raw, { sourceCodeLocationInfo: true });
  const roots = elements(fragment);
  const table = roots[0];
  if (roots.length !== 1 || table?.tagName !== "table") return;
  const rows: HtmlCell[][] = [];
  const sections = elements(table);
  if (sections.some((el) => !["thead", "tbody", "tfoot"].includes(el.tagName))) return;
  for (const section of sections) {
    for (const row of elements(section)) {
      if (row.tagName !== "tr") return;
      const cells: HtmlCell[] = [];
      for (const el of elements(row)) {
        const loc = el.sourceCodeLocation;
        if (!["td", "th"].includes(el.tagName) || !loc?.startTag || !loc.endTag) return;
        const parts: CellPart[] = [];
        for (const node of el.childNodes) {
          if (!node.sourceCodeLocation) return;
          const { startOffset, endOffset } = node.sourceCodeLocation;
          const source = raw.slice(startOffset, endOffset);
          const text = "value" in node && node.nodeName === "#text" ? node.value : undefined;
          // Template bindings and formula literals remain verbatim parts of the host page.
          parts.push(
            text !== undefined && !/[{}$\\]/.test(text) ? { raw: source, text } : { raw: source },
          );
        }
        cells.push({
          tag: el.tagName,
          rowspan: span(el, "rowspan"),
          colspan: span(el, "colspan"),
          start: loc.startTag.endOffset,
          end: loc.endTag.startOffset,
          parts,
        });
      }
      if (!cells.length) return;
      rows.push(cells);
    }
  }
  if (rows.length) return { raw, rows };
}

export function replaceCellContents(
  table: HtmlTable,
  render: (cell: HtmlCell, index: number) => string,
): string {
  let cursor = 0,
    index = 0,
    out = "";
  for (const row of table.rows)
    for (const cell of row) {
      out += table.raw.slice(cursor, cell.start) + render(cell, index++);
      cursor = cell.end;
    }
  return out + table.raw.slice(cursor);
}

/** Only text directly inside existing literal table cells is eligible for editing. */
export function htmlTableSkeleton(table: HtmlTable): string {
  return replaceCellContents(table, (cell) =>
    cell.parts.map((part) => (part.text === undefined ? part.raw : "")).join(""),
  );
}
