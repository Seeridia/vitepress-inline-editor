<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo,
  redo,
  undoDepth,
  redoDepth,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";

import type { FormatAction, FormatState, FormulaRequest } from "./format";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  state: [FormatState];
  formula: [FormulaRequest];
}>();
const root = ref<HTMLElement>();
let view: EditorView | undefined;
let raw = props.modelValue;
let syncing = false;
const lf = (s: string) => s.replace(/\r\n?/g, "\n");
function offsets(s: string) {
  const indexes = [0];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\r" && s[i + 1] === "\n") i++;
    indexes.push(i + 1);
  }
  return indexes;
}
function report(state: EditorState) {
  emit("state", {
    active: [],
    plainCell: false,
    inTable: false,
    undo: undoDepth(state) > 0,
    redo: redoDepth(state) > 0,
  });
}
function format(action: FormatAction) {
  if (!view) return;
  const { state } = view,
    { from, to } = state.selection.main,
    { doc } = state;
  if (action === "formula") {
    const selected = doc.sliceString(from, to);
    emit("formula", {
      value: selected,
      display: selected.includes("\n"),
      editing: false,
      allowBlock: true,
      focus: () => view?.focus(),
      apply(value, display) {
        if (!view || view.state.doc !== doc) return;
        const before = doc.sliceString(Math.max(0, from - 2), from);
        const after = doc.sliceString(to, Math.min(doc.length, to + 2));
        const padBefore =
          !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
        const padAfter =
          !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
        const insert = display ? padBefore + "$$\n" + value + "\n$$" + padAfter : "$" + value + "$";
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
        });
      },
    });
    return;
  }
  if (action === "undo" || action === "redo") (action === "undo" ? undo : redo)(view);
  else if (action === "bold" || action === "italic") {
    const mark = action === "bold" ? "**" : "*",
      size = mark.length;
    const wrapped =
      from >= size &&
      to + size <= doc.length &&
      doc.sliceString(from - size, from) === mark &&
      doc.sliceString(to, to + size) === mark;
    const text = doc.sliceString(from, to),
      start = wrapped ? from - size : from + size;
    view.dispatch({
      changes: {
        from: wrapped ? from - size : from,
        to: wrapped ? to + size : to,
        insert: wrapped ? text : mark + text + mark,
      },
      selection: { anchor: start, head: start + text.length },
    });
  } else if (action === "table") {
    const table = "| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |";
    const at = doc.lineAt(to).to;
    view.dispatch({
      changes: { from: at, insert: "\n\n" + table + "\n\n" },
      selection: { anchor: at + 4, head: at + 6 },
      scrollIntoView: true,
    });
  } else if (action !== "row" && action !== "column") {
    const first = doc.lineAt(from),
      last = doc.lineAt(Math.max(from, to - 1));
    const lines = doc.sliceString(first.from, last.to).split("\n");
    const prefixes = { ordered: /^\d+[.)]\s+/, bullet: /^[-*+]\s+/, quote: /^> ?/ };
    const headings = /^#{1,6}\s+/;
    const prefix =
      action === "ordered" || action === "bullet" || action === "quote"
        ? prefixes[action]
        : headings;
    const markers = { bullet: "- ", quote: "> ", h2: "## ", h3: "### ", paragraph: "" };
    const list = action === "bullet" || action === "ordered";
    const nonempty = lines.filter((line) => line.trim());
    const remove =
      action === "paragraph" ||
      ((list || action === "quote") &&
        nonempty.length > 0 &&
        nonempty.every((line) => prefix.test(line.trimStart())));
    let number = 0;
    const text = lines
      .map((line) => {
        if (!line.trim() && lines.length > 1) return line;
        const indent = line.match(/^[ \t]*/)![0];
        const value = line
          .slice(indent.length)
          .replace(list ? /^(?:[-*+]|\d+[.)])\s+/ : prefix, "");
        if (remove) return indent + value;
        const marker = action === "ordered" ? String(++number) + ". " : markers[action];
        return indent + marker + value;
      })
      .join("\n");
    view.dispatch({
      changes: { from: first.from, to: last.to, insert: text },
      selection: { anchor: first.from, head: first.from + text.length },
    });
  }
  view.focus();
}
defineExpose({ format });
onMounted(() => {
  view = new EditorView({
    parent: root.value,
    state: EditorState.create({
      doc: lf(raw),
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        markdown(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": "Markdown 源码", spellcheck: "false" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) report(update.state);
          if (!update.docChanged || syncing) return;
          const positions = offsets(raw);
          const fallback = raw.match(/\r\n|\n|\r/)?.[0] ?? "\n";
          let next = "",
            last = 0;
          update.changes.iterChanges((a, b, _c, _d, insert) => {
            const start = positions[a],
              end = positions[b];
            const newline = raw.slice(start).match(/\r\n|\n|\r/)?.[0] ?? fallback;
            next += raw.slice(last, start) + insert.toString().replace(/\n/g, newline);
            last = end;
          });
          raw = next + raw.slice(last);
          emit("update:modelValue", raw);
        }),
      ],
    }),
  });
  report(view.state);
});
watch(
  () => props.modelValue,
  (value) => {
    if (value === raw || !view) return;
    raw = value;
    if (lf(value) === view.state.doc.toString()) return;
    syncing = true;
    try {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: lf(value) } });
    } finally {
      syncing = false;
    }
  },
);
onBeforeUnmount(() => view?.destroy());
</script>
<template><div ref="root" class="vpie-source" /></template>
