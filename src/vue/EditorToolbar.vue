<script setup lang="ts">
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  TextQuote,
  Table,
  Sigma,
  Undo2,
  Redo2,
  Columns2,
  Code,
  PenLine,
  Check,
  X,
  Heading,
  ChevronDown,
  TableRowsSplit,
  TableColumnsSplit,
} from "@lucide/vue";
import type { FormatAction, FormatState } from "./format";

defineProps<{
  mode: "visual" | "source" | "split";
  editing: boolean;
  state?: FormatState;
  busy: boolean;
}>();
const emit = defineEmits<{
  mode: ["visual" | "source" | "split"];
  format: [FormatAction];
  close: [];
}>();
const modes = [
  { id: "visual", label: "可视化", icon: PenLine },
  { id: "source", label: "源码", icon: Code },
  { id: "split", label: "分屏预览", icon: Columns2 },
] as const;
const tools = [
  { id: "bold", label: "加粗", icon: Bold },
  { id: "italic", label: "斜体", icon: Italic },
  { id: "bullet", label: "无序列表", icon: List },
  { id: "ordered", label: "有序列表", icon: ListOrdered },
  { id: "quote", label: "引用", icon: TextQuote },
  { id: "table", label: "插入表格", icon: Table },
  { id: "formula", label: "插入公式", icon: Sigma },
] as const;
function changeHeading(e: Event) {
  const select = e.target as HTMLSelectElement;
  emit("format", select.value as FormatAction);
  select.selectedIndex = 0;
}
</script>
<template>
  <Teleport to="body">
    <div
      class="vpie-dock"
      :class="{ 'vpie-dock--review': !editing }"
      role="group"
      aria-label="文章编辑工具栏"
    >
      <template v-if="editing">
        <div class="vpie-modes" role="group" aria-label="编辑视图">
          <button
            v-for="item in modes"
            :key="item.id"
            type="button"
            :aria-pressed="mode === item.id"
            :title="item.label"
            :aria-label="item.label"
            @click="emit('mode', item.id)"
          >
            <component :is="item.icon" aria-hidden="true" /><span>{{ item.label }}</span>
          </button>
        </div>
        <div class="vpie-tools" role="group" aria-label="文字格式">
          <div class="vpie-heading-tool" title="段落样式">
            <Heading aria-hidden="true" /><ChevronDown class="vpie-chevron" aria-hidden="true" />
            <select
              value=""
              aria-label="段落样式"
              :disabled="!state || state.plainCell"
              @change="changeHeading"
            >
              <option value="" disabled>段落样式</option>
              <option value="paragraph">正文</option>
              <option value="h2">二级标题</option>
              <option value="h3">三级标题</option>
            </select>
          </div>
          <button
            v-for="item in tools"
            :key="item.id"
            type="button"
            :title="item.label"
            :aria-label="item.label"
            :aria-pressed="
              item.id === 'table' || item.id === 'formula'
                ? undefined
                : (state?.active.includes(item.id) ?? false)
            "
            :disabled="!state || state.plainCell"
            @mousedown.prevent
            @click="emit('format', item.id)"
          >
            <component :is="item.icon" aria-hidden="true" />
          </button>
          <template v-if="state?.inTable">
            <button
              type="button"
              aria-label="下方插入行"
              title="下方插入行"
              @mousedown.prevent
              @click="emit('format', 'row')"
            >
              <TableRowsSplit aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="右侧插入列"
              title="右侧插入列"
              @mousedown.prevent
              @click="emit('format', 'column')"
            >
              <TableColumnsSplit aria-hidden="true" />
            </button>
          </template>
          <span class="vpie-divider" />
          <button
            type="button"
            title="撤销"
            aria-label="撤销"
            :disabled="!state?.undo"
            @mousedown.prevent
            @click="emit('format', 'undo')"
          >
            <Undo2 aria-hidden="true" />
          </button>
          <button
            type="button"
            title="重做"
            aria-label="重做"
            :disabled="!state?.redo"
            @mousedown.prevent
            @click="emit('format', 'redo')"
          >
            <Redo2 aria-hidden="true" />
          </button>
        </div>
      </template>
      <div class="vpie-actions">
        <slot :check="Check" />
        <button
          v-if="editing"
          type="button"
          aria-label="关闭编辑"
          title="关闭编辑"
          :disabled="busy"
          @click="emit('close')"
        >
          <X aria-hidden="true" />
        </button>
      </div>
    </div>
  </Teleport>
</template>
