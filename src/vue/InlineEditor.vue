<script setup lang="ts">
import {
  defineAsyncComponent,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
} from "vue";
import { useData } from "vitepress";
import type { EditorAccountClient, PageEditorData } from "../shared/types.js";
import triggerStyles from "./trigger.css?inline";
import { useEditorStyles } from "./use-editor-styles";
useEditorStyles(triggerStyles);
const Workspace = defineAsyncComponent(() => import("./Workspace.vue"));
const props = defineProps<{
  contentSelector?: string;
  triggerTarget?: HTMLElement | null;
  requireContributor?: boolean;
  account?: EditorAccountClient;
}>();
const { page } = useData();
const entry = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const visibleTarget = shallowRef<HTMLElement | null>(null);
const opened = ref(false);
const resuming = ref(false);
watch(
  () => props.triggerTarget,
  (target, _, onCleanup) => {
    visibleTarget.value = null;
    if (!target) return;
    const update = () => {
      visibleTarget.value = target.getClientRects().length ? target : null;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(target);
    onCleanup(() => observer.disconnect());
  },
  { immediate: true, flush: "post" },
);
function resumeKey() {
  return "vpie.login:" + page.value.relativePath;
}
onMounted(() => {
  try {
    if (props.account && metadata() && sessionStorage.getItem(resumeKey()) === location.pathname) {
      resuming.value = true;
      open();
    }
  } catch {
    /* Drafts may still be edited without browser storage. */
  }
});
const article = shallowRef<HTMLElement | null>(null);
let formerlyHidden = false,
  scroll = 0;
function open() {
  article.value = props.contentSelector
    ? document.querySelector(props.contentSelector)
    : (entry.value?.closest(".content-container")?.querySelector("main.main") ?? null);
  formerlyHidden = article.value?.hidden ?? false;
  scroll = window.scrollY;
  opened.value = true;
}
function restore() {
  if (article.value) {
    article.value.hidden = formerlyHidden;
    delete article.value.dataset.vpieReading;
  }
  article.value = null;
}
function hideReadingView() {
  if (!article.value) return;
  article.value.dataset.vpieReading = "";
  article.value.hidden = true;
}
function close() {
  resuming.value = false;
  try {
    sessionStorage.removeItem(resumeKey());
  } catch {}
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
    resuming.value = false;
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
  <div v-if="metadata()" ref="entry" class="vpie-entry" data-pagefind-ignore>
    <Teleport v-if="!opened" :to="visibleTarget ?? 'body'" :disabled="!visibleTarget">
      <button ref="trigger" type="button" class="vpie-trigger" data-pagefind-ignore @click="open">
        <span aria-hidden="true">✎</span> 编辑此页
      </button>
    </Teleport>
    <Workspace
      v-else
      :key="page.filePath"
      :meta="metadata()!"
      :article="article"
      :require-contributor="requireContributor"
      :account="account"
      :resuming="resuming"
      :resume-key="resumeKey()"
      @ready="hideReadingView"
      @close="close"
    />
  </div>
</template>
