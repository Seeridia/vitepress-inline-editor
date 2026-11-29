import type { Ctx } from "@milkdown/kit/ctx";
import { remarkCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { ParserState, type MarkdownNode } from "@milkdown/kit/transformer";
import {
  editedFragment,
  editedTable,
  frontmatterEnd,
  originalIndexes,
} from "../markdown/document.js";

interface Block {
  node: ProseNode;
  start: number;
  end: number;
  serialized?: string;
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
  const cache = new WeakMap<ProseNode, { original?: Block; text: string }>();
  function markdown(node: ProseNode) {
    return node.type.name === "paragraph" && !node.content.size
      ? ""
      : serialize(schema.topNodeType.create(null, node)).replace(/\n$/, "");
  }
  function blockSource(node: ProseNode, original?: Block) {
    if (original?.node === node) return source.slice(original.start, original.end);
    const cached = cache.get(node);
    if (cached && cached.original === original) return cached.text;
    const next = markdown(node);
    let text: string;
    if (original) {
      const edit =
        node.type.name === "table" && node.type === original.node.type
          ? editedTable
          : editedFragment;
      original.serialized ??= markdown(original.node);
      text = edit(source.slice(original.start, original.end), original.serialized, next);
    } else text = next.replace(/\n/g, newline);
    cache.set(node, { original, text });
    return text;
  }
  function read(doc: ProseNode) {
    if (initial.eq(doc)) return source;
    const nodes: ProseNode[] = [];
    doc.forEach((n) => nodes.push(n));
    const indexes = originalIndexes(originalNodes, nodes);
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
    nodes.forEach((node, i) => {
      const index = indexes[i],
        previous = indexes[i - 1];
      const adjacent = previous !== undefined && index === previous + 1;
      const gap = index === undefined ? "" : gapsThrough(index, adjacent);
      result += gap || (i && !adjacent ? newline + newline : "");
      result += blockSource(node, index === undefined ? undefined : blocks[index]);
    });
    return (
      result + gapsThrough(blocks.length - 1, false) + source.slice(blocks[blocks.length - 1].end)
    );
  }
  return { doc: initial, read };
}
