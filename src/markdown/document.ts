import { diffChars } from "diff";

export function frontmatterEnd(source: string): number {
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const text = source.slice(bom);
  if (!/^---[ \t]*(?:\r?\n|$)/.test(text)) return bom;
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm;
  end.lastIndex = text.indexOf("\n") + 1;
  const match = end.exec(text);
  return match ? bom + match.index + match[0].length : source.length;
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
    // At a cell's opening pipe the unpadded serialization and the padded
    // source have two possible offsets. Insert beside the cell's first
    // character, so an edit to "小" produces "| 较小 |" and not "|较 小 |".
    const atCellStart = cursor === end && before[cursor - 1] === "|" && before[cursor] !== "|";
    const run =
      (atCellStart && runs.find((run) => run.start === cursor)) ||
      runs.find((run) => run.start <= cursor && run.end >= end);
    if (!run) return reserialized();
    const start = run.rawStart + cursor - run.start;
    result += raw.slice(copied, start) + inserted.replace(/\n/g, newline);
    copied = start + end - cursor;
    cursor = end;
  }
  return result + raw.slice(copied);
}
