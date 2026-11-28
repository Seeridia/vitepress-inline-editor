import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { $nodeSchema, $remark } from "@milkdown/kit/utils";
import type { MarkdownNode } from "@milkdown/kit/transformer";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import remarkMath from "remark-math";
import { readHtmlTable, replaceCellContents, type HtmlTable } from "../markdown/html-table.js";
import { editedFragment } from "../markdown/document.js";
import { renderMath, type SiteAssets } from "./preview";

function convertHostNodes(node: MarkdownNode, source: string) {
  const children = node.children as MarkdownNode[] | undefined;
  if (!children) return;
  // VitePress also renders a single-line $$...$$ paragraph as display math.
  if (node.type === "paragraph" && children.length === 1 && children[0].type === "inlineMath") {
    const pos = children[0].position;
    if (pos && /^\$\$[^$\r\n]+\$\$$/.test(source.slice(pos.start.offset, pos.end.offset))) {
      node.type = "math";
      node.value = children[0].value;
      delete node.children;
      return;
    }
  }
  if (node.type === "paragraph" && children.length === 1 && children[0].type === "html") {
    const raw = String(children[0].value);
    const table = readHtmlTable(raw);
    if (table) {
      node.type = "editorHtmlTable";
      node.table = table;
      delete node.children;
      return;
    }
  }
  if (node.type === "blockquote") {
    const first = children[0]?.children?.[0];
    const marker =
      first?.type === "text" &&
      /^(\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])(?:\r?\n|$)/i.exec(String(first.value));
    if (marker) {
      node.type = "editorAlert";
      node.marker = marker[1];
      first!.value = String(first!.value).slice(marker[0].length);
      const inline = children[0].children!;
      if (!first!.value) inline.shift();
      if (inline[0]?.type === "break") inline.shift();
      if (!inline.length) children.shift();
    }
  }
  children.forEach((child) => convertHostNodes(child, source));
}
const hostSyntax = $remark(
  "editorHostSyntax",
  () => () => (tree, file) => convertHostNodes(tree as MarkdownNode, String(file.value)),
);
const mathSyntax = $remark("editorMath", () => remarkMath);
function mathNode(display: boolean, assets: SiteAssets) {
  const name = display ? "editor_block_math" : "editor_inline_math";
  const type = display ? "math" : "inlineMath";
  return $nodeSchema(name, () => ({
    group: display ? "block" : "inline",
    inline: !display,
    atom: true,
    attrs: { value: { default: "" } },
    toDOM: (node) => {
      const dom = document.createElement("button");
      dom.type = "button";
      dom.className = display ? "vpie-block-math" : "vpie-inline-math";
      dom.contentEditable = "false";
      const label = display ? "编辑独立公式" : "编辑行内公式";
      dom.title = label;
      dom.setAttribute("aria-label", label + " " + node.attrs.value);
      dom.innerHTML = renderMath(node.attrs.value, display, assets);
      return dom;
    },
    parseMarkdown: {
      match: (n) => n.type === type,
      runner: (s, n, t) => {
        s.addNode(t, { value: n.value });
      },
    },
    toMarkdown: {
      match: (n) => n.type.name === name,
      runner: (s, n) => {
        s.addNode(type, undefined, n.attrs.value);
      },
    },
  }));
}
const alertNode = $nodeSchema("editor_alert", () => ({
  group: "block",
  content: "block+",
  defining: true,
  attrs: { marker: { default: "[!NOTE]" } },
  toDOM: (n) => {
    const title = String(n.attrs.marker).slice(2, -1);
    return [
      "div",
      { class: "custom-block " + title.toLowerCase() },
      ["p", { class: "custom-block-title", contenteditable: "false" }, title.toUpperCase()],
      ["div", 0],
    ];
  },
  parseMarkdown: {
    match: (n) => n.type === "editorAlert",
    runner: (s, n, t) => {
      s.openNode(t, { marker: n.marker }).next(n.children).closeNode();
    },
  },
  toMarkdown: {
    match: (n) => n.type.name === "editor_alert",
    runner: (s, n) => {
      s.openNode("blockquote")
        .openNode("paragraph")
        .addNode("html", undefined, n.attrs.marker)
        .closeNode()
        .next(n.content)
        .closeNode();
    },
  },
}));
const escapeText = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function tableHtml(node: ProseNode): string {
  const table: HtmlTable = node.attrs.table;
  const cells: ProseNode[] = [];
  node.forEach((row) => row.forEach((cell) => cells.push(cell)));
  return replaceCellContents(table, (original, i) => {
    const raw = table.raw.slice(original.start, original.end);
    const initial = original.parts
      .map((p) => (p.text === undefined ? p.raw : escapeText(p.text)))
      .join("");
    let next = "";
    cells[i]?.forEach((child) => {
      next += child.isText ? escapeText(child.text!) : String(child.attrs.value ?? "");
    });
    return editedFragment(raw, initial, next);
  });
}
const literalTable = $nodeSchema("editor_html_table", () => ({
  group: "block",
  content: "editor_html_row+",
  isolating: true,
  attrs: { table: {} },
  toDOM: () => ["table", { class: "vpie-html-table" }, ["tbody", 0]],
  parseMarkdown: {
    match: (n) => n.type === "editorHtmlTable",
    runner: (s, n, t) => {
      const table = n.table as HtmlTable;
      s.openNode(t, { table });
      for (const row of table.rows) {
        s.openNode(s.schema.nodes.editor_html_row);
        for (const cell of row) {
          s.openNode(s.schema.nodes.editor_html_cell, {
            tag: cell.tag,
            rowspan: cell.rowspan,
            colspan: cell.colspan,
          });
          for (const part of cell.parts) {
            if (part.text === undefined) s.addNode(s.schema.nodes.html, { value: part.raw });
            else if (part.text) s.addText(part.text);
          }
          s.closeNode();
        }
        s.closeNode();
      }
      s.closeNode();
    },
  },
  toMarkdown: {
    match: (n) => n.type.name === "editor_html_table",
    runner: (s, n) => {
      s.addNode("html", undefined, tableHtml(n));
    },
  },
}));
const insideTable = { match: () => false, runner: () => {} };
const literalRow = $nodeSchema("editor_html_row", () => ({
  content: "editor_html_cell+",
  isolating: true,
  toDOM: () => ["tr", 0],
  parseMarkdown: insideTable,
  toMarkdown: insideTable,
}));
const literalCell = $nodeSchema("editor_html_cell", () => ({
  content: "(text | html)*",
  marks: "",
  isolating: true,
  attrs: { tag: { default: "td" }, rowspan: { default: 1 }, colspan: { default: 1 } },
  toDOM: (n) => [
    n.attrs.tag === "th" ? "th" : "td",
    { rowspan: n.attrs.rowspan, colspan: n.attrs.colspan },
    0,
  ],
  parseMarkdown: insideTable,
  toMarkdown: insideTable,
}));

export function hostNodes(assets: SiteAssets): MilkdownPlugin[] {
  return [
    mathSyntax,
    hostSyntax,
    mathNode(false, assets),
    mathNode(true, assets),
    alertNode,
    literalTable,
    literalRow,
    literalCell,
  ].flat();
}
