<script setup lang="ts">
import { defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useData } from "vitepress";
import type { PageEditorData } from "../shared/types.js";
const Workspace = defineAsyncComponent(() => import("./Workspace.vue"));
const props = defineProps<{ contentSelector?: string; requireContributor?: boolean }>();
const { page } = useData();
const trigger = ref<HTMLButtonElement>();
const opened = ref(false);
const article = shallowRef<HTMLElement | null>(null);
let formerlyHidden = false,
  scroll = 0;
function open() {
  const entry = trigger.value;
  article.value = props.contentSelector
    ? document.querySelector(props.contentSelector)
    : (entry?.closest(".content-container")?.querySelector("main.main") ?? null);
  formerlyHidden = article.value?.hidden ?? false;
  scroll = window.scrollY;
  opened.value = true;
}
function restore() {
  if (article.value) article.value.hidden = formerlyHidden;
  article.value = null;
}
function close() {
  opened.value = false;
  restore();
  void nextTick(() => {
    trigger.value?.focus({ preventScroll: true });
    window.scrollTo({ top: scroll, behavior: "instant" });
  });
}
watch(
  () => page.value.relativePath,
  () => {
    opened.value = false;
    restore();
  },
  { flush: "sync" },
);
onBeforeUnmount(restore);
function metadata(): PageEditorData | undefined {
  return (page.value as typeof page.value & { inlineEditor?: PageEditorData }).inlineEditor;
}
</script>
<template>
  <div v-if="metadata()" class="vpie-entry" data-pagefind-ignore>
    <button v-if="!opened" ref="trigger" type="button" class="vpie-trigger" @click="open">
      <span aria-hidden="true">✎</span> 编辑此页
    </button>
    <Workspace
      v-else
      :key="page.filePath"
      :meta="metadata()!"
      :article="article"
      :require-contributor="requireContributor"
      @ready="article && (article.hidden = true)"
      @close="close"
    />
  </div>
</template>
