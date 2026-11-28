import type { Ctx } from "@milkdown/kit/ctx";
import { remarkCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { ParserState, type MarkdownNode } from "@milkdown/kit/transformer";
import { diffArrays } from "diff";
import { editedFragment, frontmatterEnd } from "../markdown/document.js";

interface Block {
  node: ProseNode;
  start: number;
  end: number;
}

// Parse the complete remark tree first so references and nested GFM structures resolve together.
// ProseMirror shares unchanged nodes between transactions. Keep their original source and spacing.
export function openRichDocument(ctx: Ctx, source: string) {
  const schema = ctx.get(schemaCtx),
    remark = ctx.get(remarkCtx),
    serialize = ctx.get(serializerCtx);
  const offset = frontmatterEnd(source),
    body = source.slice(offset);
  const tree = remark.runSync(remark.parse(body), body) as MarkdownNode;
  const blocks: Block[] = [];
  for (const child of tree.children ?? []) {
    const start = child.position?.start.offset,
      end = child.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    const parsed = new ParserState(schema).next({ type: "root", children: [child] }).toDoc();
    if (parsed.childCount === 1)
      blocks.push({ node: parsed.firstChild!, start: offset + start, end: offset + end });
    else throw new Error("无法将该段落映射到原稿，可切换到源码编辑。");
  }
  const initial = schema.topNodeType.createAndFill(
    null,
    blocks.map((b) => b.node),
  )!;
  if (!blocks.length)
    blocks.push({ node: initial.firstChild!, start: source.length, end: source.length });
  const originalNodes = blocks.map((b) => b.node),
    newline = body.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const cache = new WeakMap<ProseNode, string>();
  function markdown(node: ProseNode) {
    if (!cache.has(node))
      cache.set(
        node,
        node.type.name === "paragraph" && !node.content.size
          ? ""
          : serialize(schema.topNodeType.create(null, node)).replace(/\n$/, ""),
      );
    return cache.get(node)!;
  }
  function read(doc: ProseNode) {
    if (initial.eq(doc)) return source;
    const nodes: ProseNode[] = [];
    doc.forEach((n) => nodes.push(n));
    const entries: { raw: string; index?: number }[] = [];
    let index = 0,
      removed = 0,
      added: ProseNode[] = [];
    function flush() {
      for (let i = 0; i < added.length; i++) {
        const old = i < removed ? blocks[index + i] : undefined;
        const raw = old
          ? editedFragment(source.slice(old.start, old.end), markdown(old.node), markdown(added[i]))
          : markdown(added[i]).replace(/\n/g, newline);
        entries.push({ raw, index: old ? index + i : undefined });
      }
      index += removed;
      removed = 0;
      added = [];
    }
    for (const part of diffArrays(originalNodes, nodes, { comparator: (a, b) => a === b })) {
      if (part.removed) removed += part.value.length;
      else if (part.added) added.push(...part.value);
      else {
        flush();
        for (const _node of part.value) {
          const block = blocks[index];
          entries.push({ raw: source.slice(block.start, block.end), index: index++ });
        }
      }
    }
    flush();
    let result = source.slice(0, blocks[0].start);
    let nextGap = 1;
    // Remark resolves link definitions before creating editor nodes. Retain any
    // non-whitespace source between them even if a neighboring node is deleted.
    function gapsThrough(index: number, adjacent: boolean) {
      let raw = "";
      for (; nextGap <= index; nextGap++) {
        const gap = source.slice(blocks[nextGap - 1].end, blocks[nextGap].start);
        if (adjacent || gap.trim()) raw += gap;
      }
      return raw;
    }
    entries.forEach((entry, i) => {
      const previous = entries[i - 1]?.index;
      const adjacent = previous !== undefined && entry.index === previous + 1;
      const gap = entry.index === undefined ? "" : gapsThrough(entry.index, adjacent);
      result += (gap || (i && !adjacent ? newline + newline : "")) + entry.raw;
    });
    return (
      result + gapsThrough(blocks.length - 1, false) + source.slice(blocks[blocks.length - 1].end)
    );
  }
  return { doc: initial, read };
}
