import { fromMarkdown } from "mdast-util-from-markdown";
import { mathFromMarkdown } from "mdast-util-math";
import { math } from "micromark-extension-math";
import type { RootContent } from "mdast";
import { readHtmlTable, htmlTableSkeleton } from "./html-table.js";
import { frontmatterEnd } from "./document.js";
import { formulaSyntaxError, typesetFormula } from "./formula.js";

const mathOptions = { extensions: [math()], mdastExtensions: [mathFromMarkdown()] };

// Preserve executable/unknown host syntax verbatim. Existing opaque blocks can be
// surrounded by editable prose. Only ordinary web destinations may be newly added.
function protectedParts(
  source: string,
  onFormula: (value: string, display: boolean) => void,
): string[] {
  const offset = frontmatterEnd(source);
  const body = source.slice(offset);
  const parts = [source.slice(0, offset)];
  const masks: { start: number; end: number; replacement: string }[] = [];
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
        masks.push({
          start: node.position.start.offset!,
          end: node.position.end.offset!,
          replacement: skeleton,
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
  function findFormula(node: RootContent) {
    if (node.type === "math" || node.type === "inlineMath") {
      const start = node.position!.start.offset!,
        end = node.position!.end.offset!;
      const raw = body.slice(start, end).trimEnd();
      const fence = raw.match(/^\$+/)?.[0];
      const display = fence === "$$";
      // Remark also recognizes an unclosed math block at EOF. Its remaining
      // lines must stay subject to the existing opaque-source protections.
      if (
        (fence !== "$" && !display) ||
        !raw.endsWith(fence) ||
        raw.length <= 2 * fence.length ||
        (node.type === "math" && node.meta) ||
        formulaSyntaxError(node.value, display)
      )
        return;
      onFormula(node.value, display);
      masks.push({ start, end, replacement: "" });
    } else if ("children" in node) node.children.forEach(findFormula);
  }
  fromMarkdown(body, mathOptions).children.forEach(findFormula);
  let cursor = 0;
  const visible: string[] = [];
  for (const mask of masks.sort((a, b) => a.start - b.start)) {
    if (mask.start < cursor) continue;
    visible.push(body.slice(cursor, mask.start), mask.replacement);
    cursor = mask.end;
  }
  visible.push(body.slice(cursor));
  const maskedBody = visible
    .join("")
    .replace(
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
  const originalMath = new Map<string, number>();
  const key = (value: string, display: boolean) => (display ? "$$" : "$") + value;
  const before = protectedParts(original, (value, display) => {
    const id = key(value, display);
    originalMath.set(id, (originalMath.get(id) ?? 0) + 1);
  });
  let valid = true;
  const after = protectedParts(proposed, (value, display) => {
    const id = key(value, display),
      count = originalMath.get(id) ?? 0;
    if (count) originalMath.set(id, count - 1);
    else if (valid) valid = !typesetFormula(value, display).error;
  });
  return valid && before.length === after.length && before.every((value, i) => value === after[i]);
}
