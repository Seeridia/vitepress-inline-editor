import type { ChangeSet } from "@codemirror/state";

// CodeMirror positions count a CRLF pair as one character. Changes arrive in
// document order, so each pair only needs to be located once.
export function applySourceChanges(raw: string, changes: ChangeSet): string {
  let pair = raw.indexOf("\r\n"),
    extra = 0;
  function rawOffset(position: number) {
    while (pair !== -1 && pair < position + extra) {
      extra++;
      pair = raw.indexOf("\r\n", pair + 2);
    }
    return position + extra;
  }
  let result = "",
    last = 0;
  changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
    const start = rawOffset(from),
      end = rawOffset(to);
    let text = insert.toString();
    if (insert.lines > 1) {
      const newline = raw.slice(start).match(/\r\n|\n|\r/) ?? raw.match(/\r\n|\n|\r/);
      if (newline) text = text.replace(/\n/g, newline[0]);
    }
    result += raw.slice(last, start) + text;
    last = end;
  });
  return result + raw.slice(last);
}
