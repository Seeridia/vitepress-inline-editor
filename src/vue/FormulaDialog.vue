<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { typesetFormula } from "../markdown/formula.js";
import type { FormulaRequest } from "./format";

const props = defineProps<{ target: FormulaRequest }>();
const emit = defineEmits<{ close: [] }>();
const titleId = useId();
const dialog = ref<HTMLDialogElement>();
const field = ref<HTMLTextAreaElement>();
const value = ref(props.target.value);
const display = ref(props.target.display);
const preview = computed(() => typesetFormula(value.value.trim(), display.value));
function insertTemplate(template: string, sample: string) {
  const input = field.value!;
  const start = input.selectionStart;
  value.value = value.value.slice(0, start) + template + value.value.slice(input.selectionEnd);
  nextTick(() => {
    input.focus();
    const at = start + template.indexOf("{" + sample + "}") + 1;
    input.setSelectionRange(at, at + sample.length);
  });
}
function apply() {
  if (!preview.value.html) return;
  if (!props.target.editing || value.value !== props.target.value)
    props.target.apply(value.value.trim(), display.value);
  emit("close");
}
onMounted(() => {
  dialog.value!.showModal();
  field.value!.focus();
});
onBeforeUnmount(() => dialog.value?.close());
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="vpie-formula-dialog"
      :aria-labelledby="titleId"
      @cancel.prevent="emit('close')"
    >
      <form @submit.prevent="apply">
        <h2 :id="titleId">{{ target.editing ? "编辑公式" : "插入公式" }}</h2>
        <div v-if="!target.editing && target.allowBlock" class="vpie-formula-layout">
          <label><input v-model="display" type="radio" :value="false" /> 行内公式</label>
          <label><input v-model="display" type="radio" :value="true" /> 独立公式</label>
        </div>
        <label class="vpie-formula-input"
          >LaTeX 公式
          <textarea ref="field" v-model="value" rows="3" spellcheck="false" placeholder="x^2" />
        </label>
        <div class="vpie-formula-templates" role="group" aria-label="公式模板">
          <button type="button" @click="insertTemplate('\\frac{a}{b}', 'a')">分式</button>
          <button type="button" @click="insertTemplate('\\ce{H2O}', 'H2O')">化学式</button>
        </div>
        <div class="vpie-formula-preview" role="region" aria-label="公式预览">
          <span v-if="preview.html" v-html="preview.html" />
          <span v-else-if="value.trim()" class="vpie-error" role="status">{{ preview.error }}</span>
        </div>
        <div class="vpie-formula-actions">
          <button type="button" @click="emit('close')">取消</button>
          <button type="submit" :disabled="!preview.html">应用公式</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>
