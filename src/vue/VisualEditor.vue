<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
} from "vue";
import { renderArticle, type SiteAssets } from "./preview";
const RichBlock = defineAsyncComponent(() => import("./RichBlock.vue"));
const props = defineProps<{ modelValue: string; assets: SiteAssets }>();
const emit = defineEmits<{ "update:modelValue": [value: string]; error: [message: string] }>();
const snapshot = ref(props.modelValue);
const projection = computed(() => renderArticle(snapshot.value, props.assets, true));
const surface = ref<HTMLElement>();
const rich = shallowRef<{ read: () => string }>();
const active = shallowRef<{ start: number; end: number; target: HTMLElement; host: HTMLElement }>();
watch(
  () => props.modelValue,
  (value) => {
    if (!active.value) snapshot.value = value;
  },
);
function update(fragment: string) {
  const part = active.value;
  if (part)
    emit(
      "update:modelValue",
      snapshot.value.slice(0, part.start) + fragment + snapshot.value.slice(part.end),
    );
}
function finish() {
  const part = active.value;
  if (!part) return;
  const fragment = rich.value?.read() ?? snapshot.value.slice(part.start, part.end);
  const value = snapshot.value.slice(0, part.start) + fragment + snapshot.value.slice(part.end);
  emit("update:modelValue", value);
  active.value = undefined;
  part.target.hidden = false;
  snapshot.value = value;
  void nextTick(() => part.host.remove());
}
async function select(event: Event) {
  const target = (event.target as Element).closest<HTMLElement>("[data-vpie-range]");
  if (!target || !surface.value?.contains(target) || target.hidden) return;
  event.preventDefault();
  let [start, end] = target.dataset.vpieRange!.split(":").map(Number);
  if (active.value) {
    const old = active.value;
    const delta = (rich.value?.read().length ?? old.end - old.start) - (old.end - old.start);
    if (old.end <= start) {
      start += delta;
      end += delta;
    }
    finish();
    await nextTick();
  }
  const element = surface.value?.querySelector<HTMLElement>(
    '[data-vpie-range="' + start + ":" + end + '"]',
  );
  if (!element) return;
  const host = document.createElement(element.tagName === "SPAN" ? "span" : "div");
  element.before(host);
  element.hidden = true;
  active.value = { start, end, target: element, host };
}
function key(event: KeyboardEvent) {
  if (
    (event.key === "Enter" || event.key === " ") &&
    (event.target as HTMLElement).matches("[data-vpie-range]")
  )
    void select(event);
}
onBeforeUnmount(() => {
  if (active.value) {
    active.value.target.hidden = false;
    active.value.host.remove();
  }
});
defineExpose({ finish });
</script>
<template>
  <div
    ref="surface"
    class="vp-doc vpie-projection"
    @click="select"
    @keydown="key"
    v-html="projection"
  />
  <Teleport v-if="active" :to="active.host">
    <RichBlock
      :key="active.start + ':' + active.end"
      ref="rich"
      :raw="snapshot.slice(active.start, active.end)"
      @change="update"
      @done="finish"
      @error="emit('error', $event)"
    />
  </Teleport>
</template>
