import { fromMarkdown } from "mdast-util-from-markdown";
import { diffChars } from "diff";
import type { RootContent } from "mdast";

export interface EditRange {
  start: number;
  end: number;
}
export interface ArticleBlock extends EditRange {
  type: string;
  raw: string;
  whole: boolean;
  text: EditRange[];
}

export function frontmatterEnd(source: string): number {
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const text = source.slice(bom);
  if (!/^---[ \t]*(?:\r?\n|$)/.test(text)) return bom;
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm;
  end.lastIndex = text.indexOf("\n") + 1;
  const match = end.exec(text);
  return match ? bom + match.index + match[0].length : source.length;
}

const opaque = /(\$\$[\s\S]*?\$\$|\$[^$\r\n]+\$|&(?:#[\da-fx]+|\w+);)/gi;
const special = /[<>{}$\\\u0000-\u0008]|&(?:#\w+|\w+);|^\s*(?:\||:{2,}|>\s*\[!)/m;

export function articleBlocks(source: string): ArticleBlock[] {
  const offset = frontmatterEnd(source);
  const tree = fromMarkdown(source.slice(offset));
  return tree.children.flatMap((node) => {
    if (!node.position) return [];
    const start = offset + node.position.start.offset!;
    const end = offset + node.position.end.offset!;
    const raw = source.slice(start, end);
    const whole =
      ["heading", "paragraph", "list"].includes(node.type) &&
      !special.test(raw) &&
      !/!\[|\]\(|\]\[|^\s*\[/m.test(raw);
    const text: EditRange[] = [];
    function collect(child: RootContent) {
      if (child.type === "text" && child.position) {
        let cursor = offset + child.position.start.offset!;
        const value = source.slice(cursor, offset + child.position.end.offset!);
        if (value !== child.value) return;
        for (const [index, part] of value.split(opaque).entries()) {
          if (index % 2) {
            cursor += part.length;
            continue;
          }
          for (const fragment of part.split(/(\r\n|\r|\n)/)) {
            if (fragment.trim() && !special.test(fragment))
              text.push({
                start: cursor + fragment.length - fragment.trimStart().length,
                end: cursor + fragment.trimEnd().length,
              });
            cursor += fragment.length;
          }
        }
      } else if (
        "children" in child &&
        ["paragraph", "heading", "emphasis", "strong"].includes(child.type)
      ) {
        child.children.forEach(collect);
      }
    }
    if (!whole && !/^\s*\|/m.test(raw)) collect(node);
    return [{ start, end, raw, whole, text, type: node.type }];
  });
}

// Milkdown can choose a different spelling of unchanged markup. Apply edits to
// spans common to the first serialization and the original, preserving raw bytes.
export function editedFragment(raw: string, initial: string, next: string): string {
  if (initial === next) return raw;
  const normalize = (value: string) => value.replace(/\r\n/g, "\n").replace(/\n$/, "");
  const before = normalize(initial);
  const after = normalize(next);
  if (before === after) return raw;
  const newline = raw.match(/\r\n|\n|\r/)?.[0] ?? "\n";
  const reserialized = () => after.replace(/\n/g, newline);
  const options = { maxEditLength: 2048 };
  const alignment = diffChars(before, raw, options);
  const changes = diffChars(before, after, options);
  if (!alignment || !changes) return reserialized();
  const runs: { start: number; end: number; rawStart: number }[] = [];
  let at = 0,
    rawAt = 0;
  for (const part of alignment) {
    const size = part.value.length;
    if (!part.added && !part.removed) runs.push({ start: at, end: at + size, rawStart: rawAt });
    if (!part.added) at += size;
    if (!part.removed) rawAt += size;
  }
  let result = "",
    copied = 0,
    cursor = 0;
  for (let i = 0; i < changes.length; i++) {
    const part = changes[i];
    if (!part.added && !part.removed) {
      cursor += part.value.length;
      continue;
    }
    const end = cursor + (part.removed ? part.value.length : 0);
    const inserted = part.added ? part.value : changes[i + 1]?.added ? changes[++i].value : "";
    const run = runs.find((run) => run.start <= cursor && run.end >= end);
    if (!run) return reserialized();
    const start = run.rawStart + cursor - run.start;
    result += raw.slice(copied, start) + inserted.replace(/\n/g, newline);
    copied = start + end - cursor;
    cursor = end;
  }
  return result + raw.slice(copied);
}
