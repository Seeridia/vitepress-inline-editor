import { diffArrays, diffChars, diffWordsWithSpace } from "diff";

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
  if (before === raw && !raw.includes("\r")) return after;
  const newline = raw.match(/\r\n|\n|\r/)?.[0] ?? "\n";
  const reserialized = () => after.replace(/\n/g, newline);
  const options = { maxEditLength: 2048 };
  // A run of table padding can exceed the entire character-diff budget.
  const alignment =
    Math.abs(before.length - raw.length) > options.maxEditLength
      ? diffWordsWithSpace(before, raw, options)
      : diffChars(before, raw, options);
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

// Match unchanged items first, then pair replacements in order. Newly inserted
// items have no original spelling. ProseMirror keeps unchanged nodes by identity.
export function originalIndexes<T>(before: T[], after: T[]): (number | undefined)[] {
  const indexes: (number | undefined)[] = [];
  let index = 0,
    removed = 0;
  for (const part of diffArrays(before, after)) {
    if (part.removed) {
      removed = part.value.length;
      index += removed;
    } else {
      for (let i = 0; i < part.value.length; i++) {
        if (!part.added) indexes.push(index++);
        else indexes.push(i < removed ? index - removed + i : undefined);
      }
      removed = 0;
    }
  }
  return indexes;
}

// Each GFM row occupies one physical line, including the alignment ruler.
// Keep unchanged rows and their line endings verbatim when neighboring cells change.
export function editedTable(raw: string, initial: string, next: string): string {
  const lines = raw.split(/(\r\n|\n|\r)/);
  const before = initial.split("\n"),
    after = next.split("\n");
  if (lines.length !== 2 * before.length - 1) return editedFragment(raw, initial, next);
  const indexes = before.length === after.length ? undefined : originalIndexes(before, after);
  return after
    .map((line, i) => {
      const from = indexes ? indexes[i] : i;
      const separator =
        i === 0 ? "" : (from !== undefined && lines[2 * from - 1]) || lines[1] || "\n";
      return (
        separator +
        (from === undefined ? line : editedFragment(lines[2 * from], before[from], line))
      );
    })
    .join("");
}
