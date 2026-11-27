<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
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
