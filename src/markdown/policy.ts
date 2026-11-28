import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent } from "mdast";
import { readHtmlTable, htmlTableSkeleton } from "./html-table.js";
import { frontmatterEnd } from "./document.js";

// Preserve executable/unknown host syntax verbatim. Existing opaque blocks can be
// surrounded by editable prose. Only ordinary web destinations may be newly added.
function protectedParts(source: string): string[] {
  const offset = frontmatterEnd(source);
  const body = source.slice(offset);
  const parts = [source.slice(0, offset)];
  const tables: { start: number; end: number; skeleton: string }[] = [];
  const components: string[] = [];
  let componentStart = 0;
  function visit(node: RootContent) {
    if (!node.position) return;
    const raw = body.slice(node.position.start.offset, node.position.end.offset);
    if (node.type === "html") {
      // Preserve the contents of Vue/SFC blocks across blank Markdown lines.
      for (const tag of raw.matchAll(/<(\/?)([\w.:-]+)\b[^>]*>/g)) {
        const name = tag[2];
        if (!/^(?:script|style|template)$/.test(name) && !/[A-Z.:-]/.test(name)) continue;
        if (tag[0].endsWith("/>")) continue;
        const at = node.position.start.offset! + tag.index;
        if (!tag[1]) {
          if (!components.length) componentStart = at;
          components.push(name);
        } else if (components.at(-1) === name) {
          components.pop();
          if (!components.length)
            parts.push("component", body.slice(componentStart, at + tag[0].length));
        }
      }
    }
    if (["html", "code", "inlineCode", "definition"].includes(node.type)) {
      const table = node.type === "html" && readHtmlTable(raw);
      if (table) {
        const skeleton = htmlTableSkeleton(table);
        tables.push({
          start: node.position.start.offset!,
          end: node.position.end.offset!,
          skeleton,
        });
        parts.push(node.type, skeleton);
      } else parts.push(node.type, raw);
      return;
    }
    if (node.type === "image" || node.type === "link") {
      if (!/^https?:\/\/[^\\\s{}<>]+$/i.test(node.url) && !/^#[\w-]+$/.test(node.url)) {
        parts.push(node.type, node.url);
      }
    }
    if ("children" in node) node.children.forEach(visit);
  }
  fromMarkdown(body).children.forEach(visit);
  if (components.length) parts.push("component", body.slice(componentStart));
  let tableMasked = body;
  for (const { start, end, skeleton } of tables.reverse())
    tableMasked = tableMasked.slice(0, start) + skeleton + tableMasked.slice(end);
  const maskedBody = tableMasked.replace(
    /\{\{[\s\S]*?(?:\}\}|$)|\$\$[\s\S]*?(?:\$\$|$)|\$[^$\r\n]+\$|<(?:Badge|img|br)\b[^<>{}]*\/?>/g,
    (atom) => {
      parts.push("atom", atom);
      return atom.replace(/[^\r\n]/g, "");
    },
  );
  for (const line of maskedBody.split(/\r\n|\n|\r/)) {
    // Markdown quote markers are editable structure. Keep host directives and
    // alert declarations inside the quote subject to the same source checks.
    const content = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
    // Protect Vue template delimiters, attributes, includes, code fences and
    // markdown-it directives even where a CommonMark parser sees plain text.
    if (
      /[<>{}\\]|&(?:#\w+|\w+);|^\s*(?:---|\+\+\+|\.{3}|:{2,}|\[!|\x60{3,}|~{3,})/i.test(content)
    ) {
      parts.push("line", line);
    }
  }
  return parts;
}

export function acceptsChange(original: string, proposed: string): boolean {
  if (proposed.includes("\0")) return false;
  const before = protectedParts(original);
  const after = protectedParts(proposed);
  return before.length === after.length && before.every((value, i) => value === after[i]);
}
