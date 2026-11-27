<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { editorViewCtx } from "@milkdown/kit/core";
import { toggleStrongCommand, toggleEmphasisCommand } from "@milkdown/kit/preset/commonmark";
import { $prose, callCommand } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";
import { editedFragment } from "../markdown/document.js";

const props = defineProps<{ raw: string }>();
const emit = defineEmits<{ change: [text: string]; done: []; error: [message: string] }>();
const root = ref<HTMLElement>();
let editor: CrepeBuilder | undefined;
let initial = "";
let ready = false;
let disposed = false;
function read() {
  return ready && editor ? editedFragment(props.raw, initial, editor.getMarkdown()) : props.raw;
}
function change() {
  if (ready) emit("change", read());
}
function preventFile(event: ClipboardEvent | DragEvent) {
  const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
  if (transfer?.files.length) {
    event.preventDefault();
    event.stopPropagation();
  }
}
function format(strong: boolean) {
  editor?.editor.action(callCommand(strong ? toggleStrongCommand.key : toggleEmphasisCommand.key));
  change();
}
onMounted(async () => {
  try {
    editor = new CrepeBuilder({ root: root.value, defaultValue: props.raw });
    editor.editor.use(
      $prose(
        () =>
          new Plugin({
            view: () => ({
              update(view, previous) {
                if (view.state.doc !== previous.doc) change();
              },
            }),
          }),
      ),
    );
    await editor.create();
    if (disposed) {
      await editor.destroy();
      return;
    }
    initial = editor.getMarkdown();
    ready = true;
    editor.editor.action((ctx) => ctx.get(editorViewCtx).focus());
  } catch {
    if (!disposed) emit("error", "富文本编辑器加载失败，可切换到源码继续");
  }
});
onBeforeUnmount(() => {
  disposed = true;
  if (ready) {
    ready = false;
    void editor?.destroy();
  }
});
defineExpose({ read });
</script>
<template>
  <div class="vpie-rich" @paste.capture="preventFile" @drop.capture="preventFile">
    <div class="vpie-format">
      <button type="button" aria-label="加粗" @mousedown.prevent @click="format(true)">
        <b>B</b>
      </button>
      <button type="button" aria-label="斜体" @mousedown.prevent @click="format(false)">
        <i>I</i>
      </button>
      <button type="button" @click="emit('done')">完成此段</button>
    </div>
    <div ref="root" />
  </div>
</template>
